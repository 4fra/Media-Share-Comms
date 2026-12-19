//! Overlay window lifecycle, concurrent multi-window pooling, non-colliding
//! same-monitor placement, screen-bounds clamping, position persistence,
//! and non-closable enforcement across Windows and Linux (X11 & Wayland).

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Position, Size,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const OVERLAY_WINDOW_LABEL: &str = "overlay";
pub const OVERLAY_EXTRA_LABEL_PREFIX: &str = "overlay_";
pub const OVERLAY_COMMAND_EVENT: &str = "overlay:command";
pub const OVERLAY_POSITION_FILE: &str = "overlay_position.json";

pub const DEFAULT_OVERLAY_WIDTH: u32 = 420;
pub const DEFAULT_OVERLAY_HEIGHT: u32 = 260;
pub const MIN_OVERLAY_WIDTH: u32 = 240;
pub const MIN_OVERLAY_HEIGHT: u32 = 160;
pub const OVERLAY_MARGIN_PX: i32 = 24;
pub const OVERLAY_GAP_PX: i32 = 16;

pub const DEFAULT_OVERLAY_AREA_LOGICAL: f64 = 100_000.0;
pub const MIN_OVERLAY_AREA_LOGICAL: f64 = 36_000.0;
pub const MAX_OVERLAY_AREA_LOGICAL: f64 = 900_000.0;
pub const OVERLAY_CHROME_HEIGHT_LOGICAL: f64 = 34.0;
pub const MIN_OVERLAY_ASPECT_RATIO: f64 = 0.35;
pub const MAX_OVERLAY_ASPECT_RATIO: f64 = 3.0;
pub const MIN_STAGE_WIDTH_LOGICAL: f64 = 200.0;
pub const MIN_STAGE_HEIGHT_LOGICAL: f64 = 120.0;
pub const MAX_MONITOR_FRACTION: f64 = 0.78;

const PERSIST_DEBOUNCE_MS: u64 = 250;
const WINDOWS_MINIMIZED_COORD_THRESHOLD: i32 = -30_000;
const PROGRAMMATIC_RESIZE_GRACE_MS: u64 = 750;
const PROGRAMMATIC_RESIZE_TOLERANCE_PX: u32 = 6;
const GRID_SCAN_STEP_PX: i64 = 64;

/// Returns true for the primary `"overlay"` window and all pooled extra `"overlay_*"` windows.
pub fn is_overlay_window_label(label: &str) -> bool {
    label == OVERLAY_WINDOW_LABEL || is_extra_overlay_window_label(label)
}

/// Returns true only for additional concurrent overlay windows (`"overlay_1"`, `"overlay_2"`, ...).
pub fn is_extra_overlay_window_label(label: &str) -> bool {
    label
        .strip_prefix(OVERLAY_EXTRA_LABEL_PREFIX)
        .is_some_and(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
}

/// Persistent overlay window rectangle in physical screen coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OverlayPosition {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_area_logical: Option<f64>,
}

/// Physical bounds of an attached display used for pure screen-clamping and collision math.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

/// Commands emitted from the main window or Rust shell to an overlay webview.
/// Wire representation matches `OverlayCommandEvent` in `nativeBridge.ts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum OverlayCommandEvent {
    Prepare {
        payload: serde_json::Value,
    },
    Start {
        payload: serde_json::Value,
        #[serde(rename = "clockOffsetMs")]
        clock_offset_ms: f64,
    },
    Stop,
    SetAudio {
        volume: f64,
        muted: bool,
    },
}

/// Initial/replay state pulled by an overlay webview right after mount so
/// freshly created concurrent windows never miss `prepare`/`start`/`set_audio`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWindowInitState {
    pub window_label: String,
    pub is_primary: bool,
    pub prepare_payload: Option<serde_json::Value>,
    pub start_payload: Option<serde_json::Value>,
    pub clock_offset_ms: Option<f64>,
    pub volume: Option<f64>,
    pub muted: Option<bool>,
}

#[derive(Debug, Clone)]
struct ActiveOverlaySlot {
    window_label: String,
    is_primary: bool,
    queue_entry_id: String,
    rect: OverlayPosition,
    pending_prepare: Option<serde_json::Value>,
    pending_start: Option<(serde_json::Value, f64)>,
}

/// Managed Tauri state for persisted primary overlay position, debounced disk
/// persistence, concurrent active overlay slots, window pool tracking, and
/// programmatic aspect resize tracking.
pub struct OverlayState {
    position_path: PathBuf,
    cached: Mutex<Option<OverlayPosition>>,
    debounce_tx: Mutex<mpsc::Sender<OverlayPosition>>,
    /// Keyed by `window_label` (`"overlay"`, `"overlay_1"`, ...).
    active_slots: Mutex<HashMap<String, ActiveOverlaySlot>>,
    /// All extra overlay window labels created so far (kept pooled & hidden when idle).
    extra_pool_labels: Mutex<Vec<String>>,
    /// Last broadcast audio state so newly spawned overlay windows inherit volume/mute immediately.
    last_audio: Mutex<Option<(f64, bool)>>,
    last_programmatic_resize: Mutex<Option<(u32, u32, Instant)>>,
}

impl OverlayState {
    pub fn new(position_path: PathBuf, initial: Option<OverlayPosition>) -> Self {
        let (tx, rx) = mpsc::channel::<OverlayPosition>();
        let writer_path = position_path.clone();

        let _ = thread::Builder::new()
            .name("overlay-position-writer".to_string())
            .spawn(move || {
                let debounce = Duration::from_millis(PERSIST_DEBOUNCE_MS);
                while let Ok(mut latest) = rx.recv() {
                    loop {
                        match rx.recv_timeout(debounce) {
                            Ok(next) => latest = next,
                            Err(RecvTimeoutError::Timeout) => {
                                let _ = write_position_to_path(&writer_path, latest);
                                break;
                            }
                            Err(RecvTimeoutError::Disconnected) => {
                                let _ = write_position_to_path(&writer_path, latest);
                                return;
                            }
                        }
                    }
                }
            });

        Self {
            position_path,
            cached: Mutex::new(initial),
            debounce_tx: Mutex::new(tx),
            active_slots: Mutex::new(HashMap::new()),
            extra_pool_labels: Mutex::new(Vec::new()),
            last_audio: Mutex::new(None),
            last_programmatic_resize: Mutex::new(None),
        }
    }

    fn cached_position(&self) -> Option<OverlayPosition> {
        if let Ok(guard) = self.cached.lock() {
            if let Some(pos) = *guard {
                return Some(pos);
            }
        }
        read_position_from_path(&self.position_path)
    }

    fn set_cached(&self, pos: OverlayPosition) {
        if let Ok(mut guard) = self.cached.lock() {
            *guard = Some(pos);
        }
    }

    fn schedule_persist(&self, pos: OverlayPosition) {
        if let Ok(tx) = self.debounce_tx.lock() {
            let _ = tx.send(pos);
        }
    }

    fn persist_now(&self, pos: OverlayPosition) -> io::Result<()> {
        self.set_cached(pos);
        write_position_to_path(&self.position_path, pos)
    }

    fn all_known_overlay_labels(&self) -> Vec<String> {
        let mut labels = vec![OVERLAY_WINDOW_LABEL.to_string()];
        if let Ok(guard) = self.extra_pool_labels.lock() {
            labels.extend(guard.iter().cloned());
        }
        labels
    }
}

fn clamp_dimension(desired: u32, min_dim: u32, max_dim: u32) -> u32 {
    if max_dim == 0 {
        return desired.max(min_dim);
    }
    if max_dim <= min_dim {
        max_dim
    } else {
        desired.clamp(min_dim, max_dim)
    }
}

fn sanitize_dimensions(width: u32, height: u32) -> (u32, u32) {
    let w = if width == 0 {
        DEFAULT_OVERLAY_WIDTH
    } else {
        width.max(MIN_OVERLAY_WIDTH)
    };
    let h = if height == 0 {
        DEFAULT_OVERLAY_HEIGHT
    } else {
        height.max(MIN_OVERLAY_HEIGHT)
    };
    (w, h)
}

fn overlap_area(pos: OverlayPosition, monitor: MonitorBounds) -> i64 {
    let left = i64::from(pos.x).max(i64::from(monitor.x));
    let top = i64::from(pos.y).max(i64::from(monitor.y));
    let right = (i64::from(pos.x) + i64::from(pos.width))
        .min(i64::from(monitor.x) + i64::from(monitor.width));
    let bottom = (i64::from(pos.y) + i64::from(pos.height))
        .min(i64::from(monitor.y) + i64::from(monitor.height));
    let w = (right - left).max(0);
    let h = (bottom - top).max(0);
    w * h
}

fn rect_overlap_area(ax: i64, ay: i64, aw: i64, ah: i64, b: OverlayPosition) -> i64 {
    let left = ax.max(i64::from(b.x));
    let top = ay.max(i64::from(b.y));
    let right = (ax + aw).min(i64::from(b.x) + i64::from(b.width));
    let bottom = (ay + ah).min(i64::from(b.y) + i64::from(b.height));
    (right - left).max(0) * (bottom - top).max(0)
}

fn collides_with_any(
    x: i64,
    y: i64,
    w: i64,
    h: i64,
    occupied: &[OverlayPosition],
    gap: i64,
) -> bool {
    for o in occupied {
        let ol = i64::from(o.x) - gap;
        let ot = i64::from(o.y) - gap;
        let or = i64::from(o.x) + i64::from(o.width) + gap;
        let ob = i64::from(o.y) + i64::from(o.height) + gap;
        if x < or && x + w > ol && y < ob && y + h > ot {
            return true;
        }
    }
    false
}

fn build_axis_candidates(
    min_coord: i64,
    max_coord: i64,
    size: i64,
    anchor_coord: i64,
    occupied_edges: impl Iterator<Item = (i64, i64)>,
    gap: i64,
) -> Vec<i64> {
    let mut coords = Vec::with_capacity(64);
    coords.push(min_coord);
    coords.push(max_coord);
    coords.push(anchor_coord.clamp(min_coord, max_coord));

    for (start, len) in occupied_edges {
        for candidate in [
            start - size - gap,
            start + len + gap,
            start,
            start + len - size,
        ] {
            if candidate >= min_coord && candidate <= max_coord {
                coords.push(candidate);
            }
        }
    }

    if max_coord > min_coord {
        let mut cursor = min_coord;
        while cursor < max_coord {
            coords.push(cursor);
            cursor = cursor.saturating_add(GRID_SCAN_STEP_PX);
        }
    }

    coords.sort_unstable();
    coords.dedup();
    coords
}

/// Computes a screen-clamped position on `monitor` for an additional overlay
/// window of size `(desired_width, desired_height)` that does not collide with
/// the monitor edges or any rectangle in `occupied`, preferring placements
/// closest to `anchor`.
pub fn find_non_colliding_position(
    monitor: MonitorBounds,
    anchor: OverlayPosition,
    occupied: &[OverlayPosition],
    desired_width: u32,
    desired_height: u32,
    target_area_logical: Option<f64>,
) -> OverlayPosition {
    let width = clamp_dimension(desired_width, MIN_OVERLAY_WIDTH, monitor.width);
    let height = clamp_dimension(desired_height, MIN_OVERLAY_HEIGHT, monitor.height);
    let w = i64::from(width);
    let h = i64::from(height);

    let mon_left = i64::from(monitor.x);
    let mon_top = i64::from(monitor.y);
    let mon_right = mon_left + i64::from(monitor.width);
    let mon_bottom = mon_top + i64::from(monitor.height);
    let full_max_x = (mon_right - w).max(mon_left);
    let full_max_y = (mon_bottom - h).max(mon_top);

    let anchor_x = i64::from(anchor.x);
    let anchor_y = i64::from(anchor.y);

    let passes: [(i64, i64); 3] = [
        (i64::from(OVERLAY_MARGIN_PX), i64::from(OVERLAY_GAP_PX)),
        (0, i64::from(OVERLAY_GAP_PX)),
        (0, 0),
    ];

    for (margin, gap) in passes {
        let min_x = (mon_left + margin).min(full_max_x);
        let max_x = (mon_right - w - margin).max(min_x);
        let min_y = (mon_top + margin).min(full_max_y);
        let max_y = (mon_bottom - h - margin).max(min_y);

        let xs = build_axis_candidates(
            min_x,
            max_x,
            w,
            anchor_x,
            occupied.iter().map(|o| (i64::from(o.x), i64::from(o.width))),
            gap,
        );
        let ys = build_axis_candidates(
            min_y,
            max_y,
            h,
            anchor_y,
            occupied
                .iter()
                .map(|o| (i64::from(o.y), i64::from(o.height))),
            gap,
        );

        let mut best: Option<(i128, i64, i64)> = None;
        for &cy in &ys {
            for &cx in &xs {
                if collides_with_any(cx, cy, w, h, occupied, gap) {
                    continue;
                }
                let dx = i128::from(cx - anchor_x);
                let dy = i128::from(cy - anchor_y);
                let dist_sq = dx * dx + dy * dy;
                match best {
                    None => best = Some((dist_sq, cx, cy)),
                    Some((best_dist, best_x, best_y)) => {
                        if (dist_sq, cy, cx) < (best_dist, best_y, best_x) {
                            best = Some((dist_sq, cx, cy));
                        }
                    }
                }
            }
        }

        if let Some((_, x, y)) = best {
            return OverlayPosition {
                x: x as i32,
                y: y as i32,
                width,
                height,
                target_area_logical,
            };
        }
    }

    let xs = build_axis_candidates(
        mon_left,
        full_max_x,
        w,
        anchor_x,
        occupied.iter().map(|o| (i64::from(o.x), i64::from(o.width))),
        0,
    );
    let ys = build_axis_candidates(
        mon_top,
        full_max_y,
        h,
        anchor_y,
        occupied
            .iter()
            .map(|o| (i64::from(o.y), i64::from(o.height))),
        0,
    );

    let mut fallback: Option<(i128, i128, i64, i64)> = None;
    for &cy in &ys {
        for &cx in &xs {
            let total_overlap: i128 = occupied
                .iter()
                .map(|o| i128::from(rect_overlap_area(cx, cy, w, h, *o)))
                .sum();
            let min_origin_dist_sq: i128 = occupied
                .iter()
                .map(|o| {
                    let dx = i128::from(cx - i64::from(o.x));
                    let dy = i128::from(cy - i64::from(o.y));
                    dx * dx + dy * dy
                })
                .min()
                .unwrap_or(i128::MAX);
            let neg_sep = -min_origin_dist_sq;
            match fallback {
                None => fallback = Some((total_overlap, neg_sep, cx, cy)),
                Some((bo, bs, bx, by)) => {
                    if (total_overlap, neg_sep, cy, cx) < (bo, bs, by, bx) {
                        fallback = Some((total_overlap, neg_sep, cx, cy));
                    }
                }
            }
        }
    }

    let (x, y) = fallback
        .map(|(_, _, x, y)| (x, y))
        .unwrap_or((mon_left, mon_top));

    OverlayPosition {
        x: x as i32,
        y: y as i32,
        width,
        height,
        target_area_logical,
    }
}

fn top_right_with_size(
    monitor: MonitorBounds,
    width: u32,
    height: u32,
    target_area_logical: Option<f64>,
) -> OverlayPosition {
    let width = clamp_dimension(width, MIN_OVERLAY_WIDTH, monitor.width);
    let height = clamp_dimension(height, MIN_OVERLAY_HEIGHT, monitor.height);

    let min_x = i64::from(monitor.x);
    let max_x = (i64::from(monitor.x) + i64::from(monitor.width) - i64::from(width)).max(min_x);
    let desired_x = i64::from(monitor.x) + i64::from(monitor.width)
        - i64::from(width)
        - i64::from(OVERLAY_MARGIN_PX);
    let x = desired_x.clamp(min_x, max_x) as i32;

    let min_y = i64::from(monitor.y);
    let max_y = (i64::from(monitor.y) + i64::from(monitor.height) - i64::from(height)).max(min_y);
    let desired_y = i64::from(monitor.y) + i64::from(OVERLAY_MARGIN_PX);
    let y = desired_y.clamp(min_y, max_y) as i32;

    OverlayPosition {
        x,
        y,
        width,
        height,
        target_area_logical,
    }
}

fn clamp_into_monitor(pos: OverlayPosition, monitor: MonitorBounds) -> OverlayPosition {
    let width = clamp_dimension(pos.width, MIN_OVERLAY_WIDTH, monitor.width);
    let height = clamp_dimension(pos.height, MIN_OVERLAY_HEIGHT, monitor.height);

    let min_x = i64::from(monitor.x);
    let max_x = (i64::from(monitor.x) + i64::from(monitor.width) - i64::from(width)).max(min_x);
    let min_y = i64::from(monitor.y);
    let max_y = (i64::from(monitor.y) + i64::from(monitor.height) - i64::from(height)).max(min_y);

    OverlayPosition {
        x: i64::from(pos.x).clamp(min_x, max_x) as i32,
        y: i64::from(pos.y).clamp(min_y, max_y) as i32,
        width,
        height,
        target_area_logical: pos.target_area_logical,
    }
}

fn pick_monitor_for_rect(pos: OverlayPosition, monitors: &[MonitorBounds]) -> MonitorBounds {
    monitors
        .iter()
        .copied()
        .map(|monitor| (monitor, overlap_area(pos, monitor)))
        .filter(|(_, area)| *area > 0)
        .max_by_key(|(monitor, area)| (*area, monitor.is_primary))
        .map(|(monitor, _)| monitor)
        .or_else(|| monitors.iter().copied().find(|m| m.is_primary))
        .or_else(|| monitors.first().copied())
        .unwrap_or(MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        })
}

/// Computes the default top-right overlay placement on the primary monitor
/// with a 24px inset margin.
pub fn default_overlay_position(primary: MonitorBounds) -> OverlayPosition {
    top_right_with_size(primary, DEFAULT_OVERLAY_WIDTH, DEFAULT_OVERLAY_HEIGHT, None)
}

/// Computes a new overlay rectangle preserving the user's logical media stage
/// area (`target_area_logical`, defaulting to `DEFAULT_OVERLAY_AREA_LOGICAL`)
/// for a given media `aspect_ratio`, while pinning the nearest monitor corner
/// anchor and clamping to `MAX_MONITOR_FRACTION` of the display work area.
pub fn compute_constant_area_overlay_rect(
    current: OverlayPosition,
    monitor: MonitorBounds,
    aspect_ratio: f64,
    scale_factor: f64,
) -> OverlayPosition {
    let scale = if scale_factor.is_finite() && scale_factor > 0.25 {
        scale_factor
    } else {
        1.0
    };

    let raw_area = current
        .target_area_logical
        .filter(|a| a.is_finite())
        .unwrap_or(DEFAULT_OVERLAY_AREA_LOGICAL);
    let area = raw_area.clamp(MIN_OVERLAY_AREA_LOGICAL, MAX_OVERLAY_AREA_LOGICAL);

    let r = if aspect_ratio.is_finite() && aspect_ratio > 0.0 {
        aspect_ratio
    } else {
        16.0 / 9.0
    }
    .clamp(MIN_OVERLAY_ASPECT_RATIO, MAX_OVERLAY_ASPECT_RATIO);

    let mut stage_w = (area * r).sqrt();
    let mut stage_h = (area / r).sqrt();

    if stage_w < MIN_STAGE_WIDTH_LOGICAL {
        stage_w = MIN_STAGE_WIDTH_LOGICAL;
        stage_h = (stage_w / r).max(MIN_STAGE_HEIGHT_LOGICAL);
    }
    if stage_h < MIN_STAGE_HEIGHT_LOGICAL {
        stage_h = MIN_STAGE_HEIGHT_LOGICAL;
        stage_w = (stage_h * r).max(MIN_STAGE_WIDTH_LOGICAL);
    }

    let chrome_phys = (OVERLAY_CHROME_HEIGHT_LOGICAL * scale).round();
    let mut stage_w_phys = stage_w * scale;
    let mut stage_h_phys = stage_h * scale;

    let max_w_phys =
        (f64::from(monitor.width) * MAX_MONITOR_FRACTION).max(f64::from(MIN_OVERLAY_WIDTH));
    let max_stage_h_phys = ((f64::from(monitor.height) * MAX_MONITOR_FRACTION) - chrome_phys)
        .max(f64::from(MIN_OVERLAY_HEIGHT));
    let downscale = (max_w_phys / stage_w_phys)
        .min(max_stage_h_phys / stage_h_phys)
        .min(1.0);
    stage_w_phys *= downscale;
    stage_h_phys *= downscale;

    let new_w = (stage_w_phys.round() as u32)
        .clamp(MIN_OVERLAY_WIDTH, monitor.width.max(MIN_OVERLAY_WIDTH));
    let new_h = ((stage_h_phys + chrome_phys).round() as u32)
        .clamp(MIN_OVERLAY_HEIGHT, monitor.height.max(MIN_OVERLAY_HEIGHT));

    let anchor_right = i64::from(current.x) * 2 + i64::from(current.width)
        >= i64::from(monitor.x) * 2 + i64::from(monitor.width);
    let anchor_bottom = i64::from(current.y) * 2 + i64::from(current.height)
        >= i64::from(monitor.y) * 2 + i64::from(monitor.height);

    let desired_x = if anchor_right {
        i64::from(current.x) + i64::from(current.width) - i64::from(new_w)
    } else {
        i64::from(current.x)
    };
    let desired_y = if anchor_bottom {
        i64::from(current.y) + i64::from(current.height) - i64::from(new_h)
    } else {
        i64::from(current.y)
    };

    let min_x = i64::from(monitor.x);
    let max_x = (i64::from(monitor.x) + i64::from(monitor.width) - i64::from(new_w)).max(min_x);
    let min_y = i64::from(monitor.y);
    let max_y = (i64::from(monitor.y) + i64::from(monitor.height) - i64::from(new_h)).max(min_y);

    let x = desired_x.clamp(min_x, max_x) as i32;
    let y = desired_y.clamp(min_y, max_y) as i32;

    OverlayPosition {
        x,
        y,
        width: new_w,
        height: new_h,
        target_area_logical: Some(area),
    }
}

/// Clamps an optional saved overlay rectangle onto currently attached monitors.
pub fn clamp_overlay_to_monitors(
    saved: Option<OverlayPosition>,
    monitors: &[MonitorBounds],
) -> OverlayPosition {
    let primary = monitors
        .iter()
        .copied()
        .find(|m| m.is_primary)
        .or_else(|| monitors.first().copied());

    let Some(primary) = primary else {
        return match saved {
            Some(pos) => {
                let (width, height) = sanitize_dimensions(pos.width, pos.height);
                OverlayPosition {
                    x: pos.x,
                    y: pos.y,
                    width,
                    height,
                    target_area_logical: pos.target_area_logical,
                }
            }
            None => OverlayPosition {
                x: OVERLAY_MARGIN_PX,
                y: OVERLAY_MARGIN_PX,
                width: DEFAULT_OVERLAY_WIDTH,
                height: DEFAULT_OVERLAY_HEIGHT,
                target_area_logical: None,
            },
        };
    };

    let Some(raw) = saved else {
        return default_overlay_position(primary);
    };

    let (width, height) = sanitize_dimensions(raw.width, raw.height);
    let sanitized = OverlayPosition {
        x: raw.x,
        y: raw.y,
        width,
        height,
        target_area_logical: raw.target_area_logical,
    };

    let best_monitor = monitors
        .iter()
        .copied()
        .map(|monitor| (monitor, overlap_area(sanitized, monitor)))
        .filter(|(_, area)| *area > 0)
        .max_by_key(|(monitor, area)| (*area, monitor.is_primary));

    match best_monitor {
        Some((target, _)) => clamp_into_monitor(sanitized, target),
        None => top_right_with_size(
            primary,
            sanitized.width,
            sanitized.height,
            sanitized.target_area_logical,
        ),
    }
}

/// Filters out invalid OS sentinel window geometries (such as Windows' -32000 minimized coords
/// or zero-sized intermediate frames).
pub fn is_valid_window_geometry(x: i32, y: i32, width: u32, height: u32) -> bool {
    width > 0
        && height > 0
        && !(x <= WINDOWS_MINIMIZED_COORD_THRESHOLD && y <= WINDOWS_MINIMIZED_COORD_THRESHOLD)
}

pub fn read_position_from_path(path: &Path) -> Option<OverlayPosition> {
    let contents = fs::read_to_string(path).ok()?;
    serde_json::from_str::<OverlayPosition>(&contents).ok()
}

pub fn write_position_to_path(path: &Path, pos: OverlayPosition) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let serialized = serde_json::to_string_pretty(&pos)
        .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;

    let tmp_path = path.with_extension("json.tmp");
    if fs::write(&tmp_path, &serialized).is_ok() && fs::rename(&tmp_path, path).is_ok() {
        return Ok(());
    }
    let _ = fs::remove_file(&tmp_path);
    fs::write(path, serialized)
}

pub(crate) fn monitor_to_bounds(monitor: &Monitor, primary: Option<&Monitor>) -> MonitorBounds {
    let work_area = monitor.work_area();
    let (x, y, width, height) = if work_area.size.width > 0 && work_area.size.height > 0 {
        (
            work_area.position.x,
            work_area.position.y,
            work_area.size.width,
            work_area.size.height,
        )
    } else {
        (
            monitor.position().x,
            monitor.position().y,
            monitor.size().width,
            monitor.size().height,
        )
    };

    let is_primary = primary.is_some_and(|p| {
        p.position() == monitor.position() && p.size() == monitor.size()
    });

    MonitorBounds {
        x,
        y,
        width,
        height,
        is_primary,
    }
}

pub(crate) fn collect_monitors_from_webview(window: &WebviewWindow) -> Vec<MonitorBounds> {
    let primary = window.primary_monitor().ok().flatten();
    let available = window.available_monitors().unwrap_or_default();

    if available.is_empty() {
        return primary
            .as_ref()
            .map(|p| vec![monitor_to_bounds(p, Some(p))])
            .unwrap_or_default();
    }

    available
        .iter()
        .map(|monitor| monitor_to_bounds(monitor, primary.as_ref()))
        .collect()
}

/// Returns true when the current Linux desktop session is running under Wayland.
pub fn is_wayland_session() -> bool {
    is_wayland_from_env(
        std::env::var("XDG_SESSION_TYPE").ok().as_deref(),
        std::env::var("WAYLAND_DISPLAY").ok().as_deref(),
    )
}

pub fn is_wayland_from_env(xdg_session_type: Option<&str>, wayland_display: Option<&str>) -> bool {
    if let Some(session) = xdg_session_type {
        if session.eq_ignore_ascii_case("wayland") {
            return true;
        }
    }
    wayland_display.is_some_and(|display| !display.trim().is_empty())
}

/// Merges a window move/resize update safely across X11, Windows, and Wayland.
pub fn merge_overlay_geometry_update(
    previous: Option<OverlayPosition>,
    reported_pos: Option<(i32, i32)>,
    reported_size: (u32, u32),
    wayland: bool,
) -> Option<OverlayPosition> {
    let (width, height) = reported_size;
    if width == 0 || height == 0 {
        return None;
    }

    let (x, y) = match reported_pos {
        Some((rx, ry)) => {
            if !is_valid_window_geometry(rx, ry, width, height) {
                return None;
            }
            if wayland && rx == 0 && ry == 0 {
                previous.map_or((rx, ry), |prev| (prev.x, prev.y))
            } else {
                (rx, ry)
            }
        }
        None => {
            let prev = previous?;
            (prev.x, prev.y)
        }
    };

    Some(OverlayPosition {
        x,
        y,
        width,
        height,
        target_area_logical: previous.and_then(|prev| prev.target_area_logical),
    })
}

/// Disables media autoplay user-gesture blocking in Linux WebKitGTK WebViews
/// (Windows WebView2 is configured via `additionalBrowserArgs`).
pub fn configure_webview_autoplay(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::{SettingsExt, WebViewExt};

        // `with_webview` executes its closure on the GTK main thread.
        let _ = window.with_webview(|webview| {
            let inner = webview.inner();
            if let Some(settings) = inner.settings() {
                settings.set_media_playback_requires_user_gesture(false);
                settings.set_enable_webaudio(true);
            }
        });
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = window;
    }
}

/// Configures platform-specific window hints so mapping/showing the overlay
/// never steals keyboard focus from games, voice chats, or editors.
/// Safe to call from both main and background/async threads.
pub(crate) fn configure_overlay_no_focus_steal(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::GtkWindowExt;

        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(gtk_win) = win.gtk_window() {
                gtk_win.set_focus_on_map(false);
            }
        });
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = window;
    }
}

/// Applies overlay size and position best-effort so Wayland compositors (which
/// may reject or ignore `set_position`) never block displaying the overlay.
pub(crate) fn apply_position_best_effort(window: &WebviewWindow, pos: OverlayPosition) {
    if let Err(err) = window.set_size(Size::Physical(PhysicalSize::new(pos.width, pos.height))) {
        eprintln!("[overlay] Ignoring non-fatal set_size failure: {err}");
    }
    if let Err(err) = window.set_position(Position::Physical(PhysicalPosition::new(pos.x, pos.y))) {
        eprintln!("[overlay] Ignoring non-fatal set_position failure (expected on Wayland): {err}");
    }
}

/// Shows the overlay window without activating/stealing focus from the currently
/// active desktop application, keeping it always-on-top and user-draggable.
/// Safe to call from both main and background/async threads.
pub(crate) fn show_overlay_without_focus(window: &WebviewWindow) -> Result<(), String> {
    configure_overlay_no_focus_steal(window);

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
        };

        let win = window.clone();
        window
            .run_on_main_thread(move || {
                if let Ok(raw_hwnd) = win.hwnd() {
                    let hwnd = raw_hwnd.0 as HWND;
                    // SAFETY: `hwnd` is a valid top-level window handle owned by this Tauri window,
                    // executed on the owning Win32 UI thread via `run_on_main_thread`.
                    unsafe {
                        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                        SetWindowPos(
                            hwnd,
                            HWND_TOPMOST,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        );
                    }
                } else {
                    let _ = win.show();
                }
            })
            .map_err(|err| format!("Failed to schedule overlay show on main thread: {err}"))?;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        window
            .show()
            .map_err(|err| format!("Failed to show overlay window: {err}"))
    }
}

/// Hides a window cleanly across platforms, forcing Win32 `SW_HIDE` on the UI thread on Windows.
pub(crate) fn hide_window_platform(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

        let win = window.clone();
        window
            .run_on_main_thread(move || {
                if let Ok(raw_hwnd) = win.hwnd() {
                    let hwnd = raw_hwnd.0 as HWND;
                    // SAFETY: `hwnd` is a valid top-level window handle owned by this Tauri window,
                    // executed on the owning Win32 UI thread via `run_on_main_thread`.
                    unsafe {
                        ShowWindow(hwnd, SW_HIDE);
                    }
                }
                let _ = win.hide();
            })
            .map_err(|err| format!("Failed to schedule overlay hide on main thread: {err}"))?;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        window
            .hide()
            .map_err(|err| format!("Failed to hide overlay window: {err}"))
    }
}

/// Checks real native window visibility across platforms.
pub(crate) fn is_window_visible_platform(window: &Window) -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::IsWindowVisible;

        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = raw_hwnd.0 as HWND;
            // SAFETY: `hwnd` is a valid top-level window handle owned by this Tauri window.
            return unsafe { IsWindowVisible(hwnd) != 0 };
        }
    }

    window.is_visible().unwrap_or(false)
}

fn read_live_rect_or_fallback(
    app: &AppHandle,
    label: &str,
    fallback: OverlayPosition,
) -> OverlayPosition {
    let Some(win) = app.get_webview_window(label) else {
        return fallback;
    };
    let Ok(size) = win.outer_size() else {
        return fallback;
    };
    let reported_pos = win.outer_position().ok().map(|p| (p.x, p.y));
    merge_overlay_geometry_update(
        Some(fallback),
        reported_pos,
        (size.width, size.height),
        is_wayland_session(),
    )
    .unwrap_or(fallback)
}

fn create_extra_overlay_window(
    app: &AppHandle,
    label: &str,
    rect: OverlayPosition,
) -> Result<WebviewWindow, String> {
    let mut builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?window=overlay".into()),
    )
    .title("Media Share Overlay")
    .inner_size(
        f64::from(DEFAULT_OVERLAY_WIDTH),
        f64::from(DEFAULT_OVERLAY_HEIGHT),
    )
    .min_inner_size(f64::from(MIN_OVERLAY_WIDTH), f64::from(MIN_OVERLAY_HEIGHT))
    .resizable(true)
    .visible(false)
    .focused(false)
    .always_on_top(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .closable(false)
    .skip_taskbar(true)
    .disable_drag_drop_handler();

    #[cfg(target_os = "windows")]
    {
        builder = builder.additional_browser_args("--autoplay-policy=no-user-gesture-required");
    }

    let window = builder
        .build()
        .map_err(|err| format!("Failed to create extra overlay window '{label}': {err}"))?;

    configure_webview_autoplay(&window);
    configure_overlay_no_focus_steal(&window);
    let _ = window.set_always_on_top(true);
    let _ = window.set_skip_taskbar(true);
    let ui_scale = crate::ui_scale::current_scale(app);
    let _ = window.set_zoom(ui_scale);
    apply_position_best_effort(&window, rect);

    Ok(window)
}

/// Creates `OverlayState` early (before windows are created).
pub fn create_initial_overlay_state() -> Option<OverlayState> {
    let config_dir = crate::quick_send::resolve_app_config_dir()?;
    let position_path = config_dir.join(OVERLAY_POSITION_FILE);
    let initial = read_position_from_path(&position_path);
    Some(OverlayState::new(position_path, initial))
}

/// Initializes managed overlay state, loads persisted coordinates, configures
/// WebView autoplay policies, and applies non-focus-stealing overlay hints.
pub fn init_overlay(app: &AppHandle) -> tauri::Result<()> {
    let initial = if let Some(state) = app.try_state::<OverlayState>() {
        state.cached_position()
    } else {
        let config_dir = app.path().app_config_dir()?;
        let position_path = config_dir.join(OVERLAY_POSITION_FILE);
        let initial = read_position_from_path(&position_path);
        app.manage(OverlayState::new(position_path, initial));
        initial
    };

    if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        configure_webview_autoplay(&main_window);
    }

    if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        configure_webview_autoplay(&overlay_window);
        configure_overlay_no_focus_steal(&overlay_window);
        let _ = overlay_window.set_always_on_top(true);
        let _ = overlay_window.set_skip_taskbar(true);
        let monitors = collect_monitors_from_webview(&overlay_window);
        let mut clamped = clamp_overlay_to_monitors(initial, &monitors);
        if initial.is_none() {
            let ui_scale = crate::ui_scale::current_scale(app);
            clamped = crate::ui_scale::rescale_overlay_for_ui_scale(
                clamped,
                1.0,
                ui_scale,
                &monitors,
            );
        }
        apply_position_best_effort(&overlay_window, clamped);
        if let Some(state) = app.try_state::<OverlayState>() {
            state.set_cached(clamped);
        }
    }

    Ok(())
}

/// Applies the given WebView zoom to the primary overlay and all pooled extra overlays.
pub(crate) fn apply_zoom_to_all_overlays(app: &AppHandle, scale: f64) -> Result<(), String> {
    let labels = app
        .try_state::<OverlayState>()
        .map(|s| s.all_known_overlay_labels())
        .unwrap_or_else(|| vec![OVERLAY_WINDOW_LABEL.to_string()]);

    for label in labels {
        if let Some(window) = app.get_webview_window(&label) {
            window
                .set_zoom(scale)
                .map_err(|err| format!("Failed to apply UI scale to '{label}' window: {err}"))?;
        }
    }
    Ok(())
}

/// Rescales the persisted primary media overlay rectangle when the global UI scale
/// changes. Called by the UI scale module after updating the scale state.
pub(crate) fn apply_ui_scale_transition(app: &AppHandle, old_scale: f64, new_scale: f64) {
    let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) else {
        return;
    };
    let Some(state) = app.try_state::<OverlayState>() else {
        return;
    };
    let monitors = collect_monitors_from_webview(&overlay_window);
    let current = clamp_overlay_to_monitors(state.cached_position(), &monitors);
    let next = crate::ui_scale::rescale_overlay_for_ui_scale(
        current,
        old_scale,
        new_scale,
        &monitors,
    );
    apply_position_best_effort(&overlay_window, next);
    state.set_cached(next);
    let _ = state.persist_now(next);

    if let Ok(mut slots) = state.active_slots.lock() {
        if let Some(primary_slot) = slots.get_mut(OVERLAY_WINDOW_LABEL) {
            primary_slot.rect = next;
        }
    };
}

/// Handles `WindowEvent::Moved` and `WindowEvent::Resized` for overlay windows.
///
/// - For the primary `"overlay"` window: persists geometry to disk (debounced) just as before.
/// - For additional `"overlay_*"` windows: updates ONLY that window's live in-memory rect so
///   subsequent collision checks respect user drags, without ever overwriting the default position.
pub fn handle_overlay_window_moved_or_resized(window: &Window) {
    if !is_window_visible_platform(window) {
        return;
    }

    let Ok(size) = window.outer_size() else {
        return;
    };
    let reported_pos = window.outer_position().ok().map(|p| (p.x, p.y));

    let Some(state) = window.app_handle().try_state::<OverlayState>() else {
        return;
    };

    let label = window.label();
    if label != OVERLAY_WINDOW_LABEL {
        if let Ok(mut slots) = state.active_slots.lock() {
            if let Some(slot) = slots.get_mut(label) {
                if let Some(updated) = merge_overlay_geometry_update(
                    Some(slot.rect),
                    reported_pos,
                    (size.width, size.height),
                    is_wayland_session(),
                ) {
                    slot.rect = updated;
                }
            }
        }
        return;
    }

    let previous = state.cached_position();

    let Some(mut next) = merge_overlay_geometry_update(
        previous,
        reported_pos,
        (size.width, size.height),
        is_wayland_session(),
    ) else {
        return;
    };

    let size_changed = previous.map_or(true, |prev| {
        prev.width != next.width || prev.height != next.height
    });

    if size_changed {
        let is_recent_programmatic = {
            let mut guard = state
                .last_programmatic_resize
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if let Some((pw, ph, at)) = *guard {
                if at.elapsed() <= Duration::from_millis(PROGRAMMATIC_RESIZE_GRACE_MS)
                    && pw.abs_diff(next.width) <= PROGRAMMATIC_RESIZE_TOLERANCE_PX
                    && ph.abs_diff(next.height) <= PROGRAMMATIC_RESIZE_TOLERANCE_PX
                {
                    true
                } else {
                    if at.elapsed() > Duration::from_millis(PROGRAMMATIC_RESIZE_GRACE_MS) {
                        *guard = None;
                    }
                    false
                }
            } else {
                false
            }
        };

        if is_recent_programmatic {
            next.target_area_logical = previous.and_then(|p| p.target_area_logical);
        } else {
            let raw_scale = window.scale_factor().unwrap_or(1.0)
                * crate::ui_scale::current_scale(&window.app_handle());
            let scale = if raw_scale.is_finite() && raw_scale > 0.25 {
                raw_scale
            } else {
                1.0
            };
            let chrome_phys = (OVERLAY_CHROME_HEIGHT_LOGICAL * scale).round();
            let stage_w_logical = f64::from(next.width) / scale;
            let stage_h_logical = (f64::from(next.height) - chrome_phys)
                .max(MIN_STAGE_HEIGHT_LOGICAL * scale)
                / scale;
            let new_area = (stage_w_logical * stage_h_logical)
                .clamp(MIN_OVERLAY_AREA_LOGICAL, MAX_OVERLAY_AREA_LOGICAL);
            next.target_area_logical = Some(new_area);
        }
    } else {
        next.target_area_logical = previous.and_then(|p| p.target_area_logical);
    }

    if let Ok(mut slots) = state.active_slots.lock() {
        if let Some(primary_slot) = slots.get_mut(OVERLAY_WINDOW_LABEL) {
            primary_slot.rect = next;
        }
    }

    if previous == Some(next) {
        return;
    }

    state.set_cached(next);
    state.schedule_persist(next);
}

/// Returns the persisted primary overlay position (clamped to currently attached monitors).
pub fn get_overlay_position(app: &AppHandle) -> Option<OverlayPosition> {
    let state = app.try_state::<OverlayState>()?;
    let saved = state.cached_position()?;

    if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let monitors = collect_monitors_from_webview(&overlay_window);
        if !monitors.is_empty() {
            return Some(clamp_overlay_to_monitors(Some(saved), &monitors));
        }
    }

    Some(saved)
}

/// Clamps, applies, and persists an explicit primary overlay position.
pub fn save_overlay_position(
    app: &AppHandle,
    pos: OverlayPosition,
) -> Result<OverlayPosition, String> {
    let Some(state) = app.try_state::<OverlayState>() else {
        return Err("Overlay state is not initialized yet".to_string());
    };
    let mut clamped = if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let monitors = collect_monitors_from_webview(&overlay_window);
        let clamped = clamp_overlay_to_monitors(Some(pos), &monitors);
        apply_position_best_effort(&overlay_window, clamped);
        clamped
    } else {
        clamp_overlay_to_monitors(Some(pos), &[])
    };

    if clamped.target_area_logical.is_none() {
        if let Some(prev) = state.cached_position() {
            if prev.width == clamped.width && prev.height == clamped.height {
                clamped.target_area_logical = prev.target_area_logical;
            }
        }
    }

    if let Ok(mut slots) = state.active_slots.lock() {
        if let Some(primary_slot) = slots.get_mut(OVERLAY_WINDOW_LABEL) {
            primary_slot.rect = clamped;
        }
    }

    state
        .persist_now(clamped)
        .map_err(|err| format!("Failed to persist overlay position: {err}"))?;

    Ok(clamped)
}

/// Resizes the calling overlay window to match the given media aspect ratio.
///
/// - For `"overlay"`: behaves identically to before and updates the persisted default position.
/// - For `"overlay_*"`: resizes only that window, keeps it non-colliding on the same monitor,
///   and NEVER overwrites the persisted primary position.
pub fn resize_overlay_for_aspect(
    app: &AppHandle,
    calling_window: &WebviewWindow,
    media_width: u32,
    media_height: u32,
) -> Result<(), String> {
    if media_width == 0 || media_height == 0 {
        return Err("Media dimensions must be greater than zero".to_string());
    }

    let Some(state) = app.try_state::<OverlayState>() else {
        return Err("Overlay state is not initialized yet".to_string());
    };

    let target_window = if is_overlay_window_label(calling_window.label()) {
        calling_window.clone()
    } else {
        app.get_webview_window(OVERLAY_WINDOW_LABEL)
            .ok_or_else(|| "Overlay window is not available".to_string())?
    };

    let label = target_window.label().to_string();
    let is_primary = label == OVERLAY_WINDOW_LABEL;
    let monitors = collect_monitors_from_webview(&target_window);
    let scale_factor = target_window.scale_factor().unwrap_or(1.0)
        * crate::ui_scale::current_scale(app);
    let aspect_ratio = f64::from(media_width) / f64::from(media_height);

    if is_primary {
        let current = if let Some(cached) = state.cached_position() {
            clamp_overlay_to_monitors(Some(cached), &monitors)
        } else if let (Ok(pos), Ok(size)) =
            (target_window.outer_position(), target_window.outer_size())
        {
            if is_valid_window_geometry(pos.x, pos.y, size.width, size.height) {
                clamp_overlay_to_monitors(
                    Some(OverlayPosition {
                        x: pos.x,
                        y: pos.y,
                        width: size.width,
                        height: size.height,
                        target_area_logical: None,
                    }),
                    &monitors,
                )
            } else {
                clamp_overlay_to_monitors(None, &monitors)
            }
        } else {
            clamp_overlay_to_monitors(None, &monitors)
        };

        let monitor = pick_monitor_for_rect(current, &monitors);
        let next = compute_constant_area_overlay_rect(current, monitor, aspect_ratio, scale_factor);

        if let Ok(mut guard) = state.last_programmatic_resize.lock() {
            *guard = Some((next.width, next.height, Instant::now()));
        }

        if let Ok(mut slots) = state.active_slots.lock() {
            if let Some(slot) = slots.get_mut(OVERLAY_WINDOW_LABEL) {
                slot.rect = next;
            }
        }

        apply_position_best_effort(&target_window, next);
        state.set_cached(next);
        state.schedule_persist(next);
        return Ok(());
    }

    let (current_rect, other_rects) = {
        let slots = state
            .active_slots
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let current = slots
            .get(&label)
            .map(|s| s.rect)
            .unwrap_or_else(|| clamp_overlay_to_monitors(state.cached_position(), &monitors));
        let others: Vec<(String, OverlayPosition)> = slots
            .iter()
            .filter(|(k, _)| k.as_str() != label.as_str())
            .map(|(k, s)| (k.clone(), s.rect))
            .collect();
        (current, others)
    };

    let live_current = read_live_rect_or_fallback(app, &label, current_rect);
    let live_others: Vec<OverlayPosition> = other_rects
        .into_iter()
        .map(|(other_label, fallback)| read_live_rect_or_fallback(app, &other_label, fallback))
        .collect();

    let monitor = pick_monitor_for_rect(live_current, &monitors);
    let mut next =
        compute_constant_area_overlay_rect(live_current, monitor, aspect_ratio, scale_factor);

    if collides_with_any(
        i64::from(next.x),
        i64::from(next.y),
        i64::from(next.width),
        i64::from(next.height),
        &live_others,
        0,
    ) {
        next = find_non_colliding_position(
            monitor,
            live_current,
            &live_others,
            next.width,
            next.height,
            next.target_area_logical,
        );
    }

    if let Ok(mut slots) = state.active_slots.lock() {
        if let Some(slot) = slots.get_mut(&label) {
            slot.rect = next;
        }
    }

    apply_position_best_effort(&target_window, next);
    Ok(())
}

/// Returns the current/pending playback and audio state for the calling overlay
/// window (`"overlay"` or `"overlay_*"`). Called by `OverlayWindow.tsx` right after
/// subscribing to events so freshly spawned windows never miss `prepare`/`start`/`set_audio`.
pub fn get_overlay_window_state(
    app: &AppHandle,
    calling_window: &WebviewWindow,
) -> OverlayWindowInitState {
    let label = calling_window.label().to_string();
    let is_primary = label == OVERLAY_WINDOW_LABEL;

    let Some(state) = app.try_state::<OverlayState>() else {
        return OverlayWindowInitState {
            window_label: label,
            is_primary,
            prepare_payload: None,
            start_payload: None,
            clock_offset_ms: None,
            volume: None,
            muted: None,
        };
    };

    let (prepare_payload, start_payload, clock_offset_ms) = {
        let slots = state
            .active_slots
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(slot) = slots.get(&label) {
            (
                slot.pending_prepare.clone(),
                slot.pending_start.as_ref().map(|(p, _)| p.clone()),
                slot.pending_start.as_ref().map(|(_, offset)| *offset),
            )
        } else {
            (None, None, None)
        }
    };

    let (volume, muted) = state
        .last_audio
        .lock()
        .ok()
        .and_then(|g| *g)
        .map_or((None, None), |(v, m)| (Some(v), Some(m)));

    OverlayWindowInitState {
        window_label: label,
        is_primary,
        prepare_payload,
        start_payload,
        clock_offset_ms,
        volume,
        muted,
    }
}

/// Displays an overlay immediately alongside any other active overlays.
///
/// MUST be invoked from an `async` / background thread (see `commands::show_overlay`)
/// because creating a new `WebviewWindow` on Windows deadlocks if executed on the UI thread.
pub fn show_overlay(app: &AppHandle, payload: serde_json::Value) -> Result<(), String> {
    let primary_window = app
        .get_webview_window(OVERLAY_WINDOW_LABEL)
        .ok_or_else(|| "Overlay window is not available".to_string())?;

    let Some(state) = app.try_state::<OverlayState>() else {
        return Err("Overlay state is not initialized yet".to_string());
    };

    let entry_id = payload
        .get("queueEntryId")
        .and_then(|v| v.as_str())
        .map(ToString::to_string)
        .unwrap_or_else(|| "default".to_string());

    let monitors = collect_monitors_from_webview(&primary_window);
    let saved = state.cached_position();
    let clamped_primary = clamp_overlay_to_monitors(saved, &monitors);

    enum TargetSelection {
        ReuseExisting {
            label: String,
            rect: OverlayPosition,
        },
        UsePrimary,
        UseExtra {
            label: String,
            needs_create: bool,
            existing_slots: Vec<(String, OverlayPosition)>,
        },
    }

    // Reserve the slot atomically under the lock so concurrent invocations can never
    // grab the same extra window label while `create_extra_overlay_window` is running.
    let selection = {
        let mut slots = state
            .active_slots
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        if let Some(existing) = slots.values_mut().find(|s| s.queue_entry_id == entry_id) {
            existing.pending_prepare = Some(payload.clone());
            TargetSelection::ReuseExisting {
                label: existing.window_label.clone(),
                rect: existing.rect,
            }
        } else if !slots.contains_key(OVERLAY_WINDOW_LABEL) {
            slots.insert(
                OVERLAY_WINDOW_LABEL.to_string(),
                ActiveOverlaySlot {
                    window_label: OVERLAY_WINDOW_LABEL.to_string(),
                    is_primary: true,
                    queue_entry_id: entry_id.clone(),
                    rect: clamped_primary,
                    pending_prepare: Some(payload.clone()),
                    pending_start: None,
                },
            );
            TargetSelection::UsePrimary
        } else {
            let mut pool = state
                .extra_pool_labels
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let free_label = pool
                .iter()
                .find(|lbl| !slots.contains_key(lbl.as_str()))
                .cloned();
            let (label, needs_create) = match free_label {
                Some(lbl) => (lbl, false),
                None => {
                    let next_idx = pool.len() + 1;
                    let lbl = format!("{OVERLAY_EXTRA_LABEL_PREFIX}{next_idx}");
                    pool.push(lbl.clone());
                    (lbl, true)
                }
            };
            let existing_slots: Vec<(String, OverlayPosition)> = slots
                .iter()
                .map(|(k, s)| (k.clone(), s.rect))
                .collect();
            // Insert placeholder reservation right away; rect is updated once placement is computed.
            slots.insert(
                label.clone(),
                ActiveOverlaySlot {
                    window_label: label.clone(),
                    is_primary: false,
                    queue_entry_id: entry_id.clone(),
                    rect: clamped_primary,
                    pending_prepare: Some(payload.clone()),
                    pending_start: None,
                },
            );
            TargetSelection::UseExtra {
                label,
                needs_create,
                existing_slots,
            }
        }
    };

    let (target_label, target_window, final_rect) = match selection {
        TargetSelection::ReuseExisting { label, rect } => {
            let win = app
                .get_webview_window(&label)
                .ok_or_else(|| format!("Overlay window '{label}' is not available"))?;
            (label, win, rect)
        }
        TargetSelection::UsePrimary => {
            if saved != Some(clamped_primary) {
                state.set_cached(clamped_primary);
                state.schedule_persist(clamped_primary);
            }
            (
                OVERLAY_WINDOW_LABEL.to_string(),
                primary_window.clone(),
                clamped_primary,
            )
        }
        TargetSelection::UseExtra {
            label,
            needs_create,
            existing_slots,
        } => {
            let live_primary =
                read_live_rect_or_fallback(app, OVERLAY_WINDOW_LABEL, clamped_primary);
            let target_monitor = pick_monitor_for_rect(live_primary, &monitors);
            let occupied_rects: Vec<OverlayPosition> = existing_slots
                .into_iter()
                .map(|(slot_label, fallback)| read_live_rect_or_fallback(app, &slot_label, fallback))
                .collect();

            let placed = find_non_colliding_position(
                target_monitor,
                live_primary,
                &occupied_rects,
                live_primary.width,
                live_primary.height,
                live_primary.target_area_logical,
            );

            if let Ok(mut slots) = state.active_slots.lock() {
                if let Some(slot) = slots.get_mut(&label) {
                    slot.rect = placed;
                }
            }

            let win_result = if needs_create || app.get_webview_window(&label).is_none() {
                create_extra_overlay_window(app, &label, placed)
            } else {
                app.get_webview_window(&label)
                    .ok_or_else(|| format!("Extra overlay window '{label}' is not available"))
            };

            match win_result {
                Ok(win) => (label, win, placed),
                Err(err) => {
                    if let Ok(mut slots) = state.active_slots.lock() {
                        slots.remove(&label);
                    }
                    return Err(err);
                }
            }
        }
    };

    // Best-effort placement: never abort showing the overlay if Wayland rejects set_position.
    apply_position_best_effort(&target_window, final_rect);
    let _ = target_window.set_always_on_top(true);
    let _ = target_window.set_skip_taskbar(true);

    show_overlay_without_focus(&target_window)?;

    if let Some((volume, muted)) = state.last_audio.lock().ok().and_then(|g| *g) {
        let _ = app.emit_to(
            &target_label,
            OVERLAY_COMMAND_EVENT,
            &OverlayCommandEvent::SetAudio { volume, muted },
        );
    }

    let prepare_event = OverlayCommandEvent::Prepare { payload };
    app.emit_to(&target_label, OVERLAY_COMMAND_EVENT, &prepare_event)
        .map_err(|err| format!("Failed to emit overlay prepare command: {err}"))?;

    Ok(())
}

/// Stops and hides either the specific overlay window playing `expected_entry_id`,
/// or ALL active overlay windows when `expected_entry_id` is `None`.
pub fn hide_overlay(app: &AppHandle, expected_entry_id: Option<String>) -> Result<(), String> {
    let Some(state) = app.try_state::<OverlayState>() else {
        return Ok(());
    };

    let labels_to_hide: Vec<String> = match expected_entry_id {
        Some(expected) => {
            let mut slots = state
                .active_slots
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let matched: Vec<String> = slots
                .iter()
                .filter(|(_, s)| s.queue_entry_id == expected)
                .map(|(k, _)| k.clone())
                .collect();
            for label in &matched {
                slots.remove(label);
            }
            matched
        }
        None => {
            {
                let mut slots = state
                    .active_slots
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                slots.clear();
            }
            state.all_known_overlay_labels()
        }
    };

    for label in labels_to_hide {
        let _ = app.emit_to(&label, OVERLAY_COMMAND_EVENT, &OverlayCommandEvent::Stop);
        if let Some(win) = app.get_webview_window(&label) {
            let _ = hide_window_platform(&win);
        }
    }

    Ok(())
}

/// Routes an `OverlayCommandEvent` to the matching overlay window(s).
pub fn send_overlay_command(
    app: &AppHandle,
    command: OverlayCommandEvent,
) -> Result<(), String> {
    let Some(state) = app.try_state::<OverlayState>() else {
        return app
            .emit_to(OVERLAY_WINDOW_LABEL, OVERLAY_COMMAND_EVENT, &command)
            .map_err(|err| format!("Failed to emit overlay command: {err}"));
    };

    match &command {
        OverlayCommandEvent::SetAudio { volume, muted } => {
            if let Ok(mut guard) = state.last_audio.lock() {
                *guard = Some((*volume, *muted));
            }
            for label in state.all_known_overlay_labels() {
                let _ = app.emit_to(&label, OVERLAY_COMMAND_EVENT, &command);
            }
            Ok(())
        }
        OverlayCommandEvent::Start {
            payload,
            clock_offset_ms,
        } => {
            let entry_id = payload.get("queueEntryId").and_then(|v| v.as_str());
            let target_label = {
                let mut slots = state
                    .active_slots
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if let Some(id) = entry_id {
                    if let Some(slot) = slots.values_mut().find(|s| s.queue_entry_id == id) {
                        slot.pending_start = Some((payload.clone(), *clock_offset_ms));
                        Some(slot.window_label.clone())
                    } else {
                        None
                    }
                } else {
                    slots.get_mut(OVERLAY_WINDOW_LABEL).map(|slot| {
                        slot.pending_start = Some((payload.clone(), *clock_offset_ms));
                        slot.window_label.clone()
                    })
                }
            }
            .unwrap_or_else(|| OVERLAY_WINDOW_LABEL.to_string());

            app.emit_to(&target_label, OVERLAY_COMMAND_EVENT, &command)
                .map_err(|err| format!("Failed to emit overlay start command: {err}"))
        }
        OverlayCommandEvent::Prepare { payload } => {
            let entry_id = payload.get("queueEntryId").and_then(|v| v.as_str());
            let target_label = {
                let mut slots = state
                    .active_slots
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if let Some(id) = entry_id {
                    if let Some(slot) = slots.values_mut().find(|s| s.queue_entry_id == id) {
                        slot.pending_prepare = Some(payload.clone());
                        Some(slot.window_label.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            .unwrap_or_else(|| OVERLAY_WINDOW_LABEL.to_string());

            app.emit_to(&target_label, OVERLAY_COMMAND_EVENT, &command)
                .map_err(|err| format!("Failed to emit overlay prepare command: {err}"))
        }
        OverlayCommandEvent::Stop => {
            for label in state.all_known_overlay_labels() {
                let _ = app.emit_to(&label, OVERLAY_COMMAND_EVENT, &command);
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn primary_1080p() -> MonitorBounds {
        MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        }
    }

    fn is_inside_monitor(rect: OverlayPosition, monitor: MonitorBounds) -> bool {
        let rx = i64::from(rect.x);
        let ry = i64::from(rect.y);
        let mx = i64::from(monitor.x);
        let my = i64::from(monitor.y);
        rx >= mx
            && ry >= my
            && rx + i64::from(rect.width) <= mx + i64::from(monitor.width)
            && ry + i64::from(rect.height) <= my + i64::from(monitor.height)
    }

    #[test]
    fn recognizes_primary_and_extra_overlay_labels() {
        assert!(is_overlay_window_label("overlay"));
        assert!(!is_extra_overlay_window_label("overlay"));
        assert!(is_overlay_window_label("overlay_1"));
        assert!(is_extra_overlay_window_label("overlay_1"));
        assert!(is_overlay_window_label("overlay_42"));
        assert!(!is_overlay_window_label("main"));
        assert!(!is_overlay_window_label("chat_overlay"));
        assert!(!is_overlay_window_label("overlay_"));
        assert!(!is_overlay_window_label("overlay_abc"));
    }

    #[test]
    fn default_position_places_overlay_in_top_right_with_margin() {
        let pos = default_overlay_position(primary_1080p());
        assert_eq!(
            pos,
            OverlayPosition {
                x: 1920 - DEFAULT_OVERLAY_WIDTH as i32 - OVERLAY_MARGIN_PX,
                y: OVERLAY_MARGIN_PX,
                width: DEFAULT_OVERLAY_WIDTH,
                height: DEFAULT_OVERLAY_HEIGHT,
                target_area_logical: None,
            }
        );
    }

    #[test]
    fn additional_windows_do_not_collide_with_each_other_or_screen_bounds() {
        let monitor = primary_1080p();
        let first = default_overlay_position(monitor);
        let mut placed = vec![first];

        for _ in 0..8 {
            let next = find_non_colliding_position(
                monitor,
                first,
                &placed,
                DEFAULT_OVERLAY_WIDTH,
                DEFAULT_OVERLAY_HEIGHT,
                None,
            );
            assert!(
                is_inside_monitor(next, monitor),
                "Placed window {:?} out of monitor bounds {:?}",
                next,
                monitor
            );
            assert!(
                !collides_with_any(
                    i64::from(next.x),
                    i64::from(next.y),
                    i64::from(next.width),
                    i64::from(next.height),
                    &placed,
                    0
                ),
                "Placed window {:?} collided with {:?}",
                next,
                placed
            );
            placed.push(next);
        }
    }

    #[test]
    fn additional_windows_stay_on_same_secondary_monitor_with_negative_coords() {
        let left_monitor = MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: false,
        };
        let first = OverlayPosition {
            x: -1920 + 1920 - 420 - 24,
            y: 24,
            width: 420,
            height: 260,
            target_area_logical: None,
        };
        let second = find_non_colliding_position(
            left_monitor,
            first,
            &[first],
            420,
            260,
            None,
        );
        assert!(is_inside_monitor(second, left_monitor));
        assert!(!collides_with_any(
            i64::from(second.x),
            i64::from(second.y),
            i64::from(second.width),
            i64::from(second.height),
            &[first],
            0
        ));
    }

    #[test]
    fn full_monitor_fallback_stays_within_bounds() {
        let small = MonitorBounds {
            x: 0,
            y: 0,
            width: 500,
            height: 300,
            is_primary: true,
        };
        let first = default_overlay_position(small);
        let second = find_non_colliding_position(small, first, &[first], 420, 260, None);
        assert!(is_inside_monitor(second, small));
    }
}
