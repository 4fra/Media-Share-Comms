import { describe, expect, it } from "vitest";
import { nativeBridge } from "../src/services/nativeBridge";

describe("context menu & quick-send nativeBridge browser fallbacks", () => {
  it("resolves quick-send session helpers safely outside Tauri runtime", async () => {
    await expect(
      nativeBridge.syncQuickSendSession({
        serverUrl: "http://127.0.0.1:4100",
        token: "test-token",
        roomId: "room-1",
        roomName: "Pokój Testowy",
      }),
    ).resolves.toBeUndefined();

    await expect(nativeBridge.clearQuickSendSession()).resolves.toBeUndefined();
  });

  it("reports unsupported context-menu status safely in browser environment", async () => {
    const status = await nativeBridge.getContextMenuStatus();
    expect(status).toEqual({
      supported: false,
      enabled: false,
      targets: [],
    });

    const toggled = await nativeBridge.setContextMenuEnabled(true);
    expect(toggled).toEqual({
      supported: false,
      enabled: false,
      targets: [],
    });
  });
});
