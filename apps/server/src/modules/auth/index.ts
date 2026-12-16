import type { FastifyInstance } from "fastify";
import type { ServerModuleContext } from "../../types.js";

/**
 * Auth Module (Stage 2 owner: `server-core`).
 *
 * Planned routes:
 * - POST /api/auth/register
 * - POST /api/auth/login
 * - POST /api/auth/logout
 * - GET  /api/auth/me
 * - PUT  /api/admin/server-password
 */
export async function registerAuthModule(
  _app: FastifyInstance,
  _ctx: ServerModuleContext,
): Promise<void> {
  // Stage 1 skeleton: routes will be implemented by `server-core` in Stage 2.
}
