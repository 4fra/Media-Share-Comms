import { describe, expect, it } from "vitest";
import { pickRandomCallVariant } from "../src/utils/sideSignals";
import {
  LIVE_FRAME_MIME,
  buildAudioPacket,
  parseLivePacket,
  wrapFramePacket,
} from "../src/utils/liveFrameStream";

describe("CALL random ringtone picker", () => {
  it("maps random values to variants 1, 2 and 3", () => {
    expect(pickRandomCallVariant(null, () => 0)).toBe(1);
    expect(pickRandomCallVariant(null, () => 0.34)).toBe(2);
    expect(pickRandomCallVariant(null, () => 0.99)).toBe(3);
  });

  it("never repeats the immediately previous variant", () => {
    for (let last = 1 as 1 | 2 | 3; last <= 3; last += 1) {
      const next = pickRandomCallVariant(last as 1 | 2 | 3, () => (last - 1) / 3);
      expect(next).not.toBe(last);
      expect([1, 2, 3]).toContain(next);
    }
  });

  it("handles non-finite random values safely", () => {
    expect(pickRandomCallVariant(null, () => Number.NaN)).toBe(1);
  });
});

describe("frame-based live camera packet format", () => {
  it("uses a distinct video/* MIME accepted by the live stream server", () => {
    expect(LIVE_FRAME_MIME.startsWith("video/")).toBe(true);
    expect(LIVE_FRAME_MIME).toBe("video/x-msc-frames");
  });

  it("wraps and parses JPEG frame packets", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0x11, 0x22, 0xff, 0xd9]);
    const packet = wrapFramePacket(jpeg);
    expect(packet[0]).toBe(0x01);
    const parsed = parseLivePacket(packet);
    expect(parsed?.kind).toBe("frame");
    if (parsed?.kind === "frame") {
      expect(Array.from(parsed.jpeg)).toEqual(Array.from(jpeg));
    }
  });

  it("round-trips 16-bit PCM audio packets with sample rate", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const packet = buildAudioPacket(samples, 16000);
    expect(packet[0]).toBe(0x02);
    const parsed = parseLivePacket(packet);
    expect(parsed?.kind).toBe("audio");
    if (parsed?.kind === "audio") {
      expect(parsed.sampleRate).toBe(16000);
      expect(parsed.samples).toHaveLength(samples.length);
      expect(parsed.samples[0]).toBeCloseTo(0, 3);
      expect(parsed.samples[1]).toBeCloseTo(0.5, 2);
      expect(parsed.samples[2]).toBeCloseTo(-0.5, 2);
      expect(parsed.samples[3]).toBeCloseTo(1, 2);
      expect(parsed.samples[4]).toBeCloseTo(-1, 2);
    }
  });

  it("rejects malformed packets", () => {
    expect(parseLivePacket(new Uint8Array([]))).toBeNull();
    expect(parseLivePacket(new Uint8Array([0x01]))).toBeNull();
    expect(parseLivePacket(new Uint8Array([0x09, 1, 2, 3]))).toBeNull();
  });
});
