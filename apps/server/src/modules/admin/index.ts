import {
  adminCleanupResponseSchema,
  adminStatsResponseSchema,
} from "@media-share/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServerAuthBridge, ServerModuleContext } from "../../types.js";
import { getWsHub } from "../ws/coordinator.js";
import { createDrizzleAdminRepository } from "./repository.js";
import { createAdminService, type AdminService } from "./service.js";

function sendApiError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
): FastifyReply {
  return reply.code(statusCode).send({
    error: { code, message },
  });
}

export function registerAdminRoutes(
  app: FastifyInstance,
  adminService: AdminService,
  authBridge: ServerAuthBridge,
): void {
  app.get("/api/admin/stats", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }
    if (auth.user.role !== "admin") {
      return sendApiError(
        reply,
        403,
        "FORBIDDEN",
        "Only server administrators can inspect server diagnostics",
      );
    }

    const stats = await adminService.getStats();
    return reply.code(200).send(adminStatsResponseSchema.parse(stats));
  });

  app.post("/api/admin/cleanup", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }
    if (auth.user.role !== "admin") {
      return sendApiError(
        reply,
        403,
        "FORBIDDEN",
        "Only server administrators can trigger manual media cleanup",
      );
    }

    const cleanup = await adminService.runManualCleanup();
    return reply.code(200).send(adminCleanupResponseSchema.parse(cleanup));
  });
}

/**
 * Admin Diagnostics & Retention Control Module.
 *
 * Registers:
 * - GET  /api/admin/stats
 * - POST /api/admin/cleanup
 */
export async function registerAdminModule(
  app: FastifyInstance,
  ctx: ServerModuleContext,
): Promise<void> {
  const repo = createDrizzleAdminRepository(ctx.db);
  const adminService = createAdminService({
    repo,
    retentionTarget: ctx.db,
    events: ctx.events,
    storageDir: ctx.env.MEDIA_STORAGE_DIR,
    maxStorageBytes: ctx.env.MEDIA_MAX_STORAGE_BYTES,
    getCoordinator: () => getWsHub(ctx),
  });
  registerAdminRoutes(app, adminService, ctx.auth);
}

export {
  createDrizzleAdminRepository,
  type AdminRepository,
  type AdminStatsCounts,
} from "./repository.js";
export {
  computeDirectorySizeBytes,
  createAdminService,
  createCachedYtdlpVersionProvider,
  type AdminService,
  type AdminServiceDeps,
} from "./service.js";
