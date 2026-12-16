import type { FastifyInstance } from "fastify";
import type { ServerModuleContext } from "../../types.js";

/**
 * WebSocket Presence, Sync & Queue Broadcast Module (Stage 2 owner: `server-core`).
 *
 * Planned endpoint:
 * - GET /ws (WebSocket upgrade, authenticated via `auth` message)
 *
 * Responsibilities:
 * - Track online / afk / offline presence and emit `presence:update` toasts
 * - Manage per-room FIFO playback scheduling (`playback:prepare`, `playback:start`)
 * - Respond to `sync:ping` with `sync:pong` for client clock offset calculation
 * - Handle live moderation broadcasts (`playback:skip`, `playback:clear`)
 */
export async function registerWsModule(
  _app: FastifyInstance,
  _ctx: ServerModuleContext,
): Promise<void> {
  // Stage 1 skeleton: WebSocket hub will be implemented by `server-core` in Stage 2.
}
