import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MOBILE_SERVER_URL,
  DEFAULT_SERVER_URL,
  loadServerUrl,
  saveServerUrl,
} from "../src/services/storage";

function installWindowMock(capacitor?: Window["Capacitor"]) {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
  const win = {
    location: { search: "" },
    Capacitor: capacitor,
    localStorage: storage,
    matchMedia: () => ({ matches: false }),
  } as unknown as Window & typeof globalThis;

  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", storage);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadServerUrl Android production default", () => {
  it("defaults to production URL on Android, upgrades localhost fallback, and preserves custom URLs", () => {
    installWindowMock();
    expect(loadServerUrl()).toBe(DEFAULT_SERVER_URL);

    installWindowMock({
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {},
    });
    expect(loadServerUrl()).toBe(DEFAULT_MOBILE_SERVER_URL);

    saveServerUrl(DEFAULT_SERVER_URL);
    expect(loadServerUrl()).toBe(DEFAULT_MOBILE_SERVER_URL);

    saveServerUrl("https://custom.example.com");
    expect(loadServerUrl()).toBe("https://custom.example.com");
  });
});
