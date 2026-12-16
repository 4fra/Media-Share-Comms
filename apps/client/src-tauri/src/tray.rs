//! System tray icon & menu module.
//! Stage 2 owner: `tauri-native`.

use tauri::AppHandle;

pub fn init_tray(_app: &AppHandle) -> tauri::Result<()> {
    // Stage 1 placeholder: tray menu (Open, Mute, AFK, Check Updates, Quit)
    // will be wired by `tauri-native` in Stage 2.
    Ok(())
}
