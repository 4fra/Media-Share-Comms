import {
  DEFAULT_IMAGE_DISPLAY_SEC,
  MAX_IMAGE_DISPLAY_SEC,
  MAX_VIDEO_DURATION_SEC,
  MIN_IMAGE_DISPLAY_SEC,
} from "@media-share/shared";
import { describe, expect, it } from "vitest";
import {
  MediaValidationError,
  clampVideoDurationMs,
  clampVideoTrimRange,
  computePreviewDefaultRange,
  parseHttpByteRange,
  resolveImageDisplaySec,
} from "../../src/modules/media/limits.js";

describe("Media Limits & Clamping (limits.ts)", () => {
  describe("clampVideoTrimRange", () => {
    it("clamps requested video duration to MAX_VIDEO_DURATION_SEC (60s)", () => {
      const result = clampVideoTrimRange({
        startSec: 10,
        endSec: 120,
        sourceDurationSec: 300,
        roomMaxClipSec: 60,
      });

      expect(result.startSec).toBe(10);
      expect(result.endSec).toBe(10 + MAX_VIDEO_DURATION_SEC);
      expect(result.durationSec).toBe(MAX_VIDEO_DURATION_SEC);
    });

    it("clamps requested video duration to room.maxClipSec when stricter than 60s", () => {
      const result = clampVideoTrimRange({
        startSec: 5,
        endSec: 55,
        sourceDurationSec: 120,
        roomMaxClipSec: 20,
      });

      expect(result.startSec).toBe(5);
      expect(result.endSec).toBe(25);
      expect(result.durationSec).toBe(20);
      expect(result.effectiveMaxSec).toBe(20);
    });

    it("clamps untrimmed uploads to min(sourceDurationSec, roomMaxClipSec, 60s)", () => {
      expect(
        clampVideoTrimRange({
          sourceDurationSec: 180,
          roomMaxClipSec: 45,
        }),
      ).toEqual({
        startSec: 0,
        endSec: 45,
        durationSec: 45,
        effectiveMaxSec: 45,
      });

      expect(
        clampVideoTrimRange({
          sourceDurationSec: 12.5,
          roomMaxClipSec: 60,
        }),
      ).toEqual({
        startSec: 0,
        endSec: 12.5,
        durationSec: 12.5,
        effectiveMaxSec: 60,
      });
    });

    it("rejects partial trims, invalid ordering, or clips shorter than 1s", () => {
      expect(() =>
        clampVideoTrimRange({ startSec: 5, roomMaxClipSec: 60 }),
      ).toThrow(MediaValidationError);

      expect(() =>
        clampVideoTrimRange({ endSec: 20, roomMaxClipSec: 60 }),
      ).toThrow(MediaValidationError);

      expect(() =>
        clampVideoTrimRange({
          startSec: 20,
          endSec: 10,
          roomMaxClipSec: 60,
        }),
      ).toThrow(MediaValidationError);

      expect(() =>
        clampVideoTrimRange({
          startSec: 10,
          endSec: 10.4,
          roomMaxClipSec: 60,
        }),
      ).toThrow(MediaValidationError);

      expect(() =>
        clampVideoTrimRange({
          startSec: 50,
          endSec: 60,
          sourceDurationSec: 40,
          roomMaxClipSec: 60,
        }),
      ).toThrow(MediaValidationError);
    });
  });

  describe("resolveImageDisplaySec", () => {
    it("defaults to DEFAULT_IMAGE_DISPLAY_SEC (5s) and allows 3..15s", () => {
      expect(resolveImageDisplaySec(undefined)).toBe(DEFAULT_IMAGE_DISPLAY_SEC);
      expect(resolveImageDisplaySec(MIN_IMAGE_DISPLAY_SEC)).toBe(3);
      expect(resolveImageDisplaySec(7.5)).toBe(7.5);
      expect(resolveImageDisplaySec(MAX_IMAGE_DISPLAY_SEC)).toBe(15);
    });

    it.each([0, -2, 2.9, 15.1, 30])(
      "rejects out-of-range image/GIF displaySec %s",
      (sec) => {
        expect(() => resolveImageDisplaySec(sec)).toThrow(MediaValidationError);
      },
    );
  });

  describe("clampVideoDurationMs", () => {
    it("bounds milliseconds strictly between 1000ms and min(60s, roomMaxClipSec)", () => {
      expect(clampVideoDurationMs(0.3, 60)).toBe(1000);
      expect(clampVideoDurationMs(12.345, 60)).toBe(12345);
      expect(clampVideoDurationMs(75, 60)).toBe(60000);
      expect(clampVideoDurationMs(40, 25)).toBe(25000);
    });
  });

  describe("computePreviewDefaultRange", () => {
    it("respects ?t= start timestamp and clamps end to duration or start+60", () => {
      expect(computePreviewDefaultRange(300, 90)).toEqual({
        defaultStartSec: 90,
        defaultEndSec: 150,
      });

      expect(computePreviewDefaultRange(110, 90)).toEqual({
        defaultStartSec: 90,
        defaultEndSec: 110,
      });

      expect(computePreviewDefaultRange(25, 0)).toEqual({
        defaultStartSec: 0,
        defaultEndSec: 25,
      });

      expect(computePreviewDefaultRange(50, 120)).toEqual({
        defaultStartSec: 0,
        defaultEndSec: 50,
      });

      expect(computePreviewDefaultRange(null, 15)).toEqual({
        defaultStartSec: 15,
        defaultEndSec: 75,
      });
    });
  });

  describe("parseHttpByteRange", () => {
    it("parses standard, open-ended, clamped, and suffix byte ranges", () => {
      expect(parseHttpByteRange("bytes=0-99", 1000)).toEqual({
        start: 0,
        end: 99,
      });
      expect(parseHttpByteRange("bytes=500-", 1000)).toEqual({
        start: 500,
        end: 999,
      });
      expect(parseHttpByteRange("bytes=0-5000", 1000)).toEqual({
        start: 0,
        end: 999,
      });
      expect(parseHttpByteRange("bytes=-200", 1000)).toEqual({
        start: 800,
        end: 999,
      });
    });

    it("rejects invalid, out-of-bounds, and multi-range headers", () => {
      expect(parseHttpByteRange("bytes=1000-1005", 1000)).toBeNull();
      expect(parseHttpByteRange("bytes=500-400", 1000)).toBeNull();
      expect(parseHttpByteRange("bytes=0-10, 20-30", 1000)).toBeNull();
      expect(parseHttpByteRange("items=0-10", 1000)).toBeNull();
      expect(parseHttpByteRange("bytes=-0", 1000)).toBeNull();
      expect(parseHttpByteRange("bytes=0-0", 0)).toBeNull();
    });
  });
});
