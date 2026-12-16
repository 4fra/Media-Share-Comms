import type { PresenceStatus } from "@media-share/shared";
import type { ServerModuleContext } from "../../types.js";

export interface ModerationActor {
  id: string;
  username: string;
}

export interface SkipClipResult {
  skipped: boolean;
  found: boolean;
}

/**
 * Live coordination interface exported by `src/modules/ws` and consumed by
 * `src/modules/rooms` so REST routes can query live presence/online counts
 * and trigger real-time skip, clear-queue, kick, and ban broadcasts/ejections.
 */
export interface WsHubCoordinator {
  getRoomOnlineCount(roomId: string): number;
  getUserPresence(userId: string): PresenceStatus;
  skipClip(
    roomId: string,
    actor: ModerationActor,
    queueEntryId?: string,
  ): Promise<SkipClipResult>;
  clearRoomQueue(roomId: string, actor: ModerationActor): Promise<void>;
  ejectUserFromRoom(
    roomId: string,
    userId: string,
    action: "kicked" | "banned",
    reason?: string,
  ): Promise<void>;
  broadcastRoomState(roomId: string): Promise<void>;
}

const wsHubRegistry = new WeakMap<ServerModuleContext, WsHubCoordinator>();

export function setWsHub(
  ctx: ServerModuleContext,
  hub: WsHubCoordinator,
): void {
  wsHubRegistry.set(ctx, hub);
}

export function getWsHub(ctx: ServerModuleContext): WsHubCoordinator | null {
  return wsHubRegistry.get(ctx) ?? null;
}
