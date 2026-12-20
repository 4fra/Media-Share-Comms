/**
 * Extracts normalized amplitude peak bars `[0.08..1]` directly from an audio File
 * (MP3, WAV, OGG, WebM, M4A, FLAC) via Web Audio `decodeAudioData`.
 */
export async function extractWaveformFromAudioFile(
  file: File,
  bins = 32,
): Promise<number[]> {
  if (typeof window === "undefined") {
    return [];
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    return [];
  }

  let audioCtx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    audioCtx = new AudioCtx();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const channelCount = audioBuffer.numberOfChannels;
    if (channelCount === 0 || audioBuffer.length === 0) {
      return [];
    }

    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = channelCount > 1 ? audioBuffer.getChannelData(1) : null;
    const totalSamples = ch0.length;
    const targetBins = Math.max(8, Math.min(48, bins));
    const samplesPerBin = Math.max(1, Math.floor(totalSamples / targetBins));

    const rawPeaks: number[] = [];
    let maxPeak = 0;

    for (let i = 0; i < targetBins; i += 1) {
      const start = i * samplesPerBin;
      const end =
        i === targetBins - 1
          ? totalSamples
          : Math.min(totalSamples, start + samplesPerBin);
      const stride = Math.max(1, Math.floor((end - start) / 256));
      let sumSq = 0;
      let count = 0;
      for (let j = start; j < end; j += stride) {
        const s0 = ch0[j] ?? 0;
        const s1 = ch1 ? (ch1[j] ?? 0) : s0;
        const mono = (s0 + s1) * 0.5;
        sumSq += mono * mono;
        count += 1;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      rawPeaks.push(rms);
      if (rms > maxPeak) {
        maxPeak = rms;
      }
    }

    if (maxPeak <= 0.0001) {
      return Array.from({ length: targetBins }, () => 0.12);
    }

    return rawPeaks.map((val) => {
      const normalized = Math.pow(val / maxPeak, 0.72);
      return Number(Math.max(0.08, Math.min(1, normalized)).toFixed(3));
    });
  } catch {
    return [];
  } finally {
    if (audioCtx) {
      void audioCtx.close().catch(() => undefined);
    }
  }
}

/**
 * Slices and resamples a full-file waveform array to match a trimmed `[startSec, endSec]` range.
 */
export function sliceWaveformForTrim(
  waveform: readonly number[],
  durationSec: number | null,
  startSec: number,
  endSec: number,
  targetBins = 28,
): number[] {
  if (waveform.length === 0) {
    return [];
  }
  if (!durationSec || durationSec <= 0) {
    return waveform.slice(0, targetBins);
  }
  const startFrac = Math.max(0, Math.min(1, startSec / durationSec));
  const endFrac = Math.max(startFrac + 0.01, Math.min(1, endSec / durationSec));
  const startIdx = Math.floor(startFrac * waveform.length);
  const endIdx = Math.max(startIdx + 1, Math.ceil(endFrac * waveform.length));
  const slice = waveform.slice(startIdx, endIdx);
  if (slice.length === 0) {
    return [];
  }

  const out: number[] = [];
  for (let i = 0; i < targetBins; i += 1) {
    const pos = (i / Math.max(1, targetBins - 1)) * (slice.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(slice.length - 1, Math.ceil(pos));
    const t = pos - lo;
    const interpolated = (slice[lo] ?? 0.15) * (1 - t) + (slice[hi] ?? 0.15) * t;
    out.push(Number(Math.max(0.08, Math.min(1, interpolated)).toFixed(3)));
  }
  return out;
}
