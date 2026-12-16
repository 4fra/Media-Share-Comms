import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMAGE_DISPLAY_SEC,
  MAX_FILE_SIZE_BYTES,
  MAX_IMAGE_DISPLAY_SEC,
  MAX_QUEUE_PER_USER,
  MAX_VIDEO_DURATION_SEC,
  MIN_IMAGE_DISPLAY_SEC,
  MIN_VIDEO_DURATION_SEC,
} from "@media-share/shared";
import type { QueueEntry, QueueEntryStatus } from "@media-share/shared";
import { buildWebSocketUrl, normalizeServerBaseUrl } from "../src/services/storage";
import {
  canUserEnqueueMore,
  clampImageDisplaySec,
  clampTrimRange,
  countUserActiveSlots,
  resolveAuthenticatedMediaUrl,
  shouldPlayOverlayForEvent,
  shouldSuppressOverlay,
  validateLocalMediaFile,
} from "../src/utils/mediaLimits";

function makeQueueEntry(
  id: string,
  senderId: string,
  status: QueueEntryStatus,
): QueueEntry {
  const nowIso = "2026-12-16T22:00:00.000Z";
  return {
    id,
    roomId: "11111111-1111-4111-8111-111111111111",
    mediaItemId: "22222222-2222-4222-8222-222222222222",
    position: 0,
    status,
    media: {
      id: "22222222-2222-4222-8222-222222222222",
      roomId: "11111111-1111-4111-8111-111111111111",
      kind: "video",
      source: "upload",
      title: "Test clip",
      mimeType: "video/webm",
      sizeBytes: 1024,
      durationMs: 10_000,
      mediaUrl: "/api/media/22222222-2222-4222-8222-222222222222",
      sender: {
        id: senderId,
        username: "tester",
      },
      createdAt: nowIso,
      expiresAt: "2026-12-17T22:00:00.000Z",
    },
    createdAt: nowIso,
    startedAt: status === "playing" ? nowIso : null,
    endedAt: null,
  };
}

describe("trim range & image display clamping", () => {
  it("clamps trim duration to min(MAX_VIDEO_DURATION_SEC, roomMaxClipSec)", () => {
    const roomLimited = clampTrimRange(5, 80, 20, 120);
    expect(roomLimited.startSec).toBe(5);
    expect(roomLimited.endSec).toBe(25);
    expect(roomLimited.durationSec).toBe(20);
    expect(roomLimited.maxAllowedDurationSec).toBe(20);

    // Room limit higher than global 60s must still enforce global 60s cap
    const globalLimited = clampTrimRange(10, 150, 999, 300);
    expect(globalLimited.startSec).toBe(10);
    expect(globalLimited.endSec).toBe(10 + MAX_VIDEO_DURATION_SEC);
    expect(globalLimited.durationSec).toBe(MAX_VIDEO_DURATION_SEC);
  });

  it("enforces minimum 1s duration and clamps within source video length", () => {
    const tooShort = clampTrimRange(12, 12.2, 60, 40);
    expect(tooShort.startSec).toBe(12);
    expect(tooShort.endSec).toBe(12 + MIN_VIDEO_DURATION_SEC);
    expect(tooShort.durationSec).toBe(MIN_VIDEO_DURATION_SEC);

    const nearEnd = clampTrimRange(29.8, 35, 60, 30);
    expect(nearEnd.startSec).toBe(29);
    expect(nearEnd.endSec).toBe(30);
    expect(nearEnd.durationSec).toBe(1);
  });

  it("clamps image/GIF display duration strictly to 3..15s", () => {
    expect(clampImageDisplaySec(0)).toBe(MIN_IMAGE_DISPLAY_SEC);
    expect(clampImageDisplaySec(2.4)).toBe(MIN_IMAGE_DISPLAY_SEC);
    expect(clampImageDisplaySec(7.2)).toBe(7);
    expect(clampImageDisplaySec(99)).toBe(MAX_IMAGE_DISPLAY_SEC);
    expect(clampImageDisplaySec(Number.NaN)).toBe(DEFAULT_IMAGE_DISPLAY_SEC);
  });
});

describe("queue slot counting & AFK overlay suppression", () => {
  it("counts only active (queued + playing) entries for the target user against MAX_QUEUE_PER_USER", () => {
    const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const queue: QueueEntry[] = [
      makeQueueEntry("1", userA, "playing"),
      makeQueueEntry("2", userA, "queued"),
      makeQueueEntry("3", userA, "played"),
      makeQueueEntry("4", userA, "skipped"),
      makeQueueEntry("5", userB, "queued"),
    ];

    expect(countUserActiveSlots(queue, userA)).toBe(2);
    expect(canUserEnqueueMore(queue, userA)).toBe(true);
    expect(countUserActiveSlots(queue, userB)).toBe(1);

    const fullQueue = [...queue, makeQueueEntry("6", userA, "queued")];
    expect(countUserActiveSlots(fullQueue, userA)).toBe(MAX_QUEUE_PER_USER);
    expect(canUserEnqueueMore(fullQueue, userA)).toBe(false);
  });

  it("suppresses overlay popups whenever user presence is AFK or room mismatches", () => {
    expect(shouldSuppressOverlay("afk")).toBe(true);
    expect(shouldSuppressOverlay("online")).toBe(false);

    const roomA = "11111111-1111-4111-8111-111111111111";
    const roomB = "22222222-2222-4222-8222-222222222222";

    expect(shouldPlayOverlayForEvent("online", roomA, roomA)).toBe(true);
    expect(shouldPlayOverlayForEvent("afk", roomA, roomA)).toBe(false);
    expect(shouldPlayOverlayForEvent("online", roomA, roomB)).toBe(false);
    expect(shouldPlayOverlayForEvent("online", null, roomA)).toBe(false);
  });
});

describe("media URL resolution, file validation & server URLs", () => {
  it("prepends server base URL and appends session token query parameter", () => {
    const resolved = resolveAuthenticatedMediaUrl(
      "https://clips.example.com/",
      "/api/media/abc-123",
      "secret-session-token-1234",
    );
    expect(resolved).toBe(
      "https://clips.example.com/api/media/abc-123?token=secret-session-token-1234",
    );

    const alreadyAbsolute = resolveAuthenticatedMediaUrl(
      "http://localhost:3000",
      "http://localhost:3000/api/media/abc-123?foo=bar",
      "tok12345678901234",
    );
    expect(alreadyAbsolute).toBe(
      "http://localhost:3000/api/media/abc-123?foo=bar&token=tok12345678901234",
    );
  });

  it("enforces 50 MB size limit and supported media MIME types locally", () => {
    const tooLarge = validateLocalMediaFile({
      name: "huge.mp4",
      type: "video/mp4",
      size: MAX_FILE_SIZE_BYTES + 1,
    });
    expect(tooLarge.ok).toBe(false);

    const unsupported = validateLocalMediaFile({
      name: "malware.exe",
      type: "application/octet-stream",
      size: 1024,
    });
    expect(unsupported.ok).toBe(false);

    const validGif = validateLocalMediaFile({
      name: "fish.gif",
      type: "image/gif",
      size: 512_000,
    });
    expect(validGif).toEqual({
      ok: true,
      mediaKind: "gif",
      resolvedMimeType: "image/gif",
    });
  });

  it("normalizes server URLs and derives ws(s) endpoint cleanly", () => {
    expect(normalizeServerBaseUrl("localhost:3000/")).toBe("http://localhost:3000");
    expect(buildWebSocketUrl("https://share.friends.gg/")).toBe(
      "wss://share.friends.gg/ws",
    );
    expect(buildWebSocketUrl("http://127.0.0.1:3000")).toBe(
      "ws://127.0.0.1:3000/ws",
    );
  });
});
