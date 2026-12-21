import { describe, expect, it } from "vitest";
import {
  buildSliceClipPath,
  createHoloGlitchBurst,
  pickNextGlitchDelayMs,
} from "../src/utils/holoGlitch";

function makeSeqRng(values: number[]): () => number {
  let i = 0;
  return () => {
    const v = values[i % values.length] ?? 0.5;
    i += 1;
    return v;
  };
}

describe("holoGlitch", () => {
  it("builds valid inset clip-path strings for horizontal tear slices", () => {
    expect(buildSliceClipPath({ sliceTopPct: 0, sliceBottomPct: 50 })).toBe(
      "inset(0.0% 0 50.0% 0)",
    );
    expect(buildSliceClipPath({ sliceTopPct: 48.25, sliceBottomPct: 0 })).toBe(
      "inset(48.3% 0 0.0% 0)",
    );
    // Clamps extreme values safely so slice remains valid
    expect(buildSliceClipPath({ sliceTopPct: -10, sliceBottomPct: 120 })).toBe(
      "inset(0.0% 0 95.0% 0)",
    );
  });

  it("supports both short double-burst delays and longer randomized quiet pauses", () => {
    const shortDelay = pickNextGlitchDelayMs(
      { minDelayMs: 1400, maxDelayMs: 5200, doubleBurstChance: 0.5 },
      makeSeqRng([0.1, 0.5]),
    );
    expect(shortDelay).toBeGreaterThanOrEqual(130);
    expect(shortDelay).toBeLessThanOrEqual(320);

    const longDelay = pickNextGlitchDelayMs(
      { minDelayMs: 1400, maxDelayMs: 5200, doubleBurstChance: 0.25 },
      makeSeqRng([0.9, 0.8]),
    );
    expect(longDelay).toBeGreaterThanOrEqual(1400);
    expect(longDelay).toBeLessThanOrEqual(5200);
  });

  it("creates coherent slice bursts where only a horizontal band/half shifts", () => {
    const burst = createHoloGlitchBurst(
      { maxShiftPx: 10 },
      makeSeqRng([0.1, 0.5, 0.1, 0.5, 0.2, 0.8, 0.5, 0.3]),
    );
    expect(burst.length).toBeGreaterThanOrEqual(2);
    expect(burst.length).toBeLessThanOrEqual(4);
    for (const frame of burst) {
      expect(frame.kind).toBe("slice");
      expect(Math.abs(frame.shiftPx)).toBeGreaterThan(0);
      expect(frame.sliceTopPct + frame.sliceBottomPct).toBeLessThan(95);
      expect(frame.durationMs).toBeGreaterThanOrEqual(40);
    }
  });

  it("creates shear and shift bursts with valid transform parameters", () => {
    const shearBurst = createHoloGlitchBurst(
      { maxShiftPx: 8 },
      makeSeqRng([0.65, 0.1, 0.5, 0.6, 0.5, 0.4]),
    );
    expect(shearBurst[0]?.kind).toBe("shear");
    expect(shearBurst[0]?.skewDeg).not.toBe(0);

    const shiftBurst = createHoloGlitchBurst(
      { maxShiftPx: 8 },
      makeSeqRng([0.92, 0.2, 0.6, 0.5, 0.4, 0.3]),
    );
    expect(shiftBurst[0]?.kind).toBe("shift");
    expect(shiftBurst[0]?.skewDeg).toBe(0);
  });
});
