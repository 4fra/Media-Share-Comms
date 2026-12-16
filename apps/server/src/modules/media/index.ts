import type { FastifyInstance } from "fastify";
import type { ServerModuleContext } from "../../types.js";

/**
 * Media Pipeline & Retention Module (Stage 2 owner: `media-pipeline`).
 *
 * Planned routes:
 * - POST /api/media/upload          (multipart <= 50 MB, magic-bytes check, ffmpeg/image sanitize)
 * - POST /api/media/preview-link    (SSRF-safe yt-dlp metadata/preview lookup)
 * - POST /api/media/enqueue         (link section download <= 60s or image/GIF 3-15s)
 * - GET  /api/rooms/:roomId/history (recent room clips & queue history)
 * - GET  /api/media/:mediaId        (stream processed safe media asset)
 *
 * Background task:
 * - Periodic retention cleaner enforcing 24h TTL and 2 GB max disk quota.
 */
export async function registerMediaModule(
  _app: FastifyInstance,
  _ctx: ServerModuleContext,
): Promise<void> {
  // Stage 1 skeleton: media pipeline will be implemented by `media-pipeline` in Stage 2.
}
