/**
 * Speech-driven 2-frame avatar lip-sync animator.
 *
 * Combines:
 * 1. Fast-attack / smooth-release envelope tracking on real audio amplitude
 *    (recorded waveform interpolation or live micLevel).
 * 2. Adaptive noise floor + hysteresis thresholds so pauses cleanly close the mouth
 *    without chattering on background noise.
 * 3. Syllable onset detection (positive energy derivative) + envelope dip detection +
 *    adaptive cadence closing during sustained loud vowels, producing natural speaking
 *    motion rather than a robotic open/close metronome.
 * 4. Subtle talk-bounce kinetics (translateY, scale, micro-tilt, glow intensity).
 */

export interface SpeechAvatarFrame {
  isOpen: boolean;
  /** Smoothed vocal energy in [0..1] for glow and micro-bounce. */
  energy: number;
  /** Vertical bounce offset in px (negative = upward). */
  translateY: number;
  /** Subtle scale multiplier >= 1. */
  scale: number;
  /** Subtle head tilt in degrees. */
  rotateDeg: number;
}

const SILENT_FRAME: SpeechAvatarFrame = {
  isOpen: false,
  energy: 0,
  translateY: 0,
  scale: 1,
  rotateDeg: 0,
};

/**
 * Smoothly interpolates a normalized waveform array `[0..1]` at a given playback
 * progress ratio `[0..1]`.
 */
export function sampleWaveformEnergy(
  waveform: readonly number[] | undefined,
  progressRatio: number,
): number {
  if (!waveform || waveform.length === 0) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(1, progressRatio));
  if (waveform.length === 1) {
    return Math.max(0, Math.min(1, waveform[0] ?? 0));
  }
  const pos = clamped * (waveform.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(waveform.length - 1, lo + 1);
  const frac = pos - lo;
  const v0 = waveform[lo] ?? 0;
  const v1 = waveform[hi] ?? v0;
  return Math.max(0, Math.min(1, v0 * (1 - frac) + v1 * frac));
}

export class AvatarSpeechAnimator {
  private smoothEnergy = 0;
  private prevEnergy = 0;
  private localAvgEnergy = 0;
  private noiseFloor = 0.06;
  private isOpen = false;
  private stateSinceMs = 0;
  private lastTickMs = 0;
  private syllableCount = 0;

  reset(nowMs = 0): SpeechAvatarFrame {
    this.smoothEnergy = 0;
    this.prevEnergy = 0;
    this.localAvgEnergy = 0;
    this.noiseFloor = 0.06;
    this.isOpen = false;
    this.stateSinceMs = nowMs;
    this.lastTickMs = nowMs;
    this.syllableCount = 0;
    return SILENT_FRAME;
  }

  /**
   * Advances the lip-sync state machine by one frame.
   * @param rawLevel Normalized instantaneous voice energy `[0..1]`.
   * @param nowMs Monotonic timestamp in milliseconds.
   * @param active Whether audio playback or live transmission is currently active.
   * @param highRes True when driven by high-res (~30ms) real PCM speech envelope or live micLevel.
   */
  step(
    rawLevel: number,
    nowMs: number,
    active: boolean,
    highRes = false,
  ): SpeechAvatarFrame {
    if (!active) {
      return this.reset(nowMs);
    }

    const level = Number.isFinite(rawLevel)
      ? Math.max(0, Math.min(1, rawLevel))
      : 0;

    const dtMs =
      this.lastTickMs > 0
        ? Math.max(4, Math.min(120, nowMs - this.lastTickMs))
        : 16;
    this.lastTickMs = nowMs;
    const dtScale = dtMs / 16.67;

    // Fast attack (~35ms) and snappy release (~75ms) in high-res mode so pauses close immediately
    const attackAlpha = 1 - Math.pow(1 - (highRes ? 0.52 : 0.42), dtScale);
    const releaseAlpha = 1 - Math.pow(1 - (highRes ? 0.34 : 0.22), dtScale);
    const alpha = level > this.smoothEnergy ? attackAlpha : releaseAlpha;
    this.smoothEnergy += (level - this.smoothEnergy) * alpha;

    // Slower moving average (~260ms) to detect real syllable troughs during continuous speech
    const avgAlpha = 1 - Math.pow(1 - 0.07, dtScale);
    this.localAvgEnergy += (this.smoothEnergy - this.localAvgEnergy) * avgAlpha;

    // Gently adapt noise floor only during quieter sections
    if (this.smoothEnergy < 0.16) {
      const floorAlpha = 1 - Math.pow(1 - 0.04, dtScale);
      this.noiseFloor += (this.smoothEnergy - this.noiseFloor) * floorAlpha;
      this.noiseFloor = Math.max(0.03, Math.min(0.12, this.noiseFloor));
    }

    const delta = this.smoothEnergy - this.prevEnergy;
    this.prevEnergy = this.smoothEnergy;

    const openThreshold = highRes
      ? Math.max(0.14, this.noiseFloor + 0.085)
      : Math.max(0.19, this.noiseFloor + 0.11);
    const closeThreshold = highRes
      ? Math.max(0.09, this.noiseFloor + 0.04)
      : Math.max(0.12, this.noiseFloor + 0.045);
    const heldMs = nowMs - this.stateSinceMs;

    if (!this.isOpen) {
      const minCloseHoldMs = highRes ? 45 : 58;
      const isStrongOnset =
        delta > (highRes ? 0.04 : 0.055) &&
        this.smoothEnergy > closeThreshold + 0.015;
      const isAboveVoice = this.smoothEnergy >= openThreshold;
      if ((isAboveVoice || isStrongOnset) && heldMs >= minCloseHoldMs) {
        this.isOpen = true;
        this.stateSinceMs = nowMs;
        this.syllableCount += 1;
      }
    } else {
      const minOpenHoldMs = highRes ? 50 : 65;

      if (this.smoothEnergy < closeThreshold && heldMs >= minOpenHoldMs) {
        // Real silence / pause -> close mouth immediately
        this.isOpen = false;
        this.stateSinceMs = nowMs;
      } else if (highRes) {
        // High-res PCM/live mode: close on genuine syllable energy dips relative to local speech average
        const isSyllableDip =
          this.localAvgEnergy > openThreshold &&
          this.smoothEnergy < this.localAvgEnergy * 0.68 &&
          delta < -0.02 &&
          heldMs >= 65;
        if (isSyllableDip) {
          this.isOpen = false;
          this.stateSinceMs = nowMs;
        }
      } else {
        // Coarse waveform fallback only
        const cadenceJitter = ((this.syllableCount * 37) % 5) * 11;
        const maxSustainedOpenMs = 150 + this.smoothEnergy * 85 + cadenceJitter;
        if (
          (delta < -0.048 && heldMs >= 90) ||
          heldMs >= maxSustainedOpenMs
        ) {
          this.isOpen = false;
          this.stateSinceMs = nowMs;
        }
      }
    }

    const activeEnergy = Math.max(
      0,
      Math.min(
        1,
        (this.smoothEnergy - closeThreshold * 0.75) / (1 - closeThreshold * 0.75),
      ),
    );

    return {
      isOpen: this.isOpen,
      energy: activeEnergy,
      translateY: 0,
      scale: 1,
      rotateDeg: 0,
    };
  }
}
