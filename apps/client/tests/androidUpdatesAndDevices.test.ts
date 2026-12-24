import { afterEach, describe, expect, it, vi } from "vitest";
import { sortDeviceKinds } from "../src/components/hardware/DevicePresenceIcons";
import { nativeBridge } from "../src/services/nativeBridge";

function installAndroidWindowMock(checkPlayUpdate: () => Promise<unknown>) {
  const startPlayUpdate = vi.fn().mockResolvedValue({ started: false, reason: "not_published" });
  const win = {
    location: { search: "" },
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        RadioBridge: {
          checkPlayUpdate,
          startPlayUpdate,
        },
      },
    },
    localStorage: {
      length: 0,
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {},
    },
    matchMedia: () => ({ matches: false }),
  } as unknown as Window & typeof globalThis;

  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", win.localStorage);
  return { startPlayUpdate };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Android Play Store update scaffold", () => {
  it("delegates checkForUpdates to RadioBridge.checkPlayUpdate when not published", async () => {
    const checkPlayUpdate = vi.fn().mockResolvedValue({
      channel: "play_store",
      status: "not_published",
      updateAvailable: false,
    });
    installAndroidWindowMock(checkPlayUpdate);

    const result = await nativeBridge.checkForUpdates();
    expect(checkPlayUpdate).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      available: false,
      channel: "play_store",
      message: "Aktualizacje będą dostępne przez Google Play po publikacji.",
    });
  });

  it("reports available Play Store update and routes install to startPlayUpdate", async () => {
    const checkPlayUpdate = vi.fn().mockResolvedValue({
      channel: "play_store",
      status: "available",
      updateAvailable: true,
      availableVersionCode: 42,
    });
    const { startPlayUpdate } = installAndroidWindowMock(checkPlayUpdate);

    const result = await nativeBridge.checkForUpdates();
    expect(result).toEqual({
      available: true,
      version: "42",
      channel: "play_store",
    });

    await nativeBridge.installAvailableUpdate();
    expect(startPlayUpdate).toHaveBeenCalledWith({ immediate: true });
  });
});

describe("sortDeviceKinds", () => {
  it("deduplicates and sorts device kinds deterministically", () => {
    expect(sortDeviceKinds(["mobile", "desktop", "mobile"])).toEqual([
      "desktop",
      "mobile",
    ]);
    expect(sortDeviceKinds(["web", "mobile", "desktop"])).toEqual([
      "desktop",
      "mobile",
      "web",
    ]);
    expect(sortDeviceKinds([])).toEqual([]);
    expect(sortDeviceKinds(undefined)).toEqual([]);
  });
});
