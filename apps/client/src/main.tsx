import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  applyDocumentTheme,
  clampAndroidHudScale,
  loadAndroidHudScale,
  loadTheme,
} from "./services/storage";
import { isAndroidMobile, isAndroidOverlayWebview, isAndroidRuntime } from "./services/platform";
import "./styles/linux-performance.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

// WebKitGTK on Linux rasterizes CSS filters, backdrop blurs, blend modes and
// continuous keyframe animations on the CPU, which turns typing and live video
// into slow-motion. Tag the document before any stylesheet is evaluated so the
// Linux performance overrides never flash the expensive effects.
{
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isLinuxDesktop =
    /Linux/i.test(ua) && !/Android/i.test(ua) && !/CrOS/i.test(ua);
  if (isLinuxDesktop) {
    document.documentElement.classList.add("msc-linux");
  }
  if (isAndroidRuntime()) {
    document.documentElement.classList.add("msc-android");
  }
}

const winMode = new URLSearchParams(window.location.search).get("window");

async function setupMainWindowVisibilityClass() {
  const applyHidden = (hidden: boolean) => {
    document.documentElement.classList.toggle("msc-window-hidden", hidden);
  };

  let tauriHidden = false;
  const sync = () => {
    applyHidden(tauriHidden || document.hidden);
  };

  document.addEventListener("visibilitychange", sync);
  sync();

  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<{ hidden: boolean }>("window:visibility", (event) => {
        tauriHidden = Boolean(event.payload?.hidden);
        sync();
      });
    } catch {
      // Fall back to document.visibilitychange only.
    }
  }
}

async function setupAndroidHudScale(mode: string | null) {
  if (!isAndroidRuntime()) {
    return;
  }
  const applyScale = (rawScale: number) => {
    const scale = clampAndroidHudScale(rawScale);
    document.documentElement.style.setProperty("--android-hud-scale", String(scale));
    if (
      mode === "chat-overlay" ||
      mode === "toast-overlay" ||
      mode === "subscribe-overlay"
    ) {
      document.documentElement.style.zoom = String(scale);
    } else if (mode === "overlay") {
      // Native WindowManager resizes the media window itself; keep chrome sharp.
      document.documentElement.style.zoom = "";
    }
  };

  if (isAndroidOverlayWebview() && mode !== null) {
    applyScale(loadAndroidHudScale());
    const { nativeBridge } = await import("./services/nativeBridge");
    nativeBridge.onAndroidHudScaleChange(applyScale);
    return;
  }

  if (isAndroidMobile() && mode === null) {
    // Ensure the main walkie-talkie window is never zoomed by desktop uiScale.
    document.documentElement.style.zoom = "";
  }
}

async function bootstrap() {
  applyDocumentTheme(loadTheme());
  void setupAndroidHudScale(winMode);

  if (winMode === "overlay") {
    document.body.classList.add("overlay-mode");
    const { OverlayWindow } = await import("./components/OverlayWindow");
    createRoot(rootEl!).render(
      <StrictMode>
        <OverlayWindow />
      </StrictMode>,
    );
    return;
  }

  if (winMode === "chat-overlay") {
    document.body.classList.add("chat-overlay-mode");
    const { ChatOverlayWindow } = await import("./components/ChatOverlayWindow");
    createRoot(rootEl!).render(
      <StrictMode>
        <ChatOverlayWindow />
      </StrictMode>,
    );
    return;
  }

  if (winMode === "toast-overlay") {
    document.body.classList.add("toast-overlay-mode");
    await Promise.all([
      import("./styles/hardware-tokens.css"),
      import("./styles/hardware-surfaces.css"),
    ]);
    const { PresenceToastOverlayWindow } = await import(
      "./components/PresenceToastStack"
      );
    createRoot(rootEl!).render(
      <StrictMode>
        <PresenceToastOverlayWindow />
      </StrictMode>,
    );
    return;
  }

  if (winMode === "subscribe-overlay") {
    document.body.classList.add("subscribe-overlay-mode");
    const { SubscribeEffectWindow } = await import(
      "./components/SubscribeEffectOverlay"
    );
    createRoot(rootEl!).render(
      <StrictMode>
        <SubscribeEffectWindow />
      </StrictMode>,
    );
    return;
  }

  void setupMainWindowVisibilityClass();

  const [, , , , , { App }] = await Promise.all([
    import("./styles/aero.css"),
    import("./styles/mobile-transceiver.css"),
    import("./styles/hardware-toggles.css"),
    import("./styles/uplink-deck.css"),
    import("./styles/mobile-hardware-controls.css"),
    import("./App"),
  ]);
  createRoot(rootEl!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
