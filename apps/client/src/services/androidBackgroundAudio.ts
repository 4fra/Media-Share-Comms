import { resolveAuthenticatedMediaUrl } from "../utils/mediaLimits";

export function playBackgroundVoiceNote(params: {
  serverBaseUrl: string;
  mediaUrl: string;
  token: string;
  volume: number;
  muted: boolean;
}): void {
  if (params.muted || typeof document === "undefined") {
    return;
  }
  const url = resolveAuthenticatedMediaUrl(
    params.serverBaseUrl,
    params.mediaUrl,
    params.token,
  );
  if (!url) {
    return;
  }
  const audioEl = document.createElement("audio");
  audioEl.src = url;
  audioEl.volume = Math.max(0, Math.min(1, params.volume));
  audioEl.autoplay = true;
  audioEl.style.display = "none";

  const cleanup = () => {
    audioEl.onended = null;
    audioEl.onerror = null;
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.remove();
  };

  audioEl.onended = cleanup;
  audioEl.onerror = cleanup;
  document.body.appendChild(audioEl);
  void audioEl.play().catch(cleanup);
}
