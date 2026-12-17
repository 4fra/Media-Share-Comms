import type { ActivePresenceStatus, PlaybackPayload } from "@media-share/shared";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import type { AeroTheme } from "./storage";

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
 * `client-ui` (consumer) for Stage 2 parallel swarm execution, extended with
 * UI-level theme synchronization in `feat/v0.1-qol`.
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

  // Theme sync between Main and Overlay windows
  broadcastTheme(theme: AeroTheme): Promise<void>;
  onThemeChange(handler: (theme: AeroTheme) => void): Unsubscribe;

  // Two-way Tray <-> Main Window sync (AFK/DND, volume/mute, update trigger)
  setPresenceInTray(status: ActivePresenceStatus): Promise<void>;
  setVolumeInTray(volume: number, muted: boolean): Promise<void>;
  onTrayAction(handler: (action: TrayActionEvent) => void): Unsubscribe;

  // Ed25519 signed auto-updater
  checkForUpdates(): Promise<UpdateCheckResult>;
  installAvailableUpdate(): Promise<void>;
}

const OVERLAY_BROADCAST_CHANNEL = "media-share-comms:overlay-commands";
const THEME_BROADCAST_CHANNEL = "media-share-comms:theme";
const OVERLAY_POSITION_STORAGE_KEY = "media-share-comms:overlay-position";
const THEME_STORAGE_KEY = "msc:theme";
const OVERLAY_COMMAND_EVENT = "overlay:command";
const THEME_CHANGE_EVENT = "ui:theme";
const TRAY_ACTION_EVENT = "tray:action";
const OVERLAY_WINDOW_LABEL = "overlay";
const MAIN_WINDOW_LABEL = "main";

function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function subscribeTauriEvent<T>(
  eventName: string,
  targetLabel: string,
  handler: (payload: T) => void,
): Unsubscribe {
  let disposed = false;
  let unlisten: UnlistenFn | null = null;

  void listen<T>(
    eventName,
    (event) => {
      if (!disposed) {
        handler(event.payload);
      }
    },
    { target: targetLabel },
  )
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {
      // Ignore subscription failures if the webview tears down before registration completes.
    });

  return () => {
    disposed = true;
    if (unlisten !== null) {
      const release = unlisten;
      unlisten = null;
      release();
    }
  };
}

function parseOverlayPosition(raw: string | null): OverlayPosition | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const candidate = parsed as Partial<Record<keyof OverlayPosition, unknown>>;
    if (
      typeof candidate.x === "number" &&
      Number.isFinite(candidate.x) &&
      typeof candidate.y === "number" &&
      Number.isFinite(candidate.y) &&
      typeof candidate.width === "number" &&
      Number.isFinite(candidate.width) &&
      typeof candidate.height === "number" &&
      Number.isFinite(candidate.height)
    ) {
      return {
        x: Math.round(candidate.x),
        y: Math.round(candidate.y),
        width: Math.max(1, Math.round(candidate.width)),
        height: Math.max(1, Math.round(candidate.height)),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Tauri v2 native IPC/event bridge with full browser-safe fallbacks when
 * running outside the desktop shell (`vite dev` / Vitest).
 */
export const nativeBridge: NativeBridge = {
  isTauriRuntime() {
    return isTauriEnvironment();
  },

  async getAutostartEnabled() {
    if (!isTauriEnvironment()) {
      return false;
    }
    return isAutostartEnabled();
  },

  async setAutostartEnabled(enabled) {
    if (!isTauriEnvironment()) {
      return;
    }
    if (enabled) {
      await enableAutostart();
    } else {
      await disableAutostart();
    }
  },

  async showOverlay(payload) {
    if (isTauriEnvironment()) {
      await invoke<void>("show_overlay", { payload });
      return;
    }
    await nativeBridge.sendOverlayCommand({ type: "prepare", payload });
  },

  async hideOverlay() {
    if (isTauriEnvironment()) {
      await invoke<void>("hide_overlay");
      return;
    }
    await nativeBridge.sendOverlayCommand({ type: "stop" });
  },

  async getOverlayPosition() {
    if (isTauriEnvironment()) {
      return invoke<OverlayPosition | null>("get_overlay_position");
    }
    if (typeof localStorage === "undefined") {
      return null;
    }
    try {
      return parseOverlayPosition(localStorage.getItem(OVERLAY_POSITION_STORAGE_KEY));
    } catch {
      return null;
    }
  },

  async saveOverlayPosition(pos) {
    if (isTauriEnvironment()) {
      await invoke<OverlayPosition>("save_overlay_position", { pos });
      return;
    }
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(OVERLAY_POSITION_STORAGE_KEY, JSON.stringify(pos));
      } catch {
        // Ignore storage quota or restricted browser context errors.
      }
    }
  },

  async sendOverlayCommand(command) {
    if (isTauriEnvironment()) {
      await invoke<void>("send_overlay_command", { command });
      return;
    }
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL);
      channel.postMessage(command);
      channel.close();
    }
  },

  onOverlayCommand(handler) {
    if (isTauriEnvironment()) {
      return subscribeTauriEvent<OverlayCommandEvent>(
        OVERLAY_COMMAND_EVENT,
        OVERLAY_WINDOW_LABEL,
        handler,
      );
    }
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

  async broadcastTheme(theme) {
    if (isTauriEnvironment()) {
      try {
        await emitTo(OVERLAY_WINDOW_LABEL, THEME_CHANGE_EVENT, { theme });
      } catch {
        // Ignore if overlay webview is not yet listening.
      }
    }
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(THEME_BROADCAST_CHANNEL);
      channel.postMessage(theme);
      channel.close();
    }
  },

  onThemeChange(handler) {
    const cleanups: Unsubscribe[] = [];

    if (isTauriEnvironment()) {
      cleanups.push(
        subscribeTauriEvent<{ theme?: unknown }>(
          THEME_CHANGE_EVENT,
          OVERLAY_WINDOW_LABEL,
          (payload) => {
            if (payload?.theme === "dark" || payload?.theme === "vista") {
              handler(payload.theme);
            }
          },
        ),
      );
    }

    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(THEME_BROADCAST_CHANNEL);
      const listener = (event: MessageEvent<unknown>) => {
        if (event.data === "dark" || event.data === "vista") {
          handler(event.data);
        }
      };
      channel.addEventListener("message", listener);
      cleanups.push(() => {
        channel.removeEventListener("message", listener);
        channel.close();
      });
    }

    if (typeof window !== "undefined") {
      const storageListener = (event: StorageEvent) => {
        if (event.key === THEME_STORAGE_KEY) {
          handler(event.newValue === "dark" ? "dark" : "vista");
        }
      };
      window.addEventListener("storage", storageListener);
      cleanups.push(() => {
        window.removeEventListener("storage", storageListener);
      });
    }

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  },

  async setPresenceInTray(status) {
    if (!isTauriEnvironment()) {
      return;
    }
    await invoke<void>("set_presence_in_tray", { status });
  },

  async setVolumeInTray(volume, muted) {
    if (!isTauriEnvironment()) {
      return;
    }
    await invoke<void>("set_volume_in_tray", { volume, muted });
  },

  onTrayAction(handler) {
    if (!isTauriEnvironment()) {
      return () => {};
    }
    return subscribeTauriEvent<TrayActionEvent>(
      TRAY_ACTION_EVENT,
      MAIN_WINDOW_LABEL,
      handler,
    );
  },

  async checkForUpdates() {
    if (!isTauriEnvironment()) {
      return { available: false };
    }
    return invoke<UpdateCheckResult>("check_update");
  },

  async installAvailableUpdate() {
    if (!isTauriEnvironment()) {
      return;
    }
    await invoke<void>("install_update");
  },
};
