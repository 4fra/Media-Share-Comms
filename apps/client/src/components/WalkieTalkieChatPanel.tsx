import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { CHAT_MESSAGE_MAX_LENGTH } from "@media-share/shared";
import type { ChatMessage, RoomSummary } from "@media-share/shared";
import { retroSounds } from "../services/retroSounds";
import type { WsConnectionStatus } from "../services/wsClient";
import { WalkieTalkieIcon } from "./RetroIcons";

interface WalkieTalkieChatPanelProps {
  currentUserId: string;
  activeRoom: RoomSummary | null;
  messages: readonly ChatMessage[];
  wsStatus: WsConnectionStatus;
  onSendMessage: (text: string) => boolean;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleTimeString("pl-PL", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Always-visible Walkie-Talkie radio chat panel inside the main lobby grid.
 */
export function WalkieTalkieChatPanel({
  currentUserId,
  activeRoom,
  messages,
  wsStatus,
  onSendMessage,
}: WalkieTalkieChatPanelProps) {
  const [draft, setDraft] = useState("");
  const [txPulse, setTxPulse] = useState(false);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const txTimerRef = useRef<number | null>(null);
  const prevCountRef = useRef(messages.length);

  const canSend = activeRoom !== null && wsStatus === "connected";

  function triggerTxPulse() {
    if (txTimerRef.current !== null) {
      window.clearTimeout(txTimerRef.current);
    }
    setTxPulse(true);
    txTimerRef.current = window.setTimeout(() => {
      setTxPulse(false);
      txTimerRef.current = null;
    }, 950);
  }

  useEffect(() => {
    return () => {
      if (txTimerRef.current !== null) {
        window.clearTimeout(txTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (messages.length > prevCountRef.current) {
      triggerTxPulse();
    }
    prevCountRef.current = messages.length;

    const feed = feedRef.current;
    if (feed) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [messages.length, activeRoom?.id]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) {
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    if (onSendMessage(trimmed)) {
      setDraft("");
      triggerTxPulse();
      retroSounds.playClick();
    }
  }

  return (
    <aside
      className="aero-panel wt-chat-panel"
      aria-label="Czat Walkie-Talkie pokoju"
    >
      <div className="wt-chat-header">
        <div className="wt-chat-header-title">
          <WalkieTalkieIcon size={26} transmitting={txPulse} />
          <div style={{ minWidth: 0 }}>
            <strong>Walkie-Talkie</strong>
            <span className="wt-chat-channel">
              CH // {activeRoom ? activeRoom.name : "BRAK KANAŁU"}
            </span>
          </div>
        </div>

        <span className={`wt-tx-badge${txPulse ? " active" : ""}`}>
          {txPulse ? "TX // LIVE" : wsStatus === "connected" ? "RX READY" : "OFFLINE"}
        </span>
      </div>

      <div ref={feedRef} className="wt-chat-feed" aria-live="polite">
        {messages.length === 0 ? (
          <div className="wt-chat-empty">
            <WalkieTalkieIcon size={40} transmitting={false} />
            <strong>Cisza w eterze</strong>
            <span className="queue-sub">
              Wyślij krótką wiadomość — pojawi się znajomym w rogu ekranu!
            </span>
          </div>
        ) : (
          messages.map((msg) => {
            const isOwn = msg.sender.id === currentUserId;
            return (
              <article
                key={msg.id}
                className={`wt-msg-card ${isOwn ? "own" : "incoming"}`}
              >
                <header className="wt-msg-meta">
                  <span className="wt-msg-sender">
                    [{msg.sender.username}]
                    {isOwn ? " TY" : ""}
                  </span>
                  <span className="wt-msg-time">
                    {formatMessageTime(msg.createdAt)}
                  </span>
                </header>
                <div className="wt-msg-text">{msg.text}</div>
              </article>
            );
          })
        )}
      </div>

      <form className="wt-chat-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="aero-input wt-chat-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={CHAT_MESSAGE_MAX_LENGTH}
          disabled={!canSend}
          placeholder={
            canSend
              ? "Nadaj wiadomość (Enter)..."
              : "Łączenie z kanałem radiowym..."
          }
          aria-label="Treść wiadomości Walkie-Talkie"
        />
        <button
          type="submit"
          className="aero-btn aero-btn-primary wt-send-btn"
          disabled={!canSend || draft.trim().length === 0}
        >
          Nadaj
        </button>
      </form>
    </aside>
  );
}
