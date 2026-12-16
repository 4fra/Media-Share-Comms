import { useState } from "react";
import { MAX_QUEUE_PER_USER } from "@media-share/shared";
import type { PlaybackPayload, QueueEntry } from "@media-share/shared";
import { retroSounds } from "../services/retroSounds";
import {
  formatDurationSec,
  isMediaExpired,
} from "../utils/mediaLimits";
import { BuddyFishMascot, FilmIcon, ImageIcon } from "./RetroIcons";

interface QueueAndHistoryPanelProps {
  queue: readonly QueueEntry[];
  nowPlaying: PlaybackPayload | null;
  history: readonly QueueEntry[];
  historyLoading: boolean;
  historyError: string | null;
  userQueueSlots: number;
  canModerate: boolean;
  replayingId: string | null;
  onRefreshHistory: () => void;
  onReplayHistoryItem: (entry: QueueEntry) => void;
  onModSkip: (queueEntryId?: string) => void;
  onModClearQueue: () => void;
}

type BottomTab = "queue" | "history";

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
  queue,
  nowPlaying,
  history,
  historyLoading,
  historyError,
  userQueueSlots,
  canModerate,
  replayingId,
  onRefreshHistory,
  onReplayHistoryItem,
  onModSkip,
  onModClearQueue,
}: QueueAndHistoryPanelProps) {
  const [tab, setTab] = useState<BottomTab>("queue");

  const queuedEntries = queue.filter((item) => item.status === "queued");
  const slotsFull = userQueueSlots >= MAX_QUEUE_PER_USER;

  return (
    <section className="aero-panel queue-panel" aria-label="Kolejka i historia pokoju">
      <div className="queue-toolbar">
        <div className="aero-tabs" style={{ maxWidth: 320 }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "queue"}
            className={`aero-tab ${tab === "queue" ? "active" : ""}`}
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
            aria-selected={tab === "history"}
            className={`aero-tab ${tab === "history" ? "active" : ""}`}
            onClick={() => {
              retroSounds.playClick();
              setTab("history");
              onRefreshHistory();
            }}
          >
            Historia pokoju
          </button>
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

          {tab === "queue" && canModerate && (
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

          {tab === "history" && (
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

      {tab === "queue" ? (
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
                    <span className="aero-pill" style={{ background: "#dcfce7", color: "#15803d", borderColor: "#4ade80" }}>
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

              {canModerate && (
                <button
                  type="button"
                  className="aero-btn aero-btn-xs aero-btn-amber"
                  onClick={() => {
                    retroSounds.playClick();
                    onModSkip(nowPlaying.queueEntryId);
                  }}
                >
                  Pomiń ten klip
                </button>
              )}
            </div>
          )}

          {queuedEntries.length === 0 && !nowPlaying ? (
            <div className="empty-state">
              <BuddyFishMascot size={46} />
              <strong>Kolejka jest pusta!</strong>
              <span className="queue-sub">
                Wrzuć plik lokalny albo wklej link powyżej, aby odtworzyć go wszystkim w pokoju.
              </span>
            </div>
          ) : (
            <ul className="queue-list">
              {queuedEntries.map((entry, idx) => (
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

                  {canModerate && (
                    <button
                      type="button"
                      className="aero-btn aero-btn-xs"
                      onClick={() => {
                        retroSounds.playClick();
                        onModSkip(entry.id);
                      }}
                    >
                      Usuń
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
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
      )}
    </section>
  );
}
