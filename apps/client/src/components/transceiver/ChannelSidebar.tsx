import type { ActivePresenceStatus, RoomMember, RoomSummary, UserPublic } from "@media-share/shared";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { LedPip } from "../hardware/LedPip";
import { SpeakerGrille } from "../hardware/SpeakerGrille";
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
    <ChassisPlate
      variant="matte"
      style={{
        width: 220,
        flexShrink: 0,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 10,
        minHeight: 0,
      }}
    >
      {/* Compact User Strip */}
      <div
        className="hw-recessed"
        style={{
          padding: "6px 8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <LedPip state={presence === "online" ? "green" : "amber"} label="Status użytkownika" />
          <span
            style={{
              fontFamily: "var(--hw-font-sans)",
              fontSize: 12,
              fontWeight: 600,
              color: "#d6dce2",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {currentUser.username}
          </span>
        </div>
        <TactileKey
          onClick={onLogout}
          style={{ minHeight: 24, padding: "2px 7px", fontSize: 9, whiteSpace: "nowrap" }}
        >
          Wyloguj
        </TactileKey>
      </div>

      <hr className="hw-seam" />

      {/* Pokoje */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minHeight: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
          }}
        >
          <span className="hw-silkscreen">Pokoje</span>
          <TactileKey
            onClick={onOpenCreateRoom}
            style={{ minHeight: 24, padding: "2px 8px", fontSize: 9, whiteSpace: "nowrap" }}
          >
            + Nowy pokój
          </TactileKey>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 5,
            maxHeight: 210,
            overflowY: "auto",
          }}
        >
          {rooms.map((room) => {
            const isActive = activeRoom?.id === room.id;
            return (
              <TactileKey
                key={room.id}
                variant={isActive ? "primary" : "default"}
                active={isActive}
                led={isActive ? "amber" : "off"}
                onClick={() => onSelectRoom(room)}
                style={{
                  justifyContent: "flex-start",
                  width: "100%",
                  minHeight: 28,
                  padding: "4px 8px",
                  whiteSpace: "nowrap",
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    width: "100%",
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {room.hasPassword ? "* " : ""}
                    {room.name}
                  </span>
                </span>
              </TactileKey>
            );
          })}
        </div>
      </div>

      <hr className="hw-seam" />

      {/* Uczestnicy */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <span className="hw-silkscreen">Uczestnicy ({members.length})</span>
        <div
          className="hw-recessed"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            padding: "6px 8px",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          {members.length === 0 ? (
            <span className="hw-silkscreen" style={{ opacity: 0.6 }}>
              Brak uczestników
            </span>
          ) : (
            members.map((member) => {
              const isSelf = member.userId === currentUser.id;
              return (
                <div
                  key={member.userId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                    fontSize: 12,
                    color: member.status === "online" ? "#d6dce2" : "#7e8690",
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
                    </span>
                  </div>

                  {canModerate && !isSelf && (
                    <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => onKickMember(member)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#8b939c",
                          fontSize: 10,
                          cursor: "pointer",
                          padding: "0 2px",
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
                          color: "#d43f35",
                          fontSize: 10,
                          cursor: "pointer",
                          padding: "0 2px",
                        }}
                        title="Zbanuj w pokoju"
                      >
                        Ban
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <SpeakerGrille height={18} />
    </ChassisPlate>
  );
}
