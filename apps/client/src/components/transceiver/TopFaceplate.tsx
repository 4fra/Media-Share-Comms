import type { RoomSummary } from "@media-share/shared";
import { LcdBay } from "../hardware/LcdBay";
import { TactileKey } from "../hardware/TactileKey";

export interface TopFaceplateProps {
  rooms: RoomSummary[];
  activeRoom: RoomSummary | null;
  memberCount: number;
  onSelectRoom: (room: RoomSummary) => void;
  onOpenCreateRoom: () => void;
  onFocusRoomsTab?: () => void;
}

export function TopFaceplate({
  rooms,
  activeRoom,
  memberCount,
  onSelectRoom,
  onOpenCreateRoom,
  onFocusRoomsTab,
}: TopFaceplateProps) {
  const canCycle = rooms.length > 1;
  const activeIndex = activeRoom
    ? rooms.findIndex((room) => room.id === activeRoom.id)
    : -1;

  const handleCycle = (delta: -1 | 1) => {
    if (!canCycle) {
      return;
    }
    const baseIndex = activeIndex >= 0 ? activeIndex : 0;
    const nextIndex = (baseIndex + delta + rooms.length) % rooms.length;
    const nextRoom = rooms[nextIndex];
    if (nextRoom) {
      onSelectRoom(nextRoom);
    }
  };

  const roomLabel = activeRoom
    ? `${activeRoom.hasPassword ? "* " : ""}${activeRoom.name} · ${memberCount} os. · ${activeRoom.maxClipSec}s`
    : "Brak pokoju";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 5,
        flexShrink: 0,
      }}
    >
      <TactileKey
        type="button"
        disabled={!canCycle}
        onClick={() => handleCycle(-1)}
        style={{
          minHeight: 28,
          minWidth: 26,
          padding: "2px 6px",
          fontSize: 10,
          flexShrink: 0,
        }}
        aria-label="Poprzedni pokój"
        title="Poprzedni pokój"
      >
        ◀
      </TactileKey>

      <div
        role="button"
        tabIndex={0}
        onClick={onFocusRoomsTab}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onFocusRoomsTab?.();
          }
        }}
        style={{
          flex: 1,
          minWidth: 0,
          cursor: onFocusRoomsTab ? "pointer" : "default",
        }}
        title="Kliknij, aby otworzyć listę pokoi"
      >
        <LcdBay style={{ width: "100%", padding: 3 }}>
          <div
            style={{
              fontSize: 11,
              lineHeight: 1.2,
              textAlign: "center",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              padding: "1px 4px",
            }}
          >
            {roomLabel}
          </div>
        </LcdBay>
      </div>

      <TactileKey
        type="button"
        disabled={!canCycle}
        onClick={() => handleCycle(1)}
        style={{
          minHeight: 28,
          minWidth: 26,
          padding: "2px 6px",
          fontSize: 10,
          flexShrink: 0,
        }}
        aria-label="Następny pokój"
        title="Następny pokój"
      >
        ▶
      </TactileKey>

      <TactileKey
        type="button"
        variant="primary"
        onClick={onOpenCreateRoom}
        style={{
          minHeight: 28,
          padding: "2px 8px",
          fontSize: 9,
          letterSpacing: "0.08em",
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
      >
        + Nowy
      </TactileKey>
    </div>
  );
}
