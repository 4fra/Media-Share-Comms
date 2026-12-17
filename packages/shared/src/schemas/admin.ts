import { z } from "zod";
import { isoDateStringSchema } from "./common.js";

export const adminStorageStatsSchema = z.object({
  usedBytes: z.number().int().min(0),
  dbTrackedBytes: z.number().int().min(0),
  limitBytes: z.number().int().positive(),
  activeMediaCount: z.number().int().min(0),
});
export type AdminStorageStats = z.infer<typeof adminStorageStatsSchema>;

export const adminStatsResponseSchema = z.object({
  storage: adminStorageStatsSchema,
  usersCount: z.number().int().min(0),
  roomsCount: z.number().int().min(0),
  activeRoomsCount: z.number().int().min(0),
  onlineUsersCount: z.number().int().min(0),
  ytdlpVersion: z.string().min(1).nullable(),
  serverVersion: z.string().min(1),
  serverTimeMs: z.number().int().nonnegative(),
});
export type AdminStatsResponse = z.infer<typeof adminStatsResponseSchema>;

export const adminCleanupResponseSchema = z.object({
  ok: z.literal(true),
  deletedFilesCount: z.number().int().min(0),
  expiredCount: z.number().int().min(0),
  evictedCount: z.number().int().min(0),
  unlinkedFiles: z.number().int().min(0),
  freedBytes: z.number().int().min(0),
  remainingBytes: z.number().int().min(0),
  staleTempRemoved: z.number().int().min(0),
  cleanedAt: isoDateStringSchema,
});
export type AdminCleanupResponse = z.infer<typeof adminCleanupResponseSchema>;

export const adminBroadcastUpdateRequestSchema = z.object({
  version: z
    .string()
    .trim()
    .regex(
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/,
      "Version must be valid semver (e.g. 0.2.0)",
    ),
  notes: z.string().trim().max(4000).optional(),
  mandatory: z.boolean().default(false),
});
export type AdminBroadcastUpdateRequest = z.infer<
  typeof adminBroadcastUpdateRequestSchema
>;

export const adminBroadcastUpdateResponseSchema = z.object({
  version: z.string().min(1).max(32),
  notifiedClients: z.number().int().min(0),
  publishedAt: isoDateStringSchema,
});
export type AdminBroadcastUpdateResponse = z.infer<
  typeof adminBroadcastUpdateResponseSchema
>;
