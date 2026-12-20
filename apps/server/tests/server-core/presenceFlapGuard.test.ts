import { describe, expect, it } from "vitest";
import { PresenceFlapGuard } from "../../src/modules/ws/presenceFlapGuard.js";

describe("PresenceFlapGuard", () => {
  it("allows up to 3 transitions in 120s and mutes audio on the 4th transition", () => {
    let now = 1_000_000;
    const guard = new PresenceFlapGuard({
      windowMs: 120_000,
      maxTransitionsInWindow: 3,
      quietPeriodMs: 10 * 60_000,
      now: () => now,
    });

    expect(guard.shouldMuteSound("user-a")).toBe(false); // 1st: online
    now += 10_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false); // 2nd: offline
    now += 10_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false); // 3rd: online
    now += 10_000;
    expect(guard.shouldMuteSound("user-a")).toBe(true); // 4th (> 3 in 120s): muted!
  });

  it("extends the 10-minute sliding quiet period when the user keeps flapping", () => {
    let now = 1_000_000;
    const guard = new PresenceFlapGuard({
      windowMs: 120_000,
      maxTransitionsInWindow: 3,
      quietPeriodMs: 10 * 60_000,
      now: () => now,
    });

    // Trigger mute at t = 1_000_000
    for (let i = 0; i < 3; i += 1) {
      expect(guard.shouldMuteSound("user-a")).toBe(false);
    }
    expect(guard.shouldMuteSound("user-a")).toBe(true);

    // 8 minutes later, still flapping -> still muted and timer extends by 10m from now
    now += 8 * 60_000;
    expect(guard.shouldMuteSound("user-a")).toBe(true);

    // 5 minutes after that (13 min from initial mute, but only 5 min since last flap) -> still muted!
    now += 5 * 60_000;
    expect(guard.shouldMuteSound("user-a")).toBe(true);

    // 10 full minutes of silence -> unmuted and history reset
    now += 10 * 60_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false);
  });

  it("expires old transitions outside the 120s window and isolates users", () => {
    let now = 1_000_000;
    const guard = new PresenceFlapGuard({
      windowMs: 120_000,
      maxTransitionsInWindow: 3,
      quietPeriodMs: 10 * 60_000,
      now: () => now,
    });

    expect(guard.shouldMuteSound("user-a")).toBe(false);
    now += 50_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false);
    now += 50_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false);

    // Advance past 120s from the 1st transition so only 2 remain in window
    now += 30_000;
    expect(guard.shouldMuteSound("user-a")).toBe(false);

    // Force mute on user-a; user-b should remain unaffected
    expect(guard.shouldMuteSound("user-a")).toBe(true);
    expect(guard.shouldMuteSound("user-b")).toBe(false);
  });
});
