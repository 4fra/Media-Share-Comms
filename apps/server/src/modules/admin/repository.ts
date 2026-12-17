import { count, isNull, sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/index.js";
import { mediaItems, rooms, users } from "../../db/schema.js";

export interface AdminStatsCounts {
  usersCount: number;
  roomsCount: number;
  activeMediaCount: number;
  dbTrackedBytes: number;
}

export interface AdminRepository {
  getCounts(): Promise<AdminStatsCounts>;
}

function toSafeNonNegativeInt(raw: unknown): number {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number.parseFloat(raw)
        : 0;
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.round(num);
}

export function createDrizzleAdminRepository(db: AppDatabase): AdminRepository {
  return {
    async getCounts(): Promise<AdminStatsCounts> {
      const [userRow, roomRow, mediaRow] = await Promise.all([
        db.select({ total: count() }).from(users),
        db.select({ total: count() }).from(rooms),
        db
          .select({
            activeCount: count(),
            totalBytes: sql<string>`coalesce(sum(${mediaItems.sizeBytes}), 0)`,
          })
          .from(mediaItems)
          .where(isNull(mediaItems.deletedAt)),
      ]);

      return {
        usersCount: toSafeNonNegativeInt(userRow[0]?.total),
        roomsCount: toSafeNonNegativeInt(roomRow[0]?.total),
        activeMediaCount: toSafeNonNegativeInt(mediaRow[0]?.activeCount),
        dbTrackedBytes: toSafeNonNegativeInt(mediaRow[0]?.totalBytes),
      };
    },
  };
}
