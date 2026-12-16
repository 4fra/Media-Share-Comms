import {
  ALLOWED_MEDIA_PROVIDERS,
  DEFAULT_ROOM_NAME,
  MAX_FILE_SIZE_MB,
  MAX_IMAGE_DISPLAY_SEC,
  MAX_QUEUE_PER_USER,
  MAX_VIDEO_DURATION_SEC,
  MIN_IMAGE_DISPLAY_SEC,
  type ClientWsMessage,
  type PresenceStatus,
} from "@media-share/shared";
import { nativeBridge } from "./services/nativeBridge";

function detectWindowMode(): "main" | "overlay" {
  const params = new URLSearchParams(window.location.search);
  return params.get("window") === "overlay" ? "overlay" : "main";
}

export function App() {
  const mode = detectWindowMode();
  const samplePing: ClientWsMessage = {
    type: "sync:ping",
    clientTimeMs: Date.now(),
  };
  const initialStatus: PresenceStatus = "online";

  if (mode === "overlay") {
    return (
      <main data-window="overlay">
        <p>Media Share Comms — Overlay Skeleton (non-closable)</p>
      </main>
    );
  }

  return (
    <main data-window="main">
      <h1>Media Share Comms — Stage 1 Skeleton</h1>
      <ul>
        <li>Default room: {DEFAULT_ROOM_NAME}</li>
        <li>Max file upload: {MAX_FILE_SIZE_MB} MB</li>
        <li>Max video duration: {MAX_VIDEO_DURATION_SEC}s</li>
        <li>
          Image/GIF display range: {MIN_IMAGE_DISPLAY_SEC}–{MAX_IMAGE_DISPLAY_SEC}s
        </li>
        <li>Max queue per user: {MAX_QUEUE_PER_USER}</li>
        <li>Allowed providers: {ALLOWED_MEDIA_PROVIDERS.join(", ")}</li>
        <li>Runtime: {nativeBridge.isTauriRuntime() ? "Tauri" : "Browser"}</li>
        <li>
          Contract check: status={initialStatus}, pingType={samplePing.type}
        </li>
      </ul>
    </main>
  );
}
