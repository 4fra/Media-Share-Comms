import { describe, expect, it } from "vitest";
import type { QueueEntry } from "@media-share/shared";
import { selectLastPlayedEntry } from "../src/utils/mediaLimits";

function entry(
  id: string,
  status: QueueEntry["status"],
  expiresAt: string,
): QueueEntry {
  return {
    id,
    roomId: "room-1",
    mediaItemId: `media-${id}`,
    position: 1,
    status,
    createdAt: "2026-12-21T10:00:00.000Z",
    startedAt: null,
    endedAt: null,
    media: {
      id: `media-${id}`,
      roomId: "room-1",
      kind: "video",
      source: "upload",
      title: `Clip ${id}`,
      mimeType: "video/webm",
      sizeBytes: 1000,
      durationMs: 5000,
      mediaUrl: `/api/media/media-${id}`,
      sender: { id: "user-1", username: "tester" },
      createdAt: "2026-12-21T10:00:00.000Z",
      expiresAt,
    },
  };
}

const FUTURE = "2099-01-01T00:00:00.000Z";
const PAST = "2020-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-21T12:00:00.000Z");

describe("selectLastPlayedEntry", () => {
  it("picks the newest played, non-expired clip from newest-first history", () => {
    const history = [
      entry("newest-expired", "played", PAST),
      entry("playing", "playing", FUTURE),
      entry("played", "played", FUTURE),
      entry("older", "played", FUTURE),
    ];
    expect(selectLastPlayedEntry(history, NOW)?.id).toBe("played");
  });

  it("ignores queued, skipped and failed entries", () => {
    const history = [
      entry("queued", "queued", FUTURE),
      entry("skipped", "skipped", FUTURE),
      entry("failed", "failed", FUTURE),
    ];
    expect(selectLastPlayedEntry(history, NOW)).toBeNull();
  });

  it("returns null for empty history", () => {
    expect(selectLastPlayedEntry([], NOW)).toBeNull();
  });
});
