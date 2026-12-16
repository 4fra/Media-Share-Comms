import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ROOM_NAME,
  DEFAULT_ROOM_SLUG,
  MAX_VIDEO_DURATION_SEC,
} from "@media-share/shared";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { loadEnv, type AppEnv } from "../config/env.js";
import { createDatabase, type AppDatabase } from "./index.js";
import { rooms, serverSettings } from "./schema.js";

const __filename = fileURLToPath(import.meta.url);

export interface SeedResult {
  serverPasswordInitialized: boolean;
  defaultRoomCreated: boolean;
  defaultRoomId: string;
}

/**
 * Idempotently bootstraps singleton server_settings (Argon2id hash of
 * SERVER_JOIN_PASSWORD) and the default "Główny" room.
 */
export async function runSeed(
  db: AppDatabase,
  env: Pick<AppEnv, "SERVER_JOIN_PASSWORD">,
): Promise<SeedResult> {
  let serverPasswordInitialized = false;
  const existingSettings = await db
    .select({ id: serverSettings.id })
    .from(serverSettings)
    .where(eq(serverSettings.id, 1))
    .limit(1);

  if (existingSettings.length === 0) {
    const joinPasswordHash = await argon2.hash(env.SERVER_JOIN_PASSWORD, {
      type: argon2.argon2id,
    });
    await db
      .insert(serverSettings)
      .values({
        id: 1,
        joinPasswordHash,
      })
      .onConflictDoNothing({ target: serverSettings.id });
    serverPasswordInitialized = true;
  }

  let defaultRoomCreated = false;
  const existingRoom = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.slug, DEFAULT_ROOM_SLUG))
    .limit(1);

  let defaultRoomId: string;
  if (existingRoom[0]) {
    defaultRoomId = existingRoom[0].id;
  } else {
    const inserted = await db
      .insert(rooms)
      .values({
        slug: DEFAULT_ROOM_SLUG,
        name: DEFAULT_ROOM_NAME,
        isDefault: true,
        passwordHash: null,
        ownerId: null,
        maxClipSec: MAX_VIDEO_DURATION_SEC,
      })
      .onConflictDoNothing({ target: rooms.slug })
      .returning({ id: rooms.id });

    if (inserted[0]) {
      defaultRoomId = inserted[0].id;
      defaultRoomCreated = true;
    } else {
      const refetched = await db
        .select({ id: rooms.id })
        .from(rooms)
        .where(eq(rooms.slug, DEFAULT_ROOM_SLUG))
        .limit(1);
      if (!refetched[0]) {
        throw new Error(`Failed to resolve default room "${DEFAULT_ROOM_NAME}"`);
      }
      defaultRoomId = refetched[0].id;
    }
  }

  return {
    serverPasswordInitialized,
    defaultRoomCreated,
    defaultRoomId,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const env = loadEnv();
  const dbCtx = createDatabase(env.DATABASE_URL);
  runSeed(dbCtx.db, env)
    .then((result) => {
      console.log("[db:seed] Seed completed:", JSON.stringify(result));
    })
    .catch((err: unknown) => {
      console.error("[db:seed] Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await dbCtx.close();
    });
}
