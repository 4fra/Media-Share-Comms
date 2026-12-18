import buddyOnlineUrl from "../assets/sounds/buddy-online.wav";
import clickUrl from "../assets/sounds/click.wav";
import errorUrl from "../assets/sounds/error.wav";
import newClipPopUrl from "../assets/sounds/new-clip-pop.wav";
import nudgeUrl from "../assets/sounds/nudge.wav";
import successUrl from "../assets/sounds/success.wav";

export type RetroSoundId =
  | "buddyOnline"
  | "newClipPop"
  | "nudge"
  | "click"
  | "success"
  | "errorBonk";

export const RETRO_SOUND_ASSETS: Readonly<Record<RetroSoundId, string>> = {
  buddyOnline: buddyOnlineUrl,
  newClipPop: newClipPopUrl,
  nudge: nudgeUrl,
  click: clickUrl,
  success: successUrl,
  errorBonk: errorUrl,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Frutiger Aero desktop UI sound engine backed by bundled KDE Oxygen & Ocean
 * PCM WAV assets. Uses Web Audio `AudioBufferSourceNode` + `GainNode` for
 * crisp overlapping playback, with automatic `HTMLAudioElement` fallback.
 */
export class RetroSoundEngine {
  private ctx: AudioContext | null = null;
  private sfxVolume = 0.75;
  private readonly bufferCache = new Map<RetroSoundId, AudioBuffer>();
  private readonly inFlightLoads = new Map<
    RetroSoundId,
    Promise<AudioBuffer | null>
  >();
  private preloadStarted = false;

  setSfxVolume(volume: number): void {
    this.sfxVolume = Number.isFinite(volume) ? clamp01(volume) : 0.75;
  }

  getSfxVolume(): number {
    return this.sfxVolume;
  }

  preload(): void {
    if (this.sfxVolume <= 0.001) {
      return;
    }
    const ctx = this.getContext();
    if (!ctx) {
      return;
    }
    this.startBackgroundPreload(ctx);
  }

  private getContext(ignoreMute = false): AudioContext | null {
    if ((!ignoreMute && this.sfxVolume <= 0.001) || typeof window === "undefined") {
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

  private startBackgroundPreload(ctx: AudioContext): void {
    if (this.preloadStarted) {
      return;
    }
    this.preloadStarted = true;
    const ids = Object.keys(RETRO_SOUND_ASSETS) as RetroSoundId[];
    for (const id of ids) {
      if (!this.bufferCache.has(id)) {
        void this.loadBuffer(ctx, id);
      }
    }
  }

  private loadBuffer(
    ctx: AudioContext,
    id: RetroSoundId,
  ): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(id);
    if (cached) {
      return Promise.resolve(cached);
    }

    const existing = this.inFlightLoads.get(id);
    if (existing) {
      return existing;
    }

    if (typeof fetch !== "function") {
      return Promise.resolve(null);
    }

    const assetUrl = RETRO_SOUND_ASSETS[id];
    const loadPromise = (async (): Promise<AudioBuffer | null> => {
      try {
        const response = await fetch(assetUrl);
        if (!response.ok) {
          return null;
        }
        const arrayBuffer = await response.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer);
        this.bufferCache.set(id, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.inFlightLoads.delete(id);
      }
    })();

    this.inFlightLoads.set(id, loadPromise);
    return loadPromise;
  }

  private playBuffer(
    ctx: AudioContext,
    buffer: AudioBuffer,
    gainScale: number,
    volumeOverride?: number,
  ): void {
    if (volumeOverride === undefined && this.sfxVolume <= 0.001) {
      return;
    }
    try {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      gain.gain.value =
        volumeOverride !== undefined
          ? clamp01(volumeOverride)
          : clamp01(this.sfxVolume * gainScale);
      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(0);
    } catch {
      // Ignore playback errors in restricted/headlessly mocked audio environments.
    }
  }

  private playHtmlAudio(
    id: RetroSoundId,
    gainScale: number,
    volumeOverride?: number,
  ): void {
    if (
      (volumeOverride === undefined && this.sfxVolume <= 0.001) ||
      typeof Audio === "undefined"
    ) {
      return;
    }
    try {
      const audio = new Audio(RETRO_SOUND_ASSETS[id]);
      audio.volume =
        volumeOverride !== undefined
          ? clamp01(volumeOverride)
          : clamp01(this.sfxVolume * gainScale);
      void audio.play().catch(() => {
        // Ignore autoplay restrictions before user gesture.
      });
    } catch {
      // Ignore environments without HTMLAudioElement support.
    }
  }

  private playSound(id: RetroSoundId, gainScale = 1): void {
    if (this.sfxVolume <= 0.001 || typeof window === "undefined") {
      return;
    }

    const ctx = this.getContext();
    if (!ctx) {
      this.playHtmlAudio(id, gainScale);
      return;
    }

    this.startBackgroundPreload(ctx);

    const cached = this.bufferCache.get(id);
    if (cached) {
      this.playBuffer(ctx, cached, gainScale);
      return;
    }

    void this.loadBuffer(ctx, id).then((decoded) => {
      if (decoded) {
        this.playBuffer(ctx, decoded, gainScale);
      } else {
        this.playHtmlAudio(id, gainScale);
      }
    });
  }

  playBuddyOnline(): void {
    this.playSound("buddyOnline", 1);
  }

  playNewClipPop(): void {
    this.playSound("newClipPop", 1);
  }

  playNudge(): void {
    this.playSound("nudge", 1);
  }

  playClick(): void {
    this.playSound("click", 0.7);
  }

  /**
   * Mechanical rotary-knob detent click when snapping into or out of OFF/muted.
   * Audible even when `sfxVolume === 0` using a subtle floor gain (~0.28).
   */
  playDetentClick(): void {
    if (typeof window === "undefined") {
      return;
    }
    const effectiveGain =
      this.sfxVolume <= 0.001
        ? 0.28
        : clamp01(Math.max(0.28, this.sfxVolume * 0.7));

    const ctx = this.getContext(true);
    if (!ctx) {
      this.playHtmlAudio("click", 1, effectiveGain);
      return;
    }

    const cached = this.bufferCache.get("click");
    if (cached) {
      this.playBuffer(ctx, cached, 1, effectiveGain);
      return;
    }

    void this.loadBuffer(ctx, "click").then((decoded) => {
      if (decoded) {
        this.playBuffer(ctx, decoded, 1, effectiveGain);
      } else {
        this.playHtmlAudio("click", 1, effectiveGain);
      }
    });
  }

  playSuccess(): void {
    this.playSound("success", 1);
  }

  playErrorBonk(): void {
    this.playSound("errorBonk", 1);
  }

  /**
   * Short ~110ms walkie-talkie squelch burst + 2-tone roger beep via Web Audio API.
   * Respects `sfxVolume` and degrades to a safe no-op without AudioContext.
   */
  playWalkieTalkieBlip(): void {
    if (this.sfxVolume <= 0.001 || typeof window === "undefined") {
      return;
    }

    const ctx = this.getContext();
    if (!ctx) {
      return;
    }

    try {
      const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      const vol = clamp01(this.sfxVolume);

      // 1. Brief bandpass-filtered white noise squelch tail (~45ms)
      if (
        typeof ctx.createBuffer === "function" &&
        typeof ctx.createBufferSource === "function" &&
        typeof ctx.createGain === "function"
      ) {
        const sampleRate = Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
        const frameCount = Math.max(1, Math.floor(sampleRate * 0.045));
        const noiseBuffer = ctx.createBuffer(1, frameCount, sampleRate);
        const channel = noiseBuffer.getChannelData(0);
        for (let i = 0; i < frameCount; i += 1) {
          channel[i] = (Math.random() * 2 - 1) * (1 - i / frameCount);
        }

        const noiseSource = ctx.createBufferSource();
        noiseSource.buffer = noiseBuffer;

        const noiseGain = ctx.createGain();
        noiseGain.gain.setValueAtTime(clamp01(vol * 0.16), now);
        noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

        if (typeof ctx.createBiquadFilter === "function") {
          const filter = ctx.createBiquadFilter();
          filter.type = "bandpass";
          filter.frequency.value = 1850;
          filter.Q.value = 2.4;
          noiseSource.connect(filter);
          filter.connect(noiseGain);
        } else {
          noiseSource.connect(noiseGain);
        }

        noiseGain.connect(ctx.destination);
        noiseSource.start(now);
      }

      // 2. Crisp 2-tone roger beep (~65ms total, ending ~110ms)
      if (
        typeof ctx.createOscillator === "function" &&
        typeof ctx.createGain === "function"
      ) {
        const tones: Array<{ freq: number; start: number; dur: number; scale: number }> = [
          { freq: 1320, start: now + 0.042, dur: 0.032, scale: 0.12 },
          { freq: 1760, start: now + 0.074, dur: 0.036, scale: 0.14 },
        ];

        for (const tone of tones) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.setValueAtTime(tone.freq, tone.start);

          gain.gain.setValueAtTime(0.001, tone.start);
          gain.gain.linearRampToValueAtTime(clamp01(vol * tone.scale), tone.start + 0.005);
          gain.gain.exponentialRampToValueAtTime(0.001, tone.start + tone.dur);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(tone.start);
          osc.stop(tone.start + tone.dur + 0.002);
        }
      }
    } catch {
      // Safe no-op in mocked or restricted audio environments.
    }
  }
}

export const retroSounds = new RetroSoundEngine();
