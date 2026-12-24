import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadAndroidShareAutoSend,
  saveAndroidShareAutoSend,
} from "../src/services/storage";

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
  vi.stubGlobal("window", { localStorage: storage } as Window & typeof globalThis);
  vi.stubGlobal("localStorage", storage);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Android Share Sheet auto-send storage", () => {
  it("defaults to true and persists toggling cleanly", () => {
    installMemoryStorage();
    expect(loadAndroidShareAutoSend()).toBe(true);

    saveAndroidShareAutoSend(false);
    expect(loadAndroidShareAutoSend()).toBe(false);

    saveAndroidShareAutoSend(true);
    expect(loadAndroidShareAutoSend()).toBe(true);
  });
});
