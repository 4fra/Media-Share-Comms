import {
  ROOM_SUBSCRIBE_MAX_PER_WINDOW,
  ROOM_SUBSCRIBE_RATE_WINDOW_MS,
} from "@media-share/shared";

export const SUBSCRIBE_MAX_CONCURRENT = 6;
export const SUBSCRIBE_MAX_PER_WINDOW = ROOM_SUBSCRIBE_MAX_PER_WINDOW;
export const SUBSCRIBE_RATE_WINDOW_MS = ROOM_SUBSCRIBE_RATE_WINDOW_MS;

export type SubscribeLimitCheck =
  | { allowed: true; recent: number[] }
  | { allowed: false; reason: "active"; recent: number[] }
  | { allowed: false; reason: "rate"; retryAfterSec: number; recent: number[] };

export function pruneSubscribeSendTimes(
  sendTimes: readonly number[],
  nowMs: number,
): number[] {
  return sendTimes
    .filter((ts) => {
      const age = nowMs - ts;
      return age >= 0 && age < SUBSCRIBE_RATE_WINDOW_MS;
    })
    .sort((a, b) => a - b);
}

export function evaluateSubscribeLimit(
  sendTimes: readonly number[],
  activeCount: number,
  nowMs: number,
): SubscribeLimitCheck {
  const recent = pruneSubscribeSendTimes(sendTimes, nowMs);
  if (activeCount >= SUBSCRIBE_MAX_CONCURRENT) {
    return { allowed: false, reason: "active", recent };
  }
  if (recent.length >= SUBSCRIBE_MAX_PER_WINDOW) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterMs = Math.max(
      1,
      oldest + SUBSCRIBE_RATE_WINDOW_MS - nowMs,
    );
    return {
      allowed: false,
      reason: "rate",
      retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      recent,
    };
  }
  return { allowed: true, recent };
}
