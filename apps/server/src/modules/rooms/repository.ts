import type { UserRole } from "@media-share/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "../../db/index.js";
import {
  queueEntries,
  roomBans,
  roomMembers,
  rooms,
  users,
} from "../../db/schema.js";

export interface RoomRecord {
  id: string;
  slug: string;
  name: string;
  isDefault: boolean;
  passwordHash: string | null;
  ownerId: string | null;
  maxClipSec: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoomMemberWithUserRecord {
  userId: string;
  username: string;
  role: UserRole;
  joinedAt: Date;
}

export interface TargetUserRecord {
  id: string;
  username: string;
  role: UserRole;
}

export interface CreateRoomRecordParams {
  slug: string;
  name: string;
  passwordHash: string | null;
  ownerId: string;
  maxClipSec: number;
}

export interface UpdateRoomSettingsRecordParams {
  name?: string;
  maxClipSec?: number;
  passwordHash?: string | null;
  updatedAt: Date;
}

export interface RoomsRepository {
  listRooms(): Promise<RoomRecord[]>;
  findRoomById(roomId: string): Promise<RoomRecord | null>;
  findRoomBySlug(slug: string): Promise<RoomRecord | null>;
  createRoom(params: CreateRoomRecordParams): Promise<RoomRecord>;
  updateRoomSettings(
    roomId: string,
    params: UpdateRoomSettingsRecordParams,
  ): Promise<RoomRecord | null>;
  isUserBanned(roomId: string, userId: string): Promise<boolean>;
  addRoomMember(roomId: string, userId: string): Promise<void>;
  removeRoomMember(roomId: string, userId: string): Promise<void>;
  listRoomMembers(roomId: string): Promise<RoomMemberWithUserRecord[]>;
  findUserById(userId: string): Promise<TargetUserRecord | null>;
  banUserFromRoom(params: {
    roomId: string;
    userId: string;
    bannedByUserId: string;
    reason: string | null;
    now: Date;
  }): Promise<void>;
  skipQueueEntryFallback(
    roomId: string,
    queueEntryId: string | undefined,
    endedAt: Date,
  ): Promise<{ skipped: boolean; found: boolean }>;
  clearRoomQueueFallback(roomId: string, endedAt: Date): Promise<void>;
}

export function createDrizzleRoomsRepository(db: AppDatabase): RoomsRepository {
  return {
    async listRooms(): Promise<RoomRecord[]> {
      return db
        .select({
          id: rooms.id,
          slug: rooms.slug,
          name: rooms.name,
          isDefault: rooms.isDefault,
          passwordHash: rooms.passwordHash,
          ownerId: rooms.ownerId,
          maxClipSec: rooms.maxClipSec,
          createdAt: rooms.createdAt,
          updatedAt: rooms.updatedAt,
        })
        .from(rooms)
        .orderBy(desc(rooms.isDefault), asc(rooms.createdAt));
    },

    async findRoomById(roomId: string): Promise<RoomRecord | null> {
      const rows = await db
        .select({
          id: rooms.id,
          slug: rooms.slug,
          name: rooms.name,
          isDefault: rooms.isDefault,
          passwordHash: rooms.passwordHash,
          ownerId: rooms.ownerId,
          maxClipSec: rooms.maxClipSec,
          createdAt: rooms.createdAt,
          updatedAt: rooms.updatedAt,
        })
        .from(rooms)
        .where(eq(rooms.id, roomId))
        .limit(1);
      return rows[0] ?? null;
    },

    async findRoomBySlug(slug: string): Promise<RoomRecord | null> {
      const rows = await db
        .select({
          id: rooms.id,
          slug: rooms.slug,
          name: rooms.name,
          isDefault: rooms.isDefault,
          passwordHash: rooms.passwordHash,
          ownerId: rooms.ownerId,
          maxClipSec: rooms.maxClipSec,
          createdAt: rooms.createdAt,
          updatedAt: rooms.updatedAt,
        })
        .from(rooms)
        .where(eq(rooms.slug, slug))
        .limit(1);
      return rows[0] ?? null;
    },

    async createRoom(params: CreateRoomRecordParams): Promise<RoomRecord> {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(rooms)
          .values({
            slug: params.slug,
            name: params.name,
            isDefault: false,
            passwordHash: params.passwordHash,
            ownerId: params.ownerId,
            maxClipSec: params.maxClipSec,
          })
          .returning({
            id: rooms.id,
            slug: rooms.slug,
            name: rooms.name,
            isDefault: rooms.isDefault,
            passwordHash: rooms.passwordHash,
            ownerId: rooms.ownerId,
            maxClipSec: rooms.maxClipSec,
            createdAt: rooms.createdAt,
            updatedAt: rooms.updatedAt,
          });

        const room = inserted[0];
        if (!room) {
          throw new Error("Failed to create room");
        }

        await tx
          .insert(roomMembers)
          .values({
            roomId: room.id,
            userId: params.ownerId,
          })
          .onConflictDoNothing({
            target: [roomMembers.roomId, roomMembers.userId],
          });

        return room;
      });
    },

    async updateRoomSettings(
      roomId: string,
      params: UpdateRoomSettingsRecordParams,
    ): Promise<RoomRecord | null> {
      const updatePayload: {
        name?: string;
        maxClipSec?: number;
        passwordHash?: string | null;
        updatedAt: Date;
      } = {
        updatedAt: params.updatedAt,
      };

      if (params.name !== undefined) {
        updatePayload.name = params.name;
      }
      if (params.maxClipSec !== undefined) {
        updatePayload.maxClipSec = params.maxClipSec;
      }
      if (params.passwordHash !== undefined) {
        updatePayload.passwordHash = params.passwordHash;
      }

      const updated = await db
        .update(rooms)
        .set(updatePayload)
        .where(eq(rooms.id, roomId))
        .returning({
          id: rooms.id,
          slug: rooms.slug,
          name: rooms.name,
          isDefault: rooms.isDefault,
          passwordHash: rooms.passwordHash,
          ownerId: rooms.ownerId,
          maxClipSec: rooms.maxClipSec,
          createdAt: rooms.createdAt,
          updatedAt: rooms.updatedAt,
        });

      return updated[0] ?? null;
    },

    async isUserBanned(roomId: string, userId: string): Promise<boolean> {
      const rows = await db
        .select({ userId: roomBans.userId })
        .from(roomBans)
        .where(and(eq(roomBans.roomId, roomId), eq(roomBans.userId, userId)))
        .limit(1);
      return rows.length > 0;
    },

    async addRoomMember(roomId: string, userId: string): Promise<void> {
      await db
        .insert(roomMembers)
        .values({ roomId, userId })
        .onConflictDoNothing({
          target: [roomMembers.roomId, roomMembers.userId],
        });
    },

    async removeRoomMember(roomId: string, userId: string): Promise<void> {
      await db
        .delete(roomMembers)
        .where(
          and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)),
        );
    },

    async listRoomMembers(roomId: string): Promise<RoomMemberWithUserRecord[]> {
      return db
        .select({
          userId: users.id,
          username: users.username,
          role: users.role,
          joinedAt: roomMembers.joinedAt,
        })
        .from(roomMembers)
        .innerJoin(users, eq(roomMembers.userId, users.id))
        .where(eq(roomMembers.roomId, roomId))
        .orderBy(asc(roomMembers.joinedAt));
    },

    async findUserById(userId: string): Promise<TargetUserRecord | null> {
      const rows = await db
        .select({
          id: users.id,
          username: users.username,
          role: users.role,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      return rows[0] ?? null;
    },

    async banUserFromRoom(params: {
      roomId: string;
      userId: string;
      bannedByUserId: string;
      reason: string | null;
      now: Date;
    }): Promise<void> {
      await db.transaction(async (tx) => {
        await tx
          .insert(roomBans)
          .values({
            roomId: params.roomId,
            userId: params.userId,
            bannedByUserId: params.bannedByUserId,
            reason: params.reason,
            createdAt: params.now,
          })
          .onConflictDoUpdate({
            target: [roomBans.roomId, roomBans.userId],
            set: {
              bannedByUserId: params.bannedByUserId,
              reason: params.reason,
              createdAt: params.now,
            },
          });

        await tx
          .delete(roomMembers)
          .where(
            and(
              eq(roomMembers.roomId, params.roomId),
              eq(roomMembers.userId, params.userId),
            ),
          );
      });
    },

    async skipQueueEntryFallback(
      roomId: string,
      queueEntryId: string | undefined,
      endedAt: Date,
    ): Promise<{ skipped: boolean; found: boolean }> {
      if (queueEntryId) {
        const updated = await db
          .update(queueEntries)
          .set({ status: "skipped", endedAt })
          .where(
            and(
              eq(queueEntries.id, queueEntryId),
              eq(queueEntries.roomId, roomId),
              inArray(queueEntries.status, ["playing", "queued"]),
            ),
          )
          .returning({ id: queueEntries.id });

        return updated.length > 0
          ? { skipped: true, found: true }
          : { skipped: false, found: false };
      }

      const active = await db
        .select({ id: queueEntries.id })
        .from(queueEntries)
        .where(
          and(
            eq(queueEntries.roomId, roomId),
            eq(queueEntries.status, "playing"),
          ),
        )
        .limit(1);

      const entry = active[0];
      if (!entry) {
        return { skipped: false, found: true };
      }

      await db
        .update(queueEntries)
        .set({ status: "skipped", endedAt })
        .where(eq(queueEntries.id, entry.id));

      return { skipped: true, found: true };
    },

    async clearRoomQueueFallback(roomId: string, endedAt: Date): Promise<void> {
      await db
        .update(queueEntries)
        .set({ status: "skipped", endedAt })
        .where(
          and(
            eq(queueEntries.roomId, roomId),
            inArray(queueEntries.status, ["playing", "queued"]),
          ),
        );
    },
  };
}
