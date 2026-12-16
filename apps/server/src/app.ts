import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import websocket from "@fastify/websocket";
import { MAX_FILE_SIZE_BYTES } from "@media-share/shared";
import Fastify, { type FastifyInstance } from "fastify";
import type { AppEnv } from "./config/env.js";
import type { DatabaseContext } from "./db/index.js";
import { registerAuthModule } from "./modules/auth/index.js";
import { registerMediaModule } from "./modules/media/index.js";
import { registerRoomsModule } from "./modules/rooms/index.js";
import { registerWsModule } from "./modules/ws/index.js";
import { ServerEventBus, type ServerModuleContext } from "./types.js";

export interface BuildAppOptions {
  env: AppEnv;
  dbContext: DatabaseContext;
}

export async function buildApp({
  env,
  dbContext,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
    },
    trustProxy: true,
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN,
    credentials: true,
  });

  await app.register(multipart, {
    limits: {
      fileSize: MAX_FILE_SIZE_BYTES,
      files: 1,
    },
  });

  await app.register(websocket);

  app.get("/health", async (_request, reply) => {
    try {
      await dbContext.checkConnection();
      return reply.code(200).send({
        status: "ok",
        database: "connected",
        serverTimeMs: Date.now(),
        version: "0.1.0",
      });
    } catch (err) {
      app.log.error({ err }, "Database healthcheck failed");
      return reply.code(503).send({
        status: "degraded",
        database: "disconnected",
        serverTimeMs: Date.now(),
      });
    }
  });

  const moduleCtx: ServerModuleContext = {
    db: dbContext.db,
    env,
    events: new ServerEventBus(),
    auth: {
      authenticateRequest: async () => null,
    },
  };

  await registerAuthModule(app, moduleCtx);
  await registerRoomsModule(app, moduleCtx);
  await registerWsModule(app, moduleCtx);
  await registerMediaModule(app, moduleCtx);

  app.addHook("onClose", async () => {
    await dbContext.close();
  });

  return app;
}
