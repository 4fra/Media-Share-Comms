import { useEffect, useState } from "react";
import { MAX_QUEUE_PER_USER } from "@media-share/shared";
import type {
  PlaybackPayload,
  QueueEntry,
  RoomSummary,
  VoteSkipState,
} from "@media-share/shared";
import { retroSounds } from "../services/retroSounds";
import type { WsConnectionStatus } from "../services/wsClient";
import {
  formatDurationSec,
  isMediaExpired,
} from "../utils/mediaLimits";
import { AdminDiagnosticsPanel } from "./AdminDiagnosticsPanel";
import { BuddyFishMascot, FilmIcon, ImageIcon } from "./RetroIcons";

interface QueueAndHistoryPanelProps {
  currentUserId: string;
  isAdmin: boolean;
  canModerate: boolean;
  activeRoom: RoomSummary | null;
  activeNonAfkCount: number;
  serverBaseUrl: string;
  token: string;
  queue: readonly QueueEntry[];
  nowPlaying: PlaybackPayload | null;
  voteSkip: VoteSkipState | null;
  voteSkipSubmitting: boolean;
  cancellingEntryId: string | null;
  history: readonly QueueEntry[];
  historyLoading: boolean;
  historyError: string | null;
  userQueueSlots: number;
  replayingId: string | null;
  wsStatus: WsConnectionStatus;
  clockRttMs: number;
  clockOffsetMs: number;
  isTauri: boolean;
  onRefreshHistory: () => void;
  onReplayHistoryItem: (entry: QueueEntry) => void;
  onCancelQueueEntry: (queueEntryId: string) => void;
  onVoteSkip: () => void;
  onModSkip: (queueEntryId?: string) => void;
  onModClearQueue: () => void;
}

type BottomTab = "queue" | "history" | "admin";

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleTimeString("pl-PL", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function QueueAndHistoryPanel({
  currentUserId,
  isAdmin,
  canModerate,
  activeRoom,
  activeNonAfkCount,
  serverBaseUrl,
  token,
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
  wsStatus,
  clockRttMs,
  clockOffsetMs,
  isTauri,
  onRefreshHistory,
  onReplayHistoryItem,
  onCancelQueueEntry,
  onVoteSkip,
  onModSkip,
  onModClearQueue,
}: QueueAndHistoryPanelProps) {
  const [tab, setTab] = useState<BottomTab>("queue");

  useEffect(() => {
    if (tab === "admin" && !canModerate) {
      setTab("queue");
    }
  }, [canModerate, tab]);

  const effectiveTab: BottomTab = tab === "admin" && !canModerate ? "queue" : tab;
  const queuedEntries = queue.filter((item) => item.status === "queued");
  const slotsFull = userQueueSlots >= MAX_QUEUE_PER_USER;

  const activeVoteMatchesClip =
    nowPlaying !== null &&
    voteSkip !== null &&
    voteSkip.queueEntryId === nowPlaying.queueEntryId;

  const voteSkipCount = activeVoteMatchesClip ? voteSkip.votes : 0;
  const voteSkipRequired = activeVoteMatchesClip
    ? voteSkip.required
    : Math.max(1, Math.ceil(Math.max(1, activeNonAfkCount) / 2));
  const hasVotedSkip = activeVoteMatchesClip
    ? voteSkip.voterUserIds.includes(currentUserId)
    : false;

  return (
    <section className="aero-panel queue-panel" aria-label="Kolejka, historia i diagnostyka">
      <div className="queue-toolbar">
        <div className="aero-tabs" style={{ maxWidth: canModerate ? 460 : 320 }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "queue"}
            className={`aero-tab ${effectiveTab === "queue" ? "active" : ""}`}
            onClick={() => {
              retroSounds.playClick();
              setTab("queue");
            }}
          >
            Kolejka FIFO ({queuedEntries.length + (nowPlaying ? 1 : 0)})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "history"}
            className={`aero-tab ${effectiveTab === "history" ? "active" : ""}`}
            onClick={() => {
              retroSounds.playClick();
              setTab("history");
              onRefreshHistory();
            }}
          >
            Historia pokoju
          </button>
          {canModerate && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "admin"}
              className={`aero-tab ${effectiveTab === "admin" ? "active" : ""}`}
              onClick={() => {
                retroSounds.playClick();
                setTab("admin");
              }}
            >
              Admin / Diagnostyka
            </button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div
            className="slot-meter"
            title={`Aktywne klipy w kolejce: ${userQueueSlots} z ${MAX_QUEUE_PER_USER}`}
          >
            <span>
              Twoje sloty: {userQueueSlots}/{MAX_QUEUE_PER_USER}
            </span>
            {Array.from({ length: MAX_QUEUE_PER_USER }, (_, idx) => {
              const filled = idx < userQueueSlots;
              return (
                <span
                  key={idx}
                  className={`slot-dot ${filled ? (slotsFull ? "full" : "used") : ""}`}
                />
              );
            })}
          </div>

          {effectiveTab === "queue" && canModerate && (
            <>
              <button
                type="button"
                className="aero-btn aero-btn-sm aero-btn-amber"
                disabled={!nowPlaying && queuedEntries.length === 0}
                onClick={() => {
                  retroSounds.playClick();
                  onModSkip();
                }}
              >
                Pomiń (Skip)
              </button>
              <button
                type="button"
                className="aero-btn aero-btn-sm aero-btn-danger"
                disabled={!nowPlaying && queuedEntries.length === 0}
                onClick={() => {
                  retroSounds.playClick();
                  onModClearQueue();
                }}
              >
                Wyczyść kolejkę
              </button>
            </>
          )}

          {effectiveTab === "history" && (
            <button
              type="button"
              className="aero-btn aero-btn-sm"
              disabled={historyLoading}
              onClick={() => {
                retroSounds.playClick();
                onRefreshHistory();
              }}
            >
              {historyLoading ? "Odświeżanie..." : "Odśwież"}
            </button>
          )}
        </div>
      </div>

      {effectiveTab === "queue" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {nowPlaying && (
            <div className="now-playing-card">
              <div className="queue-row-main">
                {nowPlaying.mediaType === "video" ? (
                  <FilmIcon size={20} />
                ) : (
                  <ImageIcon size={20} />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="aero-pill now-playing-badge">
                      TERAZ GRA
                    </span>
                    <span className="queue-title">{nowPlaying.title}</span>
                  </div>
                  <div className="queue-sub">
                    Wysłał: <strong>{nowPlaying.sender.username}</strong> ·{" "}
                    {formatDurationSec(nowPlaying.durationMs / 1000)}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`aero-btn aero-btn-xs ${hasVotedSkip ? "" : "aero-btn-primary"}`}
                  disabled={hasVotedSkip || voteSkipSubmitting}
                  title="Zagłosuj za pominięciem aktualnego klipu (większość aktywnych uczestników)"
                  onClick={() => {
                    retroSounds.playClick();
                    onVoteSkip();
                  }}
                >
                  {hasVotedSkip
                    ? `Zagłosowano (${voteSkipCount}/${voteSkipRequired})`
                    : `Głosuj pomiń (${voteSkipCount}/${voteSkipRequired})`}
                </button>

                {canModerate && (
                  <button
                    type="button"
                    className="aero-btn aero-btn-xs aero-btn-amber"
                    onClick={() => {
                      retroSounds.playClick();
                      onModSkip(nowPlaying.queueEntryId);
                    }}
                  >
                    Pomiń (Mod)
                  </button>
                )}
              </div>
            </div>
          )}

          {queuedEntries.length === 0 && !nowPlaying ? (
            <div className="empty-state">
              <BuddyFishMascot size={46} />
              <strong>Kolejka jest pusta!</strong>
              <span className="queue-sub">
                Wrzuć plik lokalny, użyj Ctrl+V albo wklej link powyżej, aby odtworzyć go wszystkim w pokoju.
              </span>
            </div>
          ) : (
            <ul className="queue-list">
              {queuedEntries.map((entry, idx) => {
                const isOwnEntry = entry.media.sender.id === currentUserId;
                const canRemove = isOwnEntry || canModerate;
                const busyCancelling = cancellingEntryId === entry.id;

                return (
                  <li key={entry.id} className="queue-row">
                    <div className="queue-row-main">
                      <span className="queue-pos-badge">#{idx + 1}</span>
                      {entry.media.kind === "video" ? (
                        <FilmIcon size={16} />
                      ) : (
                        <ImageIcon size={16} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div className="queue-title">{entry.media.title}</div>
                        <div className="queue-sub">
                          od: <strong>{entry.media.sender.username}</strong> ·{" "}
                          {formatDurationSec(entry.media.durationMs / 1000)} ·{" "}
                          {entry.media.kind.toUpperCase()}
                        </div>
                      </div>
                    </div>

                    {canRemove && (
                      <button
                        type="button"
                        className="aero-btn aero-btn-xs"
                        disabled={busyCancelling}
                        onClick={() => {
                          retroSounds.playClick();
                          if (isOwnEntry) {
                            onCancelQueueEntry(entry.id);
                          } else {
                            onModSkip(entry.id);
                          }
                        }}
                      >
                        {busyCancelling
                          ? "Anulowanie..."
                          : isOwnEntry
                            ? "Anuluj"
                            : "Usuń"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : effectiveTab === "history" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {historyError && (
            <div className="aero-alert aero-alert-error">{historyError}</div>
          )}

          {historyLoading && history.length === 0 ? (
            <div className="empty-state">
              <span className="job-spinner" />
              <span>Ładowanie historii pokoju...</span>
            </div>
          ) : history.length === 0 ? (
            <div className="empty-state">
              <BuddyFishMascot size={42} />
              <strong>Brak historii w tym pokoju</strong>
              <span className="queue-sub">
                Odtworzone klipy pojawią się tutaj i będzie można je puścić ponownie przez 24h.
              </span>
            </div>
          ) : (
            <ul className="queue-list">
              {history.map((entry) => {
                const expired = isMediaExpired(entry.media.expiresAt);
                const busy = replayingId === entry.id;
                return (
                  <li key={entry.id} className="queue-row">
                    <div className="queue-row-main">
                      {entry.media.kind === "video" ? (
                        <FilmIcon size={16} />
                      ) : (
                        <ImageIcon size={16} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div className="queue-title">{entry.media.title}</div>
                        <div className="queue-sub">
                          od: <strong>{entry.media.sender.username}</strong> ·{" "}
                          {formatDurationSec(entry.media.durationMs / 1000)} ·{" "}
                          {formatShortTime(entry.createdAt)} · status: {entry.status}
                        </div>
                      </div>
                    </div>

                    {expired ? (
                      <span className="aero-pill" style={{ opacity: 0.65 }}>
                        Wygasło (24h)
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="aero-btn aero-btn-xs aero-btn-primary"
                        disabled={busy || slotsFull}
                        title={
                          slotsFull
                            ? `Osiągnięto limit ${MAX_QUEUE_PER_USER} slotów w kolejce`
                            : "Dodaj ponownie do kolejki"
                        }
                        onClick={() => {
                          retroSounds.playClick();
                          onReplayHistoryItem(entry);
                        }}
                      >
                        {busy ? "Dodawanie..." : "Odtwórz ponownie"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <AdminDiagnosticsPanel
          serverBaseUrl={serverBaseUrl}
          token={token}
          activeRoom={activeRoom}
          isAdmin={isAdmin}
          canModerate={canModerate}
          wsStatus={wsStatus}
          clockRttMs={clockRttMs}
          clockOffsetMs={clockOffsetMs}
          isTauri={isTauri}
        />
      )}
    </section>
  );
}
