import { useEffect, useRef, useState } from "react";
import type {
  ActivePresenceStatus,
  RoomMember,
  RoomSummary,
  UserPublic,
} from "@media-share/shared";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";
import { ChannelSidebar } from "./ChannelSidebar";

export interface TopFaceplateProps {
  currentUser: UserPublic;
  presence: ActivePresenceStatus;
  rooms: RoomSummary[];
  activeRoom: RoomSummary | null;
  members: RoomMember[];
  canModerate: boolean;
  onSelectRoom: (room: RoomSummary) => void;
  onOpenCreateRoom: () => void;
  onKickMember: (member: RoomMember) => void;
  onBanMember: (member: RoomMember) => void;
  onLogout: () => void;
}

export function TopFaceplate({
  currentUser,
  presence,
  rooms,
  activeRoom,
  members,
  canModerate,
  onSelectRoom,
  onOpenCreateRoom,
  onKickMember,
  onBanMember,
  onLogout,
}: TopFaceplateProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [popoverOpen]);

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
    ? `${activeRoom.hasPassword ? "* " : ""}${activeRoom.name} · ${members.length} os. · ${activeRoom.maxClipSec}s`
    : "Brak pokoju";

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        flexShrink: 0,
      }}
    >
      {/* Compact bezel channel selector strip (no second stacked LCD box) */}
      <div
        className="hw-recessed"
        style={{
          padding: "3px 4px",
          display: "flex",
          alignItems: "center",
          gap: 4,
        }}
      >
        <TactileKey
          type="button"
          disabled={!canCycle}
          onClick={() => handleCycle(-1)}
          style={{
            minHeight: 24,
            minWidth: 24,
            padding: "1px 5px",
            fontSize: 9,
            flexShrink: 0,
          }}
          aria-label="Poprzedni pokój"
          title="Poprzedni pokój"
        >
          ◀
        </TactileKey>

        <button
          type="button"
          aria-expanded={popoverOpen}
          aria-haspopup="dialog"
          onClick={() => setPopoverOpen((prev) => !prev)}
          style={{
            flex: 1,
            minWidth: 0,
            height: 24,
            padding: "0 8px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            background: popoverOpen
              ? "rgba(245, 166, 35, 0.14)"
              : "rgba(255, 255, 255, 0.03)",
            border: popoverOpen
              ? "1px solid rgba(245, 166, 35, 0.45)"
              : "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: 3,
            color: "#f5a623",
            fontFamily: "var(--hw-font-mono)",
            fontSize: 11,
            cursor: "pointer",
          }}
          title="Kliknij, aby rozwinąć pokoje i uczestników"
        >
          <LedPip state={activeRoom ? "amber" : "off"} />
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {roomLabel}
          </span>
          <span
            style={{
              fontSize: 10,
              color: "#a47a2f",
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            {popoverOpen ? "▴" : "▾"}
          </span>
        </button>

        <TactileKey
          type="button"
          disabled={!canCycle}
          onClick={() => handleCycle(1)}
          style={{
            minHeight: 24,
            minWidth: 24,
            padding: "1px 5px",
            fontSize: 9,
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
          onClick={() => {
            setPopoverOpen(false);
            onOpenCreateRoom();
          }}
          style={{
            minHeight: 24,
            minWidth: 26,
            padding: "1px 7px",
            fontSize: 12,
            lineHeight: 1,
            flexShrink: 0,
          }}
          aria-label="Nowy pokój"
          title="Nowy pokój"
        >
          +
        </TactileKey>
      </div>

      {/* Floating Hardware Popover for Rooms, Participants & Account */}
      {popoverOpen && (
        <div
          className="hw-channel-popover"
          role="dialog"
          aria-label="Pokoje i uczestnicy"
        >
          <ChannelSidebar
            currentUser={currentUser}
            presence={presence}
            rooms={rooms}
            activeRoom={activeRoom}
            members={members}
            canModerate={canModerate}
            onSelectRoom={(room) => {
              onSelectRoom(room);
              setPopoverOpen(false);
            }}
            onOpenCreateRoom={() => {
              setPopoverOpen(false);
              onOpenCreateRoom();
            }}
            onKickMember={onKickMember}
            onBanMember={onBanMember}
            onLogout={() => {
              setPopoverOpen(false);
              onLogout();
            }}
          />
        </div>
      )}
    </div>
  );
}
