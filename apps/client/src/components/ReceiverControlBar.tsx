import type { ActivePresenceStatus } from "@media-share/shared";
import type { WsConnectionStatus } from "../services/wsClient";
import { BellIcon, StatusOrb, VolumeIcon } from "./RetroIcons";

interface ReceiverControlBarProps {
  volume: number;
  muted: boolean;
  presence: ActivePresenceStatus;
  autostartEnabled: boolean;
  isTauri: boolean;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  checkingUpdate: boolean;
  updateFeedback: string | null;
  onVolumeChange: (nextVolume: number) => void;
  onToggleMute: () => void;
  onTogglePresence: () => void;
  onToggleAutostart: (enabled: boolean) => void;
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
  presence,
  autostartEnabled,
  isTauri,
  wsStatus,
  clockRttMs,
  checkingUpdate,
  updateFeedback,
  onVolumeChange,
  onToggleMute,
  onTogglePresence,
  onToggleAutostart,
  onCheckUpdates,
}: ReceiverControlBarProps) {
  const volumePercent = Math.round(volume * 100);

  return (
    <footer className="receiver-bar" aria-label="Sterowanie odbiornikiem">
      <div className="receiver-group">
        <button
          type="button"
          className={`aero-btn aero-btn-sm ${muted ? "aero-btn-danger" : ""}`}
          onClick={onToggleMute}
          title={muted ? "Wyłącz wyciszenie" : "Wycisz lokalnie"}
        >
          <VolumeIcon muted={muted} volume={volume} size={16} />
          <span>{muted ? "Wyciszono" : `${volumePercent}%`}</span>
        </button>

        <input
          type="range"
          aria-label="Głośność lokalna"
          className="aero-volume-slider"
          min={0}
          max={100}
          step={1}
          value={muted ? 0 : volumePercent}
          onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
        />

        <button
          type="button"
          className={`aero-btn aero-btn-sm ${presence === "afk" ? "aero-btn-amber" : "aero-btn-green"}`}
          onClick={onTogglePresence}
          title="Wstrzymaj powiadomienia overlay i ustaw status Nie przeszkadzać / AFK"
        >
          <StatusOrb status={presence} size={12} />
          <span>
            {presence === "afk"
              ? "AFK / Nie przeszkadzać (Overlay wstrzymany)"
              : "Dostępny (Online)"}
          </span>
        </button>
      </div>

      <div className="receiver-group">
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

        <button
          type="button"
          className="aero-btn aero-btn-sm"
          disabled={checkingUpdate}
          onClick={onCheckUpdates}
        >
          <BellIcon size={14} />
          <span>{checkingUpdate ? "Sprawdzanie..." : "Sprawdź aktualizacje"}</span>
        </button>

        {updateFeedback && (
          <span className="aero-pill">{updateFeedback}</span>
        )}

        <span
          className="aero-pill"
          title={`Synchronizacja zegara (RTT: ${clockRttMs} ms)`}
        >
          <StatusOrb
            status={wsStatus === "connected" ? "online" : wsStatus === "disconnected" ? "offline" : "afk"}
            size={10}
          />
          <span>
            {WS_LABELS[wsStatus]}
            {wsStatus === "connected" && clockRttMs > 0 ? ` · ${clockRttMs}ms` : ""}
          </span>
        </span>
      </div>
    </footer>
  );
}
