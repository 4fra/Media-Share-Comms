import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadTtsEnabled, saveTtsEnabled } from "../src/services/storage";
import { TtsAnnouncementPlayer } from "../src/services/ttsPlayer";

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
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("TTS settings storage", () => {
  beforeEach(() => {
    const mockStorage = createMemoryStorage();
    vi.stubGlobal("window", { localStorage: mockStorage });
  });

  it("defaults TTS to enabled and persists toggling off and on", () => {
    expect(loadTtsEnabled()).toBe(true);
    saveTtsEnabled(false);
    expect(loadTtsEnabled()).toBe(false);
    saveTtsEnabled(true);
    expect(loadTtsEnabled()).toBe(true);
  });
});

describe("TtsAnnouncementPlayer", () => {
  it("fetches in parallel with SFX and plays immediately once SFX finishes, sequentially in FIFO order", async () => {
    const events: string[] = [];
    const fetcher = vi.fn(async (_url, _token, kind, username) => {
      events.push(`fetch:${kind}:${username}`);
      return new TextEncoder().encode(`${kind}:${username}`).buffer;
    });

    const playback = vi.fn(async (data: ArrayBuffer, volume: number) => {
      const label = new TextDecoder().decode(data);
      events.push(`play-start:${label}:${volume}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      events.push(`play-end:${label}`);
    });

    const player = new TtsAnnouncementPlayer({ fetcher, playback });
    player.setCredentials("http://localhost:3000", "token-123");
    player.setVolume(0.6);

    let resolveSfx!: () => void;
    const sfxPromise = new Promise<void>((resolve) => {
      resolveSfx = resolve;
    });

    player.enqueue("online", "Chaineek", sfxPromise);
    player.enqueue("ptt", "Chaineek");

    // Fetch starts immediately while SFX is still playing
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toContain("fetch:online:Chaineek");
    expect(events.some((e) => e.startsWith("play-start:"))).toBe(false);

    // Finish SFX -> playback begins immediately and runs sequentially
    resolveSfx();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(events).toEqual([
      "fetch:online:Chaineek",
      "fetch:ptt:Chaineek",
      "play-start:online:Chaineek:0.6",
      "play-end:online:Chaineek",
      "play-start:ptt:Chaineek:0.6",
      "play-end:ptt:Chaineek",
    ]);

    // Repeating same announcement uses client-side cache without re-fetching
    player.enqueue("online", "Chaineek");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(playback).toHaveBeenCalledTimes(3);
  });

  it("cancels playback and clears queue when disabled or muted", async () => {
    const fetcher = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer);
    let cancelled = false;
    const playback = vi.fn(
      (_data: ArrayBuffer, _volume: number, registerCancel: (c: () => void) => void) =>
        new Promise<void>((resolve) => {
          registerCancel(() => {
            cancelled = true;
            resolve();
          });
        }),
    );

    const player = new TtsAnnouncementPlayer({ fetcher, playback });
    player.setCredentials("http://localhost:3000", "token-123");
    player.setVolume(0.8);

    player.enqueue("online", "Chaineek");
    player.enqueue("offline", "Chaineek");
    await new Promise((resolve) => setTimeout(resolve, 10));

    player.setEnabled(false);
    expect(cancelled).toBe(true);

    // New announcements while disabled are ignored
    player.enqueue("ptt", "Chaineek");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(playback).toHaveBeenCalledTimes(1);
  });

  it("preloads system_offline and plays it via playShutdownAndWait even after token is cleared", async () => {
    const played: string[] = [];
    const fetcher = vi.fn(async (_url, _token, kind) => {
      return new TextEncoder().encode(kind).buffer;
    });
    const playback = vi.fn(async (data: ArrayBuffer) => {
      played.push(new TextDecoder().decode(data));
      await new Promise((resolve) => setTimeout(resolve, 5));
    });

    const player = new TtsAnnouncementPlayer({ fetcher, playback });
    player.setCredentials("http://localhost:3000", "token-123");
    player.preload("system_offline");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Simulate logout clearing token while shutdown plays from cache
    const shutdownPromise = player.playShutdownAndWait();
    player.setCredentials("http://localhost:3000", null);
    await shutdownPromise;

    expect(played).toEqual(["system_offline"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("evicts least-recently-used TTS buffers once cache byte budget is exceeded", async () => {
    const fetcher = vi.fn(async (_url, _token, _kind, username) => {
      // 2.5 MB per entry -> cache budget (4 MB) fits at most 1 entry at a time.
      const bytes = new Uint8Array(Math.floor(2.5 * 1024 * 1024));
      bytes[0] = (username ?? "").length;
      return bytes.buffer;
    });
    const playback = vi.fn(async () => {});

    const player = new TtsAnnouncementPlayer({ fetcher, playback });
    player.setCredentials("http://localhost:3000", "token-123");
    player.setVolume(0.8);

    player.enqueue("online", "Alice");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Fits within budget -> cache hit
    player.enqueue("online", "Alice");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Pushing a second 2.5 MB buffer evicts Alice
    player.enqueue("online", "Bob");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Re-playing Alice must refetch because she was evicted
    player.enqueue("online", "Alice");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
