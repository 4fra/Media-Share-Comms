import { execFile as cpExecFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { MAX_FILE_SIZE_MB } from "@media-share/shared";
import { z } from "zod";
import { sanitizeTitle } from "./limits.js";
import type { SafeMediaUrl } from "./ssrf.js";

export const PREVIEW_TIMEOUT_MS = 25_000;
export const PROBE_TIMEOUT_MS = 15_000;
export const DOWNLOAD_TIMEOUT_MS = 120_000;
export const TRANSCODE_TIMEOUT_MS = 120_000;
export const SANITIZE_IMAGE_TIMEOUT_MS = 45_000;

export const DEFAULT_MAX_BUFFER_BYTES = 5 * 1024 * 1024;

export const MAX_VIDEO_WIDTH = 1280;
export const MAX_VIDEO_HEIGHT = 720;
export const MAX_VIDEO_FPS = 30;
export const FFMPEG_THREADS = 4;

/**
 * Strictly restricts yt-dlp to the supported provider extractors and disables
 * the generic HTML scraper whenever the redirect resolver has produced a
 * canonical provider URL.
 */
export const ALLOWED_YTDLP_EXTRACTORS =
  "youtube,youtube:clip,tiktok,tiktok:vm,reddit,facebook,facebook:reel,facebookredirecturl,-generic";

/**
 * Strictly requires HTTPS stream URLs (`url^=https://`) and prefers <=720p <=30fps
 * streams directly at download time to avoid pulling 4K60 unnecessarily.
 */
export const HTTPS_YTDLP_FORMAT_SELECTOR =
  "bv*[url^=https://][height<=720][fps<=30]+ba[url^=https://]/bv*[url^=https://][height<=720]+ba[url^=https://]/b[url^=https://][height<=720]/bv*[url^=https://]+ba[url^=https://]/b[url^=https://]";

const SHORTLINK_HOSTS = new Set([
  "redd.it",
  "v.redd.it",
  "fb.watch",
  "fb.com",
]);

function isShortlinkFallbackUrl(safeUrl: SafeMediaUrl): boolean {
  if (SHORTLINK_HOSTS.has(safeUrl.hostname)) {
    return true;
  }
  return (
    safeUrl.provider === "facebook" &&
    /\/share\/[rvp]\//i.test(safeUrl.href)
  );
}

export interface ExecFileCallOptions {
  timeoutMs: number;
  maxBufferBytes?: number;
  cwd?: string;
}

export interface ExecFileOutput {
  stdout: string;
  stderr: string;
}

export interface MediaProcessRunner {
  execFile: (
    binary: string,
    args: readonly string[],
    options: ExecFileCallOptions,
  ) => Promise<ExecFileOutput>;
}

export class ProcessExecutionError extends Error {
  readonly binary: string;
  readonly exitCode: number | null;
  readonly killed: boolean;
  readonly stderr: string;

  constructor(
    binary: string,
    message: string,
    exitCode: number | null,
    killed: boolean,
    stderr: string,
  ) {
    super(message);
    this.name = "ProcessExecutionError";
    this.binary = binary;
    this.exitCode = exitCode;
    this.killed = killed;
    this.stderr = stderr;
  }
}

/**
 * Production external process runner built strictly on `child_process.execFile`
 * with `shell: false`, explicit timeouts, and `maxBuffer` limits.
 */
export const defaultProcessRunner: MediaProcessRunner = {
  execFile(binary, args, options) {
    return new Promise<ExecFileOutput>((resolve, reject) => {
      cpExecFile(
        binary,
        [...args],
        {
          shell: false,
          timeout: options.timeoutMs,
          maxBuffer: options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES,
          cwd: options.cwd,
          windowsHide: true,
          encoding: "utf8",
        },
        (error, stdout, stderr) => {
          if (error) {
            const exitCode = typeof error.code === "number" ? error.code : null;
            reject(
              new ProcessExecutionError(
                binary,
                error.message,
                exitCode,
                Boolean(error.killed),
                stderr,
              ),
            );
            return;
          }
          resolve({ stdout, stderr });
        },
      );
    });
  },
};

export function formatSecondsArg(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return Number(clamped.toFixed(3)).toString();
}

const ytdlpMetadataSchema = z
  .object({
    title: z.unknown().optional(),
    duration: z.unknown().optional(),
    thumbnail: z.unknown().optional(),
  })
  .passthrough();

const httpsThumbnailUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  });

export interface LinkMetadataResult {
  title: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
}

export async function fetchLinkMetadata(
  runner: MediaProcessRunner,
  safeUrl: SafeMediaUrl,
): Promise<LinkMetadataResult> {
  const args: string[] = [
    "--ignore-config",
    "--dump-single-json",
    "--no-playlist",
    "--no-warnings",
    "--skip-download",
    "--socket-timeout",
    "15",
    "--retries",
    "2",
  ];

  if (!isShortlinkFallbackUrl(safeUrl)) {
    args.push("--use-extractors", ALLOWED_YTDLP_EXTRACTORS);
  }

  args.push("--", safeUrl.href);

  const { stdout } = await runner.execFile("yt-dlp", args, {
    timeoutMs: PREVIEW_TIMEOUT_MS,
    maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
  });

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(stdout);
  } catch {
    throw new ProcessExecutionError(
      "yt-dlp",
      "Invalid JSON returned by yt-dlp",
      null,
      false,
      "",
    );
  }

  const parsed = ytdlpMetadataSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ProcessExecutionError(
      "yt-dlp",
      "Unexpected metadata structure returned by yt-dlp",
      null,
      false,
      "",
    );
  }

  const rawTitle =
    typeof parsed.data.title === "string" ? parsed.data.title : undefined;
  const title = sanitizeTitle(rawTitle, safeUrl.hostname);

  const rawDuration = parsed.data.duration;
  const durationSec =
    typeof rawDuration === "number" &&
    Number.isFinite(rawDuration) &&
    rawDuration > 0
      ? rawDuration
      : null;

  const rawThumbnail = parsed.data.thumbnail;
  const thumbnailParse =
    typeof rawThumbnail === "string"
      ? httpsThumbnailUrlSchema.safeParse(rawThumbnail)
      : null;
  const thumbnailUrl = thumbnailParse?.success ? thumbnailParse.data : null;

  return {
    title,
    durationSec,
    thumbnailUrl,
  };
}

export async function downloadLinkSection(
  runner: MediaProcessRunner,
  safeUrl: SafeMediaUrl,
  startSec: number,
  endSec: number,
  outputDir: string,
): Promise<string> {
  const sectionSpec = `*${formatSecondsArg(startSec)}-${formatSecondsArg(endSec)}`;
  const outputTemplate = path.join(outputDir, "source.%(ext)s");

  const args: string[] = [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    "--socket-timeout",
    "15",
    "--retries",
    "2",
    "--download-sections",
    sectionSpec,
    "--force-keyframes-at-cuts",
    "--max-filesize",
    `${MAX_FILE_SIZE_MB}M`,
    "-f",
    HTTPS_YTDLP_FORMAT_SELECTOR,
  ];

  if (!isShortlinkFallbackUrl(safeUrl)) {
    args.push("--use-extractors", ALLOWED_YTDLP_EXTRACTORS);
  }

  args.push("-o", outputTemplate, "--", safeUrl.href);

  await runner.execFile("yt-dlp", args, {
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
  });

  const entries = await readdir(outputDir);
  const candidate = entries
    .filter(
      (name) =>
        !name.endsWith(".part") &&
        !name.endsWith(".ytdl") &&
        !name.endsWith(".tmp") &&
        !name.endsWith(".json"),
    )
    .sort()[0];

  if (!candidate) {
    throw new ProcessExecutionError(
      "yt-dlp",
      "yt-dlp finished without producing a media file",
      null,
      false,
      "",
    );
  }

  return path.join(outputDir, candidate);
}

const ffprobeJsonSchema = z
  .object({
    format: z
      .object({
        duration: z.union([z.string(), z.number()]).optional(),
      })
      .passthrough()
      .optional(),
    streams: z
      .array(
        z
          .object({
            codec_type: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export interface ProbedMediaInfo {
  durationSec: number | null;
  hasAudio: boolean | null;
}

export async function probeMediaInfo(
  runner: MediaProcessRunner,
  filePath: string,
): Promise<ProbedMediaInfo> {
  const args = [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type",
    "-of",
    "json",
    filePath,
  ] as const;

  try {
    const { stdout } = await runner.execFile("ffprobe", args, {
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBufferBytes: 1024 * 1024,
    });

    const trimmed = stdout.trim();
    if (!trimmed) {
      return { durationSec: null, hasAudio: null };
    }

    // Backwards-compatible parse if a mocked ffprobe returns plain numeric duration
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number.parseFloat(trimmed);
      return {
        durationSec: Number.isFinite(numeric) && numeric > 0 ? numeric : null,
        hasAudio: null,
      };
    }

    const rawJson: unknown = JSON.parse(trimmed);
    const parsed = ffprobeJsonSchema.safeParse(rawJson);
    if (!parsed.success) {
      return { durationSec: null, hasAudio: null };
    }

    const rawDuration = parsed.data.format?.duration;
    const durationNum =
      typeof rawDuration === "number"
        ? rawDuration
        : typeof rawDuration === "string"
          ? Number.parseFloat(rawDuration)
          : Number.NaN;
    const durationSec =
      Number.isFinite(durationNum) && durationNum > 0 ? durationNum : null;

    const streams = parsed.data.streams;
    const hasAudio =
      streams !== undefined
        ? streams.some((stream) => stream.codec_type === "audio")
        : null;

    return { durationSec, hasAudio };
  } catch {
    return { durationSec: null, hasAudio: null };
  }
}

export async function probeMediaDurationSec(
  runner: MediaProcessRunner,
  filePath: string,
): Promise<number | null> {
  const info = await probeMediaInfo(runner, filePath);
  return info.durationSec;
}

export interface TranscodeVideoOptions {
  startSec?: number;
  durationSec: number;
  /**
   * When explicitly `false`, passes `-an` so `loudnorm` is skipped on
   * silent/video-only streams (e.g. 4K no-audio clips).
   */
  hasAudio?: boolean | null;
}

function buildTranscodeArgs(
  inputPath: string,
  outputPath: string,
  options: TranscodeVideoOptions,
  useLoudnorm: boolean,
): string[] {
  const args: string[] = ["-nostdin", "-y", "-loglevel", "error"];

  if (options.startSec !== undefined && options.startSec > 0) {
    args.push("-ss", formatSecondsArg(options.startSec));
  }

  const videoFilter = `fps=fps=min(${MAX_VIDEO_FPS}\\,source_fps),scale='min(${MAX_VIDEO_WIDTH},iw)':'min(${MAX_VIDEO_HEIGHT},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;

  args.push(
    "-i",
    inputPath,
    "-t",
    formatSecondsArg(options.durationSec),
    "-map",
    "0:v:0",
  );

  if (options.hasAudio === false) {
    args.push("-an");
  } else {
    args.push("-map", "0:a:0?");
  }

  args.push(
    "-map_metadata",
    "-1",
    "-vf",
    videoFilter,
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "1M",
    "-maxrate",
    "1500k",
    "-bufsize",
    "3000k",
    "-crf",
    "33",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-row-mt",
    "1",
    "-tile-columns",
    "2",
    "-threads",
    String(FFMPEG_THREADS),
    "-lag-in-frames",
    "0",
  );

  if (options.hasAudio !== false) {
    args.push(
      "-af",
      useLoudnorm ? "loudnorm=I=-16:TP=-1.5:LRA=11" : "aresample=48000",
      "-c:a",
      "libopus",
      "-ar",
      "48000",
      "-b:a",
      "96k",
    );
  }

  args.push("-f", "webm", outputPath);
  return args;
}

export async function transcodeVideoToWebm(
  runner: MediaProcessRunner,
  inputPath: string,
  outputPath: string,
  options: TranscodeVideoOptions,
): Promise<void> {
  const useLoudnorm = options.hasAudio !== false;
  const args = buildTranscodeArgs(inputPath, outputPath, options, useLoudnorm);

  try {
    await runner.execFile("ffmpeg", args, {
      timeoutMs: TRANSCODE_TIMEOUT_MS,
      maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    });
  } catch (err) {
    // If single-pass loudnorm fails on an unusual/ultra-short audio track, retry once
    // with safe resampling so the clip still encodes reliably.
    if (
      useLoudnorm &&
      err instanceof ProcessExecutionError &&
      !err.killed
    ) {
      const fallbackArgs = buildTranscodeArgs(
        inputPath,
        outputPath,
        options,
        false,
      );
      await runner.execFile("ffmpeg", fallbackArgs, {
        timeoutMs: TRANSCODE_TIMEOUT_MS,
        maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
      });
      return;
    }
    throw err;
  }
}

export async function sanitizeImageOrGif(
  runner: MediaProcessRunner,
  inputPath: string,
  outputPath: string,
  kind: "image" | "gif",
): Promise<void> {
  const args: string[] =
    kind === "gif"
      ? [
          "-nostdin",
          "-y",
          "-loglevel",
          "error",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-map_metadata",
          "-1",
          "-vf",
          "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
          "-loop",
          "0",
          "-f",
          "gif",
          outputPath,
        ]
      : [
          "-nostdin",
          "-y",
          "-loglevel",
          "error",
          "-i",
          inputPath,
          "-map",
          "0:v:0",
          "-map_metadata",
          "-1",
          "-frames:v",
          "1",
          "-vf",
          "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease",
          "-c:v",
          "libwebp",
          "-quality",
          "85",
          outputPath,
        ];

  await runner.execFile("ffmpeg", args, {
    timeoutMs: SANITIZE_IMAGE_TIMEOUT_MS,
    maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
  });
}
