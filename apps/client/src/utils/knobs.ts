export const MIC_GAIN_DEFAULT = 0.5;
export const AUDIO_TONE_DEFAULT = 0.5;
export const LCD_LEVEL_DEFAULT = 1.0;
export const TTS_VOLUME_DEFAULT = 0.75;

export const LCD_MIN_BRIGHTNESS = 0.25;

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

/** MIC knob 0..1 maps linearly to 0x..2x input gain (0.5 = 1.0x). */
export function micGainToLinear(knobValue: number): number {
  return clampUnit(knobValue, MIC_GAIN_DEFAULT) * 2;
}

export function formatMicGainPercent(knobValue: number): number {
  return Math.round(micGainToLinear(knobValue) * 100);
}

/** TONE knob 0..1 maps to radio low-pass cutoff and high-pass/presence strength. */
export function toneToLowpassHz(knobValue: number): number {
  const tone = clampUnit(knobValue, AUDIO_TONE_DEFAULT);
  return Math.round(11560 * Math.pow(1000 / 11560, tone));
}

export function toneToHighpassHz(knobValue: number): number {
  const tone = clampUnit(knobValue, AUDIO_TONE_DEFAULT);
  return Math.round(120 + tone * 440);
}

export function toneToPresenceGainDb(knobValue: number): number {
  const tone = clampUnit(knobValue, AUDIO_TONE_DEFAULT);
  return tone * 5;
}

/** LCD knob 0..1 maps to 25%..100% backlight brightness. */
export function lcdLevelToBrightness(knobValue: number): number {
  const level = clampUnit(knobValue, LCD_LEVEL_DEFAULT);
  return LCD_MIN_BRIGHTNESS + level * (1 - LCD_MIN_BRIGHTNESS);
}

export function formatLcdBrightnessPercent(knobValue: number): number {
  return Math.round(lcdLevelToBrightness(knobValue) * 100);
}

export function clampTtsVolume(value: number): number {
  return clampUnit(value, TTS_VOLUME_DEFAULT);
}
