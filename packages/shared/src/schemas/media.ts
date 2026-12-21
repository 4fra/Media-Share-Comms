import { z } from "zod";
import {
  ALLOWED_MEDIA_PROVIDERS,
  ALLOWED_UPLOAD_MIME_TYPES,
  DEFAULT_IMAGE_DISPLAY_SEC,
  MAX_FILE_SIZE_BYTES,
  MAX_IMAGE_DISPLAY_SEC,
  MAX_VIDEO_DURATION_SEC,
  MIN_IMAGE_DISPLAY_SEC,
  MIN_VIDEO_DURATION_SEC,
  ROOM_HISTORY_DEFAULT_LIMIT,
  ROOM_HISTORY_MAX_LIMIT,
} from "../constants.js";
import { allowedMediaUrlSchema } from "../validators.js";
import {
  isoDateStringSchema,
  mediaKindSchema,
  mediaProcessingStageSchema,
  mediaProcessingStatusSchema,
  mediaSourceSchema,
  queueEntryStatusSchema,
  usernameSchema,
  uuidSchema,
} from "./common.js";

export const mediaProviderSchema = z.enum(ALLOWED_MEDIA_PROVIDERS);

export const mediaSenderSchema = z.object({
  id: uuidSchema,
  username: usernameSchema,
  avatarClosedUrl: z.string().min(1).nullable().optional(),
  avatarOpenUrl: z.string().min(1).nullable().optional(),
});
export type MediaSender = z.infer<typeof mediaSenderSchema>;

export const mediaItemSummarySchema = z.object({
  id: uuidSchema,
  roomId: uuidSchema,
  kind: mediaKindSchema,
  source: mediaSourceSchema,
  title: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(128),
  sizeBytes: z.number().int().min(1).max(MAX_FILE_SIZE_BYTES),
  durationMs: z
    .number()
    .int()
    .min(MIN_VIDEO_DURATION_SEC * 1000)
    .max(MAX_VIDEO_DURATION_SEC * 1000),
  mediaUrl: z.string().min(1),
  sender: mediaSenderSchema,
  createdAt: isoDateStringSchema,
  expiresAt: isoDateStringSchema,
});
export type MediaItemSummary = z.infer<typeof mediaItemSummarySchema>;

export const queueEntrySchema = z.object({
  id: uuidSchema,
  roomId: uuidSchema,
  mediaItemId: uuidSchema,
  position: z.number().int().min(0),
  status: queueEntryStatusSchema,
  media: mediaItemSummarySchema,
  createdAt: isoDateStringSchema,
  startedAt: isoDateStringSchema.nullable(),
  endedAt: isoDateStringSchema.nullable(),
});
export type QueueEntry = z.infer<typeof queueEntrySchema>;

const DURATION_EPSILON = 1e-6;

export const videoTrimRangeSchema = z
  .object({
    startSec: z.number().finite().min(0),
    endSec: z.number().finite().positive(),
  })
  .superRefine((val, ctx) => {
    if (val.endSec <= val.startSec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: "endSec must be greater than startSec",
      });
      return;
    }
    const duration = val.endSec - val.startSec;
    if (duration + DURATION_EPSILON < MIN_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
      });
    }
    if (duration - DURATION_EPSILON > MAX_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration cannot exceed ${MAX_VIDEO_DURATION_SEC}s`,
      });
    }
  });
export type VideoTrimRange = z.infer<typeof videoTrimRangeSchema>;

export const imageDisplaySecSchema = z
  .number()
  .finite()
  .min(
    MIN_IMAGE_DISPLAY_SEC,
    `Image/GIF display time must be at least ${MIN_IMAGE_DISPLAY_SEC}s`,
  )
  .max(
    MAX_IMAGE_DISPLAY_SEC,
    `Image/GIF display time cannot exceed ${MAX_IMAGE_DISPLAY_SEC}s`,
  );

export const uploadMediaFieldsSchema = z
  .object({
    roomId: uuidSchema,
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
    sizeBytes: z
      .number()
      .int()
      .min(1, "Uploaded file cannot be empty")
      .max(
        MAX_FILE_SIZE_BYTES,
        `File size cannot exceed ${MAX_FILE_SIZE_BYTES} bytes (50 MB)`,
      ),
    title: z.string().trim().min(1).max(255).optional(),
    source: z.enum(["upload", "recording"]).optional(),
    startSec: z.number().finite().min(0).optional(),
    endSec: z.number().finite().positive().optional(),
    displaySec: imageDisplaySecSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const isVideo = val.mimeType.startsWith("video/");
    if (isVideo) {
      if (val.startSec !== undefined || val.endSec !== undefined) {
        if (val.startSec === undefined || val.endSec === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["endSec"],
            message: "Both startSec and endSec must be provided when trimming video",
          });
          return;
        }
        if (val.endSec <= val.startSec) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["endSec"],
            message: "endSec must be greater than startSec",
          });
          return;
        }
        const duration = val.endSec - val.startSec;
        if (duration + DURATION_EPSILON < MIN_VIDEO_DURATION_SEC) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["endSec"],
            message: `Video trim duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
          });
        }
        if (duration - DURATION_EPSILON > MAX_VIDEO_DURATION_SEC) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["endSec"],
            message: `Video trim duration cannot exceed ${MAX_VIDEO_DURATION_SEC}s`,
          });
        }
      }
    } else if (val.startSec !== undefined || val.endSec !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startSec"],
        message: "Images and GIFs use displaySec instead of startSec/endSec",
      });
    }
  });
export type UploadMediaFields = z.infer<typeof uploadMediaFieldsSchema>;

export const linkPreviewRequestSchema = z.object({
  url: allowedMediaUrlSchema,
});
export type LinkPreviewRequest = z.infer<typeof linkPreviewRequestSchema>;

export const linkPreviewResponseSchema = z.object({
  url: allowedMediaUrlSchema,
  provider: mediaProviderSchema,
  title: z.string().min(1).max(255),
  durationSec: z.number().finite().positive().nullable(),
  thumbnailUrl: z.string().url().nullable(),
  previewStreamUrl: z.string().min(1).nullable(),
  defaultStartSec: z.number().finite().min(0),
  defaultEndSec: z.number().finite().positive(),
});
export type LinkPreviewResponse = z.infer<typeof linkPreviewResponseSchema>;

export const enqueueVideoLinkRequestSchema = z
  .object({
    roomId: uuidSchema,
    source: z.literal("link"),
    url: allowedMediaUrlSchema,
    startSec: z.number().finite().min(0).default(0),
    endSec: z.number().finite().positive(),
    title: z.string().trim().min(1).max(255).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.endSec <= val.startSec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: "endSec must be greater than startSec",
      });
      return;
    }
    const duration = val.endSec - val.startSec;
    if (duration + DURATION_EPSILON < MIN_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
      });
    }
    if (duration - DURATION_EPSILON > MAX_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration cannot exceed ${MAX_VIDEO_DURATION_SEC}s`,
      });
    }
  });
export type EnqueueVideoLinkRequest = z.infer<
  typeof enqueueVideoLinkRequestSchema
>;

export const enqueueImageMediaRequestSchema = z.object({
  roomId: uuidSchema,
  source: z.literal("upload"),
  mediaItemId: uuidSchema,
  displaySec: imageDisplaySecSchema.default(DEFAULT_IMAGE_DISPLAY_SEC),
});
export type EnqueueImageMediaRequest = z.infer<
  typeof enqueueImageMediaRequestSchema
>;

export const enqueueVideoMediaRequestSchema = z
  .object({
    roomId: uuidSchema,
    source: z.literal("upload"),
    mediaItemId: uuidSchema,
    startSec: z.number().finite().min(0),
    endSec: z.number().finite().positive(),
  })
  .superRefine((val, ctx) => {
    if (val.endSec <= val.startSec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: "endSec must be greater than startSec",
      });
      return;
    }
    const duration = val.endSec - val.startSec;
    if (duration + DURATION_EPSILON < MIN_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
      });
    }
    if (duration - DURATION_EPSILON > MAX_VIDEO_DURATION_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endSec"],
        message: `Clip duration cannot exceed ${MAX_VIDEO_DURATION_SEC}s`,
      });
    }
  });
export type EnqueueVideoMediaRequest = z.infer<
  typeof enqueueVideoMediaRequestSchema
>;

export const enqueueMediaRequestSchema = z.union([
  enqueueVideoLinkRequestSchema,
  enqueueVideoMediaRequestSchema,
  enqueueImageMediaRequestSchema,
]);
export type EnqueueMediaRequest = z.infer<typeof enqueueMediaRequestSchema>;

export const enqueueMediaResponseSchema = z.object({
  mediaItem: mediaItemSummarySchema,
  queueEntry: queueEntrySchema,
});
export type EnqueueMediaResponse = z.infer<typeof enqueueMediaResponseSchema>;

export const mediaJobStatusSchema = z.object({
  jobId: uuidSchema,
  roomId: uuidSchema,
  status: mediaProcessingStatusSchema,
  stage: mediaProcessingStageSchema.optional(),
  title: z.string().min(1).max(255).optional(),
  mediaItem: mediaItemSummarySchema.optional(),
  queueEntry: queueEntrySchema.optional(),
  errorMessage: z.string().max(500).optional(),
});
export type MediaJobStatus = z.infer<typeof mediaJobStatusSchema>;

export const enqueueJobResponseSchema = z.object({
  job: mediaJobStatusSchema,
});
export type EnqueueJobResponse = z.infer<typeof enqueueJobResponseSchema>;

export const uploadMediaResponseSchema = enqueueMediaResponseSchema;
export type UploadMediaResponse = z.infer<typeof uploadMediaResponseSchema>;

export const roomHistoryQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ROOM_HISTORY_MAX_LIMIT)
    .default(ROOM_HISTORY_DEFAULT_LIMIT),
  cursor: isoDateStringSchema.optional(),
});
export type RoomHistoryQuery = z.infer<typeof roomHistoryQuerySchema>;

export const roomHistoryResponseSchema = z.object({
  roomId: uuidSchema,
  items: z.array(queueEntrySchema),
  nextCursor: isoDateStringSchema.nullable(),
});
export type RoomHistoryResponse = z.infer<typeof roomHistoryResponseSchema>;

export const getMediaParamsSchema = z.object({
  mediaId: uuidSchema,
});
export type GetMediaParams = z.infer<typeof getMediaParamsSchema>;
