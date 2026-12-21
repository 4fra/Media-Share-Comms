//! Main window memory management when hidden to the system tray.
//!
//! On Windows, switches WebView2's `MemoryUsageTargetLevel` to `LOW` while the
//! main window is hidden in the tray so Chromium aggressively discards idle JS,
//! cache, and GPU buffers without disconnecting WebSockets or interrupting audio.
//! Also emits `window:visibility` so the frontend pauses CSS animations.

use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use tauri::Manager;

use crate::overlay::MAIN_WINDOW_LABEL;

pub const WINDOW_VISIBILITY_EVENT: &str = "window:visibility";

#[derive(Debug, Clone, Copy, serde::Serialize)]
struct WindowVisibilityPayload {
    hidden: bool,
}

#[cfg(target_os = "windows")]
fn apply_webview_memory_level(app: &AppHandle, low: bool) {
    let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };

    let _ = main_window.with_webview(move |platform_webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;

        let target = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };

        unsafe {
            if let Ok(core) = platform_webview.controller().CoreWebView2() {
                if let Ok(core_19) = core.cast::<ICoreWebView2_19>() {
                    let _ = core_19.SetMemoryUsageTargetLevel(target);
                }
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn apply_webview_memory_level(_app: &AppHandle, _low: bool) {}

/// Notifies the main window and WebView2 runtime whether the window is hidden
/// to the tray (`hidden = true`) or visible (`hidden = false`).
pub(crate) fn set_main_window_hidden(app: &AppHandle, hidden: bool) {
    apply_webview_memory_level(app, hidden);
    let _ = app.emit_to(
        MAIN_WINDOW_LABEL,
        WINDOW_VISIBILITY_EVENT,
        WindowVisibilityPayload { hidden },
    );
}
