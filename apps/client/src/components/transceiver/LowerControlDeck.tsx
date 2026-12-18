import type { ActivePresenceStatus } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { HardwareFader } from "../hardware/HardwareFader";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";

export interface LowerControlDeckProps {
  hasActiveRoom: boolean;
  nudgeCooldownSec: number;
  nudgeBusy: boolean;
  volume: number;
  muted: boolean;
  sfxVolume: number;
  presence: ActivePresenceStatus;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  onSendNudge: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onSfxVolumeChange: (sfxVolume: number) => void;
  onTogglePresence: () => void;
}

export function LowerControlDeck({
  hasActiveRoom,
  nudgeCooldownSec,
  nudgeBusy,
  volume,
  muted,
  sfxVolume,
  presence,
  wsStatus,
  clockRttMs,
  onSendNudge,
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
        padding: "8px 10px 8px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        flexShrink: 0,
      }}
    >
      {/* Tactile PTT Guard Housing around Szturchnij + Mute */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="hw-silkscreen" style={{ fontSize: 8, opacity: 0.78 }}>
          Sterowanie
        </span>
        <div className="hw-ptt-housing">
          <TactileKey
            type="button"
            variant="alert"
            disabled={!hasActiveRoom || nudgeCooldownSec > 0 || nudgeBusy}
            onClick={onSendNudge}
            style={{
              flex: 1,
              minHeight: 36,
              fontSize: 11,
              letterSpacing: "0.11em",
              whiteSpace: "nowrap",
            }}
            title={
              nudgeCooldownSec > 0
                ? `Odczekaj ${nudgeCooldownSec}s przed kolejnym szturchnięciem`
                : "Szturchnij wszystkich w pokoju"
            }
          >
            {nudgeCooldownSec > 0 ? `Szturchnij (${nudgeCooldownSec}s)` : "Szturchnij"}
          </TactileKey>

          <TactileKey
            type="button"
            active={muted}
            led={muted ? "red" : "off"}
            onClick={onToggleMute}
            style={{
              minHeight: 36,
              padding: "4px 10px",
              fontSize: 9,
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
            title={muted ? "Wyłącz wyciszenie" : "Wycisz dźwięk"}
          >
            {muted ? "Wyciszony" : "Wycisz"}
          </TactileKey>
        </div>
      </div>

      {/* Two Clean Hardware Faders (No Split Labels) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 10,
          alignItems: "start",
        }}
      >
        <HardwareFader
          label="Głośność"
          value={volumePercent}
          min={0}
          max={100}
          onChange={(val) => onVolumeChange(val / 100)}
          className="hw-fader--deck"
        />

        <HardwareFader
          label="Efekty (SFX)"
          value={sfxPercent}
          min={0}
          max={100}
          onChange={(val) => onSfxVolumeChange(val / 100)}
          className="hw-fader--deck"
        />
      </div>

      <hr className="hw-seam" />

      {/* Bottom Row: Presence Toggle + Telemetry */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <TactileKey
          type="button"
          active={presence === "online"}
          led={presence === "online" ? "green" : "amber"}
          onClick={onTogglePresence}
          style={{
            minHeight: 24,
            padding: "2px 8px",
            fontSize: 9,
            whiteSpace: "nowrap",
          }}
        >
          {presence === "online" ? "Dostępny" : "Zaraz wracam"}
        </TactileKey>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            minWidth: 0,
          }}
        >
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
            style={{
              whiteSpace: "nowrap",
              fontSize: 9,
              letterSpacing: "0.06em",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {connectionLabel}
          </span>
        </div>
      </div>
    </ChassisPlate>
  );
}
