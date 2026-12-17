import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adminCleanupResponseSchema,
  adminStatsResponseSchema,
} from "@media-share/shared";
import {
  createAdminService,
  createCachedYtdlpVersionProvider,
  registerAdminRoutes,
  type AdminRepository,
} from "../../src/modules/admin/index.js";
import {
  STALE_TEMP_MAX_AGE_MS,
  type RetentionMediaRow,
  type RetentionStore,
} from "../../src/modules/media/retention.js";
import type { WsHubCoordinator } from "../../src/modules/ws/coordinator.js";
import { ServerEventBus, type ServerAuthBridge } from "../../src/types.js";

function createTestAuthBridge(): ServerAuthBridge {
  return {
    async authenticateRequest(request) {
      const header = request.headers.authorization;
      if (header === "Bearer admin-token") {
        return {
          token: "admin-token",
          user: {
            id: "00000000-0000-4000-8000-000000000001",
            username: "root_admin",
            role: "admin",
            createdAt: "2026-12-17T00:00:00.000Z",
          },
        };
      }
      if (header === "Bearer user-token") {
        return {
          token: "user-token",
          user: {
            id: "00000000-0000-4000-8000-000000000002",
            username: "regular_joe",
            role: "user",
            createdAt: "2026-12-17T00:00:00.000Z",
          },
        };
      }
      return null;
    },
  };
}

describe("Admin Diagnostics & Retention Endpoints", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function setupAdminApp() {
    const storageDir = await mkdtemp(path.join(os.tmpdir(), "msc-admin-test-"));
    tempDirs.push(storageDir);

    let nowMs = 1_760_000_000_000;
    const rows = new Map<string, RetentionMediaRow>();

    const retentionStore: RetentionStore = {
      async findExpiredActive(now: Date) {
        return Array.from(rows.values()).filter(
          (row) => row.deletedAt === null && row.expiresAt.getTime() <= now.getTime(),
        );
      },
      async findRemainingActiveOldestFirst() {
        return Array.from(rows.values())
          .filter((row) => row.deletedAt === null)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
      async markDeleted(ids: readonly string[], deletedAt: Date) {
        for (const id of ids) {
          const row = rows.get(id);
          if (row) {
            row.deletedAt = deletedAt;
          }
        }
      },
    };

    const repo: AdminRepository = {
      async getCounts() {
        const active = Array.from(rows.values()).filter((r) => r.deletedAt === null);
        const dbTrackedBytes = active.reduce((sum, r) => sum + r.sizeBytes, 0);
        return {
          usersCount: 7,
          roomsCount: 3,
          activeMediaCount: active.length,
          dbTrackedBytes,
        };
      },
    };

    const coordinatorStub = {
      getActiveRoomsCount: () => 2,
      getOnlineUsersCount: () => 5,
    } as unknown as WsHubCoordinator;

    const readYtdlpVersion = vi.fn(async () => "2026.12.01");
    const cachedYtdlpProvider = createCachedYtdlpVersionProvider({
      ttlMs: 60_000,
      now: () => nowMs,
      readVersion: readYtdlpVersion,
    });

    const events = new ServerEventBus();
    const adminService = createAdminService({
      repo,
      retentionTarget: retentionStore,
      events,
      storageDir,
      maxStorageBytes: 2 * 1024 * 1024 * 1024,
      getCoordinator: () => coordinatorStub,
      getYtdlpVersion: cachedYtdlpProvider,
      now: () => nowMs,
    });

    const app = Fastify({ logger: false });
    registerAdminRoutes(app, adminService, createTestAuthBridge());
    await app.ready();

    return {
      app,
      storageDir,
      rows,
      readYtdlpVersion,
      setNowMs: (next: number) => {
        nowMs = next;
      },
      getNowMs: () => nowMs,
    };
  }

  it("enforces auth and admin role on /api/admin/stats and returns live disk + DB metrics", async () => {
    const { app, storageDir, rows, readYtdlpVersion, getNowMs, setNowMs } =
      await setupAdminApp();

    try {
      const nestedDir = path.join(storageDir, "nested");
      await mkdir(nestedDir, { recursive: true });
      const activeFile = path.join(nestedDir, "clip-a.webm");
      const activeBuf = Buffer.alloc(4096, 0x41);
      await writeFile(activeFile, activeBuf);

      rows.set("media-active", {
        id: "media-active",
        filePath: "nested/clip-a.webm",
        sizeBytes: activeBuf.length,
        createdAt: new Date(getNowMs() - 10_000),
        expiresAt: new Date(getNowMs() + 3_600_000),
        deletedAt: null,
      });

      const unauthRes = await app.inject({
        method: "GET",
        url: "/api/admin/stats",
      });
      expect(unauthRes.statusCode).toBe(401);

      const regularRes = await app.inject({
        method: "GET",
        url: "/api/admin/stats",
        headers: { authorization: "Bearer user-token" },
      });
      expect(regularRes.statusCode).toBe(403);
      expect(regularRes.json().error.code).toBe("FORBIDDEN");

      const adminRes = await app.inject({
        method: "GET",
        url: "/api/admin/stats",
        headers: { authorization: "Bearer admin-token" },
      });
      expect(adminRes.statusCode).toBe(200);
      const parsed = adminStatsResponseSchema.parse(adminRes.json());
      expect(parsed.storage.usedBytes).toBe(4096);
      expect(parsed.storage.dbTrackedBytes).toBe(4096);
      expect(parsed.storage.activeMediaCount).toBe(1);
      expect(parsed.usersCount).toBe(7);
      expect(parsed.roomsCount).toBe(3);
      expect(parsed.activeRoomsCount).toBe(2);
      expect(parsed.onlineUsersCount).toBe(5);
      expect(parsed.ytdlpVersion).toBe("2026.12.01");

      // Within TTL, cached yt-dlp version avoids respawning execFile
      await app.inject({
        method: "GET",
        url: "/api/admin/stats",
        headers: { authorization: "Bearer admin-token" },
      });
      expect(readYtdlpVersion).toHaveBeenCalledTimes(1);

      // Advancing past TTL triggers refresh
      setNowMs(getNowMs() + 61_000);
      await app.inject({
        method: "GET",
        url: "/api/admin/stats",
        headers: { authorization: "Bearer admin-token" },
      });
      expect(readYtdlpVersion).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it("rejects non-admin cleanup with 403 and runs manual retention + stale temp sweep for admin", async () => {
    const { app, storageDir, rows, getNowMs } = await setupAdminApp();

    try {
      const now = getNowMs();
      const expiredPath = path.join(storageDir, "old.webm");
      const freshPath = path.join(storageDir, "fresh.webm");
      const tmpDirPath = path.join(storageDir, ".tmp");
      const staleTmpPath = path.join(tmpDirPath, "dl-stuck.part");

      await mkdir(tmpDirPath, { recursive: true });
      await writeFile(expiredPath, Buffer.alloc(2048, 0x11));
      await writeFile(freshPath, Buffer.alloc(1024, 0x22));
      await writeFile(staleTmpPath, Buffer.alloc(512, 0x33));

      const staleDate = new Date(now - STALE_TEMP_MAX_AGE_MS - 60_000);
      await utimes(staleTmpPath, staleDate, staleDate);

      rows.set("expired-1", {
        id: "expired-1",
        filePath: "old.webm",
        sizeBytes: 2048,
        createdAt: new Date(now - 90_000_000),
        expiresAt: new Date(now - 1000),
        deletedAt: null,
      });
      rows.set("fresh-1", {
        id: "fresh-1",
        filePath: "fresh.webm",
        sizeBytes: 1024,
        createdAt: new Date(now - 5000),
        expiresAt: new Date(now + 86_400_000),
        deletedAt: null,
      });

      const forbiddenRes = await app.inject({
        method: "POST",
        url: "/api/admin/cleanup",
        headers: { authorization: "Bearer user-token" },
      });
      expect(forbiddenRes.statusCode).toBe(403);

      const cleanupRes = await app.inject({
        method: "POST",
        url: "/api/admin/cleanup",
        headers: { authorization: "Bearer admin-token" },
      });
      expect(cleanupRes.statusCode).toBe(200);

      const payload = adminCleanupResponseSchema.parse(cleanupRes.json());
      expect(payload.ok).toBe(true);
      expect(payload.expiredCount).toBe(1);
      expect(payload.evictedCount).toBe(0);
      expect(payload.deletedFilesCount).toBe(1);
      expect(payload.unlinkedFiles).toBe(1);
      expect(payload.freedBytes).toBe(2048);
      expect(payload.remainingBytes).toBe(1024);
      expect(payload.staleTempRemoved).toBe(1);

      await expect(stat(expiredPath)).rejects.toThrow();
      await expect(stat(staleTmpPath)).rejects.toThrow();
      expect((await stat(freshPath)).size).toBe(1024);
    } finally {
      await app.close();
    }
  });
});
