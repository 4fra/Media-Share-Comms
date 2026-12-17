import { useEffect, useRef, useState } from "react";
import type { ChatMessage, RoomSummary } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { LcdBay } from "../hardware/LcdBay";
import { LedPip } from "../hardware/LedPip";
import { SpeakerGrille } from "../hardware/SpeakerGrille";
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
    <ChassisPlate
      variant="matte"
      style={{
        width: 290,
        flexShrink: 0,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 10,
        minHeight: 0,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 6, flexShrink: 0 }}>
        <SpeakerGrille height={18} />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span
            className="hw-silkscreen"
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {`Czat · ${activeRoom?.name ?? "Brak"}`}
          </span>
          <LedPip
            state={
              wsStatus === "connected"
                ? "green"
                : wsStatus === "connecting"
                  ? "amber"
                  : "off"
            }
            label="Status czatu"
          />
        </div>
      </div>

      {/* Dense Borderless Monospace Chat LCD */}
      <LcdBay
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          ref={scrollRef}
          style={{
            height: "100%",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 5,
            fontSize: 12,
            lineHeight: 1.35,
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
      </LcdBay>

      {/* Bottom Input + Wyślij */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexShrink: 0,
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Napisz wiadomość (Enter)..."
          disabled={!activeRoom || wsStatus !== "connected"}
          className="hw-recessed"
          style={{
            flex: 1,
            minWidth: 0,
            height: 30,
            padding: "0 9px",
            color: "#e2e6ea",
            fontFamily: "var(--hw-font-sans)",
            fontSize: 12,
            outline: "none",
          }}
        />
        <TactileKey
          type="submit"
          variant="primary"
          disabled={!activeRoom || wsStatus !== "connected" || draft.trim().length === 0}
          style={{ minHeight: 30, padding: "4px 10px", whiteSpace: "nowrap" }}
        >
          Wyślij
        </TactileKey>
      </form>
    </ChassisPlate>
  );
}
