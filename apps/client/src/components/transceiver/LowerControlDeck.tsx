import type { ActivePresenceStatus } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { HardwareFader } from "../hardware/HardwareFader";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";

export interface LowerControlDeckProps {
  volume: number;
  muted: boolean;
  sfxVolume: number;
  presence: ActivePresenceStatus;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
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
  onToggleMute,
  onSfxVolumeChange,
  onTogglePresence,
}: LowerControlDeckProps) {
  const volumePercent = muted ? 0 : Math.round(volume * 100);
  const sfxPercent = Math.round(sfxVolume * 100);

  const connectionLabel =
    wsStatus === "connected"
      ? `Połączono · ${clockRttMs}ms · v0.1.0`
      : wsStatus === "connecting"
        ? "Łączenie... · v0.1.0"
        : "Rozłączono · v0.1.0";

  return (
    <ChassisPlate
      variant="brushed"
      style={{
        height: 40,
        padding: "0 12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        flexShrink: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16, flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, width: 195 }}>
          <HardwareFader
            label="Głośność"
            value={volumePercent}
            min={0}
            max={100}
            onChange={(val) => onVolumeChange(val / 100)}
            className="hw-fader--compact"
            style={{ width: "100%" }}
          />
          <TactileKey
            active={muted}
            led={muted ? "red" : "off"}
            onClick={onToggleMute}
            style={{ minHeight: 24, padding: "2px 7px", fontSize: 9, whiteSpace: "nowrap" }}
            title={muted ? "Wyłącz wyciszenie" : "Wycisz"}
          >
            {muted ? "Wycisz." : "Audio"}
          </TactileKey>
        </div>

        <div style={{ width: 175 }}>
          <HardwareFader
            label="Efekty (SFX)"
            value={sfxPercent}
            min={0}
            max={100}
            onChange={(val) => onSfxVolumeChange(val / 100)}
            className="hw-fader--compact"
            style={{ width: "100%" }}
          />
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
        <TactileKey
          active={presence === "online"}
          led={presence === "online" ? "green" : "amber"}
          onClick={onTogglePresence}
          style={{ minHeight: 26, padding: "3px 10px", whiteSpace: "nowrap" }}
        >
          {presence === "online" ? "Dostępny" : "Zaraz wracam"}
        </TactileKey>

        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <LedPip
            state={
              wsStatus === "connected"
                ? "green"
                : wsStatus === "connecting"
                  ? "amber"
                  : "red"
            }
          />
          <span
            className="hw-silkscreen"
            style={{ whiteSpace: "nowrap", fontSize: 9 }}
          >
            {connectionLabel}
          </span>
        </div>
      </div>
    </ChassisPlate>
  );
}
