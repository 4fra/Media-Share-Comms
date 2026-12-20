import { apiClient } from "./apiClient";

export const RETRY_SCHEDULE_MS = [3_000, 5_000, 8_000, 12_000, 15_000, 30_000, 60_000] as const;
export const JITTER_RATIO = 0.15;
export const HEALTH_PROBE_TIMEOUT_MS = 4_000;

export interface ServerWaiterState {
  attempt: number;
  checking: boolean;
  nextRetryAtMs: number | null;
}

export interface ServerWaiterOptions {
  serverUrl: string;
  onStatusChange: (state: ServerWaiterState) => void;
  onServerReady: () => void | Promise<void>;
  probe?: (serverUrl: string) => Promise<boolean>;
  random?: () => number;
  now?: () => number;
  scheduleInitialDelay?: boolean;
}

/**
 * Computes the next retry delay in ms using the bounded backoff schedule
 * with symmetric random jitter (+/- JITTER_RATIO).
 */
export function computeNextRetryDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const index = Math.max(0, Math.min(RETRY_SCHEDULE_MS.length - 1, attempt));
  const baseDelay = RETRY_SCHEDULE_MS[index] ?? 60_000;
  const clampedRandom = Math.max(0, Math.min(1, random()));
  const jitterFactor = 1 + (clampedRandom * 2 - 1) * JITTER_RATIO;
  return Math.max(500, Math.round(baseDelay * jitterFactor));
}

async function defaultProbe(serverUrl: string): Promise<boolean> {
  try {
    await apiClient.checkHealth(serverUrl, HEALTH_PROBE_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
}

export class ServerWaiter {
  private readonly serverUrl: string;
  private readonly onStatusChange: (state: ServerWaiterState) => void;
  private readonly onServerReady: () => void | Promise<void>;
  private readonly probe: (serverUrl: string) => Promise<boolean>;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly scheduleInitialDelay: boolean;

  private timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private running = false;
  private stopped = false;
  private probing = false;
  private attempt = 0;
  private onlineListener: (() => void) | null = null;

  constructor(options: ServerWaiterOptions) {
    this.serverUrl = options.serverUrl;
    this.onStatusChange = options.onStatusChange;
    this.onServerReady = options.onServerReady;
    this.probe = options.probe ?? defaultProbe;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => Date.now());
    this.scheduleInitialDelay = options.scheduleInitialDelay ?? true;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.stopped = false;
    this.attempt = 0;

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this.onlineListener = () => {
        if (!this.stopped) {
          this.retryNow();
        }
      };
      window.addEventListener("online", this.onlineListener);
    }

    if (this.scheduleInitialDelay) {
      this.scheduleNext();
    } else {
      void this.runProbe();
    }
  }

  retryNow(): void {
    if (this.stopped || this.probing) {
      return;
    }
    this.clearTimer();
    void this.runProbe();
  }

  stop(): void {
    this.stopped = true;
    this.running = false;
    this.clearTimer();
    if (
      this.onlineListener &&
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function"
    ) {
      window.removeEventListener("online", this.onlineListener);
    }
    this.onlineListener = null;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      globalThis.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    if (this.stopped) {
      return;
    }
    this.clearTimer();
    const delayMs = computeNextRetryDelayMs(this.attempt, this.random);
    const nextRetryAtMs = this.now() + delayMs;
    this.onStatusChange({
      attempt: this.attempt,
      checking: false,
      nextRetryAtMs,
    });
    this.timer = globalThis.setTimeout(() => {
      this.timer = null;
      void this.runProbe();
    }, delayMs);
  }

  private async runProbe(): Promise<void> {
    if (this.stopped || this.probing) {
      return;
    }
    this.probing = true;
    this.attempt += 1;
    this.onStatusChange({
      attempt: this.attempt,
      checking: true,
      nextRetryAtMs: null,
    });

    let healthy = false;
    try {
      healthy = await this.probe(this.serverUrl);
    } catch {
      healthy = false;
    } finally {
      this.probing = false;
    }

    if (this.stopped) {
      return;
    }

    if (healthy) {
      this.stop();
      await this.onServerReady();
      return;
    }

    this.scheduleNext();
  }
}
