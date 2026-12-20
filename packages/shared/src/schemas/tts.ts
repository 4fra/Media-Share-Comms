import { z } from "zod";
import { usernameSchema } from "./common.js";

export const ttsAnnouncementKindSchema = z.enum([
  "online",
  "offline",
  "ptt",
  "system_online",
  "system_offline",
]);
export type TtsAnnouncementKind = z.infer<typeof ttsAnnouncementKindSchema>;

export const ttsAnnouncementQuerySchema = z
  .object({
    kind: ttsAnnouncementKindSchema,
    username: usernameSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const requiresUsername =
      val.kind === "online" || val.kind === "offline" || val.kind === "ptt";
    if (requiresUsername && !val.username) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["username"],
        message: "username is required for user announcement kinds",
      });
    }
  });
export type TtsAnnouncementQuery = z.infer<typeof ttsAnnouncementQuerySchema>;
