import { describe, expect, it } from "vitest";
import {
  ANTENNA_DEFAULT_MAST_HEIGHT,
  ANTENNA_MAX_MAST_HEIGHT,
  ANTENNA_MIN_MAST_HEIGHT,
  ANTENNA_WIDTH,
  antennaMountPosition,
  antennaTotalHeight,
  clampAntennaMastHeight,
  clampAntennaPosition,
  defaultAntennaState,
  isNearAntennaMount,
  normalizeAntennaState,
} from "../src/utils/antenna";

describe("antenna geometry helpers", () => {
  it("clamps mast height to tactical min/max range", () => {
    expect(clampAntennaMastHeight(-50)).toBe(ANTENNA_MIN_MAST_HEIGHT);
    expect(clampAntennaMastHeight(999)).toBe(ANTENNA_MAX_MAST_HEIGHT);
    expect(clampAntennaMastHeight(Number.NaN)).toBe(ANTENNA_DEFAULT_MAST_HEIGHT);
    expect(clampAntennaMastHeight(73.6)).toBe(74);
  });

  it("computes total height and bottom-anchored mount position", () => {
    const shortTotal = antennaTotalHeight(ANTENNA_MIN_MAST_HEIGHT);
    const longTotal = antennaTotalHeight(ANTENNA_MAX_MAST_HEIGHT);
    expect(longTotal).toBeGreaterThan(shortTotal);

    const shortMount = antennaMountPosition(ANTENNA_MIN_MAST_HEIGHT);
    const longMount = antennaMountPosition(ANTENNA_MAX_MAST_HEIGHT);
    expect(shortMount.x).toBe(longMount.x);
    expect(shortMount.y).toBeGreaterThan(longMount.y);
  });

  it("clamps floating antenna inside viewport bounds", () => {
    expect(
      clampAntennaPosition(-20, -10, 500, 1000, ANTENNA_DEFAULT_MAST_HEIGHT),
    ).toEqual({ x: 0, y: 0 });

    const far = clampAntennaPosition(
      9999,
      9999,
      500,
      1000,
      ANTENNA_MAX_MAST_HEIGHT,
    );
    expect(far.x).toBe(500 - ANTENNA_WIDTH);
    expect(far.y).toBe(1000 - antennaTotalHeight(ANTENNA_MAX_MAST_HEIGHT));
  });

  it("snaps only when dropped near the mount socket", () => {
    const mount = antennaMountPosition(ANTENNA_DEFAULT_MAST_HEIGHT);
    expect(isNearAntennaMount(mount.x + 5, mount.y + 5, ANTENNA_DEFAULT_MAST_HEIGHT)).toBe(true);
    expect(isNearAntennaMount(mount.x + 120, mount.y + 120, ANTENNA_DEFAULT_MAST_HEIGHT)).toBe(false);
  });

  it("normalizes persisted state and falls back for invalid input", () => {
    expect(normalizeAntennaState(null)).toEqual(defaultAntennaState());
    expect(
      normalizeAntennaState({
        mastHeight: 999,
        detached: true,
        x: 40.4,
        y: 60.6,
      }),
    ).toEqual({ mastHeight: ANTENNA_MAX_MAST_HEIGHT, detached: true, x: 40, y: 61 });
    expect(normalizeAntennaState({ detached: "yes" }).detached).toBe(false);
  });
});
