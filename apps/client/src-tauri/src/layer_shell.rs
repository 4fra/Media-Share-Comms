//! Native Wayland layer-shell support (`zwlr_layer_shell_v1`) via gtk-layer-shell.
//!
//! Wayland's xdg_toplevel has no "always on top" request, and GTK's
//! `gtk_window_set_keep_above()` is a silent no-op on Wayland. To keep media,
//! chat and toast overlays above normal application windows on Wayland without
//! forcing X11 (`GDK_BACKEND=x11`), we map those overlay GtkWindows as
//! layer-shell surfaces on the `overlay` layer. KWin (KDE Plasma) and wlroots
//! compositors implement this protocol; on compositors without it (e.g. Mutter)
//! the helper reports unsupported and callers fall back to a normal window.
//!
//! The library is linked dynamically so distributions without
//! libgtk-layer-shell still compile only if the dev package is present; CI and
//! AppImage packaging install/bundle `libgtk-layer-shell`.

#![cfg(target_os = "linux")]

use std::ffi::c_void;
use std::os::raw::c_char;
use std::sync::OnceLock;

use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use tauri::WebviewWindow;

use crate::overlay::{MonitorBounds, OverlayPosition};

const EDGE_LEFT: i32 = 0;
const EDGE_RIGHT: i32 = 1;
const EDGE_TOP: i32 = 2;
const EDGE_BOTTOM: i32 = 3;

const LAYER_OVERLAY: i32 = 3;
const KEYBOARD_MODE_NONE: i32 = 0;

#[link(name = "gtk-layer-shell")]
unsafe extern "C" {
    fn gtk_layer_is_supported() -> i32;
    fn gtk_layer_is_layer_window(window: *mut c_void) -> i32;
    fn gtk_layer_init_for_window(window: *mut c_void);
    fn gtk_layer_set_namespace(window: *mut c_void, name_space: *const c_char);
    fn gtk_layer_set_layer(window: *mut c_void, layer: i32);
    fn gtk_layer_set_keyboard_mode(window: *mut c_void, mode: i32);
    fn gtk_layer_set_anchor(window: *mut c_void, edge: i32, anchor_to_edge: i32);
    fn gtk_layer_set_margin(window: *mut c_void, edge: i32, margin: i32);
    fn gtk_layer_set_exclusive_zone(window: *mut c_void, exclusive_zone: i32);
    fn gtk_layer_set_monitor(window: *mut c_void, monitor: *mut c_void);
}

static SUPPORTED: OnceLock<bool> = OnceLock::new();

/// Probes whether the current Wayland compositor supports layer-shell.
/// The first call may perform a Wayland roundtrip, so call it from the GTK main
/// thread during app setup (or from `is_active`, which caches the result).
pub fn probe_support() -> bool {
    *SUPPORTED.get_or_init(|| {
        if !crate::overlay::is_wayland_session() {
            return false;
        }
        // SAFETY: gtk-layer-shell handles a missing Wayland display internally
        // and returns FALSE; GTK is already initialized when this runs.
        unsafe { gtk_layer_is_supported() != 0 }
    })
}

/// True when running on a Wayland compositor with `zwlr_layer_shell_v1`.
pub fn is_active() -> bool {
    probe_support()
}

fn find_gdk_monitor(
    gtk_win: &gtk::ApplicationWindow,
    target: Option<MonitorBounds>,
) -> Option<gtk::gdk::Monitor> {
    let display = gtk_win.display();
    if let Some(t) = target {
        // tao/Tauri report monitor bounds in physical pixels (logical geometry *
        // scale factor), so compare the same way to identify the GdkMonitor.
        for i in 0..display.n_monitors() {
            let Some(monitor) = display.monitor(i) else {
                continue;
            };
            let geom = monitor.geometry();
            let sf = f64::from(monitor.scale_factor());
            let px = (f64::from(geom.x()) * sf).round() as i32;
            let py = (f64::from(geom.y()) * sf).round() as i32;
            let pw = (f64::from(geom.width()) * sf).round() as i32;
            let ph = (f64::from(geom.height()) * sf).round() as i32;
            if (px - t.x).abs() <= 4
                && (py - t.y).abs() <= 4
                && (pw - t.width as i32).abs() <= 4
                && (ph - t.height as i32).abs() <= 4
            {
                return Some(monitor);
            }
            // Some compositors report workarea slightly differently; also match
            // monitor size+origin against work area just in case.
            let wa = monitor.workarea();
            let wx = (f64::from(wa.x()) * sf).round() as i32;
            let wy = (f64::from(wa.y()) * sf).round() as i32;
            let ww = (f64::from(wa.width()) * sf).round() as i32;
            let wh = (f64::from(wa.height()) * sf).round() as i32;
            if (wx - t.x).abs() <= 4
                && (wy - t.y).abs() <= 4
                && (ww - t.width as i32).abs() <= 4
                && (wh - t.height as i32).abs() <= 4
            {
                return Some(monitor);
            }
        }
    }
    display
        .primary_monitor()
        .or_else(|| display.monitor(0))
}

fn apply_geometry_on_main(
    gtk_win: &gtk::ApplicationWindow,
    pos: OverlayPosition,
    monitor_bounds: Option<MonitorBounds>,
    namespace: &str,
    // Keep the GTK window itself alive on stack; method calls are safe here.
) {
    let gtk_window: &gtk::Window = gtk_win.upcast_ref();
    let raw: *mut gtk::ffi::GtkWindow = gtk_window.to_glib_none().0;
    let raw_window = raw as *mut c_void;

    // SAFETY: `raw` is a valid GtkWindow owned by the live Tauri window and we
    // are executing on the GTK main thread.
    unsafe {
        if gtk_layer_is_layer_window(raw_window) == 0 {
            // Must run before the GtkWindow is realized/mapped.
            gtk_layer_init_for_window(raw_window);
            let ns = std::ffi::CString::new(namespace.replace('\0', ""))
                .unwrap_or_else(|_| std::ffi::CString::new("media-share-overlay").unwrap());
            gtk_layer_set_namespace(raw_window, ns.as_ptr());
            gtk_layer_set_layer(raw_window, LAYER_OVERLAY);
            gtk_layer_set_keyboard_mode(raw_window, KEYBOARD_MODE_NONE);
        }
    }

    let gdk_monitor = find_gdk_monitor(gtk_win, monitor_bounds);
    let scale = gdk_monitor
        .as_ref()
        .map(|m| f64::from(m.scale_factor()))
        .unwrap_or_else(|| f64::from(gtk_window.scale_factor()))
        .max(0.25);
    if let Some(monitor) = &gdk_monitor {
        let raw_monitor: *mut gtk::gdk::ffi::GdkMonitor = monitor.to_glib_none().0;
        // SAFETY: monitor belongs to this window's active GdkDisplay.
        unsafe {
            gtk_layer_set_monitor(raw_window, raw_monitor as *mut c_void);
        }
    }

    let (rel_x, rel_y) = match monitor_bounds {
        Some(m) => (
            i64::from(pos.x) - i64::from(m.x),
            i64::from(pos.y) - i64::from(m.y),
        ),
        None => (i64::from(pos.x), i64::from(pos.y)),
    };
    let margin_left = ((rel_x as f64) / scale).round() as i32;
    let margin_top = ((rel_y as f64) / scale).round() as i32;
    let logical_w = ((f64::from(pos.width)) / scale).round().max(1.0) as i32;
    let logical_h = ((f64::from(pos.height)) / scale).round().max(1.0) as i32;

    // SAFETY: same live GtkWindow on the GTK main thread.
    unsafe {
        gtk_layer_set_anchor(raw_window, EDGE_LEFT, 1);
        gtk_layer_set_anchor(raw_window, EDGE_RIGHT, 0);
        gtk_layer_set_anchor(raw_window, EDGE_TOP, 1);
        gtk_layer_set_anchor(raw_window, EDGE_BOTTOM, 0);
        gtk_layer_set_exclusive_zone(raw_window, -1);
        gtk_layer_set_margin(raw_window, EDGE_LEFT, margin_left.max(0));
        gtk_layer_set_margin(raw_window, EDGE_TOP, margin_top.max(0));
        gtk_layer_set_margin(raw_window, EDGE_RIGHT, 0);
        gtk_layer_set_margin(raw_window, EDGE_BOTTOM, 0);
    }

    // gtk-layer-shell documentation: force the surface size with
    // gtk_widget_set_size_request() followed by gtk_window_resize(1, 1).
    gtk_win.set_size_request(logical_w, logical_h);
    gtk_win.resize(1, 1);
}

/// Applies layer-shell role (first call, before mapping) and position/size to
/// an overlay window. Returns `false` when layer-shell is unavailable so the
/// caller keeps using the regular window path. Safe to call from any thread.
pub fn configure_overlay(
    window: &WebviewWindow,
    pos: OverlayPosition,
    monitor: Option<MonitorBounds>,
    namespace: &str,
) -> bool {
    if !is_active() {
        return false;
    }
    let win = window.clone();
    let namespace = namespace.to_string();
    let _ = window.run_on_main_thread(move || {
        let Ok(gtk_win) = win.gtk_window() else {
            return;
        };
        apply_geometry_on_main(&gtk_win, pos, monitor, &namespace);
    });
    true
}

#[cfg(test)]
mod tests {
    #[test]
    fn namespace_cstring_sanitizes_nul_bytes() {
        let c = std::ffi::CString::new("media\0share".replace('\0', ""))
            .unwrap_or_else(|_| std::ffi::CString::new("media-share-overlay").unwrap());
        assert_eq!(c.to_str().unwrap(), "mediashare");
    }
}
