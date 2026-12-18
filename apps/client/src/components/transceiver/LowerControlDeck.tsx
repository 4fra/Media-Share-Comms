import type { ActivePresenceStatus } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { TactileKey } from "../hardware/TactileKey";

export interface LowerControlDeckProps {
  volume: number;
  muted: boolean;
  sfxVolume: number;
  presence: ActivePresenceStatus;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  onVolumeChange: (volume: number) => void;
  onSfxVolumeChange: (sfxVolume: number) => void;
  onTogglePresence: () => void;
}

export function LowerControlDeck({
  volume,
  muted,
  sfxVolume,
  presence,
  wsStatus,
  clockRttMs,
  onVolumeChange,
  onSfxVolumeChange,
  onTogglePresence,
}: LowerControlDeckProps) {
  const volumePercent = muted ? 0 : Math.round(volume * 100);
  const sfxPercent = Math.round(sfxVolume * 100);

  const connectionTooltip =
    wsStatus === "connected"
      ? `Połączono · ${clockRttMs}ms · v0.1.0`
      : wsStatus === "connecting"
        ? "Łączenie... · v0.1.0"
        : "Rozłączono · v0.1.0";

  const presenceLed: "green" | "amber" | "red" =
    wsStatus === "disconnected"
      ? "red"
      : wsStatus === "connecting"
        ? "amber"
        : presence === "online"
          ? "green"
          : "amber";

  return (
    <div
      style={{
        height: 44,
        flexShrink: 0,
        display: "grid",
        gridTemplateColumns: "1fr 1fr auto",
        alignItems: "center",
        gap: 10,
        padding: "2px 2px 0",
      }}
    >
      {/* Slim Volume Slider */}
      <div className="hw-mini-slider">
        <div className="hw-mini-slider-head">
          <span className="hw-silkscreen" style={{ fontSize: 9 }}>
            Głośność
          </span>
          <span className="hw-mini-slider-val">{volumePercent}%</span>
        </div>
        <input
          type="range"
          aria-label="Głośność"
          min={0}
          max={100}
          value={volumePercent}
          onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
          className="hw-mini-slider-input"
        />
      </div>

      {/* Slim SFX Slider */}
      <div className="hw-mini-slider">
        <div className="hw-mini-slider-head">
          <span className="hw-silkscreen" style={{ fontSize: 9 }}>
            SFX
          </span>
          <span className="hw-mini-slider-val">{sfxPercent}%</span>
        </div>
        <input
          type="range"
          aria-label="Efekty SFX"
          min={0}
          max={100}
          value={sfxPercent}
          onChange={(e) => onSfxVolumeChange(Number(e.target.value) / 100)}
          className="hw-mini-slider-input"
        />
      </div>

      {/* Single Presence + Connection State Toggle */}
      <TactileKey
        type="button"
        active={presence === "online" && wsStatus === "connected"}
        led={presenceLed}
        onClick={onTogglePresence}
        title={connectionTooltip}
        style={{
          minHeight: 30,
          padding: "2px 9px",
          fontSize: 9,
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
      >
        {presence === "online" ? "Dostępny" : "Zaraz wracam"}
      </TactileKey>
    </div>
  );
}
