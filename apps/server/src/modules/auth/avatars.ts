import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { AvatarPhase } from "@media-share/shared";
import {
  detectMediaFromMagicBytes,
  resolveSafeStoragePath,
} from "../media/magicBytes.js";

export interface UserAvatarFields {
  id: string;
  avatarClosedPath?: string | null;
  avatarOpenPath?: string | null;
  avatarUpdatedAt?: Date | null;
}

export interface DetectedAvatarFormat {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  extension: "png" | "jpg" | "webp";
}

export function buildAvatarUrl(
  userId: string,
  phase: AvatarPhase,
  filePath: string | null | undefined,
  updatedAt: Date | null | undefined,
): string | null {
  if (!filePath) {
    return null;
  }
  const version = updatedAt ? updatedAt.getTime() : 1;
  return `/api/avatars/${userId}/${phase}?v=${version}`;
}

export function buildUserAvatarUrls(record: UserAvatarFields): {
  avatarClosedUrl: string | null;
  avatarOpenUrl: string | null;
} {
  return {
    avatarClosedUrl: buildAvatarUrl(
      record.id,
      "closed",
      record.avatarClosedPath,
      record.avatarUpdatedAt,
    ),
    avatarOpenUrl: buildAvatarUrl(
      record.id,
      "open",
      record.avatarOpenPath,
      record.avatarUpdatedAt,
    ),
  };
}

export function detectAvatarFormatFromMagicBytes(
  header: Uint8Array,
): DetectedAvatarFormat | null {
  const detected = detectMediaFromMagicBytes(header);
  if (!detected) {
    return null;
  }
  if (
    detected.mimeType === "image/png" ||
    detected.mimeType === "image/jpeg" ||
    detected.mimeType === "image/webp"
  ) {
    return {
      mimeType: detected.mimeType,
      extension: detected.extension as "png" | "jpg" | "webp",
    };
  }
  return null;
}

export function mimeTypeFromAvatarPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") {
    return "image/png";
  }
  if (ext === ".webp") {
    return "image/webp";
  }
  return "image/jpeg";
}

export async function ensureAvatarsDirectory(
  storageDir: string,
): Promise<string> {
  const dir = path.resolve(storageDir, "avatars");
  await mkdir(dir, { recursive: true });
  return dir;
}

export function generateAvatarRelativePath(
  userId: string,
  phase: AvatarPhase,
  extension: "png" | "jpg" | "webp",
): string {
  const shortId = randomUUID().slice(0, 8);
  return path.posix.join("avatars", `${userId}-${phase}-${shortId}.${extension}`);
}

export function resolveAvatarAbsolutePath(
  storageDir: string,
  relativePath: string,
): string {
  return resolveSafeStoragePath(storageDir, relativePath);
}
