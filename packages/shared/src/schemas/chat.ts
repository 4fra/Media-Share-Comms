import { z } from "zod";
import { CHAT_MESSAGE_MAX_LENGTH } from "../constants.js";
import { isoDateStringSchema, uuidSchema } from "./common.js";
import { mediaSenderSchema } from "./media.js";

export const chatMessageSchema = z.object({
  id: uuidSchema,
  roomId: uuidSchema,
  sender: mediaSenderSchema,
  text: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_LENGTH),
  createdAt: isoDateStringSchema,
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;
