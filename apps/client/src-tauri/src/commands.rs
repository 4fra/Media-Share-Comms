//! Tauri IPC commands invoked by `apps/client/src/services/nativeBridge.ts`.
//! Stage 2 owner: `tauri-native`.

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
