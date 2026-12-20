import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { ChatMessage } from "@media-share/shared";
import { nativeBridge } from "../services/nativeBridge";
import type { LiveVoiceOverlayEvent } from "../services/nativeBridge";
import {
  loadAudioSettings,
  loadAuthToken,
  loadServerUrl,
} from "../services/storage";
import { resolveAuthenticatedMediaUrl } from "../utils/mediaLimits";
import "../styles/hud-overlays.css";

const OVERLAY_MESSAGE_TTL_MS = 7000;
const VOICE_OVERLAY_MIN_TTL_MS = 4500;
const VOICE_OVERLAY_EXIT_BUFFER_MS = 2000;
const VOX_BAR_COUNT = 24;
export const MAX_CHAT_OVERLAY_ITEMS = 24;

function isVoiceFileSource(audio: NonNullable<ChatMessage["audio"]>): boolean {
  if (audio.source === "file") {
    return true;
  }
  if (audio.source === "voice") {
    return false;
  }
  const t = audio.title?.trim().toLowerCase() ?? "";
  return t.length > 0 && t !== "głosówka";
}

/**
 * Computes how long a Walkie-Talkie overlay packet remains visible.
 * Voice messages stay visible for their full audio duration plus exit buffer.
 */
export function computeChatOverlayTtlMs(message: ChatMessage): number {
  if (message.audio) {
    return Math.max(
      VOICE_OVERLAY_MIN_TTL_MS,
      message.audio.durationMs + VOICE_OVERLAY_EXIT_BUFFER_MS,
    );
  }
  return OVERLAY_MESSAGE_TTL_MS;
}

function formatVoiceSec(msOrSec: number, isMs = false): string {
  const totalSec = Math.max(0, Math.round(isMs ? msOrSec / 1000 : msOrSec));
  const min = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function resolveVoiceMediaUrl(rawMediaUrl: string): string {
  if (/^https?:\/\//i.test(rawMediaUrl.trim())) {
    return rawMediaUrl.trim();
  }
  return resolveAuthenticatedMediaUrl(
    loadServerUrl(),
    rawMediaUrl,
    loadAuthToken() ?? "",
  );
}

function buildBaselineBars(waveform?: readonly number[]): number[] {
  if (waveform && waveform.length > 0) {
    const out: number[] = [];
    for (let i = 0; i < VOX_BAR_COUNT; i += 1) {
      const idx = Math.min(
        waveform.length - 1,
        Math.floor((i / VOX_BAR_COUNT) * waveform.length),
      );
      out.push(Math.max(0.14, Math.min(1, waveform[idx] ?? 0.3)));
    }
    return out;
  }
  return Array.from({ length: VOX_BAR_COUNT }, (_, i) =>
    Number((0.22 + 0.55 * Math.abs(Math.sin((i + 1) * 0.62))).toFixed(3)),
  );
}

/**
 * Adds a Walkie-Talkie message to the screen overlay stack, deduplicating by `id`
 * and capping the stack to the newest `maxItems` entries.
 */
export function pushWalkieTalkieOverlayItem(
  items: readonly ChatMessage[],
  message: ChatMessage,
  maxItems = MAX_CHAT_OVERLAY_ITEMS,
): ChatMessage[] {
  if (maxItems <= 0) {
    return [];
  }
  if (items.some((item) => item.id === message.id)) {
    return items.slice(-maxItems);
  }
  return [...items, message].slice(-maxItems);
}

function formatBurstTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return parsed.toLocaleTimeString("pl-PL", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const TYPEWRITER_START_DELAY_MS = 220;
const TYPEWRITER_CHAR_MS = 22;
const TYPEWRITER_MAX_TOTAL_MS = 1300;
const TYPEWRITER_CURSOR_LINGER_MS = 500;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function TypewriterPacketText({ text }: { text: string }) {
  const chars = Array.from(text);
  const reduced = prefersReducedMotion();
  const [visibleCount, setVisibleCount] = useState<number>(() =>
    reduced ? chars.length : 0,
  );
  const [showCursor, setShowCursor] = useState<boolean>(
    () => !reduced && chars.length > 0,
  );

  useEffect(() => {
    const glyphs = Array.from(text);
    if (prefersReducedMotion() || glyphs.length === 0) {
      setVisibleCount(glyphs.length);
      setShowCursor(false);
      return;
    }

    setVisibleCount(0);
    setShowCursor(true);

    let intervalId: number | null = null;
    let cursorTimerId: number | null = null;

    const totalMs = Math.min(
      TYPEWRITER_MAX_TOTAL_MS,
      glyphs.length * TYPEWRITER_CHAR_MS,
    );

    const startTimerId = window.setTimeout(() => {
      const startedAt = performance.now();
      setVisibleCount(1);
      if (glyphs.length <= 1) {
        cursorTimerId = window.setTimeout(() => {
          setShowCursor(false);
        }, TYPEWRITER_CURSOR_LINGER_MS);
        return;
      }

      intervalId = window.setInterval(() => {
        const elapsed = performance.now() - startedAt;
        const nextCount = Math.min(
          glyphs.length,
          Math.max(1, Math.floor((elapsed / totalMs) * glyphs.length)),
        );
        setVisibleCount(nextCount);

        if (nextCount >= glyphs.length) {
          if (intervalId !== null) {
            window.clearInterval(intervalId);
            intervalId = null;
          }
          cursorTimerId = window.setTimeout(() => {
            setShowCursor(false);
          }, TYPEWRITER_CURSOR_LINGER_MS);
        }
      }, TYPEWRITER_CHAR_MS);
    }, TYPEWRITER_START_DELAY_MS);

    return () => {
      window.clearTimeout(startTimerId);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      if (cursorTimerId !== null) {
        window.clearTimeout(cursorTimerId);
      }
    };
  }, [text]);

  return (
    <span className="hud-chat-text">
      <span className="hud-chat-text-spacer" aria-hidden="true">
        {text}
      </span>
      <span className="hud-chat-text-live">
        {chars.slice(0, visibleCount).join("")}
        {showCursor && (
          <span className="hud-type-cursor" aria-hidden="true">
            _
          </span>
        )}
      </span>
    </span>
  );
}

interface TacticalVoicePacketBodyProps {
  message: ChatMessage;
  shouldPlay: boolean;
  onPlaybackEnded: (messageId: string) => void;
}

function TacticalVoicePacketBody({
  message,
  shouldPlay,
  onPlaybackEnded,
}: TacticalVoicePacketBodyProps) {
  const audio = message.audio!;
  const isFileSource = isVoiceFileSource(audio);
  const waveformBars = useRef<number[]>(buildBaselineBars(audio.waveform));
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(audio.durationMs / 1000);
  const [playState, setPlayState] = useState<"queued" | "playing" | "ended">(
    shouldPlay ? "playing" : "queued",
  );
  const [pulsePhase, setPulsePhase] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const endedReportedRef = useRef(false);

  const resolvedUrl = resolveVoiceMediaUrl(audio.mediaUrl);

  const reportEnded = useCallback(() => {
    if (endedReportedRef.current) {
      return;
    }
    endedReportedRef.current = true;
    setPlayState("ended");
    onPlaybackEnded(message.id);
  }, [message.id, onPlaybackEnded]);

  // Apply user's saved volume & mute settings
  useEffect(() => {
    const syncVolume = () => {
      const el = audioRef.current;
      if (!el) {
        return;
      }
      const settings = loadAudioSettings();
      el.muted = settings.muted;
      el.volume = Math.max(0, Math.min(1, settings.volume));
    };
    syncVolume();
    window.addEventListener("storage", syncVolume);
    return () => {
      window.removeEventListener("storage", syncVolume);
    };
  }, []);

  // Start playback when it is this packet's turn in the sequential queue.
  // Deliberately NO crossOrigin / AudioContext MediaElementSource so WebView2
  // plays audio directly with full volume even without user gesture or CORS headers.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !shouldPlay || endedReportedRef.current) {
      return;
    }

    const attemptPlay = () => {
      if (endedReportedRef.current || !audioRef.current) {
        return;
      }
      const settings = loadAudioSettings();
      audioRef.current.muted = settings.muted;
      audioRef.current.volume = Math.max(0, Math.min(1, settings.volume));
      setPlayState("playing");
      void audioRef.current.play().catch(() => {
        // Retry once audio is ready if initial play raced with loading
      });
    };

    const handleCanPlay = () => {
      if (audioRef.current && audioRef.current.paused && !endedReportedRef.current) {
        attemptPlay();
      }
    };

    el.addEventListener("canplay", handleCanPlay);
    attemptPlay();

    return () => {
      el.removeEventListener("canplay", handleCanPlay);
    };
  }, [shouldPlay]);

  // Subtle living shimmer on the actual recorded waveform bars while playing
  useEffect(() => {
    if (playState !== "playing" || prefersReducedMotion()) {
      return;
    }
    const tick = (now: number) => {
      setPulsePhase(now / 260);
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playState]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  const progressRatio =
    playState === "ended"
      ? 1
      : durationSec > 0
        ? Math.max(0, Math.min(1, currentSec / durationSec))
        : 0;
  const progressPct = progressRatio * 100;
  const playheadIdx = Math.min(
    waveformBars.current.length - 1,
    Math.floor(progressRatio * waveformBars.current.length),
  );
  const caption =
    message.text.trim().length > 0
      ? message.text.trim()
      : audio.title && audio.title.trim().toLowerCase() !== "głosówka"
        ? audio.title.trim()
        : "";
  const modeLabel = isFileSource ? "FILE" : "VOX";

  return (
    <div className="hud-vox-body">
      <audio
        ref={audioRef}
        src={resolvedUrl}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDurationSec(d);
          }
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onEnded={reportEnded}
        onError={reportEnded}
      />

      <div className="hud-vox-telemetry">
        <span className="hud-vox-status">
          <span
            className={`hud-vox-dot${playState === "playing" ? " is-live" : ""}`}
            aria-hidden="true"
          />
          {playState === "playing"
            ? `${modeLabel} ACTIVE`
            : playState === "queued"
              ? `${modeLabel} QUEUED`
              : `${modeLabel} COMPLETE`}
        </span>
        <span className="hud-vox-time">
          {formatVoiceSec(currentSec)} / {formatVoiceSec(durationSec)}
        </span>
      </div>

      <div
        className={`hud-vox-visualizer${playState === "playing" ? " is-live" : ""}`}
        aria-hidden="true"
      >
        <div className="hud-vox-scanline" />
        {waveformBars.current.map((baseVal, idx) => {
          const isPassed = idx / waveformBars.current.length <= progressRatio;
          const distFromHead = Math.abs(idx - playheadIdx);
          const subtleBreath =
            playState === "playing"
              ? distFromHead === 0
                ? 1 + 0.16 * Math.abs(Math.sin(pulsePhase * 1.4))
                : distFromHead === 1
                  ? 1 + 0.08 * Math.abs(Math.sin(pulsePhase + idx * 0.5))
                  : 1 + 0.03 * Math.sin(pulsePhase * 0.8 + idx * 0.4)
              : 1;
          const heightPct = Math.max(
            14,
            Math.min(100, Math.round(baseVal * subtleBreath * 100)),
          );
          return (
            <span
              key={idx}
              className={`hud-vox-bar${isPassed ? " is-passed" : ""}${
                playState === "playing" && distFromHead === 0 ? " is-head" : ""
              }`}
              style={{ height: `${heightPct}%` }}
            />
          );
        })}
      </div>

      <div className="hud-vox-progress-track" aria-hidden="true">
        <div
          className="hud-vox-progress-fill"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {caption && <div className="hud-vox-caption">{caption}</div>}
    </div>
  );
}

export interface ActiveLiveVoiceCard {
  streamId: string;
  senderUsername: string;
  startedAtMs: number;
  micLevel: number;
}

function LiveVoicePacketCard({ item }: { item: ActiveLiveVoiceCard }) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const update = () => {
      setElapsedSec(Math.max(0, (Date.now() - item.startedAtMs) / 1000));
    };
    update();
    const id = window.setInterval(update, 160);
    return () => window.clearInterval(id);
  }, [item.startedAtMs]);

  const level = Math.max(0.08, Math.min(1, item.micLevel));
  const timeStr = formatBurstTime(new Date(item.startedAtMs).toISOString());

  return (
    <div className="hud-chat-exit-wrap" style={{ "--hud-ttl-ms": "600000ms" } as CSSProperties}>
      <span
        className="hud-packet-signal-bar"
        aria-hidden="true"
        style={{ backgroundColor: "#e55248", boxShadow: "0 0 8px rgba(229, 82, 72, 0.85)" }}
      />
      <div className="hud-chat-card-enter">
        <article
          className="hud-packet-shell"
          style={{
            borderColor: "rgba(229, 82, 72, 0.58)",
            boxShadow: "0 0 18px rgba(229, 82, 72, 0.24)",
          }}
        >
          <div className="hud-packet-inner">
            <div className="hud-packet-header-wrap">
              <header className="hud-packet-header">
                <span
                  className="hud-rx-tag hud-rx-tag--vox"
                  style={{
                    color: "#ff9b93",
                    borderColor: "rgba(229, 82, 72, 0.65)",
                    backgroundColor: "rgba(229, 82, 72, 0.2)",
                  }}
                >
                  RX·VOX
                </span>
                {timeStr && (
                  <span className="hud-packet-time">// {timeStr}</span>
                )}
                <span className="hud-packet-sender">{item.senderUsername}</span>
                <span className="hud-vox-duration" style={{ color: "#ff9b93" }}>
                  {formatVoiceSec(elapsedSec)}
                </span>
              </header>
            </div>
            <div className="hud-packet-body-wrap">
              <div className="hud-vox-body">
                <div className="hud-vox-telemetry">
                  <span className="hud-vox-status" style={{ color: "#ff9b93" }}>
                    <span
                      className="hud-vox-dot is-live"
                      aria-hidden="true"
                      style={{
                        backgroundColor: "#e55248",
                        boxShadow: "0 0 8px rgba(229, 82, 72, 0.9)",
                      }}
                    />
                    VOX LIVE
                  </span>
                  <span className="hud-vox-time" style={{ color: "#ff9b93" }}>
                    {formatVoiceSec(elapsedSec)}
                  </span>
                </div>

                <div
                  className="hud-vox-visualizer is-live"
                  aria-hidden="true"
                  style={{ borderColor: "rgba(229, 82, 72, 0.35)" }}
                >
                  <div
                    className="hud-vox-scanline"
                    style={{ background: "rgba(229, 82, 72, 0.2)" }}
                  />
                  {Array.from({ length: VOX_BAR_COUNT }, (_, idx) => {
                    const weight =
                      0.3 +
                      0.7 * Math.abs(Math.sin((idx + 1) * 0.68 + elapsedSec * 6));
                    const heightPct = Math.max(
                      14,
                      Math.min(100, Math.round(level * weight * 115)),
                    );
                    return (
                      <span
                        key={idx}
                        className="hud-vox-bar is-passed"
                        style={{
                          height: `${heightPct}%`,
                          backgroundColor: heightPct > 72 ? "#ff7b72" : "#e55248",
                          boxShadow:
                            heightPct > 72
                              ? "0 0 6px rgba(255, 123, 114, 0.75)"
                              : undefined,
                        }}
                      />
                    );
                  })}
                </div>

                <div
                  className="hud-vox-progress-track"
                  aria-hidden="true"
                  style={{ backgroundColor: "rgba(229, 82, 72, 0.2)" }}
                >
                  <div
                    className="hud-vox-progress-fill"
                    style={{
                      width: "100%",
                      backgroundColor: "#e55248",
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="hud-packet-ttl-slot" aria-hidden="true">
              <div
                className="hud-packet-ttl-track"
                style={{ backgroundColor: "rgba(229, 82, 72, 0.18)" }}
              >
                <div
                  className="hud-packet-ttl-bar"
                  style={{ backgroundColor: "#e55248", width: "100%" }}
                />
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

interface WalkieTalkieOverlayStackProps {
  messages: readonly ChatMessage[];
  liveVoices?: readonly ActiveLiveVoiceCard[];
  standalone?: boolean;
  onPruneOldest?: (messageId: string) => void;
}

/**
 * Bottom-right Tactical Comms Packet stack for Walkie-Talkie text & voice messages.
 * Supports both standalone Tauri click-through window and browser fallback.
 * Messages stack up to the full screen height and only prune the oldest item
 * once the stack exceeds the available viewport height.
 */
export function WalkieTalkieOverlayStack({
  messages,
  liveVoices = [],
  standalone = false,
  onPruneOldest,
}: WalkieTalkieOverlayStackProps) {
  const [completedVoiceIds, setCompletedVoiceIds] = useState<string[]>([]);
  const stackRef = useRef<HTMLDivElement | null>(null);

  const handleVoiceEnded = useCallback((id: string) => {
    setCompletedVoiceIds((prev) =>
      prev.includes(id) ? prev : [...prev.slice(-32), id],
    );
  }, []);

  useLayoutEffect(() => {
    const el = stackRef.current;
    if (!el || messages.length <= 1 || !onPruneOldest) {
      return;
    }
    const maxHeight = Math.max(
      160,
      window.innerHeight - (standalone ? 14 : 36),
    );
    if (el.scrollHeight > maxHeight) {
      const oldest = messages[0];
      if (oldest) {
        onPruneOldest(oldest.id);
      }
    }
  }, [messages, onPruneOldest, standalone]);

  if (messages.length === 0 && liveVoices.length === 0) {
    return null;
  }

  // First active voice message that hasn't finished yet gets playback priority
  const activeVoiceId =
    messages.find(
      (m) => Boolean(m.audio) && !completedVoiceIds.includes(m.id),
    )?.id ?? null;

  return (
    <aside
      className={`hud-chat-root${standalone ? " standalone" : ""}`}
      aria-live="polite"
      aria-label="Nakładka Walkie-Talkie"
    >
      <div ref={stackRef} className="hud-chat-stack">
        {liveVoices.map((lv) => (
          <LiveVoicePacketCard key={`live-${lv.streamId}`} item={lv} />
        ))}
        {messages.map((msg) => {
          const timeStr = formatBurstTime(msg.createdAt);
          const isVoice = Boolean(msg.audio);
          const isFile = msg.audio ? isVoiceFileSource(msg.audio) : false;
          const ttlStyle = {
            "--hud-ttl-ms": `${computeChatOverlayTtlMs(msg)}ms`,
          } as CSSProperties;

          return (
            <div
              key={msg.id}
              className="hud-chat-exit-wrap"
              style={ttlStyle}
            >
              <span className="hud-packet-signal-bar" aria-hidden="true" />
              <div className="hud-chat-card-enter">
                <article className="hud-packet-shell">
                  <div className="hud-packet-inner">
                    <div className="hud-packet-header-wrap">
                      <header className="hud-packet-header">
                        <span
                          className={`hud-rx-tag${isVoice ? " hud-rx-tag--vox" : ""}`}
                        >
                          {isVoice ? (isFile ? "RX·FILE" : "RX·VOX") : "RX"}
                        </span>
                        {timeStr && (
                          <span className="hud-packet-time">// {timeStr}</span>
                        )}
                        <span className="hud-packet-sender">
                          {msg.sender.username}
                        </span>
                        {msg.audio && (
                          <span className="hud-vox-duration">
                            {formatVoiceSec(msg.audio.durationMs, true)}
                          </span>
                        )}
                      </header>
                    </div>
                    <div className="hud-packet-body-wrap">
                      {msg.audio ? (
                        <TacticalVoicePacketBody
                          key={msg.id}
                          message={msg}
                          shouldPlay={activeVoiceId === msg.id}
                          onPlaybackEnded={handleVoiceEnded}
                        />
                      ) : (
                        <TypewriterPacketText key={msg.id} text={msg.text} />
                      )}
                    </div>
                    <div className="hud-packet-ttl-slot" aria-hidden="true">
                      <div className="hud-packet-ttl-track">
                        <div className="hud-packet-ttl-bar" />
                      </div>
                    </div>
                  </div>
                </article>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/**
 * Dedicated transparent click-through Walkie-Talkie overlay window (`?window=chat-overlay`).
 */
export function ChatOverlayWindow() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [liveVoices, setLiveVoices] = useState<ActiveLiveVoiceCard[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const hadContentRef = useRef(false);
  const messagesCountRef = useRef(0);
  const liveCountRef = useRef(0);
  messagesCountRef.current = messages.length;
  liveCountRef.current = liveVoices.length;

  useEffect(() => {
    let disposed = false;

    const clearAllTimers = () => {
      for (const timerId of timersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      timersRef.current.clear();
    };

    const maybeHideIfEmpty = (nextMsgCount: number, nextLiveCount: number) => {
      if (nextMsgCount === 0 && nextLiveCount === 0 && hadContentRef.current) {
        hadContentRef.current = false;
        void nativeBridge.hideChatOverlay();
      }
    };

    const handleIncomingMessage = (message: ChatMessage) => {
      if (disposed) {
        return;
      }
      hadContentRef.current = true;
      setMessages((prev) => {
        const next = pushWalkieTalkieOverlayItem(
          prev,
          message,
          MAX_CHAT_OVERLAY_ITEMS,
        );
        const activeIds = new Set(next.map((item) => item.id));
        for (const [id, timerId] of timersRef.current.entries()) {
          if (!activeIds.has(id)) {
            window.clearTimeout(timerId);
            timersRef.current.delete(id);
          }
        }
        return next;
      });

      const existingTimer = timersRef.current.get(message.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const timerId = window.setTimeout(() => {
        timersRef.current.delete(message.id);
        setMessages((prev) => {
          const remaining = prev.filter((item) => item.id !== message.id);
          maybeHideIfEmpty(remaining.length, liveCountRef.current);
          return remaining;
        });
      }, computeChatOverlayTtlMs(message));

      timersRef.current.set(message.id, timerId);
    };

    const handleLiveVoiceEvent = (event: LiveVoiceOverlayEvent) => {
      if (disposed) {
        return;
      }
      if (event.action === "start") {
        hadContentRef.current = true;
        setLiveVoices((prev) => [
          ...prev.filter((item) => item.streamId !== event.streamId),
          {
            streamId: event.streamId,
            senderUsername: event.senderUsername,
            startedAtMs: event.startedAtMs,
            micLevel: event.micLevel ?? 0,
          },
        ]);
      } else if (event.action === "level") {
        setLiveVoices((prev) =>
          prev.map((item) =>
            item.streamId === event.streamId
              ? { ...item, micLevel: event.micLevel }
              : item,
          ),
        );
      } else if (event.action === "stop") {
        setLiveVoices((prev) => {
          const remaining = prev.filter((item) => item.streamId !== event.streamId);
          maybeHideIfEmpty(messagesCountRef.current, remaining.length);
          return remaining;
        });
      }
    };

    const hydrateInitialMessages = () => {
      void nativeBridge
        .getChatOverlayMessages()
        .then((initial) => {
          if (disposed) {
            return;
          }
          for (const msg of initial) {
            handleIncomingMessage(msg);
          }
        })
        .catch((err) => {
          console.error("[chat-overlay] Failed to hydrate initial messages:", err);
        });
      void nativeBridge
        .getChatOverlayLiveVoices()
        .then((initialLive) => {
          if (disposed) {
            return;
          }
          for (const ev of initialLive) {
            handleLiveVoiceEvent(ev);
          }
        })
        .catch(() => {
          // Ignore hydration errors for live voice state.
        });
    };

    hydrateInitialMessages();
    const unsubMessage = nativeBridge.onChatOverlayMessage(
      handleIncomingMessage,
      hydrateInitialMessages,
    );
    const unsubLiveVoice = nativeBridge.onChatOverlayLiveVoice(handleLiveVoiceEvent);

    const unsubClear = nativeBridge.onChatOverlayClear(() => {
      clearAllTimers();
      hadContentRef.current = false;
      setMessages([]);
      setLiveVoices([]);
    });

    return () => {
      disposed = true;
      unsubMessage();
      unsubLiveVoice();
      unsubClear();
      clearAllTimers();
    };
  }, []);

  const handlePruneOldest = useCallback((messageId: string) => {
    const timer = timersRef.current.get(messageId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(messageId);
    }
    setMessages((prev) => prev.filter((item) => item.id !== messageId));
  }, []);

  if (messages.length === 0 && liveVoices.length === 0) {
    return null;
  }

  return (
    <WalkieTalkieOverlayStack
      messages={messages}
      liveVoices={liveVoices}
      standalone
      onPruneOldest={handlePruneOldest}
    />
  );
}
