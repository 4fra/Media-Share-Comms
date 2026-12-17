//! Overlay window lifecycle, screen-bounds clamping, position persistence,
//! and non-closable enforcement.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Position, Size,
    WebviewWindow, Window,
};

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const OVERLAY_WINDOW_LABEL: &str = "overlay";
pub const OVERLAY_COMMAND_EVENT: &str = "overlay:command";
pub const OVERLAY_POSITION_FILE: &str = "overlay_position.json";

pub const DEFAULT_OVERLAY_WIDTH: u32 = 420;
pub const DEFAULT_OVERLAY_HEIGHT: u32 = 260;
pub const MIN_OVERLAY_WIDTH: u32 = 240;
pub const MIN_OVERLAY_HEIGHT: u32 = 160;
pub const OVERLAY_MARGIN_PX: i32 = 24;

const PERSIST_DEBOUNCE_MS: u64 = 250;
const WINDOWS_MINIMIZED_COORD_THRESHOLD: i32 = -30_000;

/// Persistent overlay window rectangle in physical screen coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverlayPosition {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Physical bounds of an attached display used for pure screen-clamping math.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

/// Commands emitted from the main window or Rust shell to the overlay webview.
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

/// Managed Tauri state for cached overlay position and debounced disk persistence.
pub struct OverlayState {
    position_path: PathBuf,
    cached: Mutex<Option<OverlayPosition>>,
    debounce_tx: Mutex<mpsc::Sender<OverlayPosition>>,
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

fn top_right_with_size(monitor: MonitorBounds, width: u32, height: u32) -> OverlayPosition {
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
    }
}

/// Computes the default top-right overlay placement on the primary monitor
/// with a 24px inset margin.
pub fn default_overlay_position(primary: MonitorBounds) -> OverlayPosition {
    top_right_with_size(primary, DEFAULT_OVERLAY_WIDTH, DEFAULT_OVERLAY_HEIGHT)
}

/// Clamps an optional saved overlay rectangle onto currently attached monitors.
///
/// - When `saved` is `None`, places the overlay in the top-right corner of the primary monitor.
/// - When `saved` overlaps at least one attached monitor, clamps its size and coordinates
///   cleanly within the monitor with the largest overlap area.
/// - When `saved` falls completely outside all attached monitors (for example, an unplugged
///   secondary display or off-screen negative coordinates), resets placement to the top-right
///   corner of the primary monitor while preserving the clamped user dimensions.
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
                }
            }
            None => OverlayPosition {
                x: OVERLAY_MARGIN_PX,
                y: OVERLAY_MARGIN_PX,
                width: DEFAULT_OVERLAY_WIDTH,
                height: DEFAULT_OVERLAY_HEIGHT,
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
    };

    let best_monitor = monitors
        .iter()
        .copied()
        .map(|monitor| (monitor, overlap_area(sanitized, monitor)))
        .filter(|(_, area)| *area > 0)
        .max_by_key(|(monitor, area)| (*area, monitor.is_primary));

    match best_monitor {
        Some((target, _)) => clamp_into_monitor(sanitized, target),
        None => top_right_with_size(primary, sanitized.width, sanitized.height),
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

fn monitor_to_bounds(monitor: &Monitor, primary: Option<&Monitor>) -> MonitorBounds {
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

fn collect_monitors_from_webview(window: &WebviewWindow) -> Vec<MonitorBounds> {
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
///
/// On Wayland compositors (such as KDE Plasma Wayland), `outer_position()` may
/// return `Err` or synthetic `(0, 0)` coordinates even when `outer_size()` is
/// accurate. In that case we still persist the resized dimensions while keeping
/// the previously known `(x, y)` coordinates instead of failing or clobbering them.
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
    })
}

/// Disables media autoplay user-gesture blocking in Linux WebKitGTK WebViews
/// (Windows WebView2 is configured via `additionalBrowserArgs` in `tauri.conf.json`).
pub fn configure_webview_autoplay(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::{SettingsExt, WebViewExt};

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
/// never steals keyboard focus from games, voice chats, or editors, while
/// still allowing the user to grab, drag, resize, or click the overlay at will.
fn configure_overlay_no_focus_steal(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::GtkWindowExt;

        if let Ok(gtk_win) = window.gtk_window() {
            // Do not steal focus when the overlay maps onto the screen (KDE Wayland / X11),
            // while keeping `accept_focus = true` so dragging, resizing, and fallback click
            // buttons remain interactive when the user explicitly interacts with it.
            gtk_win.set_focus_on_map(false);
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = window;
    }
}

/// Applies overlay size and position best-effort so Wayland compositors (which
/// may reject or ignore `set_position`) never block displaying the overlay.
fn apply_position_best_effort(window: &WebviewWindow, pos: OverlayPosition) {
    if let Err(err) = window.set_size(Size::Physical(PhysicalSize::new(pos.width, pos.height))) {
        eprintln!("[overlay] Ignoring non-fatal set_size failure: {err}");
    }
    if let Err(err) = window.set_position(Position::Physical(PhysicalPosition::new(pos.x, pos.y))) {
        eprintln!("[overlay] Ignoring non-fatal set_position failure (expected on Wayland): {err}");
    }
}

/// Shows the overlay window without activating/stealing focus from the currently
/// active desktop application, keeping it always-on-top and user-draggable.
fn show_overlay_without_focus(window: &WebviewWindow) -> Result<(), String> {
    configure_overlay_no_focus_steal(window);

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
        };

        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = raw_hwnd.0 as HWND;
            // SAFETY: `hwnd` is a valid top-level window handle owned by this Tauri window.
            // `SW_SHOWNOACTIVATE` + `SWP_NOACTIVATE` reveal the topmost overlay without
            // stealing focus from active games/editors while preserving normal drag/resize.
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
            return Ok(());
        }
    }

    // Never call `set_focus()` on the overlay window.
    window
        .show()
        .map_err(|err| format!("Failed to show overlay window: {err}"))
}

/// Initializes managed overlay state, loads persisted coordinates, configures
/// WebView autoplay policies, and applies non-focus-stealing overlay hints.
pub fn init_overlay(app: &AppHandle) -> tauri::Result<()> {
    let config_dir = app.path().app_config_dir()?;
    let position_path = config_dir.join(OVERLAY_POSITION_FILE);
    let initial = read_position_from_path(&position_path);

    app.manage(OverlayState::new(position_path, initial));

    if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        configure_webview_autoplay(&main_window);
    }

    if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        configure_webview_autoplay(&overlay_window);
        configure_overlay_no_focus_steal(&overlay_window);
        let _ = overlay_window.set_always_on_top(true);
        let _ = overlay_window.set_skip_taskbar(true);
        let monitors = collect_monitors_from_webview(&overlay_window);
        let clamped = clamp_overlay_to_monitors(initial, &monitors);
        apply_position_best_effort(&overlay_window, clamped);
    }

    Ok(())
}

/// Handles `WindowEvent::Moved` and `WindowEvent::Resized` for the overlay window,
/// scheduling debounced persistence whenever the visible overlay changes geometry.
pub fn handle_overlay_window_moved_or_resized(window: &Window) {
    if !window.is_visible().unwrap_or(false) {
        return;
    }

    let Ok(size) = window.outer_size() else {
        return;
    };
    let reported_pos = window.outer_position().ok().map(|p| (p.x, p.y));

    let state = window.app_handle().state::<OverlayState>();
    let previous = state.cached_position();

    let Some(next) = merge_overlay_geometry_update(
        previous,
        reported_pos,
        (size.width, size.height),
        is_wayland_session(),
    ) else {
        return;
    };

    if previous == Some(next) {
        return;
    }

    state.set_cached(next);
    state.schedule_persist(next);
}

/// Returns the persisted overlay position (clamped to currently attached monitors),
/// or `None` if no position has been saved yet.
pub fn get_overlay_position(app: &AppHandle) -> Option<OverlayPosition> {
    let state = app.state::<OverlayState>();
    let saved = state.cached_position()?;

    if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let monitors = collect_monitors_from_webview(&overlay_window);
        if !monitors.is_empty() {
            return Some(clamp_overlay_to_monitors(Some(saved), &monitors));
        }
    }

    Some(saved)
}

/// Clamps, applies, and persists an explicit overlay position.
pub fn save_overlay_position(
    app: &AppHandle,
    pos: OverlayPosition,
) -> Result<OverlayPosition, String> {
    let clamped = if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let monitors = collect_monitors_from_webview(&overlay_window);
        let clamped = clamp_overlay_to_monitors(Some(pos), &monitors);
        apply_position_best_effort(&overlay_window, clamped);
        clamped
    } else {
        clamp_overlay_to_monitors(Some(pos), &[])
    };

    let state = app.state::<OverlayState>();
    state
        .persist_now(clamped)
        .map_err(|err| format!("Failed to persist overlay position: {err}"))?;

    Ok(clamped)
}

/// Positions the overlay using clamped saved/default top-right coordinates (best-effort
/// on Wayland), shows it without stealing focus, and emits `overlay:command` `{ type: "prepare", payload }`.
pub fn show_overlay(app: &AppHandle, payload: serde_json::Value) -> Result<(), String> {
    let overlay_window = app
        .get_webview_window(OVERLAY_WINDOW_LABEL)
        .ok_or_else(|| "Overlay window is not available".to_string())?;

    let state = app.state::<OverlayState>();
    let saved = state.cached_position();
    let monitors = collect_monitors_from_webview(&overlay_window);
    let clamped = clamp_overlay_to_monitors(saved, &monitors);

    // Best-effort placement: never abort showing the overlay if Wayland rejects set_position.
    apply_position_best_effort(&overlay_window, clamped);
    let _ = overlay_window.set_always_on_top(true);
    let _ = overlay_window.set_skip_taskbar(true);

    if saved != Some(clamped) {
        state.set_cached(clamped);
        state.schedule_persist(clamped);
    }

    show_overlay_without_focus(&overlay_window)?;

    let prepare_event = OverlayCommandEvent::Prepare { payload };
    app.emit_to(OVERLAY_WINDOW_LABEL, OVERLAY_COMMAND_EVENT, &prepare_event)
        .map_err(|err| format!("Failed to emit overlay prepare command: {err}"))?;

    Ok(())
}

/// Emits `overlay:command` `{ type: "stop" }` to the overlay window and hides it.
pub fn hide_overlay(app: &AppHandle) -> Result<(), String> {
    let _ = app.emit_to(
        OVERLAY_WINDOW_LABEL,
        OVERLAY_COMMAND_EVENT,
        &OverlayCommandEvent::Stop,
    );

    if let Some(overlay_window) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        overlay_window
            .hide()
            .map_err(|err| format!("Failed to hide overlay window: {err}"))?;
    }

    Ok(())
}

/// Emits an `OverlayCommandEvent` specifically to the `overlay` window.
pub fn send_overlay_command(
    app: &AppHandle,
    command: OverlayCommandEvent,
) -> Result<(), String> {
    app.emit_to(OVERLAY_WINDOW_LABEL, OVERLAY_COMMAND_EVENT, &command)
        .map_err(|err| format!("Failed to emit overlay command: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn primary_1080p() -> MonitorBounds {
        MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        }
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
            }
        );
    }

    #[test]
    fn default_position_respects_non_zero_work_area_origin() {
        let monitor = MonitorBounds {
            x: 64,
            y: 40,
            width: 1856,
            height: 1040,
            is_primary: true,
        };
        let pos = clamp_overlay_to_monitors(None, &[monitor]);
        assert_eq!(
            pos,
            OverlayPosition {
                x: 64 + 1856 - DEFAULT_OVERLAY_WIDTH as i32 - OVERLAY_MARGIN_PX,
                y: 40 + OVERLAY_MARGIN_PX,
                width: DEFAULT_OVERLAY_WIDTH,
                height: DEFAULT_OVERLAY_HEIGHT,
            }
        );
    }

    #[test]
    fn resets_to_primary_top_right_when_secondary_monitor_unplugged() {
        let saved_on_unplugged_right = OverlayPosition {
            x: 2450,
            y: 120,
            width: 500,
            height: 300,
        };
        let clamped = clamp_overlay_to_monitors(Some(saved_on_unplugged_right), &[primary_1080p()]);
        assert_eq!(
            clamped,
            OverlayPosition {
                x: 1920 - 500 - OVERLAY_MARGIN_PX,
                y: OVERLAY_MARGIN_PX,
                width: 500,
                height: 300,
            }
        );
    }

    #[test]
    fn resets_completely_negative_offscreen_coords_to_primary_top_right() {
        let offscreen = OverlayPosition {
            x: -1200,
            y: -900,
            width: 420,
            height: 260,
        };
        let clamped = clamp_overlay_to_monitors(Some(offscreen), &[primary_1080p()]);
        assert_eq!(clamped, default_overlay_position(primary_1080p()));
    }

    #[test]
    fn clamps_partially_offscreen_negative_and_bottom_right_coords() {
        let partially_top_left = OverlayPosition {
            x: -100,
            y: -50,
            width: 420,
            height: 260,
        };
        assert_eq!(
            clamp_overlay_to_monitors(Some(partially_top_left), &[primary_1080p()]),
            OverlayPosition {
                x: 0,
                y: 0,
                width: 420,
                height: 260,
            }
        );

        let partially_bottom_right = OverlayPosition {
            x: 1750,
            y: 950,
            width: 420,
            height: 260,
        };
        assert_eq!(
            clamp_overlay_to_monitors(Some(partially_bottom_right), &[primary_1080p()]),
            OverlayPosition {
                x: 1920 - 420,
                y: 1080 - 260,
                width: 420,
                height: 260,
            }
        );
    }

    #[test]
    fn clamps_oversized_window_to_monitor_dimensions() {
        let oversized = OverlayPosition {
            x: 100,
            y: 100,
            width: 3000,
            height: 2000,
        };
        assert_eq!(
            clamp_overlay_to_monitors(Some(oversized), &[primary_1080p()]),
            OverlayPosition {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            }
        );
    }

    #[test]
    fn preserves_valid_position_on_attached_secondary_monitor() {
        let left_secondary = MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: false,
        };
        let saved = OverlayPosition {
            x: -600,
            y: 180,
            width: 480,
            height: 280,
        };
        let clamped = clamp_overlay_to_monitors(Some(saved), &[left_secondary, primary_1080p()]);
        assert_eq!(clamped, saved);
    }

    #[test]
    fn sanitizes_zero_or_undersized_dimensions() {
        let tiny = OverlayPosition {
            x: 200,
            y: 200,
            width: 0,
            height: 50,
        };
        let clamped = clamp_overlay_to_monitors(Some(tiny), &[primary_1080p()]);
        assert_eq!(
            clamped,
            OverlayPosition {
                x: 200,
                y: 200,
                width: DEFAULT_OVERLAY_WIDTH,
                height: MIN_OVERLAY_HEIGHT,
            }
        );
    }

    #[test]
    fn handles_empty_monitor_list_gracefully() {
        assert_eq!(
            clamp_overlay_to_monitors(None, &[]),
            OverlayPosition {
                x: OVERLAY_MARGIN_PX,
                y: OVERLAY_MARGIN_PX,
                width: DEFAULT_OVERLAY_WIDTH,
                height: DEFAULT_OVERLAY_HEIGHT,
            }
        );
    }

    #[test]
    fn rejects_windows_minimized_sentinel_geometry() {
        assert!(!is_valid_window_geometry(-32000, -32000, 420, 260));
        assert!(!is_valid_window_geometry(100, 100, 0, 260));
        assert!(is_valid_window_geometry(-600, 180, 420, 260));
    }

    #[test]
    fn overlay_position_json_and_disk_roundtrip() {
        let pos = OverlayPosition {
            x: 1476,
            y: 24,
            width: 420,
            height: 260,
        };
        let json = serde_json::to_string(&pos).expect("serialize OverlayPosition");
        let parsed: OverlayPosition =
            serde_json::from_str(&json).expect("deserialize OverlayPosition");
        assert_eq!(parsed, pos);

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("msc_overlay_test_{nonce}"));
        let file_path = temp_dir.join(OVERLAY_POSITION_FILE);

        write_position_to_path(&file_path, pos).expect("write overlay position");
        assert_eq!(read_position_from_path(&file_path), Some(pos));

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn overlay_command_event_serde_matches_ts_contract() {
        let payload = serde_json::json!({
            "roomId": "11111111-1111-4111-8111-111111111111",
            "clipId": "22222222-2222-4222-8222-222222222222",
            "mediaType": "video"
        });

        let prepare = OverlayCommandEvent::Prepare {
            payload: payload.clone(),
        };
        let prepare_val = serde_json::to_value(&prepare).expect("serialize prepare");
        assert_eq!(prepare_val["type"], "prepare");
        assert_eq!(prepare_val["payload"], payload);
        assert_eq!(
            serde_json::from_value::<OverlayCommandEvent>(prepare_val).expect("roundtrip prepare"),
            prepare
        );

        let start = OverlayCommandEvent::Start {
            payload: payload.clone(),
            clock_offset_ms: -42.5,
        };
        let start_val = serde_json::to_value(&start).expect("serialize start");
        assert_eq!(start_val["type"], "start");
        assert_eq!(start_val["clockOffsetMs"], -42.5);
        assert_eq!(
            serde_json::from_value::<OverlayCommandEvent>(start_val).expect("roundtrip start"),
            start
        );

        let stop = OverlayCommandEvent::Stop;
        let stop_val = serde_json::to_value(&stop).expect("serialize stop");
        assert_eq!(stop_val, serde_json::json!({ "type": "stop" }));
        assert_eq!(
            serde_json::from_value::<OverlayCommandEvent>(stop_val).expect("roundtrip stop"),
            stop
        );

        let set_audio = OverlayCommandEvent::SetAudio {
            volume: 0.75,
            muted: true,
        };
        let audio_val = serde_json::to_value(&set_audio).expect("serialize set_audio");
        assert_eq!(
            audio_val,
            serde_json::json!({ "type": "set_audio", "volume": 0.75, "muted": true })
        );
        assert_eq!(
            serde_json::from_value::<OverlayCommandEvent>(audio_val).expect("roundtrip set_audio"),
            set_audio
        );
    }

    #[test]
    fn detects_wayland_session_from_env() {
        assert!(is_wayland_from_env(Some("wayland"), None));
        assert!(is_wayland_from_env(Some("Wayland"), None));
        assert!(is_wayland_from_env(Some("x11"), Some("wayland-0")));
        assert!(!is_wayland_from_env(Some("x11"), None));
        assert!(!is_wayland_from_env(None, Some("   ")));
    }

    #[test]
    fn wayland_geometry_update_preserves_coords_when_outer_position_unavailable_or_zero() {
        let prev = OverlayPosition {
            x: 1476,
            y: 24,
            width: 420,
            height: 260,
        };

        // Wayland returns Err for outer_position, but outer_size succeeds after resize
        assert_eq!(
            merge_overlay_geometry_update(Some(prev), None, (560, 340), true),
            Some(OverlayPosition {
                x: 1476,
                y: 24,
                width: 560,
                height: 340,
            })
        );

        // Wayland reports synthetic (0, 0) on resize — keep saved (x, y)
        assert_eq!(
            merge_overlay_geometry_update(Some(prev), Some((0, 0)), (500, 300), true),
            Some(OverlayPosition {
                x: 1476,
                y: 24,
                width: 500,
                height: 300,
            })
        );

        // Non-Wayland (X11/Windows) legitimately moving to (0, 0) updates coordinates
        assert_eq!(
            merge_overlay_geometry_update(Some(prev), Some((0, 0)), (500, 300), false),
            Some(OverlayPosition {
                x: 0,
                y: 0,
                width: 500,
                height: 300,
            })
        );

        // Zero-sized resize frame is ignored cleanly without panic
        assert_eq!(merge_overlay_geometry_update(Some(prev), None, (0, 300), true), None);
    }
}
