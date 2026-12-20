import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHAT_MESSAGE_MAX_LENGTH,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  detectMediaProvider,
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
import { analyzeMediaLinkInput } from "../../utils/mediaProviderUi";
import type { ActiveMediaJob } from "../MediaComposer";
import { LcdBay } from "../hardware/LcdBay";
import { LedPip } from "../hardware/LedPip";
import { TactileKey } from "../hardware/TactileKey";
import { CommsTerminal } from "./CommsTerminal";

export type HandheldLcdTab = "media" | "chat";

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
  const [chatDraft, setChatDraft] = useState("");
  const [stagedClip, setStagedClip] = useState<StagedClip | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewCurrentSec, setPreviewCurrentSec] = useState(0);
  const [hasUnreadChat, setHasUnreadChat] = useState(false);
  const [copiedErrorToast, setCopiedErrorToast] = useState(false);

  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const chatTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaPreviewRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const previewReqSeqRef = useRef(0);
  const copiedToastTimerRef = useRef<number | null>(null);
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

  // Auto-refresh history when MED view is active or room changes
  useEffect(() => {
    if (activeTab === "media" && activeRoom) {
      onRefreshHistory();
    }
  }, [activeTab, activeRoom?.id]);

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

  const linkDetection = useMemo(
    () => analyzeMediaLinkInput(linkInput),
    [linkInput],
  );

  // Stage local file and ensure MED tab is active so preview + trim controls are visible
  const stageLocalFile = useCallback(
    (file: File) => {
      const mediaKind = detectFileMediaKind(file);
      const objectUrl = URL.createObjectURL(file);
      previewReqSeqRef.current += 1;
      setLinkInput("");
      setPreviewPlaying(false);
      setPreviewCurrentSec(0);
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
      if (activeTab !== "media") {
        onChangeTab("media");
      }
    },
    [activeTab, onChangeTab, roomMaxClipSec],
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
      if (activeTab !== "media") {
        onChangeTab("media");
      }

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
    [activeTab, onChangeTab, onPreviewLink, roomMaxClipSec],
  );

  // Auto-stage supported links typed/pasted into the MED input, and revert to History when cleared or invalid
  useEffect(() => {
    if (!activeRoom) {
      return;
    }

    if (linkDetection.status === "detected") {
      if (
        stagedClip?.kind === "link" &&
        stagedClip.url === linkDetection.normalizedUrl
      ) {
        return;
      }
      const timer = window.setTimeout(() => {
        stageLinkUrl(linkDetection.normalizedUrl);
      }, 250);
      return () => {
        window.clearTimeout(timer);
      };
    }

    if (stagedClip?.kind === "link") {
      previewReqSeqRef.current += 1;
      setStagedClip(null);
      setPreviewPlaying(false);
      setPreviewCurrentSec(0);
    }
  }, [activeRoom, linkDetection, stagedClip, stageLinkUrl]);

  // Stage incoming drag-and-drop files from App.tsx
  useEffect(() => {
    if (!incomingDropFile || incomingDropFile.id === lastDropIdRef.current) {
      return;
    }
    lastDropIdRef.current = incomingDropFile.id;
    stageLocalFile(incomingDropFile.file);
  }, [incomingDropFile, stageLocalFile]);

  // Track unread chat messages arriving while on MED view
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
      if (text.length > 0 && !/\s/.test(text) && detectMediaProvider(text) !== null) {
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
    if (!activeRoom || mediaSubmitting) {
      return;
    }
    if (linkDetection.status === "detected") {
      if (
        stagedClip?.kind !== "link" ||
        stagedClip.url !== linkDetection.normalizedUrl
      ) {
        stageLinkUrl(linkDetection.normalizedUrl);
      }
    }
  };

  const handleLinkInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!activeRoom || mediaSubmitting) {
      return;
    }
    const clipboard = e.clipboardData;
    const files = Array.from(clipboard.files ?? []);
    const mediaFile = files.find(
      (file) =>
        file.type.startsWith("video/") ||
        file.type.startsWith("image/") ||
        file.type.startsWith("audio/"),
    );
    if (mediaFile) {
      e.preventDefault();
      stageLocalFile(mediaFile);
      return;
    }

    const pastedText = clipboard.getData("text");
    const parsed = analyzeMediaLinkInput(pastedText);
    if (parsed.status === "detected") {
      e.preventDefault();
      setLinkInput(parsed.normalizedUrl);
      stageLinkUrl(parsed.normalizedUrl);
    }
  };

  const submitChatDraft = () => {
    const trimmed = chatDraft.trim();
    if (!trimmed || !activeRoom || wsStatus !== "connected") {
      return;
    }
    if (onSendChatMessage(trimmed)) {
      setChatDraft("");
      window.requestAnimationFrame(() => {
        chatTextareaRef.current?.focus();
      });
    }
  };

  const handleChatBarSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitChatDraft();
  };

  const handleChatKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitChatDraft();
    }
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
    const clip = stagedClip;
    const cleanTitle = clip.title.trim() || undefined;

    previewReqSeqRef.current += 1;
    setStagedClip(null);
    setLinkInput("");
    setPreviewPlaying(false);
    setPreviewCurrentSec(0);

    if (clip.kind === "file") {
      if (clip.mediaKind === "image") {
        await onSelectFile({
          file: clip.file,
          title: cleanTitle,
          displaySec: clampImageDisplaySec(clip.displaySec),
        });
      } else {
        const startSec = roundTenth(Math.max(0, clip.startSec));
        const endSec = roundTenth(
          Math.max(
            startSec + MIN_VIDEO_DURATION_SEC,
            Math.min(startSec + roomMaxClipSec, clip.endSec),
          ),
        );
        await onSelectFile({
          file: clip.file,
          title: cleanTitle,
          startSec,
          endSec,
        });
      }
    } else {
      const startSec = roundTenth(Math.max(0, clip.startSec));
      const endSec = roundTenth(
        Math.max(
          startSec + MIN_VIDEO_DURATION_SEC,
          Math.min(startSec + roomMaxClipSec, clip.endSec),
        ),
      );
      await onSubmitLink({
        url: clip.url,
        title: cleanTitle,
        startSec,
        endSec,
      });
    }
  };

  const handleCancelStaged = () => {
    previewReqSeqRef.current += 1;
    setStagedClip(null);
    setLinkInput("");
    setPreviewPlaying(false);
    setPreviewCurrentSec(0);
  };

  const hasVotedSkip = voteSkip
    ? voteSkip.voterUserIds.includes(currentUser.id)
    : false;

  // Combine notice + active media job into a single floating non-shifting overlay inside LCD
  const activeJobBanner = activeJobs[0] ?? null;
  const floatingOverlay: {
    kind: "error" | "info";
    text: string;
    onDismiss: () => void;
  } | null = notice
    ? { kind: notice.kind, text: notice.text, onDismiss: onDismissNotice }
    : activeJobBanner
      ? {
          kind: activeJobBanner.status === "failed" ? "error" : "info",
          text: `${activeJobBanner.title ?? activeJobBanner.stage ?? activeJobBanner.status}${
            activeJobBanner.errorMessage ? ` (${activeJobBanner.errorMessage})` : ""
          }`,
          onDismiss: () => onDismissJob(activeJobBanner.jobId),
        }
      : null;

  // Floating Non-Shifting Status / Error / Knob OSD Toast at Top of Top LCD
  const handleToastClick = () => {
    if (!floatingOverlay || floatingOverlay.kind !== "error") {
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(floatingOverlay.text).then(() => {
        setCopiedErrorToast(true);
        if (copiedToastTimerRef.current !== null) {
          window.clearTimeout(copiedToastTimerRef.current);
        }
        copiedToastTimerRef.current = window.setTimeout(() => {
          setCopiedErrorToast(false);
          copiedToastTimerRef.current = null;
        }, 900);
      });
    }
  };

  useEffect(() => {
    return () => {
      if (copiedToastTimerRef.current !== null) {
        window.clearTimeout(copiedToastTimerRef.current);
      }
    };
  }, []);

  const hasActiveMediaBlock = nowPlaying !== null || queue.length > 0;

  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        gap: 7,
      }}
    >
      {/* Hidden File Picker (always mounted for media staging) */}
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

      {/* Rigid Dual Equal-Height Amber LCDs (50% / 50% fixed across MED and MSG) */}
      <div className="hw-dual-lcd-grid">
        {/* TOP LCD — MED: Preview (when staged) or Queue+History | MSG: Message History */}
        <LcdBay flush>
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              position: "relative",
              padding: "8px 9px",
            }}
          >
            {activeTab === "chat" ? (
              <CommsTerminal messages={chatMessages} />
            ) : stagedClip ? (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  overflow: "hidden",
                }}
              >
                {/* Media Preview Stage (fills top LCD proportionally, controls overlaid) */}
                <div
                  style={{
                    position: "relative",
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    backgroundColor: "rgba(5, 7, 6, 0.82)",
                    border: "1px solid rgba(245, 166, 35, 0.24)",
                    borderRadius: 3,
                    padding: 5,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  {stagedClip.kind === "file" && stagedClip.mediaKind === "image" ? (
                    <img
                      src={stagedClip.objectUrl}
                      alt={stagedClip.title}
                      style={{
                        maxWidth: "100%",
                        maxHeight: "100%",
                        width: "100%",
                        height: "100%",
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
                        maxWidth: "100%",
                        maxHeight: "100%",
                        width: "100%",
                        height: "100%",
                        objectFit: "contain",
                        borderRadius: 2,
                        background: "#050607",
                      }}
                    />
                  ) : stagedClip.kind === "file" && stagedClip.mediaKind === "audio" ? (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 6,
                        padding: 8,
                        textAlign: "center",
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#ffd27d" }}>
                        AUDIO · {stagedClip.file.name}
                      </span>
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
                    </div>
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
                        maxWidth: "100%",
                        maxHeight: "100%",
                        width: "100%",
                        height: "100%",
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
                        maxWidth: "100%",
                        maxHeight: "100%",
                        width: "100%",
                        height: "100%",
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
                        ? "Pobieranie podglądu linku..."
                        : stagedClip.kind === "link"
                          ? stagedClip.url
                          : stagedClip.file.name}
                    </div>
                  )}

                  {((stagedClip.kind === "file" && stagedClip.mediaKind !== "image") ||
                    (stagedClip.kind === "link" &&
                      Boolean(stagedClip.preview?.previewStreamUrl))) && (
                    <div
                      style={{
                        position: "absolute",
                        left: 6,
                        right: 6,
                        bottom: 6,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        pointerEvents: "none",
                        zIndex: 2,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          color: "#ffd27d",
                          backgroundColor: "rgba(8, 11, 9, 0.78)",
                          border: "1px solid rgba(245, 166, 35, 0.28)",
                          borderRadius: 3,
                          padding: "2px 6px",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatSeconds(previewCurrentSec)}
                        {stagedClip.durationSec
                          ? ` / ${formatSeconds(stagedClip.durationSec)}`
                          : ""}
                      </span>

                      <TactileKey
                        type="button"
                        onClick={handleTogglePreviewPlay}
                        aria-label={previewPlaying ? "Pauza" : "Odtwórz"}
                        title={previewPlaying ? "Pauza" : "Odtwórz"}
                        style={{
                          pointerEvents: "auto",
                          minHeight: 24,
                          minWidth: 28,
                          padding: "2px 8px",
                          fontSize: 11,
                          lineHeight: 1,
                          whiteSpace: "nowrap",
                          backgroundColor: "rgba(22, 26, 30, 0.9)",
                        }}
                      >
                        {previewPlaying ? "❚❚" : "▶︎"}
                      </TactileKey>
                    </div>
                  )}
                </div>

                {stagedClip.kind === "link" && stagedClip.previewError && (
                  <div style={{ fontSize: 10, color: "#ff9c95", flexShrink: 0 }}>
                    {stagedClip.previewError}
                  </div>
                )}
              </div>
            ) : (
              /* Unified MED View (Active Playback / Queue + History in one scrollable LCD) */
            <div
              className="hw-lcd-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 8,
                paddingRight: 2,
              }}
            >
              {/* 1. Compact Active Playback / Queue Block (only when playing or queued) */}
              {hasActiveMediaBlock && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div
                    className="hw-lcd-dim"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      fontSize: 10,
                      borderBottom: "1px solid rgba(245, 166, 35, 0.2)",
                      paddingBottom: 3,
                    }}
                  >
                    <span>
                      {nowPlaying ? "Teraz gra" : `Kolejka (${queue.length})`}
                    </span>
                    {canModerate && queue.length > 0 && (
                      <button
                        type="button"
                        onClick={onModClearQueue}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#e55248",
                          fontFamily: "var(--hw-font-mono)",
                          fontSize: 10,
                          cursor: "pointer",
                          padding: 0,
                          textDecoration: "underline",
                        }}
                      >
                        Wyczyść
                      </button>
                    )}
                  </div>

                  {/* Active Now-Playing Row */}
                  {nowPlaying && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "5px 6px",
                        backgroundColor: "rgba(245, 166, 35, 0.14)",
                        borderLeft: "2px solid #f5a623",
                        fontSize: 11,
                      }}
                    >
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          color: "#ffd27d",
                          fontWeight: 700,
                        }}
                        title={nowPlaying.title}
                      >
                        ▶ {nowPlaying.title}
                      </span>
                      <button
                        type="button"
                        disabled={voteSkipSubmitting || hasVotedSkip}
                        onClick={canModerate ? () => onModSkip() : onVoteSkip}
                        style={{
                          background: "rgba(245, 166, 35, 0.16)",
                          border: "1px solid rgba(245, 166, 35, 0.35)",
                          borderRadius: 2,
                          color: "#ffd27d",
                          fontFamily: "var(--hw-font-mono)",
                          fontSize: 9,
                          padding: "1px 6px",
                          cursor:
                            voteSkipSubmitting || hasVotedSkip ? "default" : "pointer",
                          opacity: voteSkipSubmitting || hasVotedSkip ? 0.5 : 1,
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        {voteSkip && !canModerate
                          ? `Pomiń ${voteSkip.votes}/${voteSkip.required}`
                          : "Pomiń"}
                      </button>
                    </div>
                  )}

                  {/* Queued Entries */}
                  {queue.map((entry, idx) => {
                    const isOwn = entry.media.sender.id === currentUser.id;
                    const isPlaying = nowPlaying?.queueEntryId === entry.id;
                    if (isPlaying) {
                      return null;
                    }
                    return (
                      <div
                        key={entry.id}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "22px 1fr 40px 64px",
                          gap: 6,
                          alignItems: "center",
                          padding: "3px 4px",
                          borderLeft: "2px solid rgba(122, 83, 20, 0.35)",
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
                  })}
                </div>
              )}

              {/* 2. Full History List Directly Underneath */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div
                  className="hw-lcd-dim"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "22px 1fr 40px 58px",
                    gap: 6,
                    fontSize: 10,
                    borderBottom: "1px solid rgba(245, 166, 35, 0.18)",
                    paddingBottom: 3,
                  }}
                >
                  <span>#</span>
                  <span>Historia</span>
                  <span>Czas</span>
                  <span style={{ textAlign: "right" }}>Akcja</span>
                </div>

                {historyError ? (
                  <div style={{ color: "#e55248", padding: "8px 4px", fontSize: 11 }}>
                    {historyError}
                  </div>
                ) : historyLoading && history.length === 0 ? (
                  <div className="hw-lcd-dim" style={{ padding: "8px 4px", fontSize: 11 }}>
                    Ładowanie historii...
                  </div>
                ) : history.length === 0 ? (
                  <div className="hw-lcd-dim" style={{ padding: "8px 4px", fontSize: 11 }}>
                    Brak klipów w historii. Wklej link lub dodaj plik poniżej.
                  </div>
                ) : (
                  history.map((entry, idx) => (
                    <div
                      key={entry.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "22px 1fr 40px 58px",
                        gap: 6,
                        alignItems: "center",
                        padding: "3px 4px",
                        borderLeft: "2px solid rgba(122, 83, 20, 0.28)",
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

          {/* Floating Non-Shifting Status / Error / Knob OSD Toast at Top of Top LCD */}
          {floatingOverlay && (
            <div
              role={floatingOverlay.kind === "error" ? "alert" : "status"}
              title={floatingOverlay.kind === "error" ? floatingOverlay.text : undefined}
              onClick={handleToastClick}
              className={`hw-lcd-toast${
                floatingOverlay.kind === "error" ? " hw-lcd-toast--error" : ""
              }`}
            >
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  minWidth: 0,
                  flex: 1,
                }}
              >
                {copiedErrorToast && floatingOverlay.kind === "error"
                  ? "Skopiowano treść błędu do schowka"
                  : floatingOverlay.text}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  floatingOverlay.onDismiss();
                }}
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
        </div>
      </LcdBay>

      {/* BOTTOM LCD — MED: Link Input + Provider Indicator + Trim/Controls | MSG: 2-line Textarea + Wyślij */}
      <LcdBay flush>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            padding: "8px 9px",
          }}
        >
          {activeTab === "media" ? (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                gap: 6,
                overflow: "hidden",
              }}
            >
              {/* Link Input + Plik Button Row Inside Bottom LCD */}
              <form
                onSubmit={handleUplinkBarSubmit}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                  flexShrink: 0,
                }}
              >
                <input
                  ref={linkInputRef}
                  type="text"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  onPaste={handleLinkInputPaste}
                  placeholder="Wklej link lub Ctrl+V..."
                  aria-label="Link do mediów"
                  disabled={!activeRoom || mediaSubmitting}
                  className="hw-lcd-input"
                  style={{ flex: 1, minWidth: 0 }}
                />

                <TactileKey
                  type="button"
                  disabled={!activeRoom || mediaSubmitting}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    minHeight: 30,
                    padding: "2px 10px",
                    fontSize: 9.5,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  Plik
                </TactileKey>
              </form>

              {/* Service / Source Indicator */}
              {stagedClip?.kind === "file" ? (
                <div className="hw-provider-pill hw-provider-pill--file" role="status">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexShrink: 0,
                    }}
                  >
                    <span
                      className="hw-provider-dot"
                      style={{
                        backgroundColor: "#f5a623",
                        boxShadow: "0 0 6px rgba(245, 166, 35, 0.8)",
                      }}
                    />
                    <span
                      style={{
                        fontWeight: 700,
                        whiteSpace: "nowrap",
                      }}
                    >
                      PLIK ·{" "}
                      {stagedClip.mediaKind === "image"
                        ? "OBRAZ"
                        : stagedClip.mediaKind === "audio"
                          ? "AUDIO"
                          : "WIDEO"}
                    </span>
                  </div>
                  <span
                    className="hw-lcd-dim"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      textAlign: "right",
                    }}
                    title={stagedClip.file.name}
                  >
                    {stagedClip.file.name}
                  </span>
                </div>
              ) : linkDetection.status === "detected" ? (
                <div
                  className="hw-provider-pill hw-provider-pill--detected"
                  role="status"
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      minWidth: 0,
                    }}
                  >
                    <span
                      className="hw-provider-dot"
                      style={{
                        backgroundColor: linkDetection.provider.accentColor,
                        boxShadow: `0 0 6px ${linkDetection.provider.accentColor}`,
                      }}
                    />
                    <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                      {linkDetection.provider.label.toUpperCase()}
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 9.5,
                      color: "#9de8b8",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {stagedClip?.kind === "link" && stagedClip.loadingPreview
                      ? "Wykryto · pobieranie..."
                      : "Wykryto serwis · gotowy"}
                  </span>
                </div>
              ) : linkDetection.status === "unsupported" ? (
                <div
                  className="hw-provider-pill hw-provider-pill--unsupported"
                  role="status"
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      className="hw-provider-dot"
                      style={{ backgroundColor: "#d43f35" }}
                    />
                    <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                      Nieobsługiwany link
                    </span>
                  </div>
                  <span style={{ fontSize: 9.5, opacity: 0.85, whiteSpace: "nowrap" }}>
                    YT · TT · Reddit · FB
                  </span>
                </div>
              ) : (
                <div className="hw-provider-pill" role="status">
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      className="hw-provider-dot"
                      style={{ backgroundColor: "rgba(245, 166, 35, 0.28)" }}
                    />
                    <span style={{ whiteSpace: "nowrap" }}>Oczekuje na link</span>
                  </div>
                  <span style={{ fontSize: 9.5, whiteSpace: "nowrap" }}>
                    YT · TT · Reddit · FB
                  </span>
                </div>
              )}

              {/* Middle Scrollable Zone: Trim/Title Controls when Staged, or Idle Hint */}
              <div
                className="hw-lcd-scroll"
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: stagedClip ? "flex-start" : "center",
                  gap: 6,
                  paddingRight: 2,
                }}
              >
                {stagedClip ? (
                  <>
                    {/* Compact Inline Nazwa Input */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexShrink: 0,
                      }}
                    >
                      <label
                        htmlFor="staged-clip-title"
                        className="hw-lcd-dim"
                        style={{ fontSize: 10, whiteSpace: "nowrap" }}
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
                        className="hw-lcd-input"
                        style={{ flex: 1, minWidth: 0, height: 26 }}
                      />
                    </div>

                    {/* Compact Trim Controls (Od – Do) or Image Duration */}
                    {stagedClip.kind === "file" && stagedClip.mediaKind === "image" ? (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 3,
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            fontSize: 10,
                          }}
                        >
                          <span className="hw-lcd-dim">Czas wyświetlania</span>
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
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                            fontSize: 10,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <span className="hw-lcd-dim">Od</span>
                            <input
                              type="number"
                              min={0}
                              max={
                                stagedClip.durationSec
                                  ? Math.max(
                                      0,
                                      stagedClip.durationSec - MIN_VIDEO_DURATION_SEC,
                                    )
                                  : undefined
                              }
                              step={0.5}
                              value={stagedClip.startSec}
                              onChange={(e) =>
                                updateTrimStart(Number(e.target.value) || 0)
                              }
                              className="hw-lcd-input"
                              style={{ width: 54, height: 24, padding: "0 5px" }}
                            />
                            <span className="hw-lcd-dim">– Do</span>
                            <input
                              type="number"
                              min={MIN_VIDEO_DURATION_SEC}
                              max={stagedClip.durationSec ?? undefined}
                              step={0.5}
                              value={stagedClip.endSec}
                              onChange={(e) =>
                                updateTrimEnd(
                                  Number(e.target.value) || MIN_VIDEO_DURATION_SEC,
                                )
                              }
                              className="hw-lcd-input"
                              style={{ width: 54, height: 24, padding: "0 5px" }}
                            />
                          </div>
                          <span style={{ whiteSpace: "nowrap" }}>
                            {roundTenth(
                              Math.max(0, stagedClip.endSec - stagedClip.startSec),
                            )}
                            s / {roomMaxClipSec}s
                          </span>
                        </div>

                        {stagedClip.durationSec !== null &&
                          stagedClip.durationSec > MIN_VIDEO_DURATION_SEC && (
                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "1fr 1fr",
                                gap: 8,
                              }}
                            >
                              <input
                                type="range"
                                aria-label="Początek przycięcia"
                                min={0}
                                max={Math.max(
                                  0,
                                  stagedClip.durationSec - MIN_VIDEO_DURATION_SEC,
                                )}
                                step={0.1}
                                value={stagedClip.startSec}
                                onChange={(e) =>
                                  updateTrimStart(Number(e.target.value))
                                }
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
                  </>
                ) : (
                  <div
                    className="hw-lcd-dim"
                    style={{
                      fontSize: 10.5,
                      lineHeight: 1.4,
                      textAlign: "center",
                      padding: "4px 8px",
                    }}
                  >
                    Wklej link z obsługiwanego serwisu lub wybierz plik, aby
                    zobaczyć podgląd na górnym ekranie i przyciąć klip.
                  </div>
                )}
              </div>

              {/* Bottom Action Bar inside Bottom LCD: Anuluj + Wyślij */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  flexShrink: 0,
                }}
              >
                {stagedClip && (
                  <TactileKey
                    type="button"
                    disabled={mediaSubmitting}
                    onClick={handleCancelStaged}
                    style={{
                      minHeight: 30,
                      padding: "2px 10px",
                      fontSize: 9.5,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    Anuluj
                  </TactileKey>
                )}

                <TactileKey
                  type="button"
                  disabled={!activeRoom || mediaSubmitting || !stagedClip}
                  onClick={() => void handleConfirmStagedSend()}
                  className="hw-key--amber"
                  style={{
                    flex: 1,
                    minHeight: 30,
                    fontSize: 10,
                    whiteSpace: "nowrap",
                  }}
                >
                  {mediaSubmitting ? "Wysyłanie..." : "Wyślij"}
                </TactileKey>
              </div>
            </div>
          ) : (
            /* MSG Bottom Screen: 2-line Textarea + Wyślij */
            <form
              onSubmit={handleChatBarSubmit}
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                gap: 6,
                overflow: "hidden",
              }}
            >
              <div
                className="hw-lcd-dim"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 9.5,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  borderBottom: "1px solid rgba(245, 166, 35, 0.16)",
                  paddingBottom: 4,
                  flexShrink: 0,
                }}
              >
                <span>Nadajnik MSG</span>
                <span>
                  {wsStatus === "connected"
                    ? "RX READY"
                    : wsStatus === "connecting"
                      ? "ŁĄCZENIE..."
                      : "OFFLINE"}{" "}
                  · {chatDraft.length}/{CHAT_MESSAGE_MAX_LENGTH}
                </span>
              </div>

              <textarea
                ref={chatTextareaRef}
                rows={2}
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                onKeyDown={handleChatKeyDown}
                maxLength={CHAT_MESSAGE_MAX_LENGTH}
                placeholder={
                  activeRoom && wsStatus === "connected"
                    ? "Napisz wiadomość..."
                    : "Łączenie z kanałem..."
                }
                aria-label="Treść wiadomości"
                disabled={!activeRoom || wsStatus !== "connected"}
                className="hw-lcd-textarea hw-lcd-scroll"
                style={{ flex: 1, minHeight: 54 }}
              />

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  flexShrink: 0,
                }}
              >
                <TactileKey
                  type="submit"
                  className="hw-key--amber"
                  disabled={
                    !activeRoom ||
                    wsStatus !== "connected" ||
                    chatDraft.trim().length === 0
                  }
                  style={{
                    flex: 1,
                    minHeight: 30,
                    padding: "2px 14px",
                    fontSize: 10,
                    whiteSpace: "nowrap",
                  }}
                >
                  Wyślij
                </TactileKey>
              </div>
            </form>
          )}
        </div>
      </LcdBay>
      </div>

      {/* Row 2 — Centered Narrow Hardware Mode Toggle Key with External Chassis LEDs */}
      <div className="hw-mode-row">
        <div
          className={`hw-mode-indicator${
            activeTab === "media" ? " hw-mode-indicator--active" : ""
          }`}
        >
          <span>MED</span>
          <LedPip state={activeTab === "media" ? "amber" : "off"} />
        </div>

        <div className="hw-deck-well hw-deck-well--mode">
          <TactileKey
            type="button"
            className="hw-vfo-key"
            onClick={() => {
              if (stagedClip) {
                handleCancelStaged();
              }
              onChangeTab(activeTab === "media" ? "chat" : "media");
            }}
            aria-label="Przełącz widok Media / Czat"
            title="Przełącz między Media (MED) i Czatem (MSG)"
          >
            <span>{queue.length > 0 ? `MED·${queue.length}` : "MED"}</span>
            <span style={{ color: "#525a63", fontWeight: 400 }}>/</span>
            <span>MSG</span>
          </TactileKey>
        </div>

        <div
          className={`hw-mode-indicator${
            activeTab === "chat" ? " hw-mode-indicator--active" : ""
          }${hasUnreadChat && activeTab !== "chat" ? " hw-unread-tab" : ""}`}
        >
          <LedPip state={activeTab === "chat" || hasUnreadChat ? "amber" : "off"} />
          <span>MSG</span>
        </div>
      </div>
    </div>
  );
}
