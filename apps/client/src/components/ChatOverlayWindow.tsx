import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@media-share/shared";
import { nativeBridge } from "../services/nativeBridge";
import { WalkieTalkieIcon } from "./RetroIcons";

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
 * Bottom-right Walkie-Talkie screen overlay stack.
 * Renders a handheld walkie-talkie with sharp `CH // LIVE` badge and jagged
 * zigzag radio-transmission bursts (no rounded speech bubbles).
 */
export function WalkieTalkieOverlayStack({
  messages,
  standalone = false,
}: WalkieTalkieOverlayStackProps) {
  const transmitting = messages.length > 0;

  return (
    <aside
      className={`wt-overlay-root${standalone ? " standalone" : ""}`}
      aria-live="polite"
      aria-label="Nakładka Walkie-Talkie"
    >
      {transmitting && (
        <div className="wt-burst-stack">
          {messages.map((msg) => (
            <div key={msg.id} className="wt-burst-wrap">
              <div className="wt-burst">
                <div className="wt-burst-inner">
                  <div className="wt-burst-head">
                    <span className="wt-burst-sender">[{msg.sender.username}]</span>
                    <span className="wt-burst-time">
                      {formatBurstTime(msg.createdAt)}
                    </span>
                  </div>
                  <div className="wt-burst-text">{msg.text}</div>
                </div>
              </div>
            </div>
          ))}

          <svg
            className="wt-lightning-tail"
            width="46"
            height="28"
            viewBox="0 0 46 28"
            fill="none"
            aria-hidden="true"
          >
            <polygon
              points="18,0 28,0 20,12 31,12 10,28 16,15 6,15"
              fill="#38bdf8"
              stroke="#071f36"
              strokeWidth="1.6"
              strokeLinejoin="miter"
            />
          </svg>
        </div>
      )}

      <div className="wt-radio-dock">
        <span className="wt-live-tag">CH // LIVE</span>
        <WalkieTalkieIcon size={58} transmitting={transmitting} />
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
