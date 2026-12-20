import {
  banUserRequestSchema,
  cancelQueueEntryResponseSchema,
  createRoomRequestSchema,
  createRoomResponseSchema,
  deleteRoomResponseSchema,
  joinRoomRequestSchema,
  joinRoomResponseSchema,
  kickUserRequestSchema,
  listRoomBansResponseSchema,
  listRoomsResponseSchema,
  moderationActionResponseSchema,
  roomBanUserParamsSchema,
  roomIdParamsSchema,
  roomNudgeResponseSchema,
  roomQueueEntryParamsSchema,
  skipClipRequestSchema,
  updateRoomSettingsRequestSchema,
  updateRoomSettingsResponseSchema,
  voteSkipRequestSchema,
  voteSkipResponseSchema,
} from "@media-share/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServerAuthBridge, ServerModuleContext } from "../../types.js";
import { getWsHub } from "../ws/coordinator.js";
import { createDrizzleRoomsRepository } from "./repository.js";
import {
  RoomsServiceError,
  createRoomsService,
  type RoomsService,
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

function handleRoomsError(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof RoomsServiceError) {
    if (err.retryAfterSec !== undefined) {
      reply.header("Retry-After", String(err.retryAfterSec));
    }
    return sendApiError(reply, err.statusCode, err.code, err.message);
  }
  throw err;
}

export function registerRoomsRoutes(
  app: FastifyInstance,
  roomsService: RoomsService,
  authBridge: ServerAuthBridge,
): void {
  app.get("/api/rooms", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const response = await roomsService.listRooms();
    return reply.code(200).send(listRoomsResponseSchema.parse(response));
  });

  app.post("/api/rooms", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const parsed = createRoomRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid room creation payload",
        parsed.error.flatten(),
      );
    }

    try {
      const response = await roomsService.createRoom(auth.user, parsed.data);
      return reply.code(201).send(createRoomResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post("/api/rooms/:roomId/join", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = joinRoomRequestSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid join payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.joinRoom(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply.code(200).send(joinRoomResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.patch("/api/rooms/:roomId/settings", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = updateRoomSettingsRequestSchema.safeParse(request.body);
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid room settings payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.updateRoomSettings(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply
        .code(200)
        .send(updateRoomSettingsResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.delete("/api/rooms/:roomId", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        "Invalid roomId parameter",
        params.error.flatten(),
      );
    }

    try {
      const response = await roomsService.deleteRoom(
        auth.user,
        params.data.roomId,
      );
      return reply.code(200).send(deleteRoomResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post("/api/rooms/:roomId/moderation/skip", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = skipClipRequestSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid skip payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.skipClip(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply
        .code(200)
        .send(moderationActionResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post(
    "/api/rooms/:roomId/moderation/clear-queue",
    async (request, reply) => {
      const auth = await authBridge.authenticateRequest(request);
      if (!auth) {
        return sendApiError(
          reply,
          401,
          "UNAUTHORIZED",
          "Authentication required",
        );
      }

      const params = roomIdParamsSchema.safeParse(request.params);
      if (!params.success) {
        return sendApiError(
          reply,
          400,
          "VALIDATION_ERROR",
          params.error.issues[0]?.message ?? "Invalid room ID",
          params.error.flatten(),
        );
      }

      try {
        const response = await roomsService.clearQueue(
          auth.user,
          params.data.roomId,
        );
        return reply
          .code(200)
          .send(moderationActionResponseSchema.parse(response));
      } catch (err: unknown) {
        return handleRoomsError(reply, err);
      }
    },
  );

  app.post("/api/rooms/:roomId/moderation/kick", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = kickUserRequestSchema.safeParse(request.body);
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid kick payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.kickUser(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply
        .code(200)
        .send(moderationActionResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post("/api/rooms/:roomId/moderation/ban", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = banUserRequestSchema.safeParse(request.body);
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid ban payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.banUser(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply
        .code(200)
        .send(moderationActionResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.get("/api/rooms/:roomId/bans", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    try {
      const response = await roomsService.listRoomBans(
        auth.user,
        params.data.roomId,
      );
      return reply.code(200).send(listRoomBansResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.delete("/api/rooms/:roomId/bans/:userId", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomBanUserParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room or user ID",
        params.error.flatten(),
      );
    }

    try {
      const response = await roomsService.unbanUser(
        auth.user,
        params.data.roomId,
        params.data.userId,
      );
      return reply
        .code(200)
        .send(moderationActionResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.delete("/api/rooms/:roomId/queue/:entryId", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomQueueEntryParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room or queue entry ID",
        params.error.flatten(),
      );
    }

    try {
      const response = await roomsService.cancelQueueEntry(
        auth.user,
        params.data.roomId,
        params.data.entryId,
      );
      return reply
        .code(200)
        .send(cancelQueueEntryResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post("/api/rooms/:roomId/playback/vote-skip", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    const body = voteSkipRequestSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        body.error.issues[0]?.message ?? "Invalid vote-skip payload",
        body.error.flatten(),
      );
    }

    try {
      const response = await roomsService.voteSkip(
        auth.user,
        params.data.roomId,
        body.data,
      );
      return reply.code(200).send(voteSkipResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });

  app.post("/api/rooms/:roomId/nudge", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const params = roomIdParamsSchema.safeParse(request.params);
    if (!params.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        params.error.issues[0]?.message ?? "Invalid room ID",
        params.error.flatten(),
      );
    }

    try {
      const response = await roomsService.nudgeRoom(
        auth.user,
        params.data.roomId,
      );
      return reply.code(200).send(roomNudgeResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleRoomsError(reply, err);
    }
  });
}

/**
 * Rooms & Moderation Module (`server-core`).
 *
 * Registers:
 * - GET    /api/rooms
 * - POST   /api/rooms
 * - POST   /api/rooms/:roomId/join
 * - PATCH  /api/rooms/:roomId/settings
 * - POST   /api/rooms/:roomId/moderation/skip
 * - POST   /api/rooms/:roomId/moderation/clear-queue
 * - POST   /api/rooms/:roomId/moderation/kick
 * - POST   /api/rooms/:roomId/moderation/ban
 * - GET    /api/rooms/:roomId/bans
 * - DELETE /api/rooms/:roomId/bans/:userId
 * - DELETE /api/rooms/:roomId/queue/:entryId
 * - POST   /api/rooms/:roomId/playback/vote-skip
 * - POST   /api/rooms/:roomId/nudge
 */
export async function registerRoomsModule(
  app: FastifyInstance,
  ctx: ServerModuleContext,
): Promise<void> {
  const repo = createDrizzleRoomsRepository(ctx.db);
  const roomsService = createRoomsService({
    repo,
    getCoordinator: () => getWsHub(ctx),
  });
  registerRoomsRoutes(app, roomsService, ctx.auth);
}

export {
  canModerateRoom,
  canTargetForModeration,
  clampRoomMaxClipSec,
  generateCandidateSlug,
  slugifyRoomName,
  type ModerationTargetCheck,
  type PermissionRoom,
  type PermissionUser,
} from "./permissions.js";
export {
  createDrizzleRoomsRepository,
  type CreateRoomRecordParams,
  type RoomMemberWithUserRecord,
  type RoomRecord,
  type RoomsRepository,
  type TargetUserRecord,
  type UpdateRoomSettingsRecordParams,
} from "./repository.js";
export {
  RoomsServiceError,
  createRoomsService,
  toRoomMembers,
  toRoomSummary,
  type RoomsService,
  type RoomsServiceDeps,
} from "./service.js";
