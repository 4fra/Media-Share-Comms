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
 * Events emitted from the native system tray menu back to the main React UI
 * for two-way state sync (mute, AFK/DND, check updates, focus window).
 */
export type TrayActionEvent =
  | { type: "toggle_mute" }
  | { type: "set_presence"; status: ActivePresenceStatus }
  | { type: "check_updates" }
  | { type: "focus_main" };

/**
 * Commands sent from the main window / Rust shell to the dedicated non-closable
 * overlay window (`?window=overlay`).
 */
export type OverlayCommandEvent =
  | { type: "prepare"; payload: PlaybackPayload }
  | { type: "start"; payload: PlaybackPayload; clockOffsetMs: number }
  | { type: "stop" }
  | { type: "set_audio"; volume: number; muted: boolean };

export type Unsubscribe = () => void;

/**
 * Frozen contract between `tauri-native` (implementation owner) and
 * `client-ui` (consumer) for Stage 2 parallel swarm execution.
 */
export interface NativeBridge {
  isTauriRuntime(): boolean;

  // Autostart
  getAutostartEnabled(): Promise<boolean>;
  setAutostartEnabled(enabled: boolean): Promise<void>;

  // Overlay lifecycle, positioning, and Main -> Overlay command channel
  showOverlay(payload: PlaybackPayload): Promise<void>;
  hideOverlay(): Promise<void>;
  getOverlayPosition(): Promise<OverlayPosition | null>;
  saveOverlayPosition(pos: OverlayPosition): Promise<void>;
  sendOverlayCommand(command: OverlayCommandEvent): Promise<void>;
  onOverlayCommand(handler: (command: OverlayCommandEvent) => void): Unsubscribe;

  // Two-way Tray <-> Main Window sync (AFK/DND, volume/mute, update trigger)
  setPresenceInTray(status: ActivePresenceStatus): Promise<void>;
  setVolumeInTray(volume: number, muted: boolean): Promise<void>;
  onTrayAction(handler: (action: TrayActionEvent) => void): Unsubscribe;

  // Ed25519 signed auto-updater
  checkForUpdates(): Promise<UpdateCheckResult>;
  installAvailableUpdate(): Promise<void>;
}

const OVERLAY_BROADCAST_CHANNEL = "media-share-comms:overlay-commands";

/**
 * Stage 1 browser-safe fallback bridge; `tauri-native` replaces internals in
 * Stage 2 with Tauri v2 IPC/events while preserving the exact `NativeBridge`
 * interface and browser fallbacks.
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
  async showOverlay(payload) {
    await nativeBridge.sendOverlayCommand({ type: "prepare", payload });
  },
  async hideOverlay() {
    await nativeBridge.sendOverlayCommand({ type: "stop" });
  },
  async getOverlayPosition() {
    return null;
  },
  async saveOverlayPosition(_pos) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async sendOverlayCommand(command) {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL);
      channel.postMessage(command);
      channel.close();
    }
  },
  onOverlayCommand(handler) {
    if (typeof BroadcastChannel === "undefined") {
      return () => {};
    }
    const channel = new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL);
    const listener = (event: MessageEvent<OverlayCommandEvent>) => {
      handler(event.data);
    };
    channel.addEventListener("message", listener);
    return () => {
      channel.removeEventListener("message", listener);
      channel.close();
    };
  },
  async setPresenceInTray(_status) {
    // Implemented by `tauri-native` in Stage 2.
  },
  async setVolumeInTray(_volume, _muted) {
    // Implemented by `tauri-native` in Stage 2.
  },
  onTrayAction(_handler) {
    // Implemented by `tauri-native` in Stage 2 via Tauri event listener.
    return () => {};
  },
  async checkForUpdates() {
    return { available: false };
  },
  async installAvailableUpdate() {
    // Implemented by `tauri-native` in Stage 2.
  },
};
