/**
 * Pure clock-synchronization and playback drift-correction math used by both
 * the WebSocket sync loop and the synchronized overlay player.
 */

export const DRIFT_SOFT_THRESHOLD_MS = 250;
export const DRIFT_HARD_SEEK_THRESHOLD_MS = 800;
export const DRIFT_CATCHUP_RATE = 1.08;
export const DRIFT_SLOWDOWN_RATE = 0.92;
export const DEFAULT_CLOCK_SAMPLE_WINDOW = 8;

export interface ClockSyncSample {
  offsetMs: number;
  rttMs: number;
}

export interface RollingClockOffsetResult {
  samples: number[];
  offsetMs: number;
}

export type DriftCorrectionAction =
  | {
      action: "none";
      driftMs: number;
      playbackRate: 1;
    }
  | {
      action: "rate";
      driftMs: number;
      playbackRate: number;
    }
  | {
      action: "seek";
      driftMs: number;
      targetSec: number;
      playbackRate: 1;
    };

/**
 * Computes the single-sample clock offset between server and client using
 * NTP-style round-trip estimation:
 *   offsetMs = serverTimeMs - (clientSentMs + rttMs / 2)
 *
 * Adding `offsetMs` to a local `Date.now()` yields the estimated server time.
 */
export function computeClockOffsetMs(
  clientSentMs: number,
  serverTimeMs: number,
  clientReceivedMs: number,
): ClockSyncSample {
  const rttMs = Math.max(0, clientReceivedMs - clientSentMs);
  const estimatedClientAtServerMs = clientSentMs + rttMs / 2;
  const offsetMs = Math.round(serverTimeMs - estimatedClientAtServerMs);
  return { offsetMs, rttMs };
}

/**
 * Appends a new clock offset sample to a bounded sliding window and returns
 * the median offset (resistant to transient network jitter spikes).
 */
export function updateRollingClockOffset(
  previousSamples: readonly number[],
  newSampleMs: number,
  maxSamples: number = DEFAULT_CLOCK_SAMPLE_WINDOW,
): RollingClockOffsetResult {
  const safeMax = Math.max(1, Math.floor(maxSamples));
  const nextSamples = [...previousSamples, newSampleMs].slice(-safeMax);
  const sorted = [...nextSamples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  let offsetMs = newSampleMs;
  if (sorted.length > 0) {
    if (sorted.length % 2 === 1) {
      offsetMs = sorted[mid] ?? newSampleMs;
    } else {
      const lower = sorted[mid - 1] ?? newSampleMs;
      const upper = sorted[mid] ?? newSampleMs;
      offsetMs = Math.round((lower + upper) / 2);
    }
  }

  return { samples: nextSamples, offsetMs };
}

/**
 * Calculates the target media playback position in milliseconds relative to
 * the clip start (`startAtMs` in server epoch ms).
 * - Negative value: playback has not started yet; wait `-result` ms.
 * - Non-negative value: clip should currently be at `result` ms.
 */
export function computeTargetPositionMs(
  startAtMs: number,
  clockOffsetMs: number,
  nowClientMs: number = Date.now(),
): number {
  const estimatedServerNowMs = nowClientMs + clockOffsetMs;
  return estimatedServerNowMs - startAtMs;
}

/**
 * Determines whether the media element needs drift correction:
 * - |drift| <= 250ms: keep normal 1.0x speed.
 * - 250ms < |drift| <= 800ms: gently adjust `playbackRate` (1.08x or 0.92x).
 * - |drift| > 800ms: hard seek to target position and reset rate to 1.0x.
 */
export function computeDriftCorrection(
  currentMediaTimeMs: number,
  targetMediaTimeMs: number,
): DriftCorrectionAction {
  const safeTargetMs = Math.max(0, targetMediaTimeMs);
  const driftMs = Math.round(safeTargetMs - currentMediaTimeMs);
  const absDrift = Math.abs(driftMs);

  if (absDrift <= DRIFT_SOFT_THRESHOLD_MS) {
    return {
      action: "none",
      driftMs,
      playbackRate: 1,
    };
  }

  if (absDrift <= DRIFT_HARD_SEEK_THRESHOLD_MS) {
    return {
      action: "rate",
      driftMs,
      playbackRate: driftMs > 0 ? DRIFT_CATCHUP_RATE : DRIFT_SLOWDOWN_RATE,
    };
  }

  return {
    action: "seek",
    driftMs,
    targetSec: Number((safeTargetMs / 1000).toFixed(3)),
    playbackRate: 1,
  };
}
