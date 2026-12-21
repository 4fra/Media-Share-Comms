import { describe, expect, it } from "vitest";
import {
  PLUTA_DOMAIN_MAX,
  PLUTA_DOMAIN_MIN,
  clampPlutaValue,
  formatPlutaValue,
  PLUTOMETER_SEGMENT_COUNT,
  buildPlutometerSegments,
  parsePlutomierzMessage,
  plutaNeedleAngleDeg,
  plutometerRatio,
} from "../src/utils/plutomierz";

describe("Plutomierz WebSocket helpers", () => {
  it("parses pluta and activeUsers messages including JSON strings", () => {
    expect(parsePlutomierzMessage('{"type":"pluta","value":23.3}')).toEqual({
      kind: "pluta",
      value: 23.3,
    });
    expect(
      parsePlutomierzMessage(JSON.stringify({ statusCode: 200, type: "pluta", value: -12 })),
    ).toEqual({ kind: "pluta", value: -12 });
    expect(parsePlutomierzMessage({ type: "activeUsers", count: 4 })).toEqual({
      kind: "activeUsers",
      count: 4,
    });
    expect(parsePlutomierzMessage({ type: "activeUsers", count: -2 })).toEqual({
      kind: "activeUsers",
      count: 0,
    });
  });

  it("ignores malformed or unrelated messages", () => {
    expect(parsePlutomierzMessage("not json")).toBeNull();
    expect(parsePlutomierzMessage({ type: "pluta", value: "NaN" })).toBeNull();
    expect(parsePlutomierzMessage({ type: "pluta", value: Number.NaN })).toBeNull();
    expect(parsePlutomierzMessage({ type: "history", messages: [] })).toBeNull();
    expect(parsePlutomierzMessage(null)).toBeNull();
  });

  it("maps the -30..50 Pluta domain onto the full gauge arc", () => {
    expect(plutaNeedleAngleDeg(-30)).toBe(-90);
    expect(plutaNeedleAngleDeg(10)).toBe(0);
    expect(plutaNeedleAngleDeg(50)).toBe(90);
    expect(plutometerRatio(-30)).toBe(0);
    expect(plutometerRatio(50)).toBe(1);
  });

  it("clamps values outside the gauge range", () => {
    expect(clampPlutaValue(-200)).toBe(PLUTA_DOMAIN_MIN);
    expect(clampPlutaValue(200)).toBe(PLUTA_DOMAIN_MAX);
    expect(plutaNeedleAngleDeg(-999)).toBe(-90);
    expect(plutaNeedleAngleDeg(999)).toBe(90);
  });

  it("formats the readout like the official Plutomierz", () => {
    expect(formatPlutaValue(null)).toBe("--");
    expect(formatPlutaValue(5)).toBe("5");
    expect(formatPlutaValue(23.34)).toBe("23.3");
  });
});

describe("Plutometer segmented LED bargraph", () => {
  it("builds 20 segments with zone colors across the -30..50 scale", () => {
    const segments = buildPlutometerSegments(null);
    expect(segments).toHaveLength(PLUTOMETER_SEGMENT_COUNT);
    expect(segments.every((seg) => !seg.lit)).toBe(true);
    expect(segments[0]?.color).toBe("red");
    expect(segments[2]?.color).toBe("orange");
    expect(segments[5]?.color).toBe("yellow");
    expect(segments[10]?.color).toBe("green");
    expect(segments[19]?.color).toBe("mint");
  });

  it("lights segments up to the current value and none when offline", () => {
    const low = buildPlutometerSegments(-30);
    expect(low.filter((seg) => seg.lit)).toHaveLength(1);
    const mid = buildPlutometerSegments(2.6);
    expect(mid.filter((seg) => seg.lit)).toHaveLength(9);
    const high = buildPlutometerSegments(50);
    expect(high.filter((seg) => seg.lit)).toHaveLength(PLUTOMETER_SEGMENT_COUNT);
    expect(buildPlutometerSegments(null).filter((seg) => seg.lit)).toHaveLength(0);
  });

  it("clamps values outside the domain when lighting segments", () => {
    const below = buildPlutometerSegments(-999);
    expect(below.filter((seg) => seg.lit)).toHaveLength(1);
    const above = buildPlutometerSegments(999);
    expect(above.filter((seg) => seg.lit)).toHaveLength(PLUTOMETER_SEGMENT_COUNT);
  });
});
