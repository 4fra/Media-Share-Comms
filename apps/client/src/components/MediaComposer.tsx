import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent } from "react";
import {
  DEFAULT_IMAGE_DISPLAY_SEC,
  MAX_FILE_SIZE_MB,
  MAX_IMAGE_DISPLAY_SEC,
  MAX_QUEUE_PER_USER,
  MIN_IMAGE_DISPLAY_SEC,
  allowedMediaUrlSchema,
  detectMediaProvider,
} from "@media-share/shared";
import type {
  LinkPreviewResponse,
  MediaKind,
  MediaProcessingStage,
  MediaProcessingStatus,
  RoomSummary,
} from "@media-share/shared";
import { ApiClientError, apiClient } from "../services/apiClient";
import { retroSounds } from "../services/retroSounds";
import { extractPastedMedia } from "../utils/clipboardMedia";
import {
  clampImageDisplaySec,
  clampTrimRange,
  formatBytes,
  formatDurationSec,
  formatSecondsInputValue,
  parseDecimalSeconds,
  validateLocalMediaFile,
} from "../utils/mediaLimits";
import {
  FilmIcon,
  ImageIcon,
  LinkGlobeIcon,
  ProviderBadge,
} from "./RetroIcons";
import { TrimRangeSlider } from "./TrimRangeSlider";

export interface ActiveMediaJob {
  jobId: string;
  roomId: string;
  status: MediaProcessingStatus;
  stage?: MediaProcessingStage;
  title?: string;
  errorMessage?: string;
  updatedAtMs: number;
}

export interface DropDataTransferItemLike {
  kind: string;
  getAsFile?: () => File | null;
}

export interface DropDataTransferLike {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<DropDataTransferItemLike> | null;
}

/**
 * Extracts a dropped File from a DataTransfer object, checking `files[0]` first
 * and falling back to scanning `items` (Windows WebView2 / Chromium compatibility).
 */
export function extractDroppedFile(
  dataTransfer: DropDataTransferLike | null | undefined,
): File | null {
  if (!dataTransfer) {
    return null;
  }

  const directFile = dataTransfer.files?.[0];
  if (directFile) {
    return directFile;
  }

  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (item && item.kind === "file" && typeof item.getAsFile === "function") {
        const file = item.getAsFile();
        if (file) {
          return file;
        }
      }
    }
  }

  return null;
}

function hasFilesTransfer(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer || !dataTransfer.types) {
    return false;
  }
  return Array.from(dataTransfer.types).includes("Files");
}

interface MediaComposerProps {
  serverBaseUrl: string;
  token: string;
  activeRoom: RoomSummary | null;
  userQueueSlots: number;
  activeJobs: readonly ActiveMediaJob[];
  onTrackJob: (job: ActiveMediaJob) => void;
  onDismissJob: (jobId: string) => void;
  onMediaSubmitted: () => void;
}

type ComposerTab = "file" | "link";

function stageLabel(job: ActiveMediaJob): string {
  if (job.status === "failed") {
    return `Błąd: ${job.errorMessage ?? "Nie udało się przetworzyć mediów"}`;
  }
  if (job.status === "ready" || job.stage === "enqueued") {
    return "Dodano do kolejki!";
  }
  switch (job.stage) {
    case "downloading":
      return "Pobieranie...";
    case "transcoding":
      return "Transkodowanie...";
    case "sanitizing":
      return "Sanityzacja...";
    default:
      return "Przetwarzanie...";
  }
}

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement) {
    if (target.isContentEditable) {
      return true;
    }
    const tag = target.tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select";
  }
  return false;
}

export function MediaComposer({
                                serverBaseUrl,
                                token,
                                activeRoom,
                                userQueueSlots,
                                activeJobs,
                                onTrackJob,
                                onDismissJob,
                                onMediaSubmitted,
                              }: MediaComposerProps) {
  const [tab, setTab] = useState<ComposerTab>("file");
  const roomMaxClipSec = activeRoom?.maxClipSec ?? 60;
  const slotsFull = userQueueSlots >= MAX_QUEUE_PER_USER;

  // --- Local file tab state ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const dragDepthRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localMediaKind, setLocalMediaKind] = useState<MediaKind | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [localTitle, setLocalTitle] = useState("");
  const [localVideoDurationSec, setLocalVideoDurationSec] = useState<number>(
    roomMaxClipSec,
  );
  const [localStartSec, setLocalStartSec] = useState(0);
  const [localEndSec, setLocalEndSec] = useState(Math.min(15, roomMaxClipSec));
  const [localDisplaySec, setLocalDisplaySec] = useState(
    DEFAULT_IMAGE_DISPLAY_SEC,
  );
  const [displayEditing, setDisplayEditing] = useState(false);
  const [displayDraft, setDisplayDraft] = useState(() =>
    formatSecondsInputValue(DEFAULT_IMAGE_DISPLAY_SEC),
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // --- Link tab state ---
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const linkVideoRef = useRef<HTMLVideoElement | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [linkPreview, setLinkPreview] = useState<LinkPreviewResponse | null>(
    null,
  );
  const [linkTitle, setLinkTitle] = useState("");
  const [linkStartSec, setLinkStartSec] = useState(0);
  const [linkEndSec, setLinkEndSec] = useState(Math.min(15, roomMaxClipSec));
  const [linkSubmitting, setLinkSubmitting] = useState(false);

  const pasteHandlerRef = useRef<(event: ClipboardEvent) => void>(() => {});
  pasteHandlerRef.current = (event: ClipboardEvent) => {
    if (document.querySelector(".aero-modal-backdrop")) {
      return;
    }

    const pasted = extractPastedMedia(event.clipboardData);
    if (pasted.kind === "none") {
      return;
    }

    if (pasted.kind === "file") {
      if (uploading) {
        return;
      }
      event.preventDefault();
      setTab("file");
      applyLocalFile(pasted.file);
      return;
    }

    const target = event.target;
    if (isTextEditableTarget(target) && target !== linkInputRef.current) {
      return;
    }

    event.preventDefault();
    setTab("link");
    setLinkUrl(pasted.url);
    setLinkError(null);
    setLinkPreview(null);
    setLinkTitle("");
    retroSounds.playClick();
  };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      pasteHandlerRef.current(event);
    };
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  const windowDropHandlersRef = useRef<{
    onDragEnter: (event: globalThis.DragEvent) => void;
    onDragOver: (event: globalThis.DragEvent) => void;
    onDragLeave: (event: globalThis.DragEvent) => void;
    onDrop: (event: globalThis.DragEvent) => void;
    onDragEnd: () => void;
  }>({
    onDragEnter: () => {},
    onDragOver: () => {},
    onDragLeave: () => {},
    onDrop: () => {},
    onDragEnd: () => {},
  });

  windowDropHandlersRef.current = {
    onDragEnter: (event: globalThis.DragEvent) => {
      if (document.querySelector(".aero-modal-backdrop") || uploading) {
        dragDepthRef.current = 0;
        setIsDragging(false);
        return;
      }
      if (!hasFilesTransfer(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDragging(true);
    },
    onDragOver: (event: globalThis.DragEvent) => {
      if (document.querySelector(".aero-modal-backdrop") || uploading) {
        dragDepthRef.current = 0;
        setIsDragging(false);
        return;
      }
      if (!hasFilesTransfer(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
      setIsDragging(true);
    },
    onDragLeave: (event: globalThis.DragEvent) => {
      if (dragDepthRef.current === 0 && !hasFilesTransfer(event.dataTransfer)) {
        return;
      }
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0 || event.relatedTarget === null) {
        dragDepthRef.current = 0;
        setIsDragging(false);
      }
    },
    onDrop: (event: globalThis.DragEvent) => {
      const filesTransfer = hasFilesTransfer(event.dataTransfer);
      const file = extractDroppedFile(event.dataTransfer);
      dragDepthRef.current = 0;
      setIsDragging(false);

      if (filesTransfer || file) {
        event.preventDefault();
      }
      if (document.querySelector(".aero-modal-backdrop") || uploading) {
        return;
      }
      if (file) {
        setTab("file");
        applyLocalFile(file);
      }
    },
    onDragEnd: () => {
      dragDepthRef.current = 0;
      setIsDragging(false);
    },
  };

  useEffect(() => {
    const onDragEnter = (e: globalThis.DragEvent) =>
      windowDropHandlersRef.current.onDragEnter(e);
    const onDragOver = (e: globalThis.DragEvent) =>
      windowDropHandlersRef.current.onDragOver(e);
    const onDragLeave = (e: globalThis.DragEvent) =>
      windowDropHandlersRef.current.onDragLeave(e);
    const onDrop = (e: globalThis.DragEvent) =>
      windowDropHandlersRef.current.onDrop(e);
    const onDragEnd = () => windowDropHandlersRef.current.onDragEnd();

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("blur", onDragEnd);

    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("blur", onDragEnd);
    };
  }, []);

  // Revoke object URL whenever localPreviewUrl changes or unmounts.
  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  useEffect(() => {
    if (!displayEditing) {
      setDisplayDraft(formatSecondsInputValue(localDisplaySec));
    }
  }, [localDisplaySec, displayEditing]);

  // Re-clamp existing trim selections whenever the active room's maxClipSec changes.
  useEffect(() => {
    setLocalEndSec((prevEnd) => {
      const clamped = clampTrimRange(
        localStartSec,
        prevEnd,
        roomMaxClipSec,
        localVideoDurationSec,
      );
      return clamped.endSec;
    });
    setLinkEndSec((prevEnd) => {
      const clamped = clampTrimRange(
        linkStartSec,
        prevEnd,
        roomMaxClipSec,
        linkPreview?.durationSec,
      );
      return clamped.endSec;
    });
  }, [roomMaxClipSec, localStartSec, localVideoDurationSec, linkStartSec, linkPreview?.durationSec]);

  function clearLocalSelection() {
    setSelectedFile(null);
    setLocalMediaKind(null);
    setLocalPreviewUrl(null);
    setLocalTitle("");
    setLocalError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function applyLocalFile(file: File) {
    setLocalError(null);
    const check = validateLocalMediaFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!check.ok) {
      retroSounds.playErrorBonk();
      setLocalError(check.error);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setLocalMediaKind(check.mediaKind);
    setLocalPreviewUrl(objectUrl);
    setLocalTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 255));
    setLocalDisplaySec(DEFAULT_IMAGE_DISPLAY_SEC);
    setDisplayEditing(false);
    setDisplayDraft(formatSecondsInputValue(DEFAULT_IMAGE_DISPLAY_SEC));
    setLocalStartSec(0);
    setLocalEndSec(Math.min(15, roomMaxClipSec));
    setLocalVideoDurationSec(roomMaxClipSec);
    retroSounds.playClick();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      applyLocalFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (document.querySelector(".aero-modal-backdrop") || uploading) {
      return;
    }
    const file = extractDroppedFile(event.dataTransfer);
    if (file) {
      setTab("file");
      applyLocalFile(file);
    }
  }

  async function handleUploadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeRoom || !selectedFile || !localMediaKind) {
      return;
    }
    setLocalError(null);
    setUploading(true);

    try {
      if (localMediaKind === "video") {
        const clamped = clampTrimRange(
          localStartSec,
          localEndSec,
          roomMaxClipSec,
          localVideoDurationSec,
        );
        await apiClient.uploadMedia(serverBaseUrl, token, {
          file: selectedFile,
          roomId: activeRoom.id,
          title: localTitle.trim() || undefined,
          startSec: clamped.startSec,
          endSec: clamped.endSec,
        });
      } else {
        await apiClient.uploadMedia(serverBaseUrl, token, {
          file: selectedFile,
          roomId: activeRoom.id,
          title: localTitle.trim() || undefined,
          displaySec: clampImageDisplaySec(localDisplaySec),
        });
      }
      retroSounds.playMessageOut();
      clearLocalSelection();
      onMediaSubmitted();
    } catch (err) {
      retroSounds.playErrorBonk();
      if (err instanceof ApiClientError) {
        setLocalError(err.message);
      } else {
        setLocalError("Wysyłanie pliku nie powiodło się.");
      }
    } finally {
      setUploading(false);
    }
  }

  async function handlePreviewLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLinkError(null);

    const parsed = allowedMediaUrlSchema.safeParse(linkUrl);
    if (!parsed.success) {
      retroSounds.playErrorBonk();
      setLinkError(
        parsed.error.issues[0]?.message ??
        "Dozwolone są tylko linki YouTube, TikTok, Reddit, Facebook i Instagram.",
      );
      return;
    }

    setPreviewLoading(true);
    try {
      const preview = await apiClient.previewLink(serverBaseUrl, token, {
        url: parsed.data,
      });
      const clamped = clampTrimRange(
        preview.defaultStartSec,
        preview.defaultEndSec,
        roomMaxClipSec,
        preview.durationSec,
      );
      setLinkPreview(preview);
      setLinkTitle(preview.title);
      setLinkStartSec(clamped.startSec);
      setLinkEndSec(clamped.endSec);
      retroSounds.playSuccess();
    } catch (err) {
      retroSounds.playErrorBonk();
      setLinkPreview(null);
      if (err instanceof ApiClientError) {
        setLinkError(err.message);
      } else {
        setLinkError("Nie udało się pobrać podglądu linku.");
      }
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleEnqueueLink() {
    if (!activeRoom || !linkPreview) {
      return;
    }
    setLinkError(null);
    setLinkSubmitting(true);

    try {
      const clamped = clampTrimRange(
        linkStartSec,
        linkEndSec,
        roomMaxClipSec,
        linkPreview.durationSec,
      );
      const result = await apiClient.enqueueLink(serverBaseUrl, token, {
        roomId: activeRoom.id,
        source: "link",
        url: linkPreview.url,
        startSec: clamped.startSec,
        endSec: clamped.endSec,
        title: linkTitle.trim() || linkPreview.title,
      });

      retroSounds.playMessageOut();
      if (result.kind === "job") {
        onTrackJob({
          jobId: result.job.jobId,
          roomId: result.job.roomId,
          status: result.job.status,
          stage: result.job.stage,
          title: result.job.title ?? (linkTitle.trim() || linkPreview.title),
          errorMessage: result.job.errorMessage,
          updatedAtMs: Date.now(),
        });
      }
      setLinkUrl("");
      setLinkPreview(null);
      setLinkTitle("");
      onMediaSubmitted();
    } catch (err) {
      retroSounds.playErrorBonk();
      if (err instanceof ApiClientError) {
        setLinkError(err.message);
      } else {
        setLinkError("Nie udało się dodać linku do kolejki.");
      }
    } finally {
      setLinkSubmitting(false);
    }
  }

  const detectedProvider = detectMediaProvider(linkUrl);

  return (
    <section
      className="aero-panel composer-card"
      style={{ position: "relative" }}
      aria-label="Dodawanie mediów do kolejki"
    >
      {isDragging && (
        <div className="dropzone-global-active" aria-live="polite">
          <div style={{ display: "flex", gap: 10 }}>
            <FilmIcon size={26} />
            <ImageIcon size={26} />
          </div>
          <strong>Upuść plik tutaj, aby wczytać go do kolejki!</strong>
          <span className="queue-sub">
            Obsługiwane: MP4, WebM, MOV, MKV, JPG, PNG, WebP, GIF · do {MAX_FILE_SIZE_MB} MB
          </span>
        </div>
      )}

      <div className="composer-top-row">
        <div className="aero-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "file"}
            className={`aero-tab ${tab === "file" ? "active" : ""}`}
            onClick={() => {
              retroSounds.playClick();
              setTab("file");
            }}
          >
            <FilmIcon size={15} />
            Plik lokalny
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "link"}
            className={`aero-tab ${tab === "link" ? "active" : ""}`}
            onClick={() => {
              retroSounds.playClick();
              setTab("link");
            }}
          >
            <LinkGlobeIcon size={15} />
            Link YT · TikTok · Reddit · FB · IG
          </button>
        </div>

        <span className="aero-pill">
          Limit pokoju: maks. {roomMaxClipSec}s · plik ≤ {MAX_FILE_SIZE_MB} MB
        </span>
      </div>

      {activeJobs.length > 0 && (
        <div className="job-status-list" aria-live="polite">
          {activeJobs.map((job) => (
            <div
              key={job.jobId}
              className={`job-banner ${job.status === "ready" ? "ready" : job.status === "failed" ? "failed" : ""}`}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                {job.status === "processing" && <span className="job-spinner" />}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <strong>{job.title ?? "Przetwarzanie klipu"}</strong> — {stageLabel(job)}
                </span>
              </span>
              {job.status !== "processing" && (
                <button
                  type="button"
                  className="aero-btn aero-btn-xs"
                  onClick={() => onDismissJob(job.jobId)}
                >
                  OK
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "file" ? (
        !selectedFile ? (
          <div>
            <div
              className={`dropzone ${isDragging ? "dragging" : ""}`}
              onDragOver={(e) => {
                if (hasFilesTransfer(e.dataTransfer)) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  setIsDragging(true);
                }
              }}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <div style={{ display: "flex", gap: 10 }}>
                <FilmIcon size={24} />
                <ImageIcon size={24} />
              </div>
              <strong>Przeciągnij i upuść plik lub wklej ze schowka (Ctrl+V)</strong>
              <span className="queue-sub">
                albo kliknij, aby wybrać z dysku (MP4, WebM, MOV, MKV, JPG, PNG, WebP, GIF · do {MAX_FILE_SIZE_MB} MB)
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska,image/jpeg,image/png,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={handleFileChange}
              />
            </div>

            {localError && (
              <div className="aero-alert aero-alert-error" style={{ marginTop: 8 }}>
                {localError}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={(e) => void handleUploadSubmit(e)}>
            <div className="preview-split">
              <div className="media-preview-box">
                {localMediaKind === "video" && localPreviewUrl ? (
                  <video
                    ref={localVideoRef}
                    src={localPreviewUrl}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        setLocalVideoDurationSec(dur);
                        const clamped = clampTrimRange(0, dur, roomMaxClipSec, dur);
                        setLocalStartSec(clamped.startSec);
                        setLocalEndSec(clamped.endSec);
                      }
                    }}
                  />
                ) : localPreviewUrl ? (
                  <img src={localPreviewUrl} alt={localTitle || selectedFile.name} />
                ) : null}
              </div>

              <div className="composer-controls">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span className="aero-pill">
                    {selectedFile.name} ({formatBytes(selectedFile.size)})
                  </span>
                  <button
                    type="button"
                    className="aero-btn aero-btn-xs"
                    onClick={clearLocalSelection}
                    disabled={uploading}
                  >
                    Zmień plik
                  </button>
                </div>

                <label className="aero-label">
                  Tytuł klipu (opcjonalnie)
                  <input
                    type="text"
                    className="aero-input"
                    value={localTitle}
                    onChange={(e) => setLocalTitle(e.target.value)}
                    maxLength={255}
                    placeholder="Nazwa widoczna na pasku overlay"
                  />
                </label>

                {localMediaKind === "video" ? (
                  <TrimRangeSlider
                    totalDurationSec={localVideoDurationSec}
                    roomMaxClipSec={roomMaxClipSec}
                    startSec={localStartSec}
                    endSec={localEndSec}
                    onChange={(nextStart, nextEnd) => {
                      setLocalStartSec(nextStart);
                      setLocalEndSec(nextEnd);
                    }}
                    onScrubPreview={(timeSec) => {
                      if (localVideoRef.current) {
                        localVideoRef.current.currentTime = timeSec;
                      }
                    }}
                  />
                ) : (
                  <div className="trim-box">
                    <div className="trim-header">
                      <span>Czas wyświetlania obrazka / GIF</span>
                      <span className="aero-pill">{formatSecondsInputValue(localDisplaySec)}s</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Czas wyświetlania w sekundach"
                      min={MIN_IMAGE_DISPLAY_SEC}
                      max={MAX_IMAGE_DISPLAY_SEC}
                      step={0.1}
                      value={localDisplaySec}
                      onChange={(e) =>
                        setLocalDisplaySec(clampImageDisplaySec(Number(e.target.value)))
                      }
                      style={{ width: "100%", accentColor: "#1685d4" }}
                    />
                    <div className="trim-numeric-row">
                      <span className="queue-sub">Min: {MIN_IMAGE_DISPLAY_SEC}s</span>
                      <label className="trim-num-field">
                        Czas (s):
                        <input
                          type="number"
                          className="aero-input"
                          aria-label="Czas wyświetlania w sekundach (pole liczbowe)"
                          min={MIN_IMAGE_DISPLAY_SEC}
                          max={MAX_IMAGE_DISPLAY_SEC}
                          step="any"
                          inputMode="decimal"
                          value={displayDraft}
                          onFocus={() => setDisplayEditing(true)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setDisplayDraft(raw);
                            const parsed = parseDecimalSeconds(raw);
                            if (parsed !== null) {
                              setLocalDisplaySec(clampImageDisplaySec(parsed));
                            }
                          }}
                          onBlur={() => {
                            const parsed = parseDecimalSeconds(displayDraft);
                            if (parsed !== null) {
                              setLocalDisplaySec(clampImageDisplaySec(parsed));
                            } else {
                              setDisplayDraft(formatSecondsInputValue(localDisplaySec));
                            }
                            setDisplayEditing(false);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const parsed = parseDecimalSeconds(displayDraft);
                              if (parsed !== null) {
                                setLocalDisplaySec(clampImageDisplaySec(parsed));
                              } else {
                                setDisplayDraft(formatSecondsInputValue(localDisplaySec));
                              }
                              setDisplayEditing(false);
                              e.currentTarget.blur();
                            }
                          }}
                        />
                      </label>
                      <span className="queue-sub">Maks: {MAX_IMAGE_DISPLAY_SEC}s</span>
                    </div>
                  </div>
                )}

                {localError && (
                  <div className="aero-alert aero-alert-error">{localError}</div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    type="submit"
                    className="aero-btn aero-btn-green"
                    disabled={uploading || !activeRoom || slotsFull}
                    title={
                      slotsFull
                        ? `Osiągnięto limit ${MAX_QUEUE_PER_USER} klipów w kolejce`
                        : "Wyślij i dodaj do kolejki pokoju"
                    }
                  >
                    {uploading
                      ? "Wysyłanie i przetwarzanie..."
                      : slotsFull
                        ? `Limit kolejki (${MAX_QUEUE_PER_USER}/${MAX_QUEUE_PER_USER})`
                        : "Wyślij do pokoju"}
                  </button>
                </div>
              </div>
            </div>
          </form>
        )
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <form onSubmit={(e) => void handlePreviewLink(e)}>
            <div className="link-input-row">
              <input
                ref={linkInputRef}
                type="url"
                className="aero-input"
                value={linkUrl}
                onChange={(e) => {
                  setLinkUrl(e.target.value);
                  setLinkError(null);
                }}
                placeholder="Wklej link z YouTube, TikTok, Reddit, Facebook lub Instagram..."
                required
              />
              <button
                type="submit"
                className="aero-btn aero-btn-primary"
                disabled={previewLoading || linkUrl.trim().length === 0}
              >
                {previewLoading ? "Sprawdzanie..." : "Podgląd linku"}
              </button>
            </div>
            {detectedProvider && (
              <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
                <span className="queue-sub">Wykryto źródło:</span>
                <ProviderBadge provider={detectedProvider} />
              </div>
            )}
          </form>

          {linkError && (
            <div className="aero-alert aero-alert-error">{linkError}</div>
          )}

          {linkPreview && (
            <div className="preview-split">
              <div className="media-preview-box">
                {linkPreview.previewStreamUrl ? (
                  <video
                    ref={linkVideoRef}
                    src={linkPreview.previewStreamUrl}
                    poster={linkPreview.thumbnailUrl ?? undefined}
                    controls
                    playsInline
                  />
                ) : linkPreview.thumbnailUrl ? (
                  <img src={linkPreview.thumbnailUrl} alt={linkPreview.title} />
                ) : (
                  <div className="overlay-idle">
                    <FilmIcon size={28} />
                    <span>Brak miniatury</span>
                  </div>
                )}
              </div>

              <div className="composer-controls">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <ProviderBadge provider={linkPreview.provider} />
                  {linkPreview.durationSec !== null && (
                    <span className="aero-pill">
                      Długość źródła: {formatDurationSec(linkPreview.durationSec)}
                    </span>
                  )}
                </div>

                <label className="aero-label">
                  Tytuł klipu
                  <input
                    type="text"
                    className="aero-input"
                    value={linkTitle}
                    onChange={(e) => setLinkTitle(e.target.value)}
                    maxLength={255}
                  />
                </label>

                <TrimRangeSlider
                  totalDurationSec={linkPreview.durationSec ?? roomMaxClipSec}
                  roomMaxClipSec={roomMaxClipSec}
                  startSec={linkStartSec}
                  endSec={linkEndSec}
                  onChange={(nextStart, nextEnd) => {
                    setLinkStartSec(nextStart);
                    setLinkEndSec(nextEnd);
                  }}
                  onScrubPreview={(timeSec) => {
                    if (linkVideoRef.current) {
                      linkVideoRef.current.currentTime = timeSec;
                    }
                  }}
                />

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    type="button"
                    className="aero-btn"
                    onClick={() => {
                      setLinkPreview(null);
                      setLinkError(null);
                    }}
                    disabled={linkSubmitting}
                  >
                    Anuluj
                  </button>
                  <button
                    type="button"
                    className="aero-btn aero-btn-green"
                    disabled={linkSubmitting || !activeRoom || slotsFull}
                    onClick={() => void handleEnqueueLink()}
                  >
                    {linkSubmitting
                      ? "Dodawanie..."
                      : slotsFull
                        ? `Limit kolejki (${MAX_QUEUE_PER_USER}/${MAX_QUEUE_PER_USER})`
                        : "Dodaj do kolejki"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
