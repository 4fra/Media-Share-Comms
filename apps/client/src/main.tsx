import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyDocumentTheme, loadTheme } from "./services/storage";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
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

async function bootstrap() {
  applyDocumentTheme(loadTheme());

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

  void setupMainWindowVisibilityClass();

  const [, { App }] = await Promise.all([
    import("./styles/aero.css"),
    import("./App"),
  ]);
  createRoot(rootEl!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
