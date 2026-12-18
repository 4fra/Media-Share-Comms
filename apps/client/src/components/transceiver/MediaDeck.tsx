import { useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  PlaybackPayload,
  QueueEntry,
  RoomSummary,
  UserPublic,
  VoteSkipState,
} from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import type { ActiveMediaJob } from "../MediaComposer";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { LcdBay } from "../hardware/LcdBay";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";
import { CommsTerminal } from "./CommsTerminal";

export type HandheldLcdTab = "queue" | "history" | "chat";

export interface LcdNotice {
  kind: "error" | "info";
  text: string;
}

export interface MediaDeckProps {
  activeTab: HandheldLcdTab;
  onChangeTab: (tab: HandheldLcdTab) => void;
  currentUser: UserPublic;
  wsStatus: WsConnectionStatus;
  canModerate: boolean;
  activeRoom: RoomSummary | null;
  queue: QueueEntry[];
  nowPlaying: PlaybackPayload | null;
  voteSkip: VoteSkipState | null;
  voteSkipSubmitting: boolean;
  cancellingEntryId: string | null;
  history: QueueEntry[];
  historyLoading: boolean;
  historyError: string | null;
  userQueueSlots: number;
  replayingId: string | null;
  activeJobs: ActiveMediaJob[];
  chatMessages: ChatMessage[];
  mediaSubmitting: boolean;
  notice: LcdNotice | null;
  onDismissNotice: () => void;
  onSubmitLink: (url: string) => Promise<boolean>;
  onSelectFile: (file: File) => Promise<boolean>;
  onDismissJob: (jobId: string) => void;
  onRefreshHistory: () => void;
  onReplayHistoryItem: (entry: QueueEntry) => void;
  onCancelQueueEntry: (entryId: string) => void;
  onVoteSkip: () => void;
  onModSkip: (entryId?: string) => void;
  onModClearQueue: () => void;
  onSendChatMessage: (text: string) => boolean;
}

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.round(durationMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

export function MediaDeck({
  activeTab,
  onChangeTab,
  currentUser,
  wsStatus,
  canModerate,
  activeRoom,
  queue,
  nowPlaying,
  voteSkip,
  voteSkipSubmitting,
  cancellingEntryId,
  history,
  historyLoading,
  historyError,
  userQueueSlots,
  replayingId,
  activeJobs,
  chatMessages,
  mediaSubmitting,
  notice,
  onDismissNotice,
  onSubmitLink,
  onSelectFile,
  onDismissJob,
  onRefreshHistory,
  onReplayHistoryItem,
  onCancelQueueEntry,
  onVoteSkip,
  onModSkip,
  onModClearQueue,
  onSendChatMessage,
}: MediaDeckProps) {
  const [linkInput, setLinkInput] = useState("");
  const [hasUnreadChat, setHasUnreadChat] = useState(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastRoomIdRef = useRef<string | null>(activeRoom?.id ?? null);
  const lastSeenChatIdRef = useRef<string | null>(
    chatMessages.length > 0 ? chatMessages[chatMessages.length - 1]!.id : null,
  );
  const prevMessageCountRef = useRef<number>(chatMessages.length);

  // Track unread chat messages arriving while on another tab
  useEffect(() => {
    const roomId = activeRoom?.id ?? null;
    const latestId =
      chatMessages.length > 0 ? chatMessages[chatMessages.length - 1]!.id : null;

    if (roomId !== lastRoomIdRef.current) {
      lastRoomIdRef.current = roomId;
      lastSeenChatIdRef.current = latestId;
      prevMessageCountRef.current = chatMessages.length;
      setHasUnreadChat(false);
      return;
    }

    if (activeTab === "chat") {
      lastSeenChatIdRef.current = latestId;
      prevMessageCountRef.current = chatMessages.length;
      setHasUnreadChat(false);
      return;
    }

    if (
      latestId &&
      latestId !== lastSeenChatIdRef.current &&
      chatMessages.length > prevMessageCountRef.current
    ) {
      setHasUnreadChat(true);
    }
    prevMessageCountRef.current = chatMessages.length;
  }, [activeRoom?.id, activeTab, chatMessages]);

  // Global Ctrl+V paste handler when not typing in an input/textarea (e.g. chat)
  useEffect(() => {
    const handleGlobalPaste = (event: ClipboardEvent) => {
      if (!activeRoom) {
        return;
      }
      if (
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      const clipboard = event.clipboardData;
      if (!clipboard) {
        return;
      }

      const files = Array.from(clipboard.files ?? []);
      const mediaFile = files.find(
        (file) =>
          file.type.startsWith("video/") ||
          file.type.startsWith("image/") ||
          file.type.startsWith("audio/"),
      );
      if (mediaFile) {
        event.preventDefault();
        void onSelectFile(mediaFile);
        return;
      }

      const text = clipboard.getData("text")?.trim() ?? "";
      if (/^https?:\/\/\S+/i.test(text)) {
        event.preventDefault();
        setLinkInput(text);
        linkInputRef.current?.focus();
      }
    };

    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [activeRoom, onSelectFile]);

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkInput.trim();
    if (!trimmed || !activeRoom || mediaSubmitting) {
      return;
    }
    const ok = await onSubmitLink(trimmed);
    if (ok) {
      setLinkInput("");
    }
  };

  const hasVotedSkip = voteSkip
    ? voteSkip.voterUserIds.includes(currentUser.id)
    : false;

  const lcdLabel =
    activeTab === "queue"
      ? "Kolejka"
      : activeTab === "history"
        ? "Historia"
        : `Czat · ${activeRoom?.name ?? "Brak"}`;

  const lcdStatusText = nowPlaying
    ? `Teraz: ${nowPlaying.title}`
    : activeRoom
      ? "Gotowy"
      : "Brak pokoju";

  const tabButtonStyle = {
    flex: 1,
    minWidth: 0,
    minHeight: 28,
    padding: "3px 8px",
    fontSize: 10,
    letterSpacing: "0.08em",
    whiteSpace: "nowrap" as const,
    gap: 5,
  };

  return (
    <ChassisPlate
      variant="matte"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 7,
      }}
    >
      {/* 3 Spacious Hardware Softkeys in Recessed Housing */}
      <div
        className="hw-softkey-group"
        role="tablist"
        aria-label="Tryb wyświetlacza"
      >
        <TactileKey
          type="button"
          role="tab"
          aria-selected={activeTab === "queue"}
          variant={activeTab === "queue" ? "primary" : "default"}
          active={activeTab === "queue"}
          led={activeTab === "queue" ? "amber" : "off"}
          onClick={() => onChangeTab("queue")}
          style={{ ...tabButtonStyle, flex: 1.25 }}
        >
          {`Kolejka (${queue.length})`}
        </TactileKey>

        <TactileKey
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          variant={activeTab === "history" ? "primary" : "default"}
          active={activeTab === "history"}
          led={activeTab === "history" ? "amber" : "off"}
          onClick={() => onChangeTab("history")}
          style={tabButtonStyle}
        >
          Historia
        </TactileKey>

        <TactileKey
          type="button"
          role="tab"
          aria-selected={activeTab === "chat"}
          variant={activeTab === "chat" ? "primary" : "default"}
          active={activeTab === "chat"}
          led={activeTab === "chat" || hasUnreadChat ? "amber" : "off"}
          className={hasUnreadChat && activeTab !== "chat" ? "hw-unread-tab" : undefined}
          onClick={() => onChangeTab("chat")}
          style={tabButtonStyle}
        >
          Czat
        </TactileKey>
      </div>

      {/* Main Recessed Amber LCD (fills 100% center height) */}
      <LcdBay
        label={lcdLabel}
        statusText={lcdStatusText}
        style={{
          flex: 1,
          minHeight: 0,
        }}
      >
        {activeTab === "chat" ? (
          <CommsTerminal
            activeRoom={activeRoom}
            messages={chatMessages}
            wsStatus={wsStatus}
            onSendMessage={onSendChatMessage}
          />
        ) : (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              gap: 5,
            }}
          >
            {/* Single-line Table Header */}
            <div
              className="hw-lcd-dim"
              style={{
                display: "grid",
                gridTemplateColumns: "24px 1fr 42px 62px",
                gap: 6,
                fontSize: 10,
                borderBottom: "1px solid rgba(245, 166, 35, 0.18)",
                paddingBottom: 3,
                flexShrink: 0,
              }}
            >
              <span style={{ whiteSpace: "nowrap" }}>#</span>
              <span style={{ whiteSpace: "nowrap" }}>Plik / Link</span>
              <span style={{ whiteSpace: "nowrap" }}>Czas</span>
              <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>Akcja</span>
            </div>

            <div
              className="hw-lcd-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 3,
                paddingRight: 2,
              }}
            >
              {activeTab === "queue" ? (
                queue.length === 0 ? (
                  <div className="hw-lcd-dim" style={{ padding: "12px 4px", fontSize: 11 }}>
                    Kolejka jest pusta. Wklej link lub dodaj plik poniżej.
                  </div>
                ) : (
                  queue.map((entry, idx) => {
                    const isOwn = entry.media.sender.id === currentUser.id;
                    const isPlaying = nowPlaying?.queueEntryId === entry.id;
                    return (
                      <div
                        key={entry.id}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "24px 1fr 42px 62px",
                          gap: 6,
                          alignItems: "center",
                          padding: "4px 4px",
                          backgroundColor: isPlaying
                            ? "rgba(245, 166, 35, 0.14)"
                            : "transparent",
                          borderLeft: isPlaying
                            ? "2px solid #f5a623"
                            : "2px solid rgba(122, 83, 20, 0.3)",
                          fontSize: 11,
                        }}
                      >
                        <span className="hw-lcd-dim">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={`${entry.media.title ?? entry.media.id} — ${entry.media.sender.username}`}
                        >
                          {entry.media.title ?? entry.media.id}
                        </span>
                        <span style={{ whiteSpace: "nowrap" }}>
                          {formatDuration(entry.media.durationMs)}
                        </span>
                        <div style={{ display: "flex", justifyContent: "flex-end", gap: 5 }}>
                          {isOwn && (
                            <button
                              type="button"
                              disabled={cancellingEntryId === entry.id}
                              onClick={() => onCancelQueueEntry(entry.id)}
                              style={{
                                background: "none",
                                border: "none",
                                color: "#f5a623",
                                fontFamily: "var(--hw-font-mono)",
                                fontSize: 10,
                                cursor: "pointer",
                                padding: 0,
                                textDecoration: "underline",
                                whiteSpace: "nowrap",
                              }}
                            >
                              Usuń
                            </button>
                          )}
                          {canModerate && (
                            <button
                              type="button"
                              onClick={() => onModSkip(entry.id)}
                              style={{
                                background: "none",
                                border: "none",
                                color: "#e55248",
                                fontFamily: "var(--hw-font-mono)",
                                fontSize: 10,
                                cursor: "pointer",
                                padding: 0,
                                textDecoration: "underline",
                                whiteSpace: "nowrap",
                              }}
                            >
                              Pomiń
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )
              ) : historyError ? (
                <div style={{ color: "#e55248", padding: "10px 4px", fontSize: 11 }}>
                  {historyError}
                </div>
              ) : historyLoading ? (
                <div className="hw-lcd-dim" style={{ padding: "12px 4px", fontSize: 11 }}>
                  Ładowanie historii...
                </div>
              ) : history.length === 0 ? (
                <div className="hw-lcd-dim" style={{ padding: "12px 4px", fontSize: 11 }}>
                  Brak odtworzonych klipów w historii.
                </div>
              ) : (
                history.map((entry, idx) => (
                  <div
                    key={entry.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "24px 1fr 42px 62px",
                      gap: 6,
                      alignItems: "center",
                      padding: "4px 4px",
                      borderLeft: "2px solid rgba(122, 83, 20, 0.3)",
                      fontSize: 11,
                    }}
                  >
                    <span className="hw-lcd-dim">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={`${entry.media.title ?? entry.media.id} — ${entry.media.sender.username}`}
                    >
                      {entry.media.title ?? entry.media.id}
                    </span>
                    <span style={{ whiteSpace: "nowrap" }}>
                      {formatDuration(entry.media.durationMs)}
                    </span>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        disabled={replayingId === entry.id}
                        onClick={() => onReplayHistoryItem(entry)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#f5a623",
                          fontFamily: "var(--hw-font-mono)",
                          fontSize: 10,
                          cursor: "pointer",
                          padding: 0,
                          textDecoration: "underline",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {replayingId === entry.id ? "..." : "Odtwórz"}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Floating 1-line status/error toast inside LCD (zero layout shift) */}
        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={`hw-lcd-toast${notice.kind === "error" ? " hw-lcd-toast--error" : ""}`}
            style={activeTab === "chat" ? { bottom: 42 } : undefined}
          >
            <span
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minWidth: 0,
              }}
              title={notice.text}
            >
              {notice.text}
            </span>
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="Zamknij komunikat"
              style={{
                background: "none",
                border: "none",
                color: "inherit",
                fontFamily: "var(--hw-font-mono)",
                fontSize: 11,
                lineHeight: 1,
                cursor: "pointer",
                padding: "0 2px",
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>
        )}
      </LcdBay>

      {/* Queue Controls Strip (below LCD on queue/history tabs) */}
      {activeTab === "queue" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              className="hw-silkscreen"
              style={{ whiteSpace: "nowrap", fontSize: 9 }}
            >
              Sloty: {userQueueSlots}/3
            </span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {[0, 1, 2].map((slotIdx) => (
                <LedPip
                  key={slotIdx}
                  state={slotIdx < userQueueSlots ? "amber" : "off"}
                  label={`Slot ${slotIdx + 1}`}
                />
              ))}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <TactileKey
              type="button"
              disabled={!nowPlaying || voteSkipSubmitting || hasVotedSkip}
              onClick={canModerate ? () => onModSkip() : onVoteSkip}
              style={{ minHeight: 24, padding: "2px 8px", fontSize: 9, whiteSpace: "nowrap" }}
            >
              {voteSkip && !canModerate
                ? `Pomiń (${voteSkip.votes}/${voteSkip.required})`
                : "Pomiń"}
            </TactileKey>

            {canModerate && (
              <TactileKey
                type="button"
                variant="danger"
                disabled={!activeRoom || queue.length === 0}
                onClick={onModClearQueue}
                style={{ minHeight: 24, padding: "2px 8px", fontSize: 9, whiteSpace: "nowrap" }}
              >
                Wyczyść
              </TactileKey>
            )}
          </div>
        </div>
      )}

      {activeTab === "history" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            flexShrink: 0,
          }}
        >
          <span className="hw-silkscreen" style={{ fontSize: 9, whiteSpace: "nowrap" }}>
            Historia ({history.length})
          </span>
          <TactileKey
            type="button"
            onClick={onRefreshHistory}
            disabled={!activeRoom || historyLoading}
            style={{ minHeight: 24, padding: "2px 8px", fontSize: 9, whiteSpace: "nowrap" }}
          >
            Odśwież
          </TactileKey>
        </div>
      )}

      {/* Compact Active Media Jobs Strip */}
      {activeJobs.length > 0 && (
        <div
          className="hw-recessed"
          style={{
            padding: "4px 7px",
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            fontSize: 10,
            color: "#f5a623",
            fontFamily: "var(--hw-font-mono)",
            flexShrink: 0,
          }}
        >
          {activeJobs.map((job) => (
            <span
              key={job.jobId}
              style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            >
              <LedPip
                state={
                  job.status === "failed"
                    ? "red"
                    : job.status === "ready"
                      ? "green"
                      : "amber"
                }
                pulse={job.status !== "ready" && job.status !== "failed"}
              />
              <span>
                {job.title ?? job.stage ?? job.status}
                {job.errorMessage ? ` (${job.errorMessage})` : ""}
              </span>
              {job.status === "failed" && (
                <button
                  type="button"
                  onClick={() => onDismissJob(job.jobId)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#8b939c",
                    cursor: "pointer",
                    fontSize: 10,
                  }}
                >
                  Zamknij
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <hr className="hw-seam" />

      {/* Always-Visible Media Uplink Bar (pinned below LCD regardless of tab) */}
      <form
        onSubmit={(e) => void handleLinkSubmit(e)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          flexShrink: 0,
        }}
      >
        <input
          ref={linkInputRef}
          type="text"
          value={linkInput}
          onChange={(e) => setLinkInput(e.target.value)}
          placeholder="Wklej link lub Ctrl+V..."
          disabled={!activeRoom || mediaSubmitting}
          className="hw-recessed"
          style={{
            flex: 1,
            minWidth: 0,
            height: 30,
            padding: "0 8px",
            color: "#e2e6ea",
            fontFamily: "var(--hw-font-sans)",
            fontSize: 11,
            outline: "none",
          }}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,image/*,audio/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void onSelectFile(file);
              e.target.value = "";
            }
          }}
        />

        <TactileKey
          type="button"
          disabled={!activeRoom || mediaSubmitting}
          onClick={() => fileInputRef.current?.click()}
          style={{
            minHeight: 30,
            padding: "2px 8px",
            fontSize: 9,
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          Plik
        </TactileKey>

        <TactileKey
          type="submit"
          variant="primary"
          disabled={!activeRoom || mediaSubmitting || linkInput.trim().length === 0}
          style={{
            minHeight: 30,
            padding: "2px 9px",
            fontSize: 9,
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          {mediaSubmitting ? "..." : "Wyślij"}
        </TactileKey>
      </form>
    </ChassisPlate>
  );
}
