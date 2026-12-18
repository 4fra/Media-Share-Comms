import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
} from "@media-share/shared";
import type {
  ChatMessage,
  LinkPreviewResponse,
  PlaybackPayload,
  QueueEntry,
  RoomSummary,
  UserPublic,
  VoteSkipState,
} from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { clampImageDisplaySec } from "../../utils/mediaLimits";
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

export interface SubmitLinkPayload {
  url: string;
  title?: string;
  startSec: number;
  endSec: number;
}

export interface SubmitFilePayload {
  file: File;
  title?: string;
  startSec?: number;
  endSec?: number;
  displaySec?: number;
}

export interface IncomingDropFile {
  id: number;
  file: File;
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
  replayingId: string | null;
  activeJobs: ActiveMediaJob[];
  chatMessages: ChatMessage[];
  mediaSubmitting: boolean;
  notice: LcdNotice | null;
  incomingDropFile: IncomingDropFile | null;
  onDismissNotice: () => void;
  onPreviewLink: (url: string) => Promise<LinkPreviewResponse>;
  onSubmitLink: (payload: SubmitLinkPayload) => Promise<boolean>;
  onSelectFile: (payload: SubmitFilePayload) => Promise<boolean>;
  onDismissJob: (jobId: string) => void;
  onRefreshHistory: () => void;
  onReplayHistoryItem: (entry: QueueEntry) => void;
  onCancelQueueEntry: (entryId: string) => void;
  onVoteSkip: () => void;
  onModSkip: (entryId?: string) => void;
  onModClearQueue: () => void;
  onSendChatMessage: (text: string) => boolean;
}

type StagedFileClip = {
  kind: "file";
  file: File;
  objectUrl: string;
  mediaKind: "video" | "audio" | "image";
  title: string;
  durationSec: number | null;
  startSec: number;
  endSec: number;
  displaySec: number;
};

type StagedLinkClip = {
  kind: "link";
  url: string;
  title: string;
  loadingPreview: boolean;
  preview: LinkPreviewResponse | null;
  previewError: string | null;
  durationSec: number | null;
  startSec: number;
  endSec: number;
};

type StagedClip = StagedFileClip | StagedLinkClip;

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.round(durationMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const min = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(min).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx <= 0) {
    return filename;
  }
  return filename.slice(0, idx);
}

function defaultTitleFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return "Klip z linku";
  }
}

function detectFileMediaKind(file: File): "video" | "audio" | "image" {
  if (file.type.startsWith("image/")) {
    return "image";
  }
  if (file.type.startsWith("audio/")) {
    return "audio";
  }
  return "video";
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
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
  replayingId,
  activeJobs,
  chatMessages,
  mediaSubmitting,
  notice,
  incomingDropFile,
  onDismissNotice,
  onPreviewLink,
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
  const [stagedClip, setStagedClip] = useState<StagedClip | null>(null);
  const [showQueueWhileStaged, setShowQueueWhileStaged] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewCurrentSec, setPreviewCurrentSec] = useState(0);
  const [hasUnreadChat, setHasUnreadChat] = useState(false);

  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaPreviewRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const previewReqSeqRef = useRef(0);
  const lastDropIdRef = useRef<number | null>(null);
  const lastRoomIdRef = useRef<string | null>(activeRoom?.id ?? null);
  const lastSeenChatIdRef = useRef<string | null>(
    chatMessages.length > 0 ? chatMessages[chatMessages.length - 1]!.id : null,
  );
  const prevMessageCountRef = useRef<number>(chatMessages.length);

  const roomMaxClipSec = Math.max(
    MIN_VIDEO_DURATION_SEC,
    Math.min(MAX_VIDEO_DURATION_SEC, activeRoom?.maxClipSec ?? MAX_VIDEO_DURATION_SEC),
  );

  // Revoke object URL whenever staged file changes or unmounts
  useEffect(() => {
    if (stagedClip?.kind !== "file") {
      return;
    }
    const url = stagedClip.objectUrl;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [stagedClip?.kind === "file" ? stagedClip.objectUrl : null]);

  const stageLocalFile = useCallback(
    (file: File) => {
      const mediaKind = detectFileMediaKind(file);
      const objectUrl = URL.createObjectURL(file);
      setPreviewPlaying(false);
      setPreviewCurrentSec(0);
      setShowQueueWhileStaged(false);
      setStagedClip({
        kind: "file",
        file,
        objectUrl,
        mediaKind,
        title: stripExtension(file.name).slice(0, 255),
        durationSec: null,
        startSec: 0,
        endSec: roomMaxClipSec,
        displaySec: clampImageDisplaySec(6),
      });
      onChangeTab("queue");
    },
    [onChangeTab, roomMaxClipSec],
  );

  const stageLinkUrl = useCallback(
    (rawUrl: string) => {
      const url = rawUrl.trim();
      if (!url) {
        return;
      }
      const reqId = ++previewReqSeqRef.current;
      setPreviewPlaying(false);
      setPreviewCurrentSec(0);
      setShowQueueWhileStaged(false);
      setStagedClip({
        kind: "link",
        url,
        title: defaultTitleFromUrl(url),
        loadingPreview: true,
        preview: null,
        previewError: null,
        durationSec: null,
        startSec: 0,
        endSec: roomMaxClipSec,
      });
      onChangeTab("queue");

      void onPreviewLink(url)
        .then((preview) => {
          if (previewReqSeqRef.current !== reqId) {
            return;
          }
          const durationSec = preview.durationSec;
          const startSec = roundTenth(Math.max(0, preview.defaultStartSec));
          const maxEnd = durationSec
            ? Math.min(durationSec, startSec + roomMaxClipSec)
            : startSec + roomMaxClipSec;
          const rawEnd = Math.min(preview.defaultEndSec, maxEnd);
          const endSec = roundTenth(
            Math.max(startSec + MIN_VIDEO_DURATION_SEC, rawEnd),
          );
          setStagedClip((prev) => {
            if (!prev || prev.kind !== "link" || prev.url !== url) {
              return prev;
            }
            return {
              ...prev,
              loadingPreview: false,
              preview,
              previewError: null,
              title: preview.title.slice(0, 255),
              durationSec,
              startSec,
              endSec: durationSec ? Math.min(durationSec, endSec) : endSec,
            };
          });
        })
        .catch((err: unknown) => {
          if (previewReqSeqRef.current !== reqId) {
            return;
          }
          const message =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : "Nie udało się pobrać podglądu (nadal możesz wysłać link).";
          setStagedClip((prev) => {
            if (!prev || prev.kind !== "link" || prev.url !== url) {
              return prev;
            }
            return {
              ...prev,
              loadingPreview: false,
              previewError: message,
            };
          });
        });
    },
    [onChangeTab, onPreviewLink, roomMaxClipSec],
  );

  // Stage incoming drag-and-drop files from App.tsx
  useEffect(() => {
    if (!incomingDropFile || incomingDropFile.id === lastDropIdRef.current) {
      return;
    }
    lastDropIdRef.current = incomingDropFile.id;
    stageLocalFile(incomingDropFile.file);
  }, [incomingDropFile, stageLocalFile]);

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

  // Global Ctrl+V paste handler when not typing in an input/textarea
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
        stageLocalFile(mediaFile);
        return;
      }

      const text = clipboard.getData("text")?.trim() ?? "";
      if (/^https?:\/\/\S+/i.test(text)) {
        event.preventDefault();
        setLinkInput(text);
        stageLinkUrl(text);
      }
    };

    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [activeRoom, stageLinkUrl, stageLocalFile]);

  const handleUplinkBarSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkInput.trim();
    if (!trimmed || !activeRoom || mediaSubmitting) {
      return;
    }
    stageLinkUrl(trimmed);
  };

  const updateTrimStart = (nextStartRaw: number) => {
    setStagedClip((prev) => {
      if (!prev || (prev.kind === "file" && prev.mediaKind === "image")) {
        return prev;
      }
      const maxDur = prev.durationSec ?? Math.max(prev.endSec, roomMaxClipSec);
      const safeStart = roundTenth(
        Math.max(0, Math.min(nextStartRaw, Math.max(0, maxDur - MIN_VIDEO_DURATION_SEC))),
      );
      let nextEnd = prev.endSec;
      if (nextEnd - safeStart < MIN_VIDEO_DURATION_SEC) {
        nextEnd = roundTenth(Math.min(maxDur, safeStart + MIN_VIDEO_DURATION_SEC));
      } else if (nextEnd - safeStart > roomMaxClipSec) {
        nextEnd = roundTenth(Math.min(maxDur, safeStart + roomMaxClipSec));
      }
      if (mediaPreviewRef.current) {
        mediaPreviewRef.current.currentTime = safeStart;
      }
      return { ...prev, startSec: safeStart, endSec: nextEnd };
    });
  };

  const updateTrimEnd = (nextEndRaw: number) => {
    setStagedClip((prev) => {
      if (!prev || (prev.kind === "file" && prev.mediaKind === "image")) {
        return prev;
      }
      const maxDur = prev.durationSec ?? Math.max(nextEndRaw, roomMaxClipSec);
      const clampedEnd = roundTenth(
        Math.max(MIN_VIDEO_DURATION_SEC, Math.min(nextEndRaw, maxDur)),
      );
      let nextStart = prev.startSec;
      if (clampedEnd - nextStart < MIN_VIDEO_DURATION_SEC) {
        nextStart = roundTenth(Math.max(0, clampedEnd - MIN_VIDEO_DURATION_SEC));
      } else if (clampedEnd - nextStart > roomMaxClipSec) {
        nextStart = roundTenth(Math.max(0, clampedEnd - roomMaxClipSec));
      }
      return { ...prev, startSec: nextStart, endSec: clampedEnd };
    });
  };

  const handleTogglePreviewPlay = () => {
    const el = mediaPreviewRef.current;
    if (!el || !stagedClip) {
      return;
    }
    if (el.paused) {
      if (stagedClip.kind !== "file" || stagedClip.mediaKind !== "image") {
        if (el.currentTime < stagedClip.startSec || el.currentTime >= stagedClip.endSec) {
          el.currentTime = stagedClip.startSec;
        }
      }
      void el.play().catch(() => {
        // Ignore browser autoplay rejection.
      });
    } else {
      el.pause();
    }
  };

  const handleConfirmStagedSend = async () => {
    if (!stagedClip || !activeRoom || mediaSubmitting) {
      return;
    }
    const cleanTitle = stagedClip.title.trim() || undefined;
    let ok = false;

    if (stagedClip.kind === "file") {
      if (stagedClip.mediaKind === "image") {
        ok = await onSelectFile({
          file: stagedClip.file,
          title: cleanTitle,
          displaySec: clampImageDisplaySec(stagedClip.displaySec),
        });
      } else {
        const startSec = roundTenth(Math.max(0, stagedClip.startSec));
        const endSec = roundTenth(
          Math.max(
            startSec + MIN_VIDEO_DURATION_SEC,
            Math.min(startSec + roomMaxClipSec, stagedClip.endSec),
          ),
        );
        ok = await onSelectFile({
          file: stagedClip.file,
          title: cleanTitle,
          startSec,
          endSec,
        });
      }
    } else {
      const startSec = roundTenth(Math.max(0, stagedClip.startSec));
      const endSec = roundTenth(
        Math.max(
          startSec + MIN_VIDEO_DURATION_SEC,
          Math.min(startSec + roomMaxClipSec, stagedClip.endSec),
        ),
      );
      ok = await onSubmitLink({
        url: stagedClip.url,
        title: cleanTitle,
        startSec,
        endSec,
      });
    }

    if (ok) {
      setStagedClip(null);
      setLinkInput("");
      setPreviewPlaying(false);
      setPreviewCurrentSec(0);
    }
  };

  const handleCancelStaged = () => {
    previewReqSeqRef.current += 1;
    setStagedClip(null);
    setPreviewPlaying(false);
    setPreviewCurrentSec(0);
  };

  const hasVotedSkip = voteSkip
    ? voteSkip.voterUserIds.includes(currentUser.id)
    : false;

  const lcdLabel =
    activeTab === "queue"
      ? stagedClip
        ? "Podgląd i przycinanie"
        : "Kolejka"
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

  const renderQueueRows = () => {
    if (queue.length === 0) {
      return (
        <div className="hw-lcd-dim" style={{ padding: "12px 4px", fontSize: 11 }}>
          Kolejka jest pusta. Wklej link lub dodaj plik poniżej.
        </div>
      );
    }
    return queue.map((entry, idx) => {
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
          <span className="hw-lcd-dim">{String(idx + 1).padStart(2, "0")}</span>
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
    });
  };

  return (
    <ChassisPlate
      variant="matte"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        padding: 7,
        display: "flex",
        flexDirection: "column",
        gap: 6,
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
        ) : activeTab === "queue" && stagedClip ? (
          /* Pre-Send Preview, Naming & Trimming Editor inside Main LCD */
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
            <div
              className="hw-lcd-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 7,
                paddingRight: 2,
              }}
            >
              {/* Media Preview Stage */}
              <div
                style={{
                  backgroundColor: "rgba(5, 7, 6, 0.78)",
                  border: "1px solid rgba(245, 166, 35, 0.24)",
                  borderRadius: 3,
                  padding: 6,
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  flexShrink: 0,
                }}
              >
                {stagedClip.kind === "file" && stagedClip.mediaKind === "image" ? (
                  <img
                    src={stagedClip.objectUrl}
                    alt={stagedClip.title}
                    style={{
                      width: "100%",
                      maxHeight: 150,
                      objectFit: "contain",
                      borderRadius: 2,
                      background: "#050607",
                    }}
                  />
                ) : stagedClip.kind === "file" && stagedClip.mediaKind === "video" ? (
                  <video
                    ref={(el) => {
                      mediaPreviewRef.current = el;
                    }}
                    src={stagedClip.objectUrl}
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        const roundedDur = roundTenth(dur);
                        setStagedClip((prev) => {
                          if (!prev || prev.kind !== "file") {
                            return prev;
                          }
                          return {
                            ...prev,
                            durationSec: roundedDur,
                            startSec: 0,
                            endSec: roundTenth(Math.min(roundedDur, roomMaxClipSec)),
                          };
                        });
                      }
                    }}
                    onPlay={() => setPreviewPlaying(true)}
                    onPause={() => setPreviewPlaying(false)}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setPreviewCurrentSec(t);
                      if (t >= stagedClip.endSec) {
                        e.currentTarget.pause();
                        e.currentTarget.currentTime = stagedClip.startSec;
                      }
                    }}
                    style={{
                      width: "100%",
                      maxHeight: 150,
                      objectFit: "contain",
                      borderRadius: 2,
                      background: "#050607",
                    }}
                  />
                ) : stagedClip.kind === "file" && stagedClip.mediaKind === "audio" ? (
                  <audio
                    ref={(el) => {
                      mediaPreviewRef.current = el;
                    }}
                    src={stagedClip.objectUrl}
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        const roundedDur = roundTenth(dur);
                        setStagedClip((prev) => {
                          if (!prev || prev.kind !== "file") {
                            return prev;
                          }
                          return {
                            ...prev,
                            durationSec: roundedDur,
                            startSec: 0,
                            endSec: roundTenth(Math.min(roundedDur, roomMaxClipSec)),
                          };
                        });
                      }
                    }}
                    onPlay={() => setPreviewPlaying(true)}
                    onPause={() => setPreviewPlaying(false)}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setPreviewCurrentSec(t);
                      if (t >= stagedClip.endSec) {
                        e.currentTarget.pause();
                        e.currentTarget.currentTime = stagedClip.startSec;
                      }
                    }}
                  />
                ) : stagedClip.kind === "link" && stagedClip.preview?.previewStreamUrl ? (
                  <video
                    ref={(el) => {
                      mediaPreviewRef.current = el;
                    }}
                    src={stagedClip.preview.previewStreamUrl}
                    poster={stagedClip.preview.thumbnailUrl ?? undefined}
                    playsInline
                    preload="metadata"
                    onPlay={() => setPreviewPlaying(true)}
                    onPause={() => setPreviewPlaying(false)}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setPreviewCurrentSec(t);
                      if (t >= stagedClip.endSec) {
                        e.currentTarget.pause();
                        e.currentTarget.currentTime = stagedClip.startSec;
                      }
                    }}
                    style={{
                      width: "100%",
                      maxHeight: 145,
                      objectFit: "contain",
                      borderRadius: 2,
                      background: "#050607",
                    }}
                  />
                ) : stagedClip.kind === "link" && stagedClip.preview?.thumbnailUrl ? (
                  <img
                    src={stagedClip.preview.thumbnailUrl}
                    alt={stagedClip.title}
                    style={{
                      width: "100%",
                      maxHeight: 130,
                      objectFit: "contain",
                      borderRadius: 2,
                      background: "#050607",
                    }}
                  />
                ) : (
                  <div
                    className="hw-lcd-dim"
                    style={{
                      padding: "10px 6px",
                      fontSize: 10,
                      textAlign: "center",
                      wordBreak: "break-all",
                    }}
                  >
                    {stagedClip.kind === "link" && stagedClip.loadingPreview
                      ? "Pobieranie informacji o linku..."
                      : stagedClip.kind === "link"
                        ? stagedClip.url
                        : stagedClip.file.name}
                  </div>
                )}

                {/* Play/Pause & Time Readout for playable media */}
                {((stagedClip.kind === "file" && stagedClip.mediaKind !== "image") ||
                  (stagedClip.kind === "link" && Boolean(stagedClip.preview?.previewStreamUrl))) && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <TactileKey
                      type="button"
                      onClick={handleTogglePreviewPlay}
                      style={{
                        minHeight: 22,
                        padding: "1px 8px",
                        fontSize: 9,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {previewPlaying ? "Pauza" : "Odtwórz"}
                    </TactileKey>
                    <span className="hw-lcd-dim" style={{ fontSize: 10 }}>
                      {formatSeconds(previewCurrentSec)}
                      {stagedClip.durationSec
                        ? ` / ${formatSeconds(stagedClip.durationSec)}`
                        : ""}
                    </span>
                  </div>
                )}

                {stagedClip.kind === "link" && stagedClip.previewError && (
                  <div style={{ fontSize: 10, color: "#ff9c95" }}>
                    {stagedClip.previewError}
                  </div>
                )}
              </div>

              {/* Custom Title Input (Nazwa) */}
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <label
                  htmlFor="staged-clip-title"
                  className="hw-lcd-dim"
                  style={{ fontSize: 10, textTransform: "uppercase" }}
                >
                  Nazwa
                </label>
                <input
                  id="staged-clip-title"
                  type="text"
                  maxLength={255}
                  value={stagedClip.title}
                  onChange={(e) => {
                    const nextTitle = e.target.value;
                    setStagedClip((prev) =>
                      prev ? { ...prev, title: nextTitle } : prev,
                    );
                  }}
                  placeholder="Nazwa klipu..."
                  className="hw-recessed"
                  style={{
                    height: 28,
                    padding: "0 8px",
                    color: "#ffd27d",
                    fontFamily: "var(--hw-font-mono)",
                    fontSize: 11,
                    outline: "none",
                  }}
                />
              </div>

              {/* Trim Controls (Przytnij) or Image Display Duration */}
              {stagedClip.kind === "file" && stagedClip.mediaKind === "image" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 10,
                    }}
                  >
                    <span className="hw-lcd-dim" style={{ textTransform: "uppercase" }}>
                      Czas wyświetlania
                    </span>
                    <span>{stagedClip.displaySec}s</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={15}
                    step={1}
                    value={stagedClip.displaySec}
                    onChange={(e) => {
                      const val = clampImageDisplaySec(Number(e.target.value));
                      setStagedClip((prev) =>
                        prev && prev.kind === "file"
                          ? { ...prev, displaySec: val }
                          : prev,
                      );
                    }}
                    className="hw-fader-input"
                  />
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 10,
                    }}
                  >
                    <span className="hw-lcd-dim" style={{ textTransform: "uppercase" }}>
                      Przytnij (sekundy)
                    </span>
                    <span>
                      Długość:{" "}
                      {roundTenth(
                        Math.max(0, stagedClip.endSec - stagedClip.startSec),
                      )}
                      s / maks. {roomMaxClipSec}s
                    </span>
                  </div>

                  {/* Start / End numeric inputs */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 6,
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 10,
                      }}
                    >
                      <span className="hw-lcd-dim">Od:</span>
                      <input
                        type="number"
                        min={0}
                        max={
                          stagedClip.durationSec
                            ? Math.max(0, stagedClip.durationSec - MIN_VIDEO_DURATION_SEC)
                            : undefined
                        }
                        step={0.5}
                        value={stagedClip.startSec}
                        onChange={(e) => updateTrimStart(Number(e.target.value) || 0)}
                        className="hw-recessed"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: 26,
                          padding: "0 6px",
                          color: "#ffd27d",
                          fontFamily: "var(--hw-font-mono)",
                          fontSize: 11,
                          outline: "none",
                        }}
                      />
                    </label>

                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 10,
                      }}
                    >
                      <span className="hw-lcd-dim">Do:</span>
                      <input
                        type="number"
                        min={MIN_VIDEO_DURATION_SEC}
                        max={stagedClip.durationSec ?? undefined}
                        step={0.5}
                        value={stagedClip.endSec}
                        onChange={(e) =>
                          updateTrimEnd(Number(e.target.value) || MIN_VIDEO_DURATION_SEC)
                        }
                        className="hw-recessed"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: 26,
                          padding: "0 6px",
                          color: "#ffd27d",
                          fontFamily: "var(--hw-font-mono)",
                          fontSize: 11,
                          outline: "none",
                        }}
                      />
                    </label>
                  </div>

                  {/* Quick Range Sliders when total duration is known */}
                  {stagedClip.durationSec !== null && stagedClip.durationSec > MIN_VIDEO_DURATION_SEC && (
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 6,
                      }}
                    >
                      <input
                        type="range"
                        aria-label="Początek przycięcia"
                        min={0}
                        max={Math.max(0, stagedClip.durationSec - MIN_VIDEO_DURATION_SEC)}
                        step={0.1}
                        value={stagedClip.startSec}
                        onChange={(e) => updateTrimStart(Number(e.target.value))}
                        className="hw-fader-input"
                      />
                      <input
                        type="range"
                        aria-label="Koniec przycięcia"
                        min={MIN_VIDEO_DURATION_SEC}
                        max={stagedClip.durationSec}
                        step={0.1}
                        value={stagedClip.endSec}
                        onChange={(e) => updateTrimEnd(Number(e.target.value))}
                        className="hw-fader-input"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Editor Confirm / Cancel Keys */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 2 }}>
                <TactileKey
                  type="button"
                  variant="primary"
                  disabled={!activeRoom || mediaSubmitting}
                  onClick={() => void handleConfirmStagedSend()}
                  style={{
                    flex: 1,
                    minHeight: 30,
                    fontSize: 10,
                    whiteSpace: "nowrap",
                  }}
                >
                  {mediaSubmitting ? "Wysyłanie..." : "Wyślij"}
                </TactileKey>

                <TactileKey
                  type="button"
                  disabled={mediaSubmitting}
                  onClick={handleCancelStaged}
                  style={{
                    minHeight: 30,
                    padding: "2px 10px",
                    fontSize: 10,
                    whiteSpace: "nowrap",
                  }}
                >
                  Anuluj
                </TactileKey>
              </div>

              {/* Compact Collapsible Queue Peek when staged */}
              {queue.length > 0 && (
                <div
                  style={{
                    borderTop: "1px solid rgba(245, 166, 35, 0.18)",
                    paddingTop: 5,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setShowQueueWhileStaged((prev) => !prev)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#f5a623",
                      fontFamily: "var(--hw-font-mono)",
                      fontSize: 10,
                      textAlign: "left",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    {`Kolejka (${queue.length}) ${showQueueWhileStaged ? "▴" : "▾"}`}
                  </button>
                  {showQueueWhileStaged && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      {renderQueueRows()}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Full-height Queue or History Table inside Main LCD */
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
                renderQueueRows()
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

      {/* Queue Controls Strip (no 3-slot limit UI) */}
      {activeTab === "queue" && (nowPlaying || (canModerate && queue.length > 0)) && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 5,
            flexShrink: 0,
          }}
        >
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
        onSubmit={handleUplinkBarSubmit}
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
              stageLocalFile(file);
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
          Podgląd
        </TactileKey>
      </form>
    </ChassisPlate>
  );
}
