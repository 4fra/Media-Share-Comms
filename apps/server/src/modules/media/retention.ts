import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, asc, inArray, isNull, lte } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type { AppDatabase } from "../../db/index.js";
import { mediaItems } from "../../db/schema.js";
import type { ServerEventBus } from "../../types.js";
import {
  StoragePathError,
  resolveSafeStoragePath,
  safeUnlink,
} from "./magicBytes.js";

export const DEFAULT_RETENTION_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
export const STALE_TEMP_MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

export interface RetentionMediaRow {
  id: string;
  filePath: string;
  sizeBytes: number;
  createdAt: Date;
  expiresAt: Date;
  deletedAt: Date | null;
}

export interface RetentionStore {
  findExpiredActive: (now: Date) => Promise<RetentionMediaRow[]>;
  findRemainingActiveOldestFirst: () => Promise<RetentionMediaRow[]>;
  markDeleted: (ids: readonly string[], deletedAt: Date) => Promise<void>;
}

export interface RetentionCleanupResult {
  expiredIds: string[];
  evictedIds: string[];
  unlinkedFiles: number;
  freedBytes: number;
  remainingBytes: number;
}

function isRetentionStore(
  db: AppDatabase | RetentionStore,
): db is RetentionStore {
  return (
    typeof (db as RetentionStore).findExpiredActive === "function" &&
    typeof (db as RetentionStore).findRemainingActiveOldestFirst ===
      "function" &&
    typeof (db as RetentionStore).markDeleted === "function"
  );
}

export function createDrizzleRetentionStore(db: AppDatabase): RetentionStore {
  return {
    async findExpiredActive(now: Date): Promise<RetentionMediaRow[]> {
      return db
        .select({
          id: mediaItems.id,
          filePath: mediaItems.filePath,
          sizeBytes: mediaItems.sizeBytes,
          createdAt: mediaItems.createdAt,
          expiresAt: mediaItems.expiresAt,
          deletedAt: mediaItems.deletedAt,
        })
        .from(mediaItems)
        .where(and(isNull(mediaItems.deletedAt), lte(mediaItems.expiresAt, now)))
        .orderBy(asc(mediaItems.createdAt), asc(mediaItems.id));
    },

    async findRemainingActiveOldestFirst(): Promise<RetentionMediaRow[]> {
      return db
        .select({
          id: mediaItems.id,
          filePath: mediaItems.filePath,
          sizeBytes: mediaItems.sizeBytes,
          createdAt: mediaItems.createdAt,
          expiresAt: mediaItems.expiresAt,
          deletedAt: mediaItems.deletedAt,
        })
        .from(mediaItems)
        .where(isNull(mediaItems.deletedAt))
        .orderBy(asc(mediaItems.createdAt), asc(mediaItems.id));
    },

    async markDeleted(ids: readonly string[], deletedAt: Date): Promise<void> {
      if (ids.length === 0) {
        return;
      }
      await db
        .update(mediaItems)
        .set({ deletedAt })
        .where(inArray(mediaItems.id, [...ids]));
    },
  };
}

async function safeUnlinkStoredFile(
  storageDir: string,
  filePath: string,
): Promise<boolean> {
  try {
    const resolved = resolveSafeStoragePath(storageDir, filePath);
    return await safeUnlink(resolved);
  } catch (err: unknown) {
    if (err instanceof StoragePathError) {
      return false;
    }
    throw err;
  }
}

/**
 * Pure testable retention worker enforcing:
 * 1. 24-hour TTL expiration (`expiresAt <= now` and `deletedAt IS NULL`).
 * 2. Disk storage quota (`maxStorageBytes`, default 2 GB) via oldest-first FIFO eviction.
 *
 * Unlinks files safely (ignoring ENOENT), marks `deletedAt = now`, and emits
 * `media:deleted` events when `events` is supplied.
 */
export async function runRetentionCleanup(
  db: AppDatabase | RetentionStore,
  storageDir: string,
  maxStorageBytes: number,
  now: Date = new Date(),
  events?: ServerEventBus,
): Promise<RetentionCleanupResult> {
  const store = isRetentionStore(db) ? db : createDrizzleRetentionStore(db);

  let unlinkedFiles = 0;
  let freedBytes = 0;

  // Step 1: Expire items past their retention TTL
  const expiredRows = await store.findExpiredActive(now);
  const expiredIds: string[] = [];

  for (const row of expiredRows) {
    const removed = await safeUnlinkStoredFile(storageDir, row.filePath);
    if (removed) {
      unlinkedFiles += 1;
    }
    freedBytes += row.sizeBytes;
    expiredIds.push(row.id);
  }

  if (expiredIds.length > 0) {
    await store.markDeleted(expiredIds, now);
    for (const mediaItemId of expiredIds) {
      events?.emit("media:deleted", { mediaItemId });
    }
  }

  // Step 2: Enforce maxStorageBytes quota by evicting oldest active items first
  const expiredIdSet = new Set(expiredIds);
  const remainingRows = (await store.findRemainingActiveOldestFirst()).filter(
    (row) => row.deletedAt === null && !expiredIdSet.has(row.id),
  );
  let totalBytes = remainingRows.reduce((sum, row) => sum + row.sizeBytes, 0);

  const evictedIds: string[] = [];
  for (const row of remainingRows) {
    if (totalBytes <= maxStorageBytes) {
      break;
    }
    const removed = await safeUnlinkStoredFile(storageDir, row.filePath);
    if (removed) {
      unlinkedFiles += 1;
    }
    totalBytes -= row.sizeBytes;
    freedBytes += row.sizeBytes;
    evictedIds.push(row.id);
  }

  if (evictedIds.length > 0) {
    await store.markDeleted(evictedIds, now);
    for (const mediaItemId of evictedIds) {
      events?.emit("media:deleted", { mediaItemId });
    }
  }

  return {
    expiredIds,
    evictedIds,
    unlinkedFiles,
    freedBytes,
    remainingBytes: Math.max(0, totalBytes),
  };
}

/**
 * Removes orphaned files/directories in `<storageDir>/.tmp` older than `maxAgeMs`.
 */
export async function cleanupStaleTempEntries(
  storageDir: string,
  maxAgeMs: number = STALE_TEMP_MAX_AGE_MS,
  now: Date = new Date(),
): Promise<number> {
  const tmpDir = path.join(path.resolve(storageDir), ".tmp");
  let entries: string[];
  try {
    entries = await readdir(tmpDir);
  } catch (err: unknown) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT"
    ) {
      return 0;
    }
    throw err;
  }

  let removedCount = 0;
  const cutoffMs = now.getTime() - maxAgeMs;

  for (const entry of entries) {
    const entryPath = path.join(tmpDir, entry);
    try {
      const info = await stat(entryPath);
      if (info.mtimeMs <= cutoffMs) {
        await rm(entryPath, { recursive: true, force: true });
        removedCount += 1;
      }
    } catch {
      // Ignore vanished entries during cleanup
    }
  }

  return removedCount;
}

export interface ScheduleRetentionOptions {
  app: FastifyInstance;
  db: AppDatabase | RetentionStore;
  storageDir: string;
  maxStorageBytes: number;
  events: ServerEventBus;
  intervalMs?: number;
  logger?: FastifyBaseLogger;
  now?: () => Date;
}

/**
 * Schedules periodic retention cleanup (`.unref()` so it never blocks graceful exit)
 * and registers an `onClose` hook to cancel the timer.
 */
export function scheduleRetentionWorker(
  options: ScheduleRetentionOptions,
): void {
  const intervalMs = options.intervalMs ?? DEFAULT_RETENTION_INTERVAL_MS;
  const nowFn = options.now ?? (() => new Date());
  let running = false;

  const tick = async (): Promise<void> => {
    if (running) {
      return;
    }
    running = true;
    try {
      const currentNow = nowFn();
      const result = await runRetentionCleanup(
        options.db,
        options.storageDir,
        options.maxStorageBytes,
        currentNow,
        options.events,
      );
      await cleanupStaleTempEntries(
        options.storageDir,
        STALE_TEMP_MAX_AGE_MS,
        currentNow,
      );
      if (result.expiredIds.length > 0 || result.evictedIds.length > 0) {
        options.logger?.info(
          {
            expiredCount: result.expiredIds.length,
            evictedCount: result.evictedIds.length,
            freedBytes: result.freedBytes,
            remainingBytes: result.remainingBytes,
          },
          "Media retention cleanup completed",
        );
      }
    } catch (err) {
      options.logger?.error({ err }, "Media retention cleanup failed");
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref();

  options.app.addHook("onClose", async () => {
    clearInterval(timer);
  });
}
