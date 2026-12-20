import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ChatMessage } from "@media-share/shared";
import { nativeBridge } from "../services/nativeBridge";
import "../styles/hud-overlays.css";

const OVERLAY_MESSAGE_TTL_MS = 7000;

/**
 * Adds a Walkie-Talkie message to the screen overlay stack, deduplicating by `id`
 * and capping the stack to the newest `maxItems` entries.
 */
export function pushWalkieTalkieOverlayItem(
  items: readonly ChatMessage[],
  message: ChatMessage,
  maxItems = 4,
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

interface WalkieTalkieOverlayStackProps {
  messages: readonly ChatMessage[];
  standalone?: boolean;
}

/**
 * Bottom-right Tactical Comms Packet stack for Walkie-Talkie messages.
 * Supports both standalone Tauri click-through window and browser fallback.
 */
export function WalkieTalkieOverlayStack({
                                           messages,
                                           standalone = false,
                                         }: WalkieTalkieOverlayStackProps) {
  if (messages.length === 0) {
    return null;
  }

  const ttlStyle = {
    "--hud-ttl-ms": `${OVERLAY_MESSAGE_TTL_MS}ms`,
  } as CSSProperties;

  return (
    <aside
      className={`hud-chat-root${standalone ? " standalone" : ""}`}
      aria-live="polite"
      aria-label="Nakładka Walkie-Talkie"
    >
      <div className="hud-chat-stack">
        {messages.map((msg) => {
          const timeStr = formatBurstTime(msg.createdAt);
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
                        <span className="hud-rx-tag">RX</span>
                        {timeStr && (
                          <span className="hud-packet-time">// {timeStr}</span>
                        )}
                        <span className="hud-packet-sender">
                          {msg.sender.username}
                        </span>
                      </header>
                    </div>
                    <div className="hud-packet-body-wrap">
                      <TypewriterPacketText key={msg.id} text={msg.text} />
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
  const timersRef = useRef<Map<string, number>>(new Map());
  const hadMessagesRef = useRef(false);

  useEffect(() => {
    let disposed = false;

    const clearAllTimers = () => {
      for (const timerId of timersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      timersRef.current.clear();
    };

    const handleIncomingMessage = (message: ChatMessage) => {
      if (disposed) {
        return;
      }
      hadMessagesRef.current = true;
      setMessages((prev) => {
        const next = pushWalkieTalkieOverlayItem(prev, message, 4);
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
          if (remaining.length === 0 && hadMessagesRef.current) {
            hadMessagesRef.current = false;
            void nativeBridge.hideChatOverlay();
          }
          return remaining;
        });
      }, OVERLAY_MESSAGE_TTL_MS);

      timersRef.current.set(message.id, timerId);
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
    };

    hydrateInitialMessages();
    const unsubMessage = nativeBridge.onChatOverlayMessage(
      handleIncomingMessage,
      hydrateInitialMessages,
    );

    const unsubClear = nativeBridge.onChatOverlayClear(() => {
      clearAllTimers();
      hadMessagesRef.current = false;
      setMessages([]);
    });

    return () => {
      disposed = true;
      unsubMessage();
      unsubClear();
      clearAllTimers();
    };
  }, []);

  if (messages.length === 0) {
    return null;
  }

  return <WalkieTalkieOverlayStack messages={messages} standalone />;
}
