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
        padding: "7px 9px 6px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flexShrink: 0,
      }}
    >
      {/* Full-width Chunky Yellow Szturchnij Call Key */}
      <div className="hw-ptt-housing">
        <TactileKey
          type="button"
          variant="alert"
          disabled={!hasActiveRoom || nudgeCooldownSec > 0 || nudgeBusy}
          onClick={onSendNudge}
          style={{
            width: "100%",
            minHeight: 34,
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
      </div>

      {/* Tightly Packed Głośność + Efekty (SFX) Faders */}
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

      {/* Bottom 1-line Presence Toggle + Telemetry */}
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
