import { allowedMediaUrlSchema } from "@media-share/shared";

export interface ClipboardItemLike {
  kind: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface ClipboardDataLike {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
  getData?: (format: string) => string;
}

export type PastedMediaResult =
  | { kind: "file"; file: File }
  | { kind: "link"; url: string }
  | { kind: "none" };

const MIME_TO_DEFAULT_NAME: Readonly<Record<string, string>> = {
  "image/png": "clipboard-image.png",
  "image/jpeg": "clipboard-image.jpg",
  "image/jpg": "clipboard-image.jpg",
  "image/webp": "clipboard-image.webp",
  "image/gif": "clipboard-image.gif",
  "video/mp4": "clipboard-video.mp4",
  "video/webm": "clipboard-video.webm",
  "video/quicktime": "clipboard-video.mov",
  "video/x-matroska": "clipboard-video.mkv",
  "audio/mpeg": "clipboard-audio.mp3",
  "audio/mp3": "clipboard-audio.mp3",
  "audio/wav": "clipboard-audio.wav",
  "audio/x-wav": "clipboard-audio.wav",
  "audio/ogg": "clipboard-audio.ogg",
  "audio/opus": "clipboard-audio.opus",
  "audio/mp4": "clipboard-audio.m4a",
  "audio/x-m4a": "clipboard-audio.m4a",
  "audio/aac": "clipboard-audio.aac",
  "audio/flac": "clipboard-audio.flac",
  "audio/webm": "clipboard-audio.webm",
};

const SUPPORTED_FILE_EXT_RE =
  /\.(mp4|webm|mov|mkv|jpe?g|png|webp|gif|mp3|wav|ogg|opus|m4a|flac|aac)$/i;

function isMediaFileCandidate(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (
    mime.startsWith("image/") ||
    mime.startsWith("video/") ||
    mime.startsWith("audio/")
  ) {
    return true;
  }
  return SUPPORTED_FILE_EXT_RE.test(file.name);
}

function normalizeClipboardFile(file: File): File {
  if (file.name && SUPPORTED_FILE_EXT_RE.test(file.name)) {
    return file;
  }
  const mime = file.type.trim().toLowerCase();
  const fallbackName = MIME_TO_DEFAULT_NAME[mime];
  if (!fallbackName || typeof File === "undefined") {
    return file;
  }
  return new File([file], fallbackName, {
    type: file.type || mime,
    lastModified: file.lastModified || Date.now(),
  });
}

/**
 * Extracts either a pasted image/GIF/video/audio file or a supported YouTube/TikTok/Reddit/Facebook/Instagram
 * URL from a DOM clipboard DataTransfer object.
 */
export function extractPastedMedia(
  clipboard: ClipboardDataLike | null | undefined,
): PastedMediaResult {
  if (!clipboard) {
    return { kind: "none" };
  }

  if (clipboard.items) {
    for (let i = 0; i < clipboard.items.length; i += 1) {
      const item = clipboard.items[i];
      if (!item || item.kind !== "file" || typeof item.getAsFile !== "function") {
        continue;
      }
      const file = item.getAsFile();
      if (file && file.size > 0 && isMediaFileCandidate(file)) {
        return { kind: "file", file: normalizeClipboardFile(file) };
      }
    }
  }

  if (clipboard.files) {
    for (let i = 0; i < clipboard.files.length; i += 1) {
      const file = clipboard.files[i];
      if (file && file.size > 0 && isMediaFileCandidate(file)) {
        return { kind: "file", file: normalizeClipboardFile(file) };
      }
    }
  }

  const rawText =
    clipboard.getData?.("text/plain") ?? clipboard.getData?.("text") ?? "";
  const trimmedUrl = rawText.trim();
  if (trimmedUrl.length > 0 && !/\s/.test(trimmedUrl)) {
    const parsed = allowedMediaUrlSchema.safeParse(trimmedUrl);
    if (parsed.success) {
      return { kind: "link", url: parsed.data };
    }
  }

  return { kind: "none" };
}
