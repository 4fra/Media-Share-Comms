import type { ActivePresenceStatus, PlaybackPayload } from "@media-share/shared";

export interface OverlayPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
}

/**
 * Frozen contract between `tauri-native` (implementation owner) and
 * `client-ui` (consumer) for Stage 2 parallel swarm execution.
 */
export interface NativeBridge {
  isTauriRuntime(): boolean;
  getAutostartEnabled(): Promise<boolean>;
  setAutostartEnabled(enabled: boolean): Promise<void>;
  showOverlay(payload: PlaybackPayload): Promise<void>;
  hideOverlay(): Promise<void>;
  getOverlayPosition(): Promise<OverlayPosition | null>;
  saveOverlayPosition(pos: OverlayPosition): Promise<void>;
  setPresenceInTray(status: ActivePresenceStatus): Promise<void>;
  setVolumeInTray(volume: number, muted: boolean): Promise<void>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  installAvailableUpdate(): Promise<void>;
}

/**
 * Stage 1 no-op fallback bridge; `tauri-native` replaces internals in Stage 2
 * while preserving the exact `NativeBridge` interface.
 */
export const nativeBridge: NativeBridge = {
  isTauriRuntime() {
    return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  },
  async getAutostartEnabled() {
    return false;
  },
  async setAutostartEnabled(_enabled) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async showOverlay(_payload) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async hideOverlay() {
    // Implemented by `tauri-native` in Stage 2.
  },
  async getOverlayPosition() {
    return null;
  },
  async saveOverlayPosition(_pos) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async setPresenceInTray(_status) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async setVolumeInTray(_volume, _muted) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async checkForUpdates() {
    return { available: false };
  },
  async installAvailableUpdate() {
    // Implemented by `tauri-native` in Stage 2.
  },
};
