import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  MEDIA_MAX_STORAGE_BYTES,
  MEDIA_RETENTION_HOURS,
} from "@media-share/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServerEventBus } from "../../src/types.js";
import {
  runRetentionCleanup,
  type RetentionMediaRow,
  type RetentionStore,
} from "../../src/modules/media/retention.js";

function createInMemoryRetentionStore(
  initialRows: RetentionMediaRow[],
): {
  store: RetentionStore;
  rows: RetentionMediaRow[];
} {
  const rows = initialRows.map((row) => ({ ...row }));

  const store: RetentionStore = {
    async findExpiredActive(now: Date): Promise<RetentionMediaRow[]> {
      return rows
        .filter((r) => r.deletedAt === null && r.expiresAt.getTime() <= now.getTime())
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },

    async findRemainingActiveOldestFirst(): Promise<RetentionMediaRow[]> {
      return rows
        .filter((r) => r.deletedAt === null)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },

    async markDeleted(ids: readonly string[], deletedAt: Date): Promise<void> {
      const idSet = new Set(ids);
      for (const row of rows) {
        if (idSet.has(row.id)) {
          row.deletedAt = deletedAt;
        }
      }
    },
  };

  return { store, rows };
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

describe("Retention Worker (retention.ts)", () => {
  let storageDir: string;

  beforeEach(async () => {
    storageDir = await mkdtemp(path.join(os.tmpdir(), "media-retention-test-"));
  });

  afterEach(async () => {
    await rm(storageDir, { recursive: true, force: true });
  });

  it("expires items past the 24h TTL, unlinks files from disk, updates deletedAt, and emits media:deleted", async () => {
    const now = new Date("2026-12-16T22:00:00.000Z");
    const ttlMs = MEDIA_RETENTION_HOURS * 60 * 60 * 1000;

    await writeFile(path.join(storageDir, "expired-1.webm"), "old-video-1");
    await writeFile(path.join(storageDir, "expired-2.webp"), "old-image-2");
    await writeFile(path.join(storageDir, "fresh-1.webm"), "fresh-video");

    const { store, rows } = createInMemoryRetentionStore([
      {
        id: "11111111-1111-4111-8111-111111111111",
        filePath: "expired-1.webm",
        sizeBytes: 5_000_000,
        createdAt: new Date(now.getTime() - ttlMs - 3_600_000),
        expiresAt: new Date(now.getTime() - 3_600_000),
        deletedAt: null,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        filePath: "expired-2.webp",
        sizeBytes: 2_000_000,
        createdAt: new Date(now.getTime() - ttlMs),
        expiresAt: now, // boundary: expiresAt <= now
        deletedAt: null,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        filePath: "fresh-1.webm",
        sizeBytes: 4_000_000,
        createdAt: new Date(now.getTime() - 1_000_000),
        expiresAt: new Date(now.getTime() + ttlMs - 1_000_000),
        deletedAt: null,
      },
    ]);

    const events = new ServerEventBus();
    const deletedEvents: string[] = [];
    events.on("media:deleted", ({ mediaItemId }) => {
      deletedEvents.push(mediaItemId);
    });

    const result = await runRetentionCleanup(
      store,
      storageDir,
      MEDIA_MAX_STORAGE_BYTES,
      now,
      events,
    );

    expect(result.expiredIds).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    expect(result.evictedIds).toEqual([]);
    expect(result.unlinkedFiles).toBe(2);
    expect(result.freedBytes).toBe(7_000_000);
    expect(result.remainingBytes).toBe(4_000_000);

    expect(await fileExists(path.join(storageDir, "expired-1.webm"))).toBe(false);
    expect(await fileExists(path.join(storageDir, "expired-2.webp"))).toBe(false);
    expect(await fileExists(path.join(storageDir, "fresh-1.webm"))).toBe(true);

    expect(rows[0]?.deletedAt).toEqual(now);
    expect(rows[1]?.deletedAt).toEqual(now);
    expect(rows[2]?.deletedAt).toBeNull();
    expect(deletedEvents).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
  });

  it("evicts oldest active rows first (FIFO/LRU order) when total active bytes exceed 2 GB quota", async () => {
    const now = new Date("2026-12-16T22:00:00.000Z");
    const futureExpiry = new Date(now.getTime() + 12 * 60 * 60 * 1000);
    const oneGb = 1024 * 1024 * 1024;

    await writeFile(path.join(storageDir, "oldest.webm"), "oldest");
    await writeFile(path.join(storageDir, "middle.webm"), "middle");
    await writeFile(path.join(storageDir, "newest.webm"), "newest");

    // Deliberately insert unsorted to confirm ORDER BY createdAt ASC
    const { store, rows } = createInMemoryRetentionStore([
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        filePath: "newest.webm",
        sizeBytes: Math.floor(0.9 * oneGb),
        createdAt: new Date(now.getTime() - 10_000),
        expiresAt: futureExpiry,
        deletedAt: null,
      },
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        filePath: "oldest.webm",
        sizeBytes: Math.floor(0.8 * oneGb),
        createdAt: new Date(now.getTime() - 300_000),
        expiresAt: futureExpiry,
        deletedAt: null,
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        filePath: "middle.webm",
        sizeBytes: Math.floor(0.8 * oneGb),
        createdAt: new Date(now.getTime() - 100_000),
        expiresAt: futureExpiry,
        deletedAt: null,
      },
    ]);

    const events = new ServerEventBus();
    const deletedEvents: string[] = [];
    events.on("media:deleted", ({ mediaItemId }) => {
      deletedEvents.push(mediaItemId);
    });

    // Total = 2.5 GB > 2 GB => evicting oldest (0.8 GB) brings total to 1.7 GB <= 2 GB
    const result = await runRetentionCleanup(
      store,
      storageDir,
      MEDIA_MAX_STORAGE_BYTES,
      now,
      events,
    );

    expect(result.expiredIds).toEqual([]);
    expect(result.evictedIds).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ]);
    expect(result.remainingBytes).toBeLessThanOrEqual(MEDIA_MAX_STORAGE_BYTES);
    expect(await fileExists(path.join(storageDir, "oldest.webm"))).toBe(false);
    expect(await fileExists(path.join(storageDir, "middle.webm"))).toBe(true);
    expect(await fileExists(path.join(storageDir, "newest.webm"))).toBe(true);

    const oldestRow = rows.find((r) => r.filePath === "oldest.webm");
    const middleRow = rows.find((r) => r.filePath === "middle.webm");
    expect(oldestRow?.deletedAt).toEqual(now);
    expect(middleRow?.deletedAt).toBeNull();
    expect(deletedEvents).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
  });

  it("ignores ENOENT when files are already gone on disk and blocks path traversal unlinks", async () => {
    const now = new Date("2026-12-16T22:00:00.000Z");
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), "media-outside-"));
    const outsideFile = path.join(outsideDir, "keep-me.txt");
    await writeFile(outsideFile, "precious");

    try {
      const { store, rows } = createInMemoryRetentionStore([
        {
          id: "44444444-4444-4444-8444-444444444444",
          filePath: "already-missing.webm",
          sizeBytes: 1024,
          createdAt: new Date(now.getTime() - 100_000),
          expiresAt: new Date(now.getTime() - 1_000),
          deletedAt: null,
        },
        {
          id: "55555555-5555-4555-8555-555555555555",
          filePath: path.relative(storageDir, outsideFile),
          sizeBytes: 1024,
          createdAt: new Date(now.getTime() - 100_000),
          expiresAt: new Date(now.getTime() - 1_000),
          deletedAt: null,
        },
      ]);

      const result = await runRetentionCleanup(
        store,
        storageDir,
        MEDIA_MAX_STORAGE_BYTES,
        now,
      );

      expect(result.expiredIds).toEqual([
        "44444444-4444-4444-8444-444444444444",
        "55555555-5555-4555-8555-555555555555",
      ]);
      expect(result.unlinkedFiles).toBe(0);
      expect(rows[0]?.deletedAt).toEqual(now);
      expect(rows[1]?.deletedAt).toEqual(now);
      // Outside file must NOT be touched
      expect(await fileExists(outsideFile)).toBe(true);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
});
