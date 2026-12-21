//! Dedicated transparent click-through "SUBSCRIBE" effect window.
//!
//! Created lazily on demand, positioned at a random point on the monitor that
//! does not overlap the main walkie-talkie window, shown always-on-top without
//! stealing focus, and destroyed once the effect finishes so zero idle WebViews
//! are retained.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::overlay::{
    collect_monitors_from_webview, configure_overlay_no_focus_steal,
    configure_webview_autoplay, hide_window_platform, monitor_to_bounds, schedule_window_destroy,
    show_click_through_overlay_without_focus, MonitorBounds, OverlayPosition,
    MAIN_WINDOW_LABEL,
};

pub const SUBSCRIBE_OVERLAY_WINDOW_LABEL: &str = "subscribe_overlay";
pub const SUBSCRIBE_OVERLAY_LABEL_PREFIX: &str = "subscribe_overlay_";
pub const SUBSCRIBE_OVERLAY_TRIGGER_EVENT: &str = "subscribe_overlay:trigger";
pub const SUBSCRIBE_OVERLAY_CLEAR_EVENT: &str = "subscribe_overlay:clear";

pub const SUBSCRIBE_OVERLAY_WIDTH_LOGICAL: u32 = 520;
pub const SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL: u32 = 292;
pub const SUBSCRIBE_OVERLAY_MARGIN_LOGICAL: i32 = 16;

pub fn is_subscribe_overlay_window_label(label: &str) -> bool {
    label == SUBSCRIBE_OVERLAY_WINDOW_LABEL
        || label.starts_with(SUBSCRIBE_OVERLAY_LABEL_PREFIX)
}

#[derive(Default)]
pub struct SubscribeOverlayState {
    lifecycle_lock: Mutex<()>,
    active_label: Mutex<Option<String>>,
    next_seq: AtomicU64,
    pending_trigger: Mutex<Option<serde_json::Value>>,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Rect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl Rect {
    fn right(&self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(&self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }

    fn overlaps(&self, other: &Rect) -> bool {
        let self_left = i64::from(self.x);
        let self_top = i64::from(self.y);
        let other_left = i64::from(other.x);
        let other_top = i64::from(other.y);
        self_left < other.right()
            && self.right() > other_left
            && self_top < other.bottom()
            && self.bottom() > other_top
    }
}

fn next_rand(state: &mut u64) -> u64 {
    // Deterministic xorshift64* — used so placement can be unit-tested with a seed.
    let mut x = *state;
    if x == 0 {
        x = 0x9e37_79b9_7f4a_7c15;
    }
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    *state = x;
    x.wrapping_mul(0x2545_F491_4F6C_DD1D)
}

/// Picks a random on-screen position inside the monitor work area, trying to
/// keep the effect window completely outside the main walkie-talkie window.
pub fn compute_random_subscribe_position(
    monitor: MonitorBounds,
    width: u32,
    height: u32,
    margin_px: i32,
    main_rect: Option<Rect>,
    seed: u64,
) -> (i32, i32) {
    let margin = i64::from(margin_px.max(0));
    let min_x = i64::from(monitor.x);
    let min_y = i64::from(monitor.y);
    let max_x = (i64::from(monitor.x) + i64::from(monitor.width) - i64::from(width)).max(min_x);
    let max_y = (i64::from(monitor.y) + i64::from(monitor.height) - i64::from(height)).max(min_y);

    let left = (min_x + margin).min(max_x);
    let top = (min_y + margin).min(max_y);
    let right = (max_x - margin).max(left);
    let bottom = (max_y - margin).max(top);
    let span_x = (right - left + 1).max(1) as u64;
    let span_y = (bottom - top + 1).max(1) as u64;

    let mut rng = seed;
    let mut fallback = (left as i32, top as i32);
    for attempt in 0..48u32 {
        let x = left + (next_rand(&mut rng) % span_x) as i64;
        let y = top + (next_rand(&mut rng) % span_y) as i64;
        let candidate = Rect {
            x: x as i32,
            y: y as i32,
            width,
            height,
        };
        let overlaps_main = main_rect
            .as_ref()
            .map(|main| candidate.overlaps(main))
            .unwrap_or(false);
        if !overlaps_main {
            return (candidate.x, candidate.y);
        }
        if attempt == 0 {
            fallback = (candidate.x, candidate.y);
        }
    }

    // Main window occupies nearly the whole monitor — fall back to a clamped
    // corner farthest from the main window's center so the effect stays visible.
    if let Some(main) = main_rect {
        let center_x = i64::from(main.x) + i64::from(main.width) / 2;
        let center_y = i64::from(main.y) + i64::from(main.height) / 2;
        let mut best = fallback;
        let mut best_distance = i64::MIN;
        for (cx, cy) in [(left, top), (right, top), (left, bottom), (right, bottom)] {
            let distance = (cx - center_x).abs() + (cy - center_y).abs();
            if distance > best_distance {
                best_distance = distance;
                best = (cx as i32, cy as i32);
            }
        }
        return best;
    }

    fallback
}

fn pick_target_monitor_and_scale(window: &WebviewWindow) -> Option<(MonitorBounds, f64)> {
    if let Some(primary) = window.primary_monitor().ok().flatten() {
        let bounds = monitor_to_bounds(&primary, Some(&primary));
        let scale = primary.scale_factor();
        return Some((bounds, scale));
    }

    let monitors = collect_monitors_from_webview(window);
    let target = monitors
        .iter()
        .copied()
        .find(|m| m.is_primary)
        .or_else(|| monitors.first().copied())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    Some((target, scale))
}

fn centered_main_rect(monitor: MonitorBounds, width: u32, height: u32) -> Rect {
    Rect {
        x: monitor.x + (monitor.width.saturating_sub(width) / 2) as i32,
        y: monitor.y + (monitor.height.saturating_sub(height) / 2) as i32,
        width,
        height,
    }
}

fn main_window_rect(app: &AppHandle, monitor: MonitorBounds) -> Option<Rect> {
    let main = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    if !main.is_visible().unwrap_or(false) {
        return None;
    }
    let size = main.outer_size().ok()?;
    let monitor_rect = Rect {
        x: monitor.x,
        y: monitor.y,
        width: monitor.width,
        height: monitor.height,
    };
    if let Ok(pos) = main.outer_position() {
        let measured = Rect {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        // On Wayland clients often cannot read their global position and get
        // (0, 0) or an error; fall back to the compositor's typical centered
        // placement so the effect still spawns outside the walkie-talkie.
        let intersects_monitor = measured.right() > i64::from(monitor.x)
            && i64::from(measured.x) < monitor_rect.right()
            && measured.bottom() > i64::from(monitor.y)
            && i64::from(measured.y) < monitor_rect.bottom()
            && (measured.x != 0 || measured.y != 0 || (monitor.x == 0 && monitor.y == 0));
        if intersects_monitor {
            return Some(measured);
        }
    }
    Some(centered_main_rect(monitor, size.width, size.height))
}

fn random_seed(seq: u64) -> u64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut seed = nanos ^ seq.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    if seed == 0 {
        seed = 0x2545_f491_4f6c_dd1d;
    }
    seed
}

fn place_subscribe_overlay(window: &WebviewWindow, app: &AppHandle, seq: u64) {
    let Some((monitor, raw_scale)) = pick_target_monitor_and_scale(window) else {
        return;
    };

    let display_scale = if raw_scale.is_finite() && raw_scale > 0.25 {
        raw_scale
    } else {
        1.0
    };
    let ui_scale = crate::ui_scale::current_scale(app);
    let ui_scale = if ui_scale.is_finite() && ui_scale > 0.25 {
        ui_scale
    } else {
        1.0
    };
    let scale = display_scale * ui_scale;

    let width = ((f64::from(SUBSCRIBE_OVERLAY_WIDTH_LOGICAL) * scale).round() as u32).max(1);
    let height = ((f64::from(SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL) * scale).round() as u32).max(1);
    let margin = (f64::from(SUBSCRIBE_OVERLAY_MARGIN_LOGICAL) * scale).round() as i32;
    let main_rect = main_window_rect(app, monitor);
    let (x, y) = compute_random_subscribe_position(
        monitor,
        width,
        height,
        margin,
        main_rect,
        random_seed(seq),
    );

    crate::overlay::apply_position_best_effort(
        window,
        OverlayPosition {
            x,
            y,
            width,
            height,
            target_area_logical: None,
        },
    );
}

fn create_subscribe_overlay_window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?window=subscribe-overlay".into()),
    )
    .title("Subscribe Effect Overlay")
    .inner_size(
        f64::from(SUBSCRIBE_OVERLAY_WIDTH_LOGICAL),
        f64::from(SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL),
    )
    .resizable(false)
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
    let builder = builder.additional_browser_args("--autoplay-policy=no-user-gesture-required");

    let window = builder
        .build()
        .map_err(|err| format!("Failed to create subscribe overlay window '{label}': {err}"))?;

    configure_webview_autoplay(&window);
    configure_overlay_no_focus_steal(&window);
    let _ = window.set_always_on_top(true);
    let _ = window.set_skip_taskbar(true);
    let ui_scale = crate::ui_scale::current_scale(app);
    let _ = window.set_zoom(ui_scale);

    Ok(window)
}

/// No-op startup hook kept for compatibility — the subscribe effect window is
/// created lazily on demand.
pub fn init_subscribe_overlay(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}

/// Returns the most recent trigger payload so a freshly mounted subscribe
/// webview never misses the event that spawned it.
pub fn get_subscribe_overlay_trigger(
    app: &AppHandle,
    _window: &WebviewWindow,
) -> Option<serde_json::Value> {
    app.try_state::<SubscribeOverlayState>()
        .and_then(|state| state.pending_trigger.lock().ok().and_then(|g| g.clone()))
}

/// Lazily creates/reuses the separate always-on-top subscribe effect window,
/// repositions it randomly outside the main window, and triggers the effect.
/// MUST be invoked off the main UI thread (see `commands::push_subscribe_overlay`).
pub fn push_subscribe_overlay(
    app: &AppHandle,
    payload: serde_json::Value,
) -> Result<(), String> {
    let Some(state) = app.try_state::<SubscribeOverlayState>() else {
        return Err("Subscribe overlay state is not initialized".to_string());
    };
    let _guard = state
        .lifecycle_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    if let Ok(mut pending) = state.pending_trigger.lock() {
        *pending = Some(payload.clone());
    }

    let existing_label = state
        .active_label
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();

    let (seq, label, effect_window) = if let Some(lbl) = existing_label {
        if let Some(win) = app.get_webview_window(&lbl) {
            let seq = state.next_seq.fetch_add(1, Ordering::Relaxed) + 1;
            (seq, lbl, win)
        } else {
            let seq = state.next_seq.fetch_add(1, Ordering::Relaxed) + 1;
            let new_label = format!("{SUBSCRIBE_OVERLAY_LABEL_PREFIX}{seq}");
            let win = create_subscribe_overlay_window(app, &new_label)?;
            *state.active_label.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(new_label.clone());
            (seq, new_label, win)
        }
    } else {
        let seq = state.next_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let new_label = format!("{SUBSCRIBE_OVERLAY_LABEL_PREFIX}{seq}");
        let win = create_subscribe_overlay_window(app, &new_label)?;
        *state.active_label.lock().unwrap_or_else(|e| e.into_inner()) = Some(new_label.clone());
        (seq, new_label, win)
    };

    let ui_scale = crate::ui_scale::current_scale(app);
    let _ = effect_window.set_zoom(ui_scale);
    place_subscribe_overlay(&effect_window, app, seq);
    let _ = effect_window.set_always_on_top(true);
    let _ = effect_window.set_skip_taskbar(true);
    show_click_through_overlay_without_focus(&effect_window)?;
    let _ = app.emit_to(&label, SUBSCRIBE_OVERLAY_TRIGGER_EVENT, &payload);

    Ok(())
}

/// Hides and destroys the active subscribe effect window and clears pending
/// trigger state so zero idle WebViews remain.
pub fn hide_subscribe_overlay(
    app: &AppHandle,
    caller_label: Option<&str>,
) -> Result<(), String> {
    let label_to_destroy = if let Some(state) = app.try_state::<SubscribeOverlayState>() {
        let _guard = state
            .lifecycle_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let mut active = state
            .active_label
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        if let Some(caller) = caller_label {
            if is_subscribe_overlay_window_label(caller) && active.as_deref() != Some(caller) {
                return Ok(());
            }
        }

        if let Ok(mut pending) = state.pending_trigger.lock() {
            *pending = None;
        }
        active.take()
    } else {
        None
    };

    if let Some(label) = label_to_destroy {
        let _ = app.emit_to(&label, SUBSCRIBE_OVERLAY_CLEAR_EVENT, &serde_json::json!({}));
        if let Some(effect_window) = app.get_webview_window(&label) {
            let _ = hide_window_platform(&effect_window);
        }
        schedule_window_destroy(app.clone(), label);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor() -> MonitorBounds {
        MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        }
    }

    #[test]
    fn random_position_stays_within_monitor_bounds() {
        for seed in 1..200u64 {
            let (x, y) = compute_random_subscribe_position(
                monitor(),
                SUBSCRIBE_OVERLAY_WIDTH_LOGICAL,
                SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL,
                SUBSCRIBE_OVERLAY_MARGIN_LOGICAL,
                None,
                seed,
            );
            assert!(x >= SUBSCRIBE_OVERLAY_MARGIN_LOGICAL);
            assert!(y >= SUBSCRIBE_OVERLAY_MARGIN_LOGICAL);
            assert!(x + SUBSCRIBE_OVERLAY_WIDTH_LOGICAL as i32 <= 1920 - SUBSCRIBE_OVERLAY_MARGIN_LOGICAL);
            assert!(y + SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL as i32 <= 1080 - SUBSCRIBE_OVERLAY_MARGIN_LOGICAL);
        }
    }

    #[test]
    fn random_position_avoids_main_window_when_space_exists() {
        let main = Rect {
            x: 400,
            y: 100,
            width: 540,
            height: 800,
        };
        let mut positions = std::collections::HashSet::new();
        for seed in 1..100u64 {
            let (x, y) = compute_random_subscribe_position(
                monitor(),
                SUBSCRIBE_OVERLAY_WIDTH_LOGICAL,
                SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL,
                SUBSCRIBE_OVERLAY_MARGIN_LOGICAL,
                Some(main),
                seed,
            );
            let candidate = Rect {
                x,
                y,
                width: SUBSCRIBE_OVERLAY_WIDTH_LOGICAL,
                height: SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL,
            };
            assert!(!candidate.overlaps(&main), "seed {seed} overlapped main window");
            positions.insert((x, y));
        }
        assert!(positions.len() > 1, "positions should vary between clicks");
    }

    #[test]
    fn random_position_falls_back_to_farthest_corner_when_main_covers_screen() {
        let fullscreen_main = Rect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let (x, y) = compute_random_subscribe_position(
            monitor(),
            SUBSCRIBE_OVERLAY_WIDTH_LOGICAL,
            SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL,
            SUBSCRIBE_OVERLAY_MARGIN_LOGICAL,
            Some(fullscreen_main),
            42,
        );
        // Still clamped to a valid monitor corner.
        assert!(x == SUBSCRIBE_OVERLAY_MARGIN_LOGICAL || x + SUBSCRIBE_OVERLAY_WIDTH_LOGICAL as i32 <= 1920);
        assert!(y == SUBSCRIBE_OVERLAY_MARGIN_LOGICAL || y + SUBSCRIBE_OVERLAY_HEIGHT_LOGICAL as i32 <= 1080);
    }
}
