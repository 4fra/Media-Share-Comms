export const DEFAULT_FLAP_WINDOW_MS = 120_000;
export const DEFAULT_FLAP_MAX_TRANSITIONS = 3;
export const DEFAULT_FLAP_QUIET_PERIOD_MS = 10 * 60_000;

export interface PresenceFlapGuardOptions {
  /** Rolling window for counting online/offline transitions (default 120s). */
  windowMs?: number;
  /** Maximum allowed transitions in window with sound; exceeding this mutes sound (default 3 -> 4th mutes). */
  maxTransitionsInWindow?: number;
  /** Sliding quiet period during which sound remains muted (default 10m). */
  quietPeriodMs?: number;
  now?: () => number;
}

interface UserFlapState {
  timestamps: number[];
  mutedUntilMs: number | null;
  lastSeenMs: number;
}

/**
 * Tracks per-user online/offline presence transitions and mutes presence audio
 * (SFX + TTS) when a user flaps repeatedly (e.g. dev recompiles or spam),
 * while allowing visual presence toasts and member status updates to continue.
 */
export class PresenceFlapGuard {
  private readonly windowMs: number;
  private readonly maxTransitionsInWindow: number;
  private readonly quietPeriodMs: number;
  private readonly now: () => number;
  private readonly states = new Map<string, UserFlapState>();

  constructor(options?: PresenceFlapGuardOptions) {
    this.windowMs = options?.windowMs ?? DEFAULT_FLAP_WINDOW_MS;
    this.maxTransitionsInWindow =
      options?.maxTransitionsInWindow ?? DEFAULT_FLAP_MAX_TRANSITIONS;
    this.quietPeriodMs = options?.quietPeriodMs ?? DEFAULT_FLAP_QUIET_PERIOD_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  /**
   * Records a user's online/offline transition and returns `true` if presence
   * audio (SFX + TTS) should be muted for this event.
   */
  shouldMuteSound(userId: string): boolean {
    const nowMs = this.now();
    this.pruneStale(nowMs);

    let state = this.states.get(userId);
    if (!state) {
      state = { timestamps: [], mutedUntilMs: null, lastSeenMs: nowMs };
      this.states.set(userId, state);
    }
    state.lastSeenMs = nowMs;

    if (state.mutedUntilMs !== null) {
      if (nowMs < state.mutedUntilMs) {
        // Still flapping during mute: extend sliding quiet period.
        state.mutedUntilMs = nowMs + this.quietPeriodMs;
        return true;
      }
      // Quiet period elapsed without transitions: unmute and reset history.
      state.mutedUntilMs = null;
      state.timestamps = [];
    }

    const cutoffMs = nowMs - this.windowMs;
    state.timestamps = state.timestamps.filter((ts) => ts > cutoffMs);
    state.timestamps.push(nowMs);

    if (state.timestamps.length > this.maxTransitionsInWindow) {
      state.mutedUntilMs = nowMs + this.quietPeriodMs;
      return true;
    }

    return false;
  }

  clear(): void {
    this.states.clear();
  }

  private pruneStale(nowMs: number): void {
    if (this.states.size < 64) {
      return;
    }
    const maxIdleMs = Math.max(this.windowMs, this.quietPeriodMs);
    for (const [userId, state] of this.states.entries()) {
      const muteExpired =
        state.mutedUntilMs === null || nowMs >= state.mutedUntilMs;
      if (muteExpired && nowMs - state.lastSeenMs > maxIdleMs) {
        this.states.delete(userId);
      }
    }
  }
}
