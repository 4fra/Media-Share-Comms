import { z } from "zod";
import {
  MAX_VIDEO_DURATION_SEC,
  MIN_ROOM_CLIP_LIMIT_SEC,
} from "../constants.js";
import {
  isoDateStringSchema,
  presenceStatusSchema,
  roomPasswordSchema,
  userRoleSchema,
  usernameSchema,
  uuidSchema,
} from "./common.js";

export const roomNameSchema = z
  .string()
  .trim()
  .min(2, "Room name must be at least 2 characters")
  .max(48, "Room name must be at most 48 characters");

export const roomMaxClipSecSchema = z
  .number()
  .int()
  .min(
    MIN_ROOM_CLIP_LIMIT_SEC,
    `Room clip limit must be at least ${MIN_ROOM_CLIP_LIMIT_SEC}s`,
  )
  .max(
    MAX_VIDEO_DURATION_SEC,
    `Room clip limit cannot exceed ${MAX_VIDEO_DURATION_SEC}s`,
  );

export const roomSummarySchema = z.object({
  id: uuidSchema,
  slug: z.string().min(1).max(64),
  name: roomNameSchema,
  isDefault: z.boolean(),
  hasPassword: z.boolean(),
  ownerId: uuidSchema.nullable(),
  maxClipSec: roomMaxClipSecSchema,
  memberCount: z.number().int().min(0),
  createdAt: isoDateStringSchema,
});
export type RoomSummary = z.infer<typeof roomSummarySchema>;

export const roomMemberSchema = z.object({
  userId: uuidSchema,
  username: usernameSchema,
  role: userRoleSchema,
  status: presenceStatusSchema,
  isRoomOwner: z.boolean(),
  joinedAt: isoDateStringSchema,
});
export type RoomMember = z.infer<typeof roomMemberSchema>;

export const listRoomsResponseSchema = z.object({
  rooms: z.array(roomSummarySchema),
});
export type ListRoomsResponse = z.infer<typeof listRoomsResponseSchema>;

export const createRoomRequestSchema = z.object({
  name: roomNameSchema,
  password: roomPasswordSchema.optional(),
  maxClipSec: roomMaxClipSecSchema.default(MAX_VIDEO_DURATION_SEC),
});
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

export const createRoomResponseSchema = z.object({
  room: roomSummarySchema,
});
export type CreateRoomResponse = z.infer<typeof createRoomResponseSchema>;

export const roomIdParamsSchema = z.object({
  roomId: uuidSchema,
});
export type RoomIdParams = z.infer<typeof roomIdParamsSchema>;

export const joinRoomRequestSchema = z.object({
  password: roomPasswordSchema.optional(),
});
export type JoinRoomRequest = z.infer<typeof joinRoomRequestSchema>;

export const joinRoomResponseSchema = z.object({
  room: roomSummarySchema,
  members: z.array(roomMemberSchema),
});
export type JoinRoomResponse = z.infer<typeof joinRoomResponseSchema>;

export const updateRoomSettingsRequestSchema = z
  .object({
    name: roomNameSchema.optional(),
    maxClipSec: roomMaxClipSecSchema.optional(),
    /** Pass string to set/change password, null to make room open, omit to keep unchanged. */
    password: roomPasswordSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.maxClipSec !== undefined ||
      data.password !== undefined,
    { message: "At least one room setting must be provided" },
  );
export type UpdateRoomSettingsRequest = z.infer<
  typeof updateRoomSettingsRequestSchema
>;

export const updateRoomSettingsResponseSchema = z.object({
  room: roomSummarySchema,
});
export type UpdateRoomSettingsResponse = z.infer<
  typeof updateRoomSettingsResponseSchema
>;

export const skipClipRequestSchema = z.object({
  queueEntryId: uuidSchema.optional(),
});
export type SkipClipRequest = z.infer<typeof skipClipRequestSchema>;

export const moderationTargetRequestSchema = z.object({
  userId: uuidSchema,
  reason: z.string().trim().max(240).optional(),
});
export type ModerationTargetRequest = z.infer<
  typeof moderationTargetRequestSchema
>;

export const kickUserRequestSchema = moderationTargetRequestSchema;
export type KickUserRequest = z.infer<typeof kickUserRequestSchema>;

export const banUserRequestSchema = moderationTargetRequestSchema;
export type BanUserRequest = z.infer<typeof banUserRequestSchema>;

export const moderationActionResponseSchema = z.object({
  ok: z.literal(true),
  roomId: uuidSchema,
});
export type ModerationActionResponse = z.infer<
  typeof moderationActionResponseSchema
>;
