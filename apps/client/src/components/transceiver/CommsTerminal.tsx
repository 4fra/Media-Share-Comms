import { useEffect, useRef, useState } from "react";
import type { ChatMessage, RoomSummary } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { TactileKey } from "../hardware/TactileKey";

export interface CommsTerminalProps {
  activeRoom: RoomSummary | null;
  messages: ChatMessage[];
  wsStatus: WsConnectionStatus;
  onSendMessage: (text: string) => boolean;
}

function formatChatTime(createdAt: string): string {
  const date = new Date(createdAt);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function CommsTerminal({
  activeRoom,
  messages,
  wsStatus,
  onSendMessage,
}: CommsTerminalProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    if (onSendMessage(trimmed)) {
      setDraft("");
    }
  };

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        gap: 6,
      }}
    >
      {/* Compact Borderless Monospace Log */}
      <div
        ref={scrollRef}
        className="hw-lcd-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          fontSize: 11,
          lineHeight: 1.35,
          paddingRight: 2,
        }}
      >
        {messages.length === 0 ? (
          <span className="hw-lcd-dim">Brak wiadomości w pokoju.</span>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} style={{ wordBreak: "break-word" }}>
              <span className="hw-lcd-dim">{formatChatTime(msg.createdAt)} </span>
              <span style={{ fontWeight: 700 }}>{msg.sender.username}: </span>
              <span>{msg.text}</span>
            </div>
          ))
        )}
      </div>

      {/* Bottom Chat Input + Wyślij (strictly pinned, never clipped) */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          flexShrink: 0,
          borderTop: "1px solid rgba(245, 166, 35, 0.18)",
          paddingTop: 6,
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Napisz wiadomość..."
          disabled={!activeRoom || wsStatus !== "connected"}
          className="hw-recessed"
          style={{
            flex: 1,
            minWidth: 0,
            height: 28,
            padding: "0 8px",
            color: "#e2e6ea",
            fontFamily: "var(--hw-font-sans)",
            fontSize: 11,
            outline: "none",
          }}
        />
        <TactileKey
          type="submit"
          variant="primary"
          disabled={!activeRoom || wsStatus !== "connected" || draft.trim().length === 0}
          style={{
            minHeight: 28,
            padding: "2px 9px",
            fontSize: 9,
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          Wyślij
        </TactileKey>
      </form>
    </div>
  );
}
