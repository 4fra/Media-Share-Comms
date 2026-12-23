// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn should_disable_dmabuf_renderer(is_wayland: bool, has_nvidia: bool, is_appimage: bool) -> bool {
    is_wayland && (has_nvidia || is_appimage)
}

/// Apply conservative WebKitGTK rendering workarounds before GTK initializes
/// to avoid transparent-window ghosting, stale alpha trails, and severe input
/// lag on Wayland + NVIDIA or bundled Ubuntu 22.04 AppImage WebKitGTK builds.
/// User-provided environment variables are always respected.
#[cfg(target_os = "linux")]
fn configure_linux_webkit_env() {
    let is_wayland = std::env::var("XDG_SESSION_TYPE")
        .map(|value| value.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false)
        || std::env::var_os("WAYLAND_DISPLAY").is_some();
    let has_nvidia = std::path::Path::new("/dev/nvidia0").exists()
        || std::path::Path::new("/proc/driver/nvidia/version").exists();
    let is_appimage = std::env::var_os("APPIMAGE").is_some();

    if should_disable_dmabuf_renderer(is_wayland, has_nvidia, is_appimage)
        && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    if is_wayland && has_nvidia && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_webkit_env();

    media_share_comms_client_lib::run()
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::should_disable_dmabuf_renderer;

    #[test]
    fn disables_dmabuf_for_wayland_nvidia_or_appimage_only() {
        assert!(should_disable_dmabuf_renderer(true, true, false));
        assert!(should_disable_dmabuf_renderer(true, false, true));
        assert!(should_disable_dmabuf_renderer(true, true, true));
        assert!(!should_disable_dmabuf_renderer(true, false, false));
        assert!(!should_disable_dmabuf_renderer(false, true, true));
    }
}
