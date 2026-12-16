import { EventEmitter } from "node:events";
import type { UserPublic, WsServerMediaStatus } from "@media-share/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppEnv } from "./config/env.js";
import type { AppDatabase } from "./db/index.js";

export interface AuthenticatedContext {
  user: UserPublic;
  sessionId: string;
}

/**
 * Auth verification bridge registered by `server-core` (src/modules/auth)
 * and consumed by `rooms` and `media-pipeline` (src/modules/media).
 */
export interface ServerAuthBridge {
  authenticateRequest: (
    request: FastifyRequest,
  ) => Promise<AuthenticatedContext | null>;
}

export interface ServerInternalEvents {
  "media:status": WsServerMediaStatus;
  "media:enqueued": { roomId: string; queueEntryId: string };
  "media:deleted": { mediaItemId: string };
}

export class ServerEventBus {
  private readonly emitter = new EventEmitter();

  emit<K extends keyof ServerInternalEvents>(
    event: K,
    payload: ServerInternalEvents[K],
  ): void {
    this.emitter.emit(event, payload);
  }

  on<K extends keyof ServerInternalEvents>(
    event: K,
    listener: (payload: ServerInternalEvents[K]) => void,
  ): void {
    this.emitter.on(event, listener);
  }

  off<K extends keyof ServerInternalEvents>(
    event: K,
    listener: (payload: ServerInternalEvents[K]) => void,
  ): void {
    this.emitter.off(event, listener);
  }
}

/**
 * Shared dependency container passed into every server feature module plugin.
 * Frozen in Stage 1 so Stage 2 swarm workers can implement their modules
 * independently without modifying src/app.ts.
 */
export interface ServerModuleContext {
  db: AppDatabase;
  env: AppEnv;
  events: ServerEventBus;
  /** Mutable auth bridge populated during `registerAuthModule`. */
  auth: ServerAuthBridge;
}

export type ServerModulePlugin = (
  app: FastifyInstance,
  ctx: ServerModuleContext,
) => Promise<void> | void;
