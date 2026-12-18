import type {
  ActivePresenceStatus,
  RoomMember,
  RoomSummary,
  UserPublic,
} from "@media-share/shared";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";

export interface ChannelSidebarProps {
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

export function ChannelSidebar({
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
}: ChannelSidebarProps) {
  return (
    <div
      style={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {/* Scrollable Rooms + Members list (no nested mini-scrollbars) */}
      <div
        className="hw-lcd-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          paddingRight: 2,
        }}
      >
        {/* Pokoje */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              borderBottom: "1px solid rgba(245, 166, 35, 0.18)",
              paddingBottom: 3,
            }}
          >
            <span className="hw-lcd-dim" style={{ fontSize: 10, textTransform: "uppercase" }}>
              Pokoje ({rooms.length})
            </span>
            <button
              type="button"
              onClick={onOpenCreateRoom}
              style={{
                background: "none",
                border: "none",
                color: "#f5a623",
                fontFamily: "var(--hw-font-mono)",
                fontSize: 10,
                cursor: "pointer",
                padding: 0,
                textDecoration: "underline",
              }}
            >
              + Nowy pokój
            </button>
          </div>

          {rooms.length === 0 ? (
            <span className="hw-lcd-dim" style={{ fontSize: 11 }}>
              Brak dostępnych pokoi.
            </span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {rooms.map((room) => {
                const isActive = activeRoom?.id === room.id;
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => onSelectRoom(room)}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "4px 6px",
                      background: isActive
                        ? "rgba(245, 166, 35, 0.16)"
                        : "rgba(245, 166, 35, 0.03)",
                      border: "none",
                      borderLeft: isActive
                        ? "2px solid #f5a623"
                        : "2px solid rgba(122, 83, 20, 0.35)",
                      color: isActive ? "#ffd27d" : "#f5a623",
                      fontFamily: "var(--hw-font-mono)",
                      fontSize: 11,
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      <LedPip state={isActive ? "amber" : "off"} />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontWeight: isActive ? 700 : 400,
                        }}
                      >
                        {room.hasPassword ? "* " : ""}
                        {room.name}
                      </span>
                    </span>
                    <span className="hw-lcd-dim" style={{ fontSize: 10, flexShrink: 0 }}>
                      {room.maxClipSec}s
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Uczestnicy */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            className="hw-lcd-dim"
            style={{
              fontSize: 10,
              textTransform: "uppercase",
              borderBottom: "1px solid rgba(245, 166, 35, 0.18)",
              paddingBottom: 3,
            }}
          >
            Uczestnicy ({members.length})
          </div>

          {members.length === 0 ? (
            <span className="hw-lcd-dim" style={{ fontSize: 11 }}>
              Brak uczestników w pokoju.
            </span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {members.map((member) => {
                const isSelf = member.userId === currentUser.id;
                return (
                  <div
                    key={member.userId}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "2px 4px",
                      fontSize: 11,
                      color: member.status === "online" ? "#f5a623" : "var(--hw-amber-dim)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <LedPip
                        state={member.status === "online" ? "green" : "off"}
                        label={member.status}
                      />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {member.username}
                        {isSelf ? " (Ty)" : ""}
                      </span>
                    </div>

                    {canModerate && !isSelf && (
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          onClick={() => onKickMember(member)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "#f5a623",
                            fontFamily: "var(--hw-font-mono)",
                            fontSize: 10,
                            cursor: "pointer",
                            padding: 0,
                            textDecoration: "underline",
                          }}
                          title="Wyrzuć z pokoju"
                        >
                          Wyrzuć
                        </button>
                        <button
                          type="button"
                          onClick={() => onBanMember(member)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "#e55248",
                            fontFamily: "var(--hw-font-mono)",
                            fontSize: 10,
                            cursor: "pointer",
                            padding: 0,
                            textDecoration: "underline",
                          }}
                          title="Zbanuj w pokoju"
                        >
                          Ban
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Current User + Wyloguj Footer */}
      <div
        style={{
          borderTop: "1px solid rgba(245, 166, 35, 0.2)",
          paddingTop: 6,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <LedPip
            state={presence === "online" ? "green" : "amber"}
            label="Status użytkownika"
          />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {currentUser.username}
          </span>
        </div>

        <TactileKey
          type="button"
          onClick={onLogout}
          style={{
            minHeight: 24,
            padding: "2px 8px",
            fontSize: 9,
            whiteSpace: "nowrap",
          }}
        >
          Wyloguj
        </TactileKey>
      </div>
    </div>
  );
}
