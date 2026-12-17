import {
  adminBroadcastUpdateRequestSchema,
  adminBroadcastUpdateResponseSchema,
  adminCleanupResponseSchema,
  adminStatsResponseSchema,
} from "@media-share/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServerAuthBridge, ServerModuleContext } from "../../types.js";
import { getWsHub } from "../ws/coordinator.js";
import { createDrizzleAdminRepository } from "./repository.js";
import {
  AdminServiceError,
  createAdminService,
  type AdminService,
} from "./service.js";

function sendApiError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): FastifyReply {
  return reply.code(statusCode).send({
    error:
      details !== undefined ? { code, message, details } : { code, message },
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

  app.post("/api/admin/broadcast-update", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }
    if (auth.user.role !== "admin") {
      return sendApiError(
        reply,
        403,
        "FORBIDDEN",
        "Only server administrators can broadcast client updates",
      );
    }

    const parsed = adminBroadcastUpdateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid broadcast update payload",
        parsed.error.flatten(),
      );
    }

    try {
      const result = adminService.broadcastClientUpdate(parsed.data);
      return reply
        .code(200)
        .send(adminBroadcastUpdateResponseSchema.parse(result));
    } catch (err: unknown) {
      if (err instanceof AdminServiceError) {
        return sendApiError(reply, err.statusCode, err.code, err.message);
      }
      throw err;
    }
  });
}

/**
 * Admin Diagnostics & Retention Control Module.
 *
 * Registers:
 * - GET  /api/admin/stats
 * - POST /api/admin/cleanup
 * - POST /api/admin/broadcast-update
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
  AdminServiceError,
  computeDirectorySizeBytes,
  createAdminService,
  createCachedYtdlpVersionProvider,
  type AdminService,
  type AdminServiceDeps,
} from "./service.js";
