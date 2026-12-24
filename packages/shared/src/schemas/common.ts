import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const isoDateStringSchema = z.string().datetime({ offset: true });

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters")
  .max(24, "Username must be at most 24 characters")
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    "Username may only contain letters, numbers, underscores, and hyphens",
  );

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const serverPasswordSchema = z
  .string()
  .min(4, "Server password must be at least 4 characters")
  .max(128, "Server password must be at most 128 characters");

export const roomPasswordSchema = z
  .string()
  .min(1, "Room password cannot be empty")
  .max(128, "Room password must be at most 128 characters");

export const userRoleSchema = z.enum(["admin", "user"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const avatarPhaseSchema = z.enum(["closed", "open"]);
export type AvatarPhase = z.infer<typeof avatarPhaseSchema>;

export const activePresenceStatusSchema = z.enum(["online", "afk"]);
export type ActivePresenceStatus = z.infer<typeof activePresenceStatusSchema>;

export const presenceStatusSchema = z.enum(["online", "afk", "offline"]);
export type PresenceStatus = z.infer<typeof presenceStatusSchema>;

export const clientDeviceKindSchema = z.enum(["desktop", "mobile", "web"]);
export type ClientDeviceKind = z.infer<typeof clientDeviceKindSchema>;

export const mediaKindSchema = z.enum(["video", "image", "gif", "audio"]);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const mediaSourceSchema = z.enum(["upload", "link", "recording"]);
export type MediaSource = z.infer<typeof mediaSourceSchema>;

export const queueEntryStatusSchema = z.enum([
  "queued",
  "playing",
  "played",
  "skipped",
  "failed",
]);
export type QueueEntryStatus = z.infer<typeof queueEntryStatusSchema>;

export const mediaProcessingStatusSchema = z.enum([
  "processing",
  "ready",
  "failed",
]);
export type MediaProcessingStatus = z.infer<typeof mediaProcessingStatusSchema>;

export const mediaProcessingStageSchema = z.enum([
  "downloading",
  "transcoding",
  "sanitizing",
  "enqueued",
]);
export type MediaProcessingStage = z.infer<typeof mediaProcessingStageSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
