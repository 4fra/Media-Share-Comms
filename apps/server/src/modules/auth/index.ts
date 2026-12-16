import {
  authResponseSchema,
  changeServerPasswordRequestSchema,
  changeServerPasswordResponseSchema,
  loginRequestSchema,
  logoutResponseSchema,
  meResponseSchema,
  registerRequestSchema,
} from "@media-share/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ServerAuthBridge, ServerModuleContext } from "../../types.js";
import { createDrizzleAuthRepository } from "./repository.js";
import {
  AuthServiceError,
  createAuthService,
  type AuthService,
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

function handleAuthError(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof AuthServiceError) {
    return sendApiError(reply, err.statusCode, err.code, err.message);
  }
  throw err;
}

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  authBridge: ServerAuthBridge,
): void {
  authBridge.authenticateRequest = (request) =>
    authService.authenticateRequest(request);

  app.post("/api/auth/register", async (request, reply) => {
    const parsed = registerRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid registration payload",
        parsed.error.flatten(),
      );
    }

    try {
      const response = await authService.register(parsed.data);
      return reply.code(201).send(authResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleAuthError(reply, err);
    }
  });

  app.post("/api/auth/login", async (request, reply) => {
    const parsed = loginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid login payload",
        parsed.error.flatten(),
      );
    }

    try {
      const response = await authService.login(parsed.data);
      return reply.code(200).send(authResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleAuthError(reply, err);
    }
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const response = await authService.logout(auth.sessionId);
    return reply.code(200).send(logoutResponseSchema.parse(response));
  });

  app.get("/api/auth/me", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    const response = authService.getMe(auth.user);
    return reply.code(200).send(meResponseSchema.parse(response));
  });

  app.put("/api/admin/server-password", async (request, reply) => {
    const auth = await authBridge.authenticateRequest(request);
    if (!auth) {
      return sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required");
    }

    if (auth.user.role !== "admin") {
      return sendApiError(
        reply,
        403,
        "FORBIDDEN",
        "Only server administrators can change the server password",
      );
    }

    const parsed = changeServerPasswordRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendApiError(
        reply,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid server password payload",
        parsed.error.flatten(),
      );
    }

    try {
      const response = await authService.changeServerPassword(
        auth.user,
        parsed.data.newServerPassword,
      );
      return reply
        .code(200)
        .send(changeServerPasswordResponseSchema.parse(response));
    } catch (err: unknown) {
      return handleAuthError(reply, err);
    }
  });
}

/**
 * Auth Module (`server-core`).
 *
 * Registers:
 * - `ctx.auth.authenticateRequest` bridge (Bearer header + GET ?token= query fallback)
 * - POST /api/auth/register
 * - POST /api/auth/login
 * - POST /api/auth/logout
 * - GET  /api/auth/me
 * - PUT  /api/admin/server-password
 */
export async function registerAuthModule(
  app: FastifyInstance,
  ctx: ServerModuleContext,
): Promise<void> {
  const repo = createDrizzleAuthRepository(ctx.db);
  const authService = createAuthService(repo, {
    sessionTtlDays: ctx.env.SESSION_TTL_DAYS,
    latestClientVersion: ctx.env.CLIENT_LATEST_VERSION,
  });
  registerAuthRoutes(app, authService, ctx.auth);
}

export {
  computeSessionExpiry,
  extractAuthToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from "./crypto.js";
export {
  createDrizzleAuthRepository,
  type AuthRepository,
  type AuthUserRecord,
  type RegisterTransactionParams,
  type RegisterTransactionResult,
  type SessionWithUserRecord,
} from "./repository.js";
export {
  AuthServiceError,
  SERVER_VERSION,
  createAuthService,
  type AuthService,
  type AuthServiceConfig,
} from "./service.js";
