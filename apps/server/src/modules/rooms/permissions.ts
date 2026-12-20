import { randomBytes } from "node:crypto";
import {
  MAX_VIDEO_DURATION_SEC,
  MAX_VOICE_DURATION_SEC,
  MIN_ROOM_CLIP_LIMIT_SEC,
  MIN_ROOM_VOICE_LIMIT_SEC,
} from "@media-share/shared";
import type { UserRole } from "@media-share/shared";

export interface PermissionUser {
  id: string;
  role: UserRole;
}

export interface PermissionRoom {
  ownerId: string | null;
}

export type ModerationTargetCheck =
  | { allowed: true }
  | {
      allowed: false;
      statusCode: number;
      code: string;
      message: string;
    };

/**
 * Returns true if the actor is a global server admin or the owner of the room.
 */
export function canModerateRoom(
  actor: PermissionUser,
  room: PermissionRoom,
): boolean {
  if (actor.role === "admin") {
    return true;
  }
  return room.ownerId !== null && room.ownerId === actor.id;
}

/**
 * Validates whether `actor` may kick or ban `target` inside `room`.
 * - Actor must be a server admin or the room owner.
 * - Global server admins can never be kicked or banned.
 * - Users cannot kick or ban themselves.
 */
export function canTargetForModeration(
  actor: PermissionUser,
  target: PermissionUser,
  room: PermissionRoom,
): ModerationTargetCheck {
  if (!canModerateRoom(actor, room)) {
    return {
      allowed: false,
      statusCode: 403,
      code: "FORBIDDEN",
      message:
        "Only the room owner or a server administrator can moderate this room",
    };
  }

  if (target.role === "admin") {
    return {
      allowed: false,
      statusCode: 403,
      code: "CANNOT_MODERATE_ADMIN",
      message: "Server administrators cannot be kicked or banned",
    };
  }

  if (target.id === actor.id) {
    return {
      allowed: false,
      statusCode: 400,
      code: "CANNOT_MODERATE_SELF",
      message: "You cannot kick or ban yourself",
    };
  }

  return { allowed: true };
}

export function clampRoomMaxClipSec(value: number): number {
  const rounded = Math.round(value);
  return Math.min(
    MAX_VIDEO_DURATION_SEC,
    Math.max(MIN_ROOM_CLIP_LIMIT_SEC, rounded),
  );
}

export function clampRoomMaxVoiceSec(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return MAX_VOICE_DURATION_SEC;
  }
  const rounded = Math.round(value);
  return Math.min(
    MAX_VOICE_DURATION_SEC,
    Math.max(MIN_ROOM_VOICE_LIMIT_SEC, rounded),
  );
}

export function slugifyRoomName(name: string): string {
  const normalized = name
    .replace(/[łŁ]/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");

  return normalized.length > 0 ? normalized : "room";
}

export function generateCandidateSlug(
  baseSlug: string,
  attempt: number,
): string {
  if (attempt === 0) {
    return baseSlug.slice(0, 64);
  }
  const suffix = randomBytes(3).toString("hex");
  const trimmedBase = baseSlug.slice(0, 64 - suffix.length - 1);
  return `${trimmedBase}-${suffix}`;
}
