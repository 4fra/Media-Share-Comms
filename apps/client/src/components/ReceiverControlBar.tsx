import type { ActivePresenceStatus } from "@media-share/shared";
import type { AeroTheme } from "../services/storage";
import type { WsConnectionStatus } from "../services/wsClient";
import { CLIENT_VERSION_DISPLAY } from "../utils/mediaLimits";
import { BellIcon, StatusOrb, VolumeIcon } from "./RetroIcons";

interface ReceiverControlBarProps {
  volume: number;
  muted: boolean;
  sfxVolume: number;
  theme: AeroTheme;
  presence: ActivePresenceStatus;
  autostartEnabled: boolean;
  contextMenuSupported: boolean;
  contextMenuEnabled: boolean;
  contextMenuTargets: string[];
  isTauri: boolean;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  clockOffsetMs: number;
  checkingUpdate: boolean;
  updateFeedback: string | null;
  onVolumeChange: (nextVolume: number) => void;
  onToggleMute: () => void;
  onSfxVolumeChange: (nextSfxVolume: number) => void;
  onToggleTheme: () => void;
  onTogglePresence: () => void;
  onToggleAutostart: (enabled: boolean) => void;
  onToggleContextMenu: (enabled: boolean) => void;
  onCheckUpdates: () => void;
}

const WS_LABELS: Record<WsConnectionStatus, string> = {
  connected: "Połączono",
  connecting: "Łączenie...",
  authenticating: "Autoryzacja...",
  reconnecting: "Ponowne łączenie...",
  disconnected: "Rozłączono",
};

export function ReceiverControlBar({
  volume,
  muted,
  sfxVolume,
  theme,
  presence,
  autostartEnabled,
  contextMenuSupported,
  contextMenuEnabled,
  contextMenuTargets,
  isTauri,
  wsStatus,
  clockRttMs,
  clockOffsetMs,
  checkingUpdate,
  updateFeedback,
  onVolumeChange,
  onToggleMute,
  onSfxVolumeChange,
  onToggleTheme,
  onTogglePresence,
  onToggleAutostart,
  onToggleContextMenu,
  onCheckUpdates,
}: ReceiverControlBarProps) {
  const volumePercent = Math.round(volume * 100);
  const sfxPercent = Math.round(sfxVolume * 100);
  const signedOffset = `${clockOffsetMs >= 0 ? "+" : ""}${clockOffsetMs}ms`;

  return (
    <footer className="receiver-bar" aria-label="Sterowanie odbiornikiem">
      <div className="receiver-group">
        <button
          type="button"
          className={`aero-btn aero-btn-sm ${muted ? "aero-btn-danger" : ""}`}
          onClick={onToggleMute}
          title={muted ? "Wyłącz wyciszenie klipów" : "Wycisz klipy lokalnie"}
        >
          <VolumeIcon muted={muted} volume={volume} size={16} />
          <span>{muted ? "Wyciszono" : `${volumePercent}%`}</span>
        </button>

        <input
          type="range"
          aria-label="Głośność lokalna klipów"
          className="aero-volume-slider"
          min={0}
          max={100}
          step={1}
          value={muted ? 0 : volumePercent}
          onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
        />

        <div
          className="sfx-group"
          title={`Głośność dźwięków UI / toastów / Nudge: ${sfxPercent}% (niezależna od klipów)`}
        >
          <BellIcon size={14} />
          <span className="queue-sub" style={{ fontWeight: 700 }}>
            SFX {sfxPercent}%
          </span>
          <input
            type="range"
            aria-label="Głośność powiadomień SFX"
            className="aero-volume-slider aero-sfx-slider"
            min={0}
            max={100}
            step={1}
            value={sfxPercent}
            onChange={(e) => onSfxVolumeChange(Number(e.target.value) / 100)}
          />
        </div>

        <button
          type="button"
          className={`aero-btn aero-btn-sm ${presence === "afk" ? "aero-btn-amber" : "aero-btn-green"}`}
          onClick={onTogglePresence}
          title="Wstrzymaj powiadomienia overlay / Nudge i ustaw status Nie przeszkadzać / AFK"
        >
          <StatusOrb status={presence} size={12} />
          <span>
            {presence === "afk"
              ? "AFK / Nie przeszkadzać"
              : "Dostępny (Online)"}
          </span>
        </button>
      </div>

      <div className="receiver-group">
        <button
          type="button"
          className="aero-btn aero-btn-sm"
          onClick={onToggleTheme}
          title={
            theme === "dark"
              ? "Przełącz na jasny motyw Vista Glass"
              : "Przełącz na ciemny motyw Dark Aero"
          }
        >
          <span>{theme === "dark" ? "🌙 Dark Aero" : "🪟 Vista Glass"}</span>
        </button>

        <label
          className="autostart-check"
          title={
            isTauri
              ? "Uruchamiaj w zasobniku przy starcie systemu"
              : "Autostart wymaga aplikacji desktopowej Tauri"
          }
        >
          <input
            type="checkbox"
            checked={autostartEnabled}
            disabled={!isTauri}
            onChange={(e) => onToggleAutostart(e.target.checked)}
          />
          <span>Autostart</span>
        </label>

        <label
          className="autostart-check"
          title={
            !isTauri
              ? "Menu kontekstowe PPM wymaga aplikacji desktopowej Tauri"
              : contextMenuSupported
                ? contextMenuTargets.length > 0
                  ? `Aktywne w: ${contextMenuTargets.join(", ")}`
                  : "Dodaj opcję „Wyślij do Media Share Comms” pod prawym przyciskiem myszy na plikach"
                : "Integracja menu kontekstowego PPM jest dostępna na Windows i Linux"
          }
        >
          <input
            type="checkbox"
            checked={contextMenuEnabled}
            disabled={!isTauri || !contextMenuSupported}
            onChange={(e) => onToggleContextMenu(e.target.checked)}
          />
          <span>Menu PPM</span>
        </label>

        <button
          type="button"
          className="aero-btn aero-btn-sm"
          disabled={checkingUpdate}
          onClick={onCheckUpdates}
        >
          <BellIcon size={14} />
          <span>{checkingUpdate ? "Sprawdzanie..." : "Aktualizacje"}</span>
        </button>

        {updateFeedback && (
          <span className="aero-pill update-feedback-pill" title={updateFeedback}>
            <span className="update-feedback-text">{updateFeedback}</span>
          </span>
        )}

        <span
          className="aero-pill diag-pill"
          title={`Diagnostyka: WS=${WS_LABELS[wsStatus]}, RTT=${clockRttMs}ms, clockOffsetMs=${signedOffset}, klient=${CLIENT_VERSION_DISPLAY}`}
        >
          <StatusOrb
            status={wsStatus === "connected" ? "online" : wsStatus === "disconnected" ? "offline" : "afk"}
            size={10}
          />
          <span>
            {WS_LABELS[wsStatus]} · {clockRttMs}ms · Δt {signedOffset} · {CLIENT_VERSION_DISPLAY}
          </span>
        </span>
      </div>
    </footer>
  );
}
