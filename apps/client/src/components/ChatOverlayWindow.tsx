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
                      <span className="hud-chat-text">{msg.text}</span>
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
    const clearAllTimers = () => {
      for (const timerId of timersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      timersRef.current.clear();
    };

    const unsubMessage = nativeBridge.onChatOverlayMessage((message) => {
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
    });

    const unsubClear = nativeBridge.onChatOverlayClear(() => {
      clearAllTimers();
      hadMessagesRef.current = false;
      setMessages([]);
    });

    return () => {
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
