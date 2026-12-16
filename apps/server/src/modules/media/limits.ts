import {
  DEFAULT_IMAGE_DISPLAY_SEC,
  MAX_FILE_SIZE_MB,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  imageDisplaySecSchema,
} from "@media-share/shared";

export class MediaHttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "MediaHttpError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class MediaValidationError extends MediaHttpError {
  constructor(message: string, details?: unknown) {
    super(400, "VALIDATION_ERROR", message, details);
    this.name = "MediaValidationError";
  }
}

export interface ClampVideoTrimInput {
  startSec?: number;
  endSec?: number;
  sourceDurationSec?: number | null;
  roomMaxClipSec: number;
}

export interface ClampedVideoTrim {
  startSec: number;
  endSec: number;
  durationSec: number;
  effectiveMaxSec: number;
}

/**
 * Clamps a video clip trim range to `min(MAX_VIDEO_DURATION_SEC, roomMaxClipSec)`
 * and optionally to the probed `sourceDurationSec`.
 */
export function clampVideoTrimRange(
  input: ClampVideoTrimInput,
): ClampedVideoTrim {
  const effectiveMaxSec = Math.max(
    MIN_VIDEO_DURATION_SEC,
    Math.min(MAX_VIDEO_DURATION_SEC, input.roomMaxClipSec),
  );

  const hasStart = input.startSec !== undefined;
  const hasEnd = input.endSec !== undefined;

  if (hasStart !== hasEnd) {
    throw new MediaValidationError(
      "Both startSec and endSec must be provided when trimming video",
    );
  }

  const validSourceDuration =
    input.sourceDurationSec !== undefined &&
    input.sourceDurationSec !== null &&
    Number.isFinite(input.sourceDurationSec) &&
    input.sourceDurationSec > 0
      ? input.sourceDurationSec
      : null;

  if (!hasStart || !hasEnd) {
    const durationSec =
      validSourceDuration !== null
        ? Math.min(validSourceDuration, effectiveMaxSec)
        : effectiveMaxSec;
    return {
      startSec: 0,
      endSec: durationSec,
      durationSec,
      effectiveMaxSec,
    };
  }

  const startSec = input.startSec as number;
  const requestedEndSec = input.endSec as number;

  if (!Number.isFinite(startSec) || !Number.isFinite(requestedEndSec)) {
    throw new MediaValidationError("Trim timestamps must be finite numbers");
  }

  if (startSec < 0) {
    throw new MediaValidationError("startSec cannot be negative");
  }

  if (requestedEndSec <= startSec) {
    throw new MediaValidationError("endSec must be greater than startSec");
  }

  if (requestedEndSec - startSec < MIN_VIDEO_DURATION_SEC) {
    throw new MediaValidationError(
      `Clip duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
    );
  }

  if (validSourceDuration !== null && startSec >= validSourceDuration) {
    throw new MediaValidationError("startSec exceeds the media duration");
  }

  let clampedEnd = Math.min(requestedEndSec, startSec + effectiveMaxSec);
  if (validSourceDuration !== null) {
    clampedEnd = Math.min(clampedEnd, validSourceDuration);
  }

  const durationSec = clampedEnd - startSec;
  if (durationSec < MIN_VIDEO_DURATION_SEC) {
    if (
      validSourceDuration !== null &&
      validSourceDuration < MIN_VIDEO_DURATION_SEC &&
      startSec === 0
    ) {
      return {
        startSec: 0,
        endSec: validSourceDuration,
        durationSec: validSourceDuration,
        effectiveMaxSec,
      };
    }
    throw new MediaValidationError(
      `Clip duration must be at least ${MIN_VIDEO_DURATION_SEC}s`,
    );
  }

  return {
    startSec,
    endSec: clampedEnd,
    durationSec,
    effectiveMaxSec,
  };
}

/**
 * Validates and resolves image/GIF display duration within 3..15s (default 5s).
 */
export function resolveImageDisplaySec(displaySec?: number): number {
  if (displaySec === undefined) {
    return DEFAULT_IMAGE_DISPLAY_SEC;
  }

  const parsed = imageDisplaySecSchema.safeParse(displaySec);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ??
      "Image/GIF display time must be between 3 and 15 seconds";
    throw new MediaValidationError(message);
  }

  return parsed.data;
}

/**
 * Computes an integer duration in milliseconds strictly bounded within
 * `[MIN_VIDEO_DURATION_SEC * 1000, min(MAX_VIDEO_DURATION_SEC, roomMaxClipSec) * 1000]`.
 */
export function clampVideoDurationMs(
  durationSec: number,
  roomMaxClipSec: number,
): number {
  const minMs = MIN_VIDEO_DURATION_SEC * 1000;
  const maxMs = Math.min(MAX_VIDEO_DURATION_SEC, roomMaxClipSec) * 1000;
  const rawMs = Math.round(durationSec * 1000);
  if (!Number.isFinite(rawMs)) {
    return minMs;
  }
  return Math.max(minMs, Math.min(maxMs, rawMs));
}

/**
 * Computes default preview trim range respecting `?t=` start timestamps and 60s max clip length.
 */
export function computePreviewDefaultRange(
  durationSec: number | null,
  urlStartSec: number,
): { defaultStartSec: number; defaultEndSec: number } {
  const safeStart =
    Number.isFinite(urlStartSec) && urlStartSec >= 0 ? urlStartSec : 0;

  if (durationSec !== null && Number.isFinite(durationSec) && durationSec > 0) {
    if (safeStart >= durationSec) {
      return {
        defaultStartSec: 0,
        defaultEndSec: Math.min(durationSec, MAX_VIDEO_DURATION_SEC),
      };
    }
    if (
      durationSec - safeStart < MIN_VIDEO_DURATION_SEC &&
      durationSec >= MIN_VIDEO_DURATION_SEC
    ) {
      return {
        defaultStartSec: Math.max(0, durationSec - MIN_VIDEO_DURATION_SEC),
        defaultEndSec: durationSec,
      };
    }
    return {
      defaultStartSec: safeStart,
      defaultEndSec: Math.min(durationSec, safeStart + MAX_VIDEO_DURATION_SEC),
    };
  }

  return {
    defaultStartSec: safeStart,
    defaultEndSec: safeStart + MAX_VIDEO_DURATION_SEC,
  };
}

/**
 * Strips control characters, collapses whitespace, and caps titles at 255 characters.
 */
export function sanitizeTitle(
  rawTitle: string | null | undefined,
  fallback: string,
): string {
  const clean = (value: string): string =>
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 255);

  if (typeof rawTitle === "string") {
    const cleaned = clean(rawTitle);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  const cleanedFallback = clean(fallback);
  return cleanedFallback.length > 0 ? cleanedFallback : "Untitled media";
}

export interface ParsedByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single-part HTTP `Range: bytes=...` header according to RFC 9110.
 * Returns `null` if the header is syntactically invalid or unsatisfiable.
 */
export function parseHttpByteRange(
  rangeHeader: string,
  fileSize: number,
): ParsedByteRange | null {
  if (fileSize <= 0) {
    return null;
  }

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return null;
  }

  const spec = trimmed.slice("bytes=".length).trim();
  // Reject multi-range requests (contain commas)
  if (!spec || spec.includes(",")) {
    return null;
  }

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) {
    return null;
  }

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";

  if (startStr === "" && endStr === "") {
    return null;
  }

  // Suffix byte range: bytes=-<suffixLength>
  if (startStr === "") {
    const suffixLength = Number.parseInt(endStr, 10);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return null;
    }
    const start = Math.max(0, fileSize - suffixLength);
    return { start, end: fileSize - 1 };
  }

  const start = Number.parseInt(startStr, 10);
  if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) {
    return null;
  }

  if (endStr === "") {
    return { start, end: fileSize - 1 };
  }

  const requestedEnd = Number.parseInt(endStr, 10);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return null;
  }

  return {
    start,
    end: Math.min(requestedEnd, fileSize - 1),
  };
}

/**
 * Produces a safe, non-leaky error message suitable for WebSocket `media:status`
 * or REST error responses (never exposes local paths, shell output, or stack traces).
 */
export function sanitizePublicErrorMessage(err: unknown): string {
  if (err instanceof MediaHttpError) {
    return err.message.slice(0, 500);
  }

  if (err instanceof Error && err.name === "SsrfError") {
    return err.message.slice(0, 500);
  }

  if (err instanceof Error && err.name === "ProcessExecutionError") {
    const procErr = err as Error & {
      binary?: string;
      killed?: boolean;
      stderr?: string;
    };
    if (procErr.killed) {
      return "Media processing timed out";
    }
    const stderrLower = (procErr.stderr ?? "").toLowerCase();
    if (
      stderrLower.includes("larger than max-filesize") ||
      stderrLower.includes("file is larger")
    ) {
      return `Remote media exceeds the ${MAX_FILE_SIZE_MB} MB file size limit`;
    }
    if (procErr.binary === "yt-dlp") {
      return "Failed to fetch media from the provided link";
    }
    return "Failed to process media file";
  }

  return "Media processing failed";
}
