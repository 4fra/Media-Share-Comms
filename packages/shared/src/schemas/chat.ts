import { z } from "zod";
import {
  CHAT_MESSAGE_MAX_LENGTH,
  MAX_VOICE_DURATION_SEC,
} from "../constants.js";
import { isoDateStringSchema, uuidSchema } from "./common.js";
import { mediaSenderSchema } from "./media.js";

export const chatAudioSourceSchema = z.enum(["voice", "file"]);
export type ChatAudioSource = z.infer<typeof chatAudioSourceSchema>;

export const chatAudioAttachmentSchema = z.object({
  mediaId: uuidSchema,
  mediaUrl: z.string().min(1),
  mimeType: z.string().min(1).max(128),
  durationMs: z
    .number()
    .int()
    .min(200)
    .max(MAX_VOICE_DURATION_SEC * 1000 + 2000),
  source: chatAudioSourceSchema.optional(),
  title: z.string().trim().max(120).optional(),
  waveform: z.array(z.number().min(0).max(1)).max(48).optional(),
});
export type ChatAudioAttachment = z.infer<typeof chatAudioAttachmentSchema>;

export const chatMessageSchema = z
  .object({
    id: uuidSchema,
    roomId: uuidSchema,
    roomName: z.string().min(1).max(64).optional(),
    sender: mediaSenderSchema,
    text: z.string().trim().max(CHAT_MESSAGE_MAX_LENGTH),
    audio: chatAudioAttachmentSchema.optional(),
    createdAt: isoDateStringSchema,
  })
  .refine((msg) => msg.text.length > 0 || msg.audio !== undefined, {
    message: "Chat message must contain text or an audio attachment",
  });
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const uploadVoiceMessageResponseSchema = z.object({
  message: chatMessageSchema,
});
export type UploadVoiceMessageResponse = z.infer<
  typeof uploadVoiceMessageResponseSchema
>;
