import { execFile as cpExecFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { MAX_FILE_SIZE_MB } from "@media-share/shared";
import { z } from "zod";
import { sanitizeTitle } from "./limits.js";
import type { SafeMediaUrl } from "./ssrf.js";

export const PREVIEW_TIMEOUT_MS = 20_000;
export const PROBE_TIMEOUT_MS = 15_000;
export const DOWNLOAD_TIMEOUT_MS = 90_000;
export const TRANSCODE_TIMEOUT_MS = 90_000;
export const SANITIZE_IMAGE_TIMEOUT_MS = 45_000;

export const DEFAULT_MAX_BUFFER_BYTES = 5 * 1024 * 1024;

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
  const args = [
    "--dump-single-json",
    "--no-playlist",
    "--no-warnings",
    "--skip-download",
    safeUrl.href,
  ] as const;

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

  const args = [
    "--no-playlist",
    "--no-warnings",
    "--download-sections",
    sectionSpec,
    "--force-keyframes-at-cuts",
    "--max-filesize",
    `${MAX_FILE_SIZE_MB}M`,
    "-f",
    "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b",
    "-o",
    outputTemplate,
    safeUrl.href,
  ] as const;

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

export async function probeMediaDurationSec(
  runner: MediaProcessRunner,
  filePath: string,
): Promise<number | null> {
  const args = [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    filePath,
  ] as const;

  try {
    const { stdout } = await runner.execFile("ffprobe", args, {
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBufferBytes: 1024 * 1024,
    });
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export interface TranscodeVideoOptions {
  startSec?: number;
  durationSec: number;
}

export async function transcodeVideoToWebm(
  runner: MediaProcessRunner,
  inputPath: string,
  outputPath: string,
  options: TranscodeVideoOptions,
): Promise<void> {
  const args: string[] = ["-nostdin", "-y", "-loglevel", "error"];

  if (options.startSec !== undefined && options.startSec > 0) {
    args.push("-ss", formatSecondsArg(options.startSec));
  }

  args.push(
    "-i",
    inputPath,
    "-t",
    formatSecondsArg(options.durationSec),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-map_metadata",
    "-1",
    "-vf",
    "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libvpx",
    "-b:v",
    "1M",
    "-crf",
    "30",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    "-af",
    "loudnorm",
    "-c:a",
    "libopus",
    "-ar",
    "48000",
    "-b:a",
    "96k",
    "-f",
    "webm",
    outputPath,
  );

  await runner.execFile("ffmpeg", args, {
    timeoutMs: TRANSCODE_TIMEOUT_MS,
    maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
  });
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
