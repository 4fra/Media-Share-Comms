import { beforeEach, describe, expect, it } from "vitest";
import { nativeBridge } from "../src/services/nativeBridge";
import {
  loadLiveBroadcastMode,
  saveLiveBroadcastMode,
} from "../src/services/storage";
import { base64ToUint8Array } from "../src/utils/liveStreamPlayer";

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

describe("live broadcast mode settings & browser fallbacks", () => {
  beforeEach(() => {
    const localStorage = createMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  it("defaults liveBroadcastMode to false and persists changes", () => {
    expect(loadLiveBroadcastMode()).toBe(false);

    saveLiveBroadcastMode(true);
    expect(loadLiveBroadcastMode()).toBe(true);

    saveLiveBroadcastMode(false);
    expect(loadLiveBroadcastMode()).toBe(false);
  });

  it("decodes base64 chunks into Uint8Array", () => {
    const bytes = base64ToUint8Array(btoa("hello"));
    expect(Array.from(bytes)).toEqual([104, 101, 108, 108, 111]);
  });

  it("handles live voice overlay bridge methods safely outside Tauri", async () => {
    await expect(
      nativeBridge.pushChatOverlayLiveVoice({
        action: "start",
        streamId: "stream-1",
        senderUsername: "Alice",
        startedAtMs: 1000,
        micLevel: 0.4,
      }),
    ).resolves.toBeUndefined();

    await expect(nativeBridge.getChatOverlayLiveVoices()).resolves.toEqual([]);
  });
});
