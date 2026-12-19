import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyDocumentTheme, loadTheme } from "./services/storage";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

const winMode = new URLSearchParams(window.location.search).get("window");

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
