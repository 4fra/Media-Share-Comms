import { describe, expect, it } from "vitest";
import {
  AvatarSpeechAnimator,
  sampleWaveformEnergy,
} from "../src/utils/avatarLipSync";

describe("sampleWaveformEnergy", () => {
  it("returns 0 for empty or undefined waveform", () => {
    expect(sampleWaveformEnergy(undefined, 0.5)).toBe(0);
    expect(sampleWaveformEnergy([], 0.5)).toBe(0);
  });

  it("linearly interpolates between adjacent waveform buckets", () => {
    const wave = [0.1, 0.9, 0.5];
    expect(sampleWaveformEnergy(wave, 0)).toBeCloseTo(0.1, 5);
    expect(sampleWaveformEnergy(wave, 0.25)).toBeCloseTo(0.5, 5);
    expect(sampleWaveformEnergy(wave, 0.5)).toBeCloseTo(0.9, 5);
    expect(sampleWaveformEnergy(wave, 1)).toBeCloseTo(0.5, 5);
  });
});

describe("AvatarSpeechAnimator", () => {
  it("keeps mouth closed during silence and background noise", () => {
    const animator = new AvatarSpeechAnimator();
    animator.reset(0);

    for (let t = 16; t <= 500; t += 16) {
      const frame = animator.step(0.06, t, true);
      expect(frame.isOpen).toBe(false);
    }
  });

  it("opens mouth on speech onset and closes cleanly during pauses", () => {
    const animator = new AvatarSpeechAnimator();
    animator.reset(0);

    // Silence initially
    expect(animator.step(0.04, 80, true).isOpen).toBe(false);

    // Speech burst -> should open
    let opened = false;
    for (let t = 96; t <= 220; t += 16) {
      const frame = animator.step(0.82, t, true);
      if (frame.isOpen) {
        opened = true;
        expect(frame.energy).toBeGreaterThan(0.2);
        expect(frame.translateY).toBe(0);
        expect(frame.scale).toBe(1);
        expect(frame.rotateDeg).toBe(0);
      }
    }
    expect(opened).toBe(true);

    // Pause -> should close back down
    let closedAfterPause = false;
    for (let t = 236; t <= 600; t += 16) {
      const frame = animator.step(0.04, t, true);
      if (!frame.isOpen && t > 380) {
        closedAfterPause = true;
      }
    }
    expect(closedAfterPause).toBe(true);
  });

  it("modulates syllables naturally during sustained loud speech instead of staying stuck open", () => {
    const animator = new AvatarSpeechAnimator();
    animator.reset(0);

    let transitions = 0;
    let prevOpen = false;
    for (let t = 16; t <= 1200; t += 16) {
      const frame = animator.step(0.85, t, true);
      if (frame.isOpen !== prevOpen) {
        transitions += 1;
        prevOpen = frame.isOpen;
      }
    }
    // Should open and briefly articulate multiple times over 1.2s of sustained speech
    expect(transitions).toBeGreaterThanOrEqual(4);
  });

  it("resets immediately when inactive", () => {
    const animator = new AvatarSpeechAnimator();
    animator.reset(0);
    animator.step(0.9, 100, true);
    const inactive = animator.step(0.9, 120, false);
    expect(inactive.isOpen).toBe(false);
    expect(inactive.energy).toBe(0);
    expect(inactive.translateY).toBe(0);
  });
});
