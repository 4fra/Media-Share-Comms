import { useEffect, useRef, useState } from "react";
import type {
  ActivePresenceStatus,
  PlaybackPayload,
  RoomMember,
  RoomSummary,
  UserPublic,
  VoteSkipState,
} from "@media-share/shared";
import { LedPip } from "../hardware/LedPip";
import { ChannelSidebar } from "./ChannelSidebar";

export interface TopFaceplateProps {
  currentUser: UserPublic;
  presence: ActivePresenceStatus;
  rooms: RoomSummary[];
  activeRoom: RoomSummary | null;
  members: RoomMember[];
  canModerate: boolean;
  nowPlaying: PlaybackPayload | null;
  voteSkip: VoteSkipState | null;
  voteSkipSubmitting: boolean;
  onVoteSkip: () => void;
  onModSkip: () => void;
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
  nowPlaying,
  voteSkip,
  voteSkipSubmitting,
  onVoteSkip,
  onModSkip,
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

  const hasVotedSkip = voteSkip
    ? voteSkip.voterUserIds.includes(currentUser.id)
    : false;

  const roomLabel = activeRoom
    ? `${activeRoom.hasPassword ? "* " : ""}${activeRoom.name} · ${members.length} os.`
    : "Brak pokoju";

  const navBtnStyle = {
    background: "none",
    border: "none",
    color: canCycle ? "#f5a623" : "rgba(245, 166, 35, 0.28)",
    fontFamily: "var(--hw-font-mono)",
    fontSize: 10,
    lineHeight: 1,
    padding: "2px 4px",
    cursor: canCycle ? "pointer" : "default",
    flexShrink: 0,
  } as const;

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        height: 30,
        flexShrink: 0,
        padding: "0 6px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        borderBottom: "1px solid rgba(245, 166, 35, 0.22)",
        backgroundColor: "rgba(245, 166, 35, 0.05)",
        zIndex: 10,
      }}
    >
      {/* Left: Inline LCD Channel Control [◀] ● Główny · N os. ▾ [▶] */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 2,
          minWidth: 0,
          flexShrink: 1,
        }}
      >
        <button
          type="button"
          disabled={!canCycle}
          onClick={() => handleCycle(-1)}
          style={navBtnStyle}
          aria-label="Poprzedni pokój"
          title="Poprzedni pokój"
        >
          ◀
        </button>

        <button
          type="button"
          aria-expanded={popoverOpen}
          aria-haspopup="dialog"
          onClick={() => setPopoverOpen((prev) => !prev)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            minWidth: 0,
            maxWidth: 195,
            height: 22,
            padding: "0 5px",
            background: popoverOpen
              ? "rgba(245, 166, 35, 0.16)"
              : "transparent",
            border: popoverOpen
              ? "1px solid rgba(245, 166, 35, 0.4)"
              : "1px solid transparent",
            borderRadius: 2,
            color: "#ffd27d",
            fontFamily: "var(--hw-font-mono)",
            fontSize: 10,
            fontWeight: 700,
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
          <span className="hw-lcd-dim" style={{ fontSize: 9, flexShrink: 0 }}>
            {popoverOpen ? "▴" : "▾"}
          </span>
        </button>

        <button
          type="button"
          disabled={!canCycle}
          onClick={() => handleCycle(1)}
          style={navBtnStyle}
          aria-label="Następny pokój"
          title="Następny pokój"
        >
          ▶
        </button>
      </div>

      {/* Right: Fixed-Height Active Playback Slot (never changes height) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 6,
          minWidth: 0,
          flex: 1,
        }}
      >
        {nowPlaying ? (
          <>
            <span
              style={{
                fontSize: 10,
                color: "#f5a623",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                minWidth: 0,
              }}
              title={nowPlaying.title}
            >
              ▶ {nowPlaying.title}
            </span>
            <button
              type="button"
              disabled={voteSkipSubmitting || hasVotedSkip}
              onClick={canModerate ? onModSkip : onVoteSkip}
              style={{
                background: "rgba(245, 166, 35, 0.14)",
                border: "1px solid rgba(245, 166, 35, 0.35)",
                borderRadius: 2,
                color: "#ffd27d",
                fontFamily: "var(--hw-font-mono)",
                fontSize: 9,
                padding: "1px 5px",
                cursor: voteSkipSubmitting || hasVotedSkip ? "default" : "pointer",
                opacity: voteSkipSubmitting || hasVotedSkip ? 0.5 : 1,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {voteSkip && !canModerate
                ? `Pomiń ${voteSkip.votes}/${voteSkip.required}`
                : "Pomiń"}
            </button>
          </>
        ) : (
          <span
            className="hw-lcd-dim"
            style={{
              fontSize: 10,
              whiteSpace: "nowrap",
            }}
          >
            {activeRoom ? `maks. ${activeRoom.maxClipSec}s` : ""}
          </span>
        )}
      </div>

      {/* Floating Hardware Popover for Rooms, Participants, + Nowy & Wyloguj */}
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
