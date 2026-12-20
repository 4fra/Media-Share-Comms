import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, isServerUnavailableError } from "../src/services/apiClient";
import {
  JITTER_RATIO,
  RETRY_SCHEDULE_MS,
  ServerWaiter,
  computeNextRetryDelayMs,
} from "../src/services/serverWaiter";
import {
  clearSavedCredentials,
  loadRememberCredentials,
  loadSavedCredentials,
  saveRememberCredentials,
  saveSavedCredentials,
} from "../src/services/storage";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("isServerUnavailableError", () => {
  it("treats NETWORK_ERROR and 502/503/504 as unavailable", () => {
    expect(isServerUnavailableError(new ApiClientError(0, "NETWORK_ERROR", "offline"))).toBe(true);
    expect(isServerUnavailableError(new ApiClientError(502, "HTTP_502", "bad gateway"))).toBe(true);
    expect(isServerUnavailableError(new ApiClientError(503, "HTTP_503", "unavailable"))).toBe(true);
    expect(isServerUnavailableError(new ApiClientError(504, "HTTP_504", "timeout"))).toBe(true);
  });

  it("treats auth/client/rate-limit errors as reachable server responses", () => {
    expect(isServerUnavailableError(new ApiClientError(400, "BAD_REQUEST", "bad"))).toBe(false);
    expect(isServerUnavailableError(new ApiClientError(401, "UNAUTHORIZED", "invalid"))).toBe(false);
    expect(isServerUnavailableError(new ApiClientError(403, "FORBIDDEN", "banned"))).toBe(false);
    expect(isServerUnavailableError(new ApiClientError(429, "RATE_LIMITED", "slow down"))).toBe(false);
    expect(isServerUnavailableError(new Error("generic"))).toBe(false);
  });
});

describe("computeNextRetryDelayMs", () => {
  it("follows backoff schedule with zero jitter when random() === 0.5", () => {
    expect(computeNextRetryDelayMs(0, () => 0.5)).toBe(RETRY_SCHEDULE_MS[0]);
    expect(computeNextRetryDelayMs(1, () => 0.5)).toBe(RETRY_SCHEDULE_MS[1]);
    expect(computeNextRetryDelayMs(2, () => 0.5)).toBe(RETRY_SCHEDULE_MS[2]);
    expect(computeNextRetryDelayMs(3, () => 0.5)).toBe(RETRY_SCHEDULE_MS[3]);
    expect(computeNextRetryDelayMs(4, () => 0.5)).toBe(RETRY_SCHEDULE_MS[4]);
    expect(computeNextRetryDelayMs(5, () => 0.5)).toBe(RETRY_SCHEDULE_MS[5]);
    expect(computeNextRetryDelayMs(6, () => 0.5)).toBe(RETRY_SCHEDULE_MS[6]);
    expect(computeNextRetryDelayMs(99, () => 0.5)).toBe(60_000);
  });

  it("applies symmetric jitter within +/- JITTER_RATIO", () => {
    const base = RETRY_SCHEDULE_MS[0];
    expect(computeNextRetryDelayMs(0, () => 0)).toBe(Math.round(base * (1 - JITTER_RATIO)));
    expect(computeNextRetryDelayMs(0, () => 1)).toBe(Math.round(base * (1 + JITTER_RATIO)));
  });
});

describe("ServerWaiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries with backoff and fires onServerReady when probe succeeds", async () => {
    const probe = vi
      .fn<(url: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onServerReady = vi.fn<() => void>();
    const onStatusChange = vi.fn();

    const waiter = new ServerWaiter({
      serverUrl: "http://localhost:3000",
      probe,
      onServerReady,
      onStatusChange,
      random: () => 0.5,
      now: () => Date.now(),
    });

    waiter.start();
    expect(probe).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(onServerReady).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(onServerReady).toHaveBeenCalledTimes(1);
  });

  it("supports immediate retryNow() and stops cleanly on stop()", async () => {
    const probe = vi.fn<(url: string) => Promise<boolean>>().mockResolvedValue(false);
    const onServerReady = vi.fn<() => void>();
    const onStatusChange = vi.fn();

    const waiter = new ServerWaiter({
      serverUrl: "http://localhost:3000",
      probe,
      onServerReady,
      onStatusChange,
      random: () => 0.5,
    });

    waiter.start();
    waiter.retryNow();
    await Promise.resolve();
    await Promise.resolve();
    expect(probe).toHaveBeenCalledTimes(1);

    waiter.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(onServerReady).not.toHaveBeenCalled();
  });
});

describe("saved credentials storage", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { localStorage: createMemoryStorage() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores credentials isolated per normalized server URL", () => {
    saveSavedCredentials("http://localhost:3000/", {
      username: "alice",
      password: "password123",
    });
    saveSavedCredentials("https://example.com", {
      username: "bob",
      password: "otherpassword",
    });

    expect(loadSavedCredentials("http://localhost:3000")).toEqual({
      username: "alice",
      password: "password123",
    });
    expect(loadSavedCredentials("https://example.com/")).toEqual({
      username: "bob",
      password: "otherpassword",
    });
    expect(loadSavedCredentials("http://other.local:3000")).toBeNull();

    clearSavedCredentials("http://localhost:3000");
    expect(loadSavedCredentials("http://localhost:3000")).toBeNull();
    expect(loadSavedCredentials("https://example.com")).toEqual({
      username: "bob",
      password: "otherpassword",
    });
  });

  it("handles corrupted JSON gracefully and defaults remember flag to true", () => {
    expect(loadRememberCredentials()).toBe(true);
    saveRememberCredentials(false);
    expect(loadRememberCredentials()).toBe(false);

    window.localStorage.setItem("msc:savedCredentials", "{not-json");
    expect(loadSavedCredentials("http://localhost:3000")).toBeNull();
  });
});
