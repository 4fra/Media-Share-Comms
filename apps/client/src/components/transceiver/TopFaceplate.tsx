import { ChassisPlate } from "../hardware/ChassisPlate";
import { LcdBay } from "../hardware/LcdBay";
import { TactileKey } from "../hardware/TactileKey";

export interface TopFaceplateProps {
  activeRoomName: string | null;
  activeRoomHasPassword: boolean;
  maxClipSec: number | null;
  nudgeCooldownSec: number;
  nudgeBusy: boolean;
  canModerate: boolean;
  isAdmin: boolean;
  onSendNudge: () => void;
  onOpenSettings: () => void;
}

export function TopFaceplate({
  activeRoomName,
  activeRoomHasPassword,
  maxClipSec,
  nudgeCooldownSec,
  nudgeBusy,
  isAdmin,
  onSendNudge,
  onOpenSettings,
}: TopFaceplateProps) {
  const lcdSummary = activeRoomName
    ? `${activeRoomHasPassword ? "[ZABL.] " : ""}${activeRoomName} · maks. ${maxClipSec ?? 60}s`
    : "Brak aktywnego pokoju";

  return (
    <ChassisPlate
      variant="brushed"
      style={{
        height: 44,
        padding: "0 12px",
        display: "grid",
        gridTemplateColumns: "auto 1fr auto",
        alignItems: "center",
        gap: 14,
        flexShrink: 0,
      }}
    >
      <span
        className="hw-silkscreen"
        style={{
          color: "#d6dce2",
          fontSize: 11,
          whiteSpace: "nowrap",
        }}
      >
        Media Share Comms
      </span>

      <div style={{ display: "flex", justifyContent: "center", minWidth: 0 }}>
        <LcdBay
          style={{
            minWidth: 260,
            maxWidth: 460,
            width: "100%",
          }}
        >
          <div
            style={{
              fontSize: 12,
              lineHeight: 1.1,
              textAlign: "center",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {lcdSummary}
          </div>
        </LcdBay>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <TactileKey
          variant="alert"
          disabled={!activeRoomName || nudgeCooldownSec > 0 || nudgeBusy}
          onClick={onSendNudge}
          style={{ minHeight: 28, padding: "4px 10px", whiteSpace: "nowrap" }}
          title={
            nudgeCooldownSec > 0
              ? `Odczekaj ${nudgeCooldownSec}s przed kolejnym szturchnięciem`
              : "Szturchnij wszystkich w pokoju"
          }
        >
          {nudgeCooldownSec > 0 ? `Szturchnij (${nudgeCooldownSec}s)` : "Szturchnij"}
        </TactileKey>

        <TactileKey
          variant="default"
          onClick={onOpenSettings}
          style={{ minHeight: 28, padding: "4px 10px", whiteSpace: "nowrap" }}
        >
          {isAdmin ? "Ustawienia / Admin" : "Ustawienia"}
        </TactileKey>
      </div>
    </ChassisPlate>
  );
}
