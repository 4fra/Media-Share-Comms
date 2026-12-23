import type {
  ActivePresenceStatus,
  RoomMember,
  RoomSummary,
  UserPublic,
} from "@media-share/shared";
import { retroSounds } from "../services/retroSounds";
import { DevicePresenceIcons } from "./hardware/DevicePresenceIcons";
import {
  BuddyFishMascot,
  CrownIcon,
  LockIcon,
  StatusOrb,
} from "./RetroIcons";

interface RoomSidebarProps {
  currentUser: UserPublic;
  presence: ActivePresenceStatus;
  rooms: readonly RoomSummary[];
  activeRoom: RoomSummary | null;
  members: readonly RoomMember[];
  canModerate: boolean;
  onSelectRoom: (room: RoomSummary) => void;
  onOpenCreateRoom: () => void;
  onKickMember: (member: RoomMember) => void;
  onBanMember: (member: RoomMember) => void;
  onLogout: () => void;
}

function sortRoomsDefaultFirst(rooms: readonly RoomSummary[]): RoomSummary[] {
  return [...rooms].sort((a, b) => {
    if (a.isDefault !== b.isDefault) {
      return a.isDefault ? -1 : 1;
    }
    return a.name.localeCompare(b.name, "pl");
  });
}

const PRESENCE_SORT_ORDER: Record<RoomMember["status"], number> = {
  online: 0,
  afk: 1,
  offline: 2,
};

function sortMembers(members: readonly RoomMember[]): RoomMember[] {
  return [...members].sort((a, b) => {
    const statusDiff =
      PRESENCE_SORT_ORDER[a.status] - PRESENCE_SORT_ORDER[b.status];
    if (statusDiff !== 0) {
      return statusDiff;
    }
    if (a.role !== b.role) {
      return a.role === "admin" ? -1 : 1;
    }
    if (a.isRoomOwner !== b.isRoomOwner) {
      return a.isRoomOwner ? -1 : 1;
    }
    return a.username.localeCompare(b.username, "pl");
  });
}

export function RoomSidebar({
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
}: RoomSidebarProps) {
  const orderedRooms = sortRoomsDefaultFirst(rooms);
  const orderedMembers = sortMembers(members);
  const onlineCount = orderedMembers.filter((m) => m.status !== "offline").length;

  return (
    <aside className="aero-panel sidebar-panel" aria-label="Pokoje i uczestnicy">
      <div className="profile-strip">
        <div className="profile-identity">
          <div className="profile-avatar">
            <BuddyFishMascot size={30} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="profile-name-row">
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {currentUser.username}
              </span>
              {currentUser.role === "admin" && (
                <span title="Administrator serwera">
                  <CrownIcon size={14} />
                </span>
              )}
            </div>
            <div className="profile-status-row">
              <StatusOrb status={presence} size={10} />
              <span>{presence === "afk" ? "AFK / Nie przeszkadzać" : "Dostępny"}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="aero-btn aero-btn-xs"
          onClick={() => {
            retroSounds.playClick();
            onLogout();
          }}
          title="Wyloguj się"
        >
          Wyloguj
        </button>
      </div>

      <div className="sidebar-scroll">
        <section>
          <div className="sidebar-section-head">
            <h2>Pokoje ({orderedRooms.length})</h2>
            <button
              type="button"
              className="aero-btn aero-btn-xs aero-btn-primary"
              onClick={() => {
                retroSounds.playClick();
                onOpenCreateRoom();
              }}
            >
              + Nowy pokój
            </button>
          </div>

          <ul className="room-list">
            {orderedRooms.map((room) => {
              const isActive = activeRoom?.id === room.id;
              return (
                <li key={room.id}>
                  <button
                    type="button"
                    className={`room-item-btn ${isActive ? "active" : ""}`}
                    onClick={() => {
                      retroSounds.playClick();
                      onSelectRoom(room);
                    }}
                  >
                    <span className="room-item-main">
                      {room.hasPassword ? (
                        <LockIcon size={14} />
                      ) : (
                        <StatusOrb status={room.memberCount > 0 ? "online" : "offline"} size={10} />
                      )}
                      <span className="room-item-name">
                        {room.name}
                        {room.isDefault ? " ★" : ""}
                      </span>
                    </span>

                    <span className="room-item-meta">
                      <span className="aero-pill" title={`Maks. długość klipu: ${room.maxClipSec}s`}>
                        {room.maxClipSec}s
                      </span>
                      <span className="aero-pill" title="Liczba uczestników online">
                        {room.memberCount}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <div className="sidebar-section-head">
            <h2>Uczestnicy ({onlineCount})</h2>
          </div>

          {orderedMembers.length === 0 ? (
            <p className="queue-sub" style={{ margin: "4px 2px" }}>
              Brak aktywnych użytkowników w pokoju.
            </p>
          ) : (
            <ul className="member-list">
              {orderedMembers.map((member) => {
                const isSelf = member.userId === currentUser.id;
                const canTargetMember =
                  canModerate && !isSelf && member.role !== "admin";

                return (
                  <li key={member.userId} className="member-item">
                    <div className="member-main">
                      <StatusOrb status={member.status} size={12} />
                      <span className="member-username">
                        {member.username}
                        {isSelf ? " (Ty)" : ""}
                      </span>
                      {member.status !== "offline" && (
                        <DevicePresenceIcons devices={member.devices} size={13} />
                      )}
                      {(member.role === "admin" || member.isRoomOwner) && (
                        <span
                          title={
                            member.role === "admin"
                              ? "Administrator serwera"
                              : "Właściciel pokoju"
                          }
                        >
                          <CrownIcon size={13} />
                        </span>
                      )}
                      {member.status === "afk" && (
                        <span className="badge-afk">AFK</span>
                      )}
                      {member.role === "admin" && (
                        <span className="badge-role">Admin</span>
                      )}
                    </div>

                    {canTargetMember && (
                      <div className="member-mod-actions">
                        <button
                          type="button"
                          className="aero-btn aero-btn-xs aero-btn-amber"
                          title={`Wyrzuć ${member.username} z pokoju`}
                          onClick={() => {
                            retroSounds.playClick();
                            onKickMember(member);
                          }}
                        >
                          Kick
                        </button>
                        <button
                          type="button"
                          className="aero-btn aero-btn-xs aero-btn-danger"
                          title={`Zbanuj ${member.username} w pokoju`}
                          onClick={() => {
                            retroSounds.playClick();
                            onBanMember(member);
                          }}
                        >
                          Ban
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
