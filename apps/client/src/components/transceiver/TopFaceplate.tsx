import { useEffect, useRef, useState } from "react";
import type {
  ActivePresenceStatus,
  RoomMember,
  RoomSummary,
  UserPublic,
} from "@media-share/shared";
import { LcdBay } from "../hardware/LcdBay";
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
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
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
          aria-expanded={popoverOpen}
          aria-haspopup="dialog"
          onClick={() => setPopoverOpen((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setPopoverOpen((prev) => !prev);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            cursor: "pointer",
          }}
          title="Kliknij, aby rozwinąć pokoje i uczestników"
        >
          <LcdBay compact style={{ width: "100%", padding: 3 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                fontSize: 11,
                lineHeight: 1.2,
                padding: "1px 4px",
                minWidth: 0,
              }}
            >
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
                className="hw-lcd-dim"
                style={{ fontSize: 10, flexShrink: 0 }}
                aria-hidden="true"
              >
                {popoverOpen ? "▴" : "▾"}
              </span>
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
          onClick={() => {
            setPopoverOpen(false);
            onOpenCreateRoom();
          }}
          style={{
            minHeight: 28,
            padding: "2px 9px",
            fontSize: 9,
            letterSpacing: "0.08em",
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          + Nowy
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
