/**
 * Synthesized retro MSN Messenger / Gadu-Gadu & Freddi Fish playful sound
 * effects via Web Audio API. Zero external audio assets or CDN requests.
 * Controlled independently via the UI SFX volume slider.
 */

class RetroSoundEngine {
  private ctx: AudioContext | null = null;
  private sfxVolume = 0.75;

  setSfxVolume(volume: number): void {
    this.sfxVolume = Math.max(
      0,
      Math.min(1, Number.isFinite(volume) ? volume : 0.75),
    );
  }

  getSfxVolume(): number {
    return this.sfxVolume;
  }

  private getContext(): AudioContext | null {
    if (this.sfxVolume <= 0.001) {
      return null;
    }
    if (typeof window === "undefined") {
      return null;
    }
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) {
      return null;
    }
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {
          // AudioContext resume requires prior user gesture; ignore silently.
        });
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private scheduleTone(
    ctx: AudioContext,
    options: {
      type: OscillatorType;
      startFreq: number;
      endFreq?: number;
      startOffsetSec: number;
      durationSec: number;
      gainPeak: number;
    },
  ): void {
    const now = ctx.currentTime + options.startOffsetSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = options.type;
    osc.frequency.setValueAtTime(options.startFreq, now);
    if (options.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, options.endFreq),
        now + options.durationSec,
      );
    }

    const scaledPeak = Math.max(0.0001, options.gainPeak * this.sfxVolume * 0.4);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(scaledPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + options.durationSec + 0.02);
  }

  /**
   * Classic MSN / Gadu-Gadu crystalline 3-note buddy-online chime (G5 -> B5 -> D6).
   */
  playBuddyOnline(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 783.99,
      startOffsetSec: 0,
      durationSec: 0.16,
      gainPeak: 0.55,
    });
    this.scheduleTone(ctx, {
      type: "triangle",
      startFreq: 987.77,
      startOffsetSec: 0.1,
      durationSec: 0.18,
      gainPeak: 0.5,
    });
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 1174.66,
      startOffsetSec: 0.2,
      durationSec: 0.34,
      gainPeak: 0.65,
    });
  }

  /**
   * Playful Freddi Fish underwater bubble-pop chirp for newly queued/playing clips.
   */
  playNewClipPop(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 340,
      endFreq: 860,
      startOffsetSec: 0,
      durationSec: 0.11,
      gainPeak: 0.55,
    });
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 620,
      endFreq: 1240,
      startOffsetSec: 0.08,
      durationSec: 0.12,
      gainPeak: 0.4,
    });
  }

  /**
   * Classic MSN Messenger / GG multi-burst vibrating nudge chime.
   */
  playNudge(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    for (let i = 0; i < 3; i += 1) {
      const offset = i * 0.14;
      this.scheduleTone(ctx, {
        type: "sawtooth",
        startFreq: 175,
        endFreq: 115,
        startOffsetSec: offset,
        durationSec: 0.09,
        gainPeak: 0.6,
      });
      this.scheduleTone(ctx, {
        type: "square",
        startFreq: 520,
        endFreq: 390,
        startOffsetSec: offset + 0.02,
        durationSec: 0.07,
        gainPeak: 0.3,
      });
    }
  }

  /**
   * Subtle Vista Aero glossy button click.
   */
  playClick(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.scheduleTone(ctx, {
      type: "triangle",
      startFreq: 1120,
      endFreq: 680,
      startOffsetSec: 0,
      durationSec: 0.04,
      gainPeak: 0.25,
    });
  }

  /**
   * Bright two-tone Vista confirmation chime.
   */
  playSuccess(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 1046.5,
      startOffsetSec: 0,
      durationSec: 0.14,
      gainPeak: 0.4,
    });
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 1318.51,
      startOffsetSec: 0.1,
      durationSec: 0.24,
      gainPeak: 0.45,
    });
  }

  /**
   * Playful cartoon error bonk.
   */
  playErrorBonk(): void {
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.scheduleTone(ctx, {
      type: "triangle",
      startFreq: 260,
      endFreq: 125,
      startOffsetSec: 0,
      durationSec: 0.19,
      gainPeak: 0.65,
    });
    this.scheduleTone(ctx, {
      type: "sine",
      startFreq: 195,
      endFreq: 110,
      startOffsetSec: 0.08,
      durationSec: 0.2,
      gainPeak: 0.45,
    });
  }
}

export const retroSounds = new RetroSoundEngine();
