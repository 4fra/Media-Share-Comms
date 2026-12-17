import { useRef, useState } from "react";
import type {
  PlaybackPayload,
  QueueEntry,
  RoomSummary,
  VoteSkipState,
} from "@media-share/shared";
import type { ActiveMediaJob } from "../MediaComposer";
import { ChassisPlate } from "../hardware/ChassisPlate";
import { LcdBay } from "../hardware/LcdBay";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";

export interface MediaDeckProps {
  currentUserId: string;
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
  onSubmitLink: (url: string) => void;
  onSelectFile: (file: File) => void;
  onDismissJob: (jobId: string) => void;
  onRefreshHistory: () => void;
  onReplayHistoryItem: (entry: QueueEntry) => void;
  onCancelQueueEntry: (entryId: string) => void;
  onVoteSkip: () => void;
  onModSkip: (entryId?: string) => void;
  onModClearQueue: () => void;
}

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.round(durationMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function MediaDeck({
  currentUserId,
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
  onSubmitLink,
  onSelectFile,
  onDismissJob,
  onRefreshHistory,
  onReplayHistoryItem,
  onCancelQueueEntry,
  onVoteSkip,
  onModSkip,
  onModClearQueue,
}: MediaDeckProps) {
  const [tab, setTab] = useState<"queue" | "history">("queue");
  const [linkInput, setLinkInput] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkInput.trim();
    if (!trimmed) {
      return;
    }
    onSubmitLink(trimmed);
    setLinkInput("");
  };

  const hasVotedSkip = voteSkip ? voteSkip.voterUserIds.includes(currentUserId) : false;

  return (
    <ChassisPlate
      variant="matte"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {/* Always-visible Top Upload Bar */}
      <form
        onSubmit={handleLinkSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <input
          type="text"
          value={linkInput}
          onChange={(e) => setLinkInput(e.target.value)}
          placeholder="Wklej link (YT, TikTok, Reddit, FB) lub Ctrl+V..."
          disabled={!activeRoom}
          className="hw-recessed"
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            padding: "0 10px",
            color: "#e2e6ea",
            fontFamily: "var(--hw-font-sans)",
            fontSize: 12,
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
              onSelectFile(file);
              e.target.value = "";
            }
          }}
        />

        <TactileKey
          type="button"
          disabled={!activeRoom}
          onClick={() => fileInputRef.current?.click()}
          style={{ minHeight: 32, whiteSpace: "nowrap" }}
        >
          Dodaj plik
        </TactileKey>

        <TactileKey
          type="submit"
          variant="primary"
          disabled={!activeRoom || linkInput.trim().length === 0}
          style={{ minHeight: 32, whiteSpace: "nowrap" }}
        >
          Wyślij
        </TactileKey>
      </form>

      {/* Compact Active Media Jobs Strip */}
      {activeJobs.length > 0 && (
        <div
          className="hw-recessed"
          style={{
            padding: "5px 8px",
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            fontSize: 11,
            color: "#f5a623",
            fontFamily: "var(--hw-font-mono)",
          }}
        >
          {activeJobs.map((job) => (
            <span
              key={job.jobId}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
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

      {/* Queue / History Tabs */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <TactileKey
            variant={tab === "queue" ? "primary" : "default"}
            active={tab === "queue"}
            led={tab === "queue" ? "amber" : "off"}
            onClick={() => setTab("queue")}
            style={{ minHeight: 28, whiteSpace: "nowrap" }}
          >
            {`Kolejka (${queue.length})`}
          </TactileKey>

          <TactileKey
            variant={tab === "history" ? "primary" : "default"}
            active={tab === "history"}
            led={tab === "history" ? "amber" : "off"}
            onClick={() => setTab("history")}
            style={{ minHeight: 28, whiteSpace: "nowrap" }}
          >
            Historia
          </TactileKey>
        </div>

        {tab === "history" && (
          <TactileKey
            onClick={onRefreshHistory}
            disabled={!activeRoom || historyLoading}
            style={{ minHeight: 28, whiteSpace: "nowrap" }}
          >
            Odśwież
          </TactileKey>
        )}
      </div>

      {/* Queue Screen (LcdBay fills remaining height) */}
      <LcdBay
        label={tab === "queue" ? "Kolejka odtwarzania" : "Historia pokoju"}
        statusText={
          nowPlaying
            ? `Teraz: ${nowPlaying.title}`
            : activeRoom
              ? "Oczekiwanie na klip"
              : "Brak pokoju"
        }
        style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            height: "100%",
            minHeight: 0,
          }}
        >
          {/* Table Header */}
          <div
            className="hw-lcd-dim"
            style={{
              display: "grid",
              gridTemplateColumns: "32px 1fr 56px 96px 86px",
              gap: 8,
              fontSize: 11,
              borderBottom: "1px solid rgba(245, 166, 35, 0.16)",
              paddingBottom: 4,
            }}
          >
            <span>#</span>
            <span>Plik / Link</span>
            <span>Czas</span>
            <span>Dodał</span>
            <span style={{ textAlign: "right" }}>Akcja</span>
          </div>

          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {tab === "queue" ? (
              queue.length === 0 ? (
                <div className="hw-lcd-dim" style={{ padding: "14px 4px", fontSize: 12 }}>
                  Kolejka jest pusta. Wklej link lub dodaj plik powyżej.
                </div>
              ) : (
                queue.map((entry, idx) => {
                  const isOwn = entry.media.sender.id === currentUserId;
                  const isPlaying = nowPlaying?.queueEntryId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "32px 1fr 56px 96px 86px",
                        gap: 8,
                        alignItems: "center",
                        padding: "4px 5px",
                        backgroundColor: isPlaying
                          ? "rgba(245, 166, 35, 0.12)"
                          : "transparent",
                        borderLeft: isPlaying
                          ? "2px solid #f5a623"
                          : "2px solid rgba(122, 83, 20, 0.3)",
                        fontSize: 12,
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
                        title={entry.media.title ?? entry.media.id}
                      >
                        {entry.media.title ?? entry.media.id}
                      </span>
                      <span>{formatDuration(entry.media.durationMs)}</span>
                      <span
                        className="hw-lcd-dim"
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {entry.media.sender.username}
                      </span>
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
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
                              fontSize: 11,
                              cursor: "pointer",
                              padding: 0,
                              textDecoration: "underline",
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
                              color: "#d43f35",
                              fontFamily: "var(--hw-font-mono)",
                              fontSize: 11,
                              cursor: "pointer",
                              padding: 0,
                              textDecoration: "underline",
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
              <div style={{ color: "#d43f35", padding: "10px 4px", fontSize: 12 }}>
                {historyError}
              </div>
            ) : historyLoading ? (
              <div className="hw-lcd-dim" style={{ padding: "14px 4px", fontSize: 12 }}>
                Ładowanie historii...
              </div>
            ) : history.length === 0 ? (
              <div className="hw-lcd-dim" style={{ padding: "14px 4px", fontSize: 12 }}>
                Brak odtworzonych klipów w historii.
              </div>
            ) : (
              history.map((entry, idx) => (
                <div
                  key={entry.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "32px 1fr 56px 96px 86px",
                    gap: 8,
                    alignItems: "center",
                    padding: "4px 5px",
                    borderLeft: "2px solid rgba(122, 83, 20, 0.3)",
                    fontSize: 12,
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
                    title={entry.media.title ?? entry.media.id}
                  >
                    {entry.media.title ?? entry.media.id}
                  </span>
                  <span>{formatDuration(entry.media.durationMs)}</span>
                  <span
                    className="hw-lcd-dim"
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {entry.media.sender.username}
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
                        fontSize: 11,
                        cursor: "pointer",
                        padding: 0,
                        textDecoration: "underline",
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
      </LcdBay>

      {/* Bottom Queue Controls Strip */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="hw-silkscreen" style={{ whiteSpace: "nowrap" }}>
            Twoje sloty: {userQueueSlots}/3
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {[0, 1, 2].map((slotIdx) => (
              <LedPip
                key={slotIdx}
                state={slotIdx < userQueueSlots ? "amber" : "off"}
                label={`Slot ${slotIdx + 1}`}
              />
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <TactileKey
            disabled={!nowPlaying || voteSkipSubmitting || hasVotedSkip}
            onClick={canModerate ? () => onModSkip() : onVoteSkip}
            style={{ minHeight: 28, whiteSpace: "nowrap" }}
          >
            {voteSkip && !canModerate
              ? `Pomiń (${voteSkip.votes}/${voteSkip.required})`
              : "Pomiń"}
          </TactileKey>

          {canModerate && (
            <TactileKey
              variant="danger"
              disabled={!activeRoom || queue.length === 0}
              onClick={onModClearQueue}
              style={{ minHeight: 28, whiteSpace: "nowrap" }}
            >
              Wyczyść kolejkę
            </TactileKey>
          )}
        </div>
      </div>
    </ChassisPlate>
  );
}
