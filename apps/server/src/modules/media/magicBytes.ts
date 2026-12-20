import { randomUUID } from "node:crypto";
import { mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";
import type {
  ALLOWED_AUDIO_MIME_TYPES,
  ALLOWED_UPLOAD_MIME_TYPES,
  MediaKind,
} from "@media-share/shared";

export type AllowedUploadMimeType = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];
export type AllowedAudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];

export interface DetectedMediaFormat {
  kind: MediaKind;
  mimeType: AllowedUploadMimeType;
  extension: "mp4" | "mov" | "webm" | "mkv" | "jpg" | "png" | "webp" | "gif";
}

export interface DetectedAudioFormat {
  kind: "audio";
  mimeType: AllowedAudioMimeType;
  extension: "mp3" | "wav" | "ogg" | "webm" | "m4a" | "flac";
}

export type SafeOutputExtension = "webm" | "webp" | "png" | "gif" | "tmp";

export class StoragePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoragePathError";
  }
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3] as const;
const GIF87A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;
const GIF89A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;
const WAVE_MAGIC = [0x57, 0x41, 0x56, 0x45] as const;
const FTYP_MAGIC = [0x66, 0x74, 0x79, 0x70] as const;
const ID3_MAGIC = [0x49, 0x44, 0x33] as const;
const OGG_MAGIC = [0x4f, 0x67, 0x67, 0x53] as const;
const FLAC_MAGIC = [0x66, 0x4c, 0x61, 0x43] as const;

const ALLOWED_AUDIO_MP4_BRANDS = new Set<string>([
  "M4A ",
  "M4B ",
  "isom",
  "iso2",
  "mp41",
  "mp42",
  "dash",
  "3gp4",
  "3gp5",
]);

const ALLOWED_MP4_MAJOR_BRANDS = new Set<string>([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "iso7",
  "iso8",
  "iso9",
  "mp41",
  "mp42",
  "mp4v",
  "mmp4",
  "M4V ",
  "M4VH",
  "M4VP",
  "avc1",
  "av01",
  "vp09",
  "mp71",
  "dash",
  "3gp4",
  "3gp5",
  "3gp6",
  "3gp7",
  "3g2a",
  "3g2b",
  "MSNV",
  "f4v ",
  "dby1",
]);

function matchesBytesAt(
  data: Uint8Array,
  offset: number,
  expected: readonly number[],
): boolean {
  if (data.length < offset + expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (data[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function readAsciiSlice(data: Uint8Array, start: number, end: number): string {
  const clampedEnd = Math.min(data.length, end);
  let out = "";
  for (let i = start; i < clampedEnd; i += 1) {
    out += String.fromCharCode(data[i] ?? 0);
  }
  return out;
}

/**
 * Detects an allowed media format strictly by inspecting file header magic bytes.
 * Never trusts file extensions or client-supplied Content-Type / MIME headers.
 */
export function detectMediaFromMagicBytes(
  header: Uint8Array,
): DetectedMediaFormat | null {
  if (header.length < 3) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (matchesBytesAt(header, 0, PNG_MAGIC)) {
    return { kind: "image", mimeType: "image/png", extension: "png" };
  }

  // JPEG: FF D8 FF
  if (matchesBytesAt(header, 0, JPEG_MAGIC)) {
    return { kind: "image", mimeType: "image/jpeg", extension: "jpg" };
  }

  // GIF: GIF87a or GIF89a
  if (
    matchesBytesAt(header, 0, GIF87A_MAGIC) ||
    matchesBytesAt(header, 0, GIF89A_MAGIC)
  ) {
    return { kind: "gif", mimeType: "image/gif", extension: "gif" };
  }

  // WebP: RIFF....WEBP
  if (
    header.length >= 12 &&
    matchesBytesAt(header, 0, RIFF_MAGIC) &&
    matchesBytesAt(header, 8, WEBP_MAGIC)
  ) {
    return { kind: "image", mimeType: "image/webp", extension: "webp" };
  }

  // WebM / Matroska (EBML): 1A 45 DF A3
  if (matchesBytesAt(header, 0, EBML_MAGIC)) {
    const ebmlHeaderText = readAsciiSlice(header, 0, 64).toLowerCase();
    if (ebmlHeaderText.includes("matroska")) {
      return {
        kind: "video",
        mimeType: "video/x-matroska",
        extension: "mkv",
      };
    }
    return { kind: "video", mimeType: "video/webm", extension: "webm" };
  }

  // MP4 / QuickTime MOV: ISO Base Media File Format `ftyp` box at offset 4
  if (header.length >= 12 && matchesBytesAt(header, 4, FTYP_MAGIC)) {
    const view = new DataView(header.buffer, header.byteOffset, 4);
    const boxSize = view.getUint32(0, false);
    if (boxSize !== 0 && boxSize !== 1 && boxSize < 12) {
      return null;
    }

    const majorBrand = readAsciiSlice(header, 8, 12);
    if (majorBrand === "qt  ") {
      return { kind: "video", mimeType: "video/quicktime", extension: "mov" };
    }
    if (ALLOWED_MP4_MAJOR_BRANDS.has(majorBrand)) {
      return { kind: "video", mimeType: "video/mp4", extension: "mp4" };
    }
  }

  return null;
}

/**
 * Reads the first 64 bytes of a file on disk and validates its magic bytes.
 */
export async function detectMediaFileMagicBytes(
  filePath: string,
): Promise<DetectedMediaFormat | null> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(64);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead === 0) {
      return null;
    }
    return detectMediaFromMagicBytes(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/**
 * Detects an allowed audio format strictly by inspecting file header magic bytes.
 * Supports MP3 (ID3 or MPEG frame sync), WAV (RIFF..WAVE), OGG, FLAC, WebM/Opus (EBML), and M4A/MP4 audio.
 */
export function detectAudioFromMagicBytes(
  header: Uint8Array,
): DetectedAudioFormat | null {
  if (header.length < 3) {
    return null;
  }

  // MP3 with ID3v2 tag: "ID3"
  if (matchesBytesAt(header, 0, ID3_MAGIC)) {
    return { kind: "audio", mimeType: "audio/mpeg", extension: "mp3" };
  }

  // Raw MP3 MPEG-1/2 Layer III frame sync: 0xFF followed by 0xE0..0xFF (specifically E2/E3/F2/F3/FA/FB)
  const b0 = header[0] ?? 0;
  const b1 = header[1] ?? 0;
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0) {
    return { kind: "audio", mimeType: "audio/mpeg", extension: "mp3" };
  }

  // WAV: RIFF....WAVE
  if (
    header.length >= 12 &&
    matchesBytesAt(header, 0, RIFF_MAGIC) &&
    matchesBytesAt(header, 8, WAVE_MAGIC)
  ) {
    return { kind: "audio", mimeType: "audio/wav", extension: "wav" };
  }

  // OGG (Opus/Vorbis): "OggS"
  if (matchesBytesAt(header, 0, OGG_MAGIC)) {
    return { kind: "audio", mimeType: "audio/ogg", extension: "ogg" };
  }

  // FLAC: "fLaC"
  if (matchesBytesAt(header, 0, FLAC_MAGIC)) {
    return { kind: "audio", mimeType: "audio/flac", extension: "flac" };
  }

  // WebM / Matroska audio (EBML): 1A 45 DF A3
  if (matchesBytesAt(header, 0, EBML_MAGIC)) {
    return { kind: "audio", mimeType: "audio/webm", extension: "webm" };
  }

  // M4A / MP4 audio: ISO BMFF `ftyp` box at offset 4
  if (header.length >= 12 && matchesBytesAt(header, 4, FTYP_MAGIC)) {
    const view = new DataView(header.buffer, header.byteOffset, 4);
    const boxSize = view.getUint32(0, false);
    if (boxSize !== 0 && boxSize !== 1 && boxSize < 12) {
      return null;
    }
    const majorBrand = readAsciiSlice(header, 8, 12);
    if (ALLOWED_AUDIO_MP4_BRANDS.has(majorBrand)) {
      return { kind: "audio", mimeType: "audio/mp4", extension: "m4a" };
    }
  }

  return null;
}

/**
 * Reads the first 64 bytes of a file on disk and validates its audio magic bytes.
 */
export async function detectAudioFileMagicBytes(
  filePath: string,
): Promise<DetectedAudioFormat | null> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(64);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead === 0) {
      return null;
    }
    return detectAudioFromMagicBytes(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/**
 * Resolves a relative file path inside `storageDir` and enforces strict containment
 * to prevent path traversal (`..`, absolute paths, null bytes).
 */
export function resolveSafeStoragePath(
  storageDir: string,
  relativePath: string,
): string {
  if (
    !relativePath ||
    relativePath.includes("\0") ||
    path.isAbsolute(relativePath)
  ) {
    throw new StoragePathError("Invalid storage relative path");
  }

  const baseDir = path.resolve(storageDir);
  const resolved = path.resolve(baseDir, relativePath);
  const relative = path.relative(baseDir, resolved);

  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative) ||
    !resolved.startsWith(`${baseDir}${path.sep}`)
  ) {
    throw new StoragePathError("Resolved path escapes MEDIA_STORAGE_DIR");
  }

  return resolved;
}

/**
 * Generates a collision-resistant UUID filename with a strictly allowlisted extension.
 */
export function generateSafeMediaFilename(
  extension: SafeOutputExtension,
): string {
  return `${randomUUID()}.${extension}`;
}

/**
 * Ensures the root media storage directory and its `.tmp` staging directory exist.
 */
export async function ensureStorageDirectories(
  storageDir: string,
): Promise<{ storageRoot: string; tmpRoot: string }> {
  const storageRoot = path.resolve(storageDir);
  const tmpRoot = path.join(storageRoot, ".tmp");
  await mkdir(storageRoot, { recursive: true });
  await mkdir(tmpRoot, { recursive: true });
  return { storageRoot, tmpRoot };
}

/**
 * Unlinks a file ignoring `ENOENT` (already removed).
 * Returns `true` if a file was removed, `false` if it did not exist.
 */
export async function safeUnlink(filePath: string): Promise<boolean> {
  try {
    await unlink(filePath);
    return true;
  } catch (err: unknown) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT"
    ) {
      return false;
    }
    throw err;
  }
}
