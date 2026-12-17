import { execFile as cpExecFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  AdminBroadcastUpdateRequest,
  AdminBroadcastUpdateResponse,
  AdminCleanupResponse,
  AdminStatsResponse,
} from "@media-share/shared";
import type { AppDatabase } from "../../db/index.js";
import type { ServerEventBus } from "../../types.js";
import { SERVER_VERSION } from "../auth/service.js";
import {
  STALE_TEMP_MAX_AGE_MS,
  cleanupStaleTempEntries,
  runRetentionCleanup,
  type RetentionStore,
} from "../media/retention.js";
import type { WsHubCoordinator } from "../ws/coordinator.js";
import type { AdminRepository } from "./repository.js";

const DEFAULT_YTDLP_VERSION_TTL_MS = 60 * 60 * 1000;
const YTDLP_VERSION_TIMEOUT_MS = 5000;

export class AdminServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "AdminServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isEnoentError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Safely computes recursive file byte usage inside `rootDir`.
 * Ignores ENOENT so concurrent temp/retention deletions never fail diagnostics.
 */
export async function computeDirectorySizeBytes(
  rootDir: string,
): Promise<number> {
  const resolvedRoot = path.resolve(rootDir);
  let totalBytes = 0;

  async function walk(currentDir: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch (err: unknown) {
      if (isEnoentError(err)) {
        return;
      }
      throw err;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      if (entry.isFile()) {
        try {
          const info = await stat(fullPath);
          if (info.isFile() && Number.isFinite(info.size) && info.size > 0) {
            totalBytes += Math.round(info.size);
          }
        } catch (err: unknown) {
          if (!isEnoentError(err)) {
            throw err;
          }
        }
      }
    }
  }

  await walk(resolvedRoot);
  return totalBytes;
}

/**
 * Executes `yt-dlp --version` via `child_process.execFile` (shell: false) and
 * caches the version string so diagnostics requests stay lightweight.
 */
export function createCachedYtdlpVersionProvider(options?: {
  ttlMs?: number;
  now?: () => number;
  readVersion?: () => Promise<string | null>;
}): () => Promise<string | null> {
  const ttlMs = options?.ttlMs ?? DEFAULT_YTDLP_VERSION_TTL_MS;
  const getNowMs = options?.now ?? (() => Date.now());
  const readVersion =
    options?.readVersion ??
    (() =>
      new Promise<string | null>((resolve) => {
        cpExecFile(
          "yt-dlp",
          ["--version"],
          {
            shell: false,
            timeout: YTDLP_VERSION_TIMEOUT_MS,
            maxBuffer: 64 * 1024,
            windowsHide: true,
            encoding: "utf8",
          },
          (error, stdout) => {
            if (error) {
              resolve(null);
              return;
            }
            const firstLine = stdout
              .split(/\r?\n/)
              .map((line) => line.trim())
              .find((line) => line.length > 0);
            resolve(firstLine ?? null);
          },
        );
      }));

  let cachedValue: string | null = null;
  let cachedAtMs = -Infinity;
  let inFlight: Promise<string | null> | null = null;

  return async () => {
    const currentNow = getNowMs();
    if (cachedValue !== null && currentNow - cachedAtMs < ttlMs) {
      return cachedValue;
    }
    if (inFlight) {
      return inFlight;
    }

    inFlight = readVersion()
      .then((version) => {
        cachedValue = version;
        cachedAtMs = getNowMs();
        return version;
      })
      .catch(() => null)
      .finally(() => {
        inFlight = null;
      });

    return inFlight;
  };
}

export interface AdminServiceDeps {
  repo: AdminRepository;
  retentionTarget: AppDatabase | RetentionStore;
  events: ServerEventBus;
  storageDir: string;
  maxStorageBytes: number;
  getCoordinator: () => WsHubCoordinator | null;
  getYtdlpVersion?: () => Promise<string | null>;
  now?: () => number;
}

export interface AdminService {
  getStats(): Promise<AdminStatsResponse>;
  runManualCleanup(): Promise<AdminCleanupResponse>;
  broadcastClientUpdate(
    input: AdminBroadcastUpdateRequest,
  ): AdminBroadcastUpdateResponse;
}

export function createAdminService(deps: AdminServiceDeps): AdminService {
  const getNowMs = deps.now ?? (() => Date.now());
  const getYtdlpVersion =
    deps.getYtdlpVersion ?? createCachedYtdlpVersionProvider({ now: getNowMs });

  return {
    async getStats(): Promise<AdminStatsResponse> {
      const [counts, usedBytes, ytdlpVersion] = await Promise.all([
        deps.repo.getCounts(),
        computeDirectorySizeBytes(deps.storageDir),
        getYtdlpVersion(),
      ]);

      const coordinator = deps.getCoordinator();
      return {
        storage: {
          usedBytes,
          dbTrackedBytes: counts.dbTrackedBytes,
          limitBytes: deps.maxStorageBytes,
          activeMediaCount: counts.activeMediaCount,
        },
        usersCount: counts.usersCount,
        roomsCount: counts.roomsCount,
        activeRoomsCount: coordinator?.getActiveRoomsCount() ?? 0,
        onlineUsersCount: coordinator?.getOnlineUsersCount() ?? 0,
        ytdlpVersion,
        serverVersion: SERVER_VERSION,
        serverTimeMs: getNowMs(),
      };
    },

    async runManualCleanup(): Promise<AdminCleanupResponse> {
      const nowDate = new Date(getNowMs());
      const result = await runRetentionCleanup(
        deps.retentionTarget,
        deps.storageDir,
        deps.maxStorageBytes,
        nowDate,
        deps.events,
      );
      const staleTempRemoved = await cleanupStaleTempEntries(
        deps.storageDir,
        STALE_TEMP_MAX_AGE_MS,
        nowDate,
      );

      return {
        ok: true,
        deletedFilesCount:
          result.expiredIds.length + result.evictedIds.length,
        expiredCount: result.expiredIds.length,
        evictedCount: result.evictedIds.length,
        unlinkedFiles: result.unlinkedFiles,
        freedBytes: result.freedBytes,
        remainingBytes: result.remainingBytes,
        staleTempRemoved,
        cleanedAt: nowDate.toISOString(),
      };
    },

    broadcastClientUpdate(
      input: AdminBroadcastUpdateRequest,
    ): AdminBroadcastUpdateResponse {
      const coordinator = deps.getCoordinator();
      if (!coordinator) {
        throw new AdminServiceError(
          503,
          "WS_HUB_UNAVAILABLE",
          "WebSocket hub is not available",
        );
      }

      return coordinator.broadcastClientUpdate({
        version: input.version,
        notes: input.notes,
        mandatory: input.mandatory,
      });
    },
  };
}
