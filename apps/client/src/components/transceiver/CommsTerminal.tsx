import { useEffect, useRef } from "react";
import type { ChatMessage, RoomSummary } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";

export interface CommsTerminalProps {
  messages: ChatMessage[];
  activeRoom?: RoomSummary | null;
  wsStatus?: WsConnectionStatus;
  onSendMessage?: (text: string) => boolean;
}

function formatChatTime(createdAt: string): string {
  const date = new Date(createdAt);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function CommsTerminal({ messages }: CommsTerminalProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Full-Height Borderless Monospace Message Log */}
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
    </div>
  );
}
