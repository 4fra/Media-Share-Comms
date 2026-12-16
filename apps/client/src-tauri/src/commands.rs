//! Tauri IPC commands invoked by `apps/client/src/services/nativeBridge.ts`.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::Emitter;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_updater::UpdaterExt;

use crate::overlay::{self, OverlayCommandEvent, OverlayPosition};
use crate::tray::{self, PresenceStatus};

pub const UPDATER_PROGRESS_EVENT: &str = "updater:progress";

/// Result returned by `check_update` matching `UpdateCheckResult` in `nativeBridge.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

/// Progress event emitted on `updater:progress` while downloading & installing an update.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterProgressEvent {
    pub stage: String,
    pub chunk_length: usize,
    pub downloaded_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_length: Option<u64>,
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn show_overlay(app: AppHandle, payload: serde_json::Value) -> Result<(), String> {
    overlay::show_overlay(&app, payload)
}

#[tauri::command]
pub fn hide_overlay(app: AppHandle) -> Result<(), String> {
    overlay::hide_overlay(&app)
}

#[tauri::command]
pub fn get_overlay_position(app: AppHandle) -> Option<OverlayPosition> {
    overlay::get_overlay_position(&app)
}

#[tauri::command]
pub fn save_overlay_position(
    app: AppHandle,
    pos: OverlayPosition,
) -> Result<OverlayPosition, String> {
    overlay::save_overlay_position(&app, pos)
}

#[tauri::command]
pub fn send_overlay_command(
    app: AppHandle,
    command: OverlayCommandEvent,
) -> Result<(), String> {
    overlay::send_overlay_command(&app, command)
}

#[tauri::command]
pub fn set_presence_in_tray(app: AppHandle, status: PresenceStatus) -> Result<(), String> {
    tray::set_presence_in_tray(&app, status)
}

#[tauri::command]
pub fn set_volume_in_tray(app: AppHandle, volume: f64, muted: bool) -> Result<(), String> {
    tray::set_volume_in_tray(&app, volume, muted)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let updater = app
            .updater()
            .map_err(|err| format!("Failed to initialize updater: {err}"))?;

        match updater
            .check()
            .await
            .map_err(|err| format!("Failed to check for updates: {err}"))?
        {
            Some(update) => Ok(UpdateCheckResult {
                available: true,
                version: Some(update.version),
                notes: update.body,
            }),
            None => Ok(UpdateCheckResult {
                available: false,
                version: None,
                notes: None,
            }),
        }
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Ok(UpdateCheckResult {
            available: false,
            version: None,
            notes: None,
        })
    }
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let updater = app
            .updater()
            .map_err(|err| format!("Failed to initialize updater: {err}"))?;

        let Some(update) = updater
            .check()
            .await
            .map_err(|err| format!("Failed to check for updates: {err}"))?
        else {
            return Err("No update is currently available".to_string());
        };

        let downloaded = Arc::new(AtomicU64::new(0));
        let downloaded_chunk = Arc::clone(&downloaded);
        let downloaded_finish = Arc::clone(&downloaded);
        let app_chunk = app.clone();
        let app_finish = app.clone();

        update
            .download_and_install(
                move |chunk_length, content_length| {
                    let total = downloaded_chunk
                        .fetch_add(chunk_length as u64, Ordering::Relaxed)
                        .saturating_add(chunk_length as u64);
                    let progress = UpdaterProgressEvent {
                        stage: "downloading".to_string(),
                        chunk_length,
                        downloaded_bytes: total,
                        content_length,
                    };
                    let _ = app_chunk.emit(UPDATER_PROGRESS_EVENT, &progress);
                },
                move || {
                    let total = downloaded_finish.load(Ordering::Relaxed);
                    let progress = UpdaterProgressEvent {
                        stage: "installing".to_string(),
                        chunk_length: 0,
                        downloaded_bytes: total,
                        content_length: Some(total),
                    };
                    let _ = app_finish.emit(UPDATER_PROGRESS_EVENT, &progress);
                },
            )
            .await
            .map_err(|err| format!("Failed to download and install update: {err}"))?;

        let total = downloaded.load(Ordering::Relaxed);
        let restarting = UpdaterProgressEvent {
            stage: "restarting".to_string(),
            chunk_length: 0,
            downloaded_bytes: total,
            content_length: Some(total),
        };
        let _ = app.emit(UPDATER_PROGRESS_EVENT, &restarting);
        app.restart();
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Err("Auto-updater is only supported on desktop platforms".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_check_result_serde_matches_ts_contract() {
        let none_available = UpdateCheckResult {
            available: false,
            version: None,
            notes: None,
        };
        let none_json = serde_json::to_value(&none_available).expect("serialize unavailable");
        assert_eq!(none_json, serde_json::json!({ "available": false }));
        assert_eq!(
            serde_json::from_value::<UpdateCheckResult>(none_json).expect("roundtrip unavailable"),
            none_available
        );

        let available = UpdateCheckResult {
            available: true,
            version: Some("0.2.0".to_string()),
            notes: Some("Bug fixes and Aero polish".to_string()),
        };
        let available_json = serde_json::to_value(&available).expect("serialize available");
        assert_eq!(
            available_json,
            serde_json::json!({
                "available": true,
                "version": "0.2.0",
                "notes": "Bug fixes and Aero polish"
            })
        );
        assert_eq!(
            serde_json::from_value::<UpdateCheckResult>(available_json)
                .expect("roundtrip available"),
            available
        );
    }

    #[test]
    fn updater_progress_event_uses_camel_case_wire_keys() {
        let progress = UpdaterProgressEvent {
            stage: "downloading".to_string(),
            chunk_length: 4096,
            downloaded_bytes: 8192,
            content_length: Some(65536),
        };
        let val = serde_json::to_value(&progress).expect("serialize progress");
        assert_eq!(
            val,
            serde_json::json!({
                "stage": "downloading",
                "chunkLength": 4096,
                "downloadedBytes": 8192,
                "contentLength": 65536
            })
        );
    }
}
