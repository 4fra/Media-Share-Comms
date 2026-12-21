import { describe, expect, it } from "vitest";
import {
  PLUTA_DOMAIN_MAX,
  PLUTA_DOMAIN_MIN,
  clampPlutaValue,
  formatPlutaValue,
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
