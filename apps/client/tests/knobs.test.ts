import { beforeEach, describe, expect, it } from "vitest";
import {
  formatLcdBrightnessPercent,
  formatMicGainPercent,
  lcdLevelToBrightness,
  micGainToLinear,
  toneToHighpassHz,
  toneToLowpassHz,
  toneToPresenceGainDb,
} from "../src/utils/knobs";
import {
  loadAudioTone,
  loadLcdLevel,
  loadMicGain,
  loadTtsVolume,
  saveAudioTone,
  saveLcdLevel,
  saveMicGain,
  saveTtsVolume,
} from "../src/services/storage";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(key) { return store.get(key) ?? null; },
    key(index) { return [...store.keys()][index] ?? null; },
    removeItem(key) { store.delete(key); },
    setItem(key, value) { store.set(key, value); },
  };
}

describe("MIC / TONE / LCD / TTS knob mappings", () => {
  it("maps MIC knob 0..1 to 0..200% gain with 0.5 = 1.0x", () => {
    expect(micGainToLinear(0)).toBe(0);
    expect(micGainToLinear(0.5)).toBe(1);
    expect(micGainToLinear(1)).toBe(2);
    expect(formatMicGainPercent(0.5)).toBe(100);
    expect(formatMicGainPercent(1)).toBe(200);
    expect(micGainToLinear(Number.NaN)).toBe(1);
  });

  it("maps TONE knob to comms filter range with 0.5 = current radio preset", () => {
    expect(toneToLowpassHz(0)).toBe(11560);
    expect(toneToLowpassHz(0.5)).toBe(3400);
    expect(toneToLowpassHz(1)).toBe(1000);
    expect(toneToHighpassHz(0.5)).toBe(340);
    expect(toneToPresenceGainDb(0.5)).toBeCloseTo(2.5, 5);
  });

  it("maps LCD knob 0..1 to 25..100% brightness", () => {
    expect(lcdLevelToBrightness(0)).toBe(0.25);
    expect(lcdLevelToBrightness(0.5)).toBeCloseTo(0.625, 5);
    expect(lcdLevelToBrightness(1)).toBe(1);
    expect(formatLcdBrightnessPercent(1)).toBe(100);
    expect(formatLcdBrightnessPercent(0)).toBe(25);
  });
});

describe("knob storage persistence", () => {
  beforeEach(() => {
    const localStorage = createMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  it("uses defaults and persists mic/tone/lcd/tts values", () => {
    expect(loadMicGain()).toBe(0.5);
    expect(loadAudioTone()).toBe(0.5);
    expect(loadLcdLevel()).toBe(1);
    expect(loadTtsVolume()).toBe(0.75);
    saveMicGain(0.8);
    saveAudioTone(0.2);
    saveLcdLevel(0.4);
    saveTtsVolume(0.6);
    expect(loadMicGain()).toBe(0.8);
    expect(loadAudioTone()).toBe(0.2);
    expect(loadLcdLevel()).toBe(0.4);
    expect(loadTtsVolume()).toBe(0.6);
  });
});
