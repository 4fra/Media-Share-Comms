import type { FastifyInstance } from "fastify";
import type { ServerModuleContext } from "../../types.js";

/**
 * Rooms & Moderation Module (Stage 2 owner: `server-core`).
 *
 * Planned routes:
 * - GET   /api/rooms
 * - POST  /api/rooms
 * - POST  /api/rooms/:roomId/join
 * - PATCH /api/rooms/:roomId/settings
 * - POST  /api/rooms/:roomId/moderation/skip
 * - POST  /api/rooms/:roomId/moderation/clear-queue
 * - POST  /api/rooms/:roomId/moderation/kick
 * - POST  /api/rooms/:roomId/moderation/ban
 */
export async function registerRoomsModule(
  _app: FastifyInstance,
  _ctx: ServerModuleContext,
): Promise<void> {
  // Stage 1 skeleton: routes will be implemented by `server-core` in Stage 2.
}
