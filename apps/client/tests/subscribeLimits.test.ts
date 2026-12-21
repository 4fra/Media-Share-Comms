import { describe, expect, it } from "vitest";
import {
  SUBSCRIBE_MAX_CONCURRENT,
  SUBSCRIBE_MAX_PER_WINDOW,
  SUBSCRIBE_RATE_WINDOW_MS,
  evaluateSubscribeLimit,
  pruneSubscribeSendTimes,
} from "../src/utils/subscribeLimits";

describe("SUBSCRIBE limits", () => {
  it("allows 6 sends within a minute and blocks the 7th", () => {
    const now = 1_000_000;
    const times = [0, 1000, 2000, 3000, 4000, 5000].map((d) => now - 50_000 + d);
    const check = evaluateSubscribeLimit(times, 0, now);
    expect(check.allowed).toBe(false);
    if (!check.allowed && check.reason === "rate") {
      expect(check.retryAfterSec).toBeGreaterThan(0);
      expect(check.retryAfterSec).toBeLessThanOrEqual(60);
    }
  });

  it("allows a new send after the oldest timestamp leaves the 60s window", () => {
    const now = 1_000_000;
    const times = [0, 1000, 2000, 3000, 4000, 5000].map(
      (d) => now - SUBSCRIBE_RATE_WINDOW_MS - 10_000 + d,
    );
    const check = evaluateSubscribeLimit(times, 0, now);
    expect(check.allowed).toBe(true);
    expect(pruneSubscribeSendTimes(times, now)).toHaveLength(0);
  });

  it("blocks when 6 subscribe windows are active at once", () => {
    const check = evaluateSubscribeLimit([], SUBSCRIBE_MAX_CONCURRENT, 1_000_000);
    expect(check.allowed).toBe(false);
    if (!check.allowed) {
      expect(check.reason).toBe("active");
    }
    expect(SUBSCRIBE_MAX_PER_WINDOW).toBe(6);
  });

  it("prunes old timestamps and keeps only the rolling minute", () => {
    const now = 200_000;
    const times = [now - 61_000, now - 60_000, now - 59_999, now - 1_000];
    expect(pruneSubscribeSendTimes(times, now)).toEqual([now - 59_999, now - 1_000]);
  });
});
