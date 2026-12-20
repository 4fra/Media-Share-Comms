import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlaybackPayload } from "@media-share/shared";
import { nativeBridge } from "../services/nativeBridge";
import type { OverlayCommandEvent } from "../services/nativeBridge";
import {
  loadAudioSettings,
  loadAuthToken,
  loadServerUrl,
} from "../services/storage";
import {
  formatCountdownMs,
  resolveAuthenticatedMediaUrl,
} from "../utils/mediaLimits";
import { LiveMsePlayer } from "../utils/liveStreamPlayer";
import {
  computeDriftCorrection,
  computeTargetPositionMs,
} from "../utils/playbackSync";
import "../styles/hud-overlays.css";

type OverlayPhase = "idle" | "prepared" | "playing";
type SyncLockState = "none" | "syncing" | "locking";

interface ActiveOverlayClip {
  payload: PlaybackPayload;
  resolvedUrl: string;
  clockOffsetMs: number;
  isLive?: boolean;
  liveMimeType?: string;
  forceMuted?: boolean;
}

const LIVE_URL_PREFIX = "live://";

function parseLiveUrl(rawMediaUrl: string): { mimeType: string; forceMuted: boolean } | null {
  if (!rawMediaUrl.startsWith(LIVE_URL_PREFIX)) {
    return null;
  }
  const rest = rawMediaUrl.slice(LIVE_URL_PREFIX.length);
  const queryIdx = rest.indexOf("?");
  const encodedMime = queryIdx >= 0 ? rest.slice(0, queryIdx) : rest;
  const query = queryIdx >= 0 ? rest.slice(queryIdx + 1) : "";
  const forceMuted = new URLSearchParams(query).get("muted") === "1";
  try {
    const decoded = decodeURIComponent(encodedMime);
    return { mimeType: decoded || "video/webm;codecs=vp8,opus", forceMuted };
  } catch {
    return { mimeType: "video/webm;codecs=vp8,opus", forceMuted };
  }
}

const DRIFT_LOOP_INTERVAL_MS = 250;
const COUNTDOWN_TICK_MS = 100;
const SYNC_LOCK_TRANSITION_MS = 160;

function ensureAbsoluteMediaUrl(rawMediaUrl: string): string {
  if (/^https?:\/\//i.test(rawMediaUrl.trim())) {
    return rawMediaUrl.trim();
  }
  const serverUrl = loadServerUrl();
  const token = loadAuthToken() ?? "";
  return resolveAuthenticatedMediaUrl(serverUrl, rawMediaUrl, token);
}

export function isAutoplayNotAllowedError(err: unknown): boolean {
  if (err instanceof DOMException) {
    return err.name === "NotAllowedError";
  }
  if (typeof err === "object" && err !== null && "name" in err) {
    return (err as { name?: unknown }).name === "NotAllowedError";
  }
  return false;
}

/**
 * Dedicated floating non-closable Tactical Phosphor HUD overlay player (`?window=overlay`).
 * Supports concurrent lazily-created overlay windows (`overlay_s0_1`, `overlay_s1_2`, ...).
 * Has NO close (`X`) button; top drag bar supports moving via `data-tauri-drag-region`.
 */
export function OverlayWindow() {
  const initialAudio = loadAudioSettings();
  const [phase, setPhase] = useState<OverlayPhase>("idle");
  const [activeClip, setActiveClip] = useState<ActiveOverlayClip | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [waitingToStartMs, setWaitingToStartMs] = useState<number>(0);
  const [audio, setAudio] = useState(initialAudio);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [syncLockState, setSyncLockState] = useState<SyncLockState>("none");
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);
  const [commandListenerReady, setCommandListenerReady] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const livePlayerRef = useRef<LiveMsePlayer | null>(null);
  const audioRef = useRef(initialAudio);
  const autoplayBlockedRef = useRef(false);
  const clipRef = useRef<ActiveOverlayClip | null>(null);
  const startedEntryIdRef = useRef<string | null>(null);
  const presentedEntryIdRef = useRef<string | null>(null);
  const lastReportedAspectRef = useRef<string | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);
  const driftIntervalRef = useRef<number | null>(null);
  const countdownIntervalRef = useRef<number | null>(null);
  const lockTimerRef = useRef<number | null>(null);
  const preLockTimerRef = useRef<number | null>(null);
  const syncLockStateRef = useRef<SyncLockState>("none");
  const activeRunIdRef = useRef(0);

  function updateSyncLockState(next: SyncLockState) {
    syncLockStateRef.current = next;
    setSyncLockState(next);
  }

  function clearSyncLockTimers() {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    if (preLockTimerRef.current !== null) {
      window.clearTimeout(preLockTimerRef.current);
      preLockTimerRef.current = null;
    }
  }

  function triggerSyncLockRelease(runId: number) {
    if (activeRunIdRef.current !== runId) {
      return;
    }
    clearSyncLockTimers();
    updateSyncLockState("locking");
    lockTimerRef.current = window.setTimeout(() => {
      lockTimerRef.current = null;
      if (activeRunIdRef.current === runId) {
        updateSyncLockState("none");
      }
    }, SYNC_LOCK_TRANSITION_MS);
  }

  function notifyAspectRatio(width: number, height: number) {
    const currentClip = clipRef.current;
    if (!currentClip) {
      return;
    }
    const safeW = Math.round(width);
    const safeH = Math.round(height);
    if (
      !Number.isFinite(safeW) ||
      !Number.isFinite(safeH) ||
      safeW <= 0 ||
      safeH <= 0
    ) {
      return;
    }
    const key = `${currentClip.payload.queueEntryId}:${safeW}x${safeH}`;
    if (lastReportedAspectRef.current === key) {
      return;
    }
    lastReportedAspectRef.current = key;
    void nativeBridge.resizeOverlayForAspect(safeW, safeH);
  }

  function clearPlaybackTimers() {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (startTimerRef.current !== null) {
      window.clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    if (driftIntervalRef.current !== null) {
      window.clearInterval(driftIntervalRef.current);
      driftIntervalRef.current = null;
    }
    if (countdownIntervalRef.current !== null) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    clearSyncLockTimers();
  }

  function scheduleAnimationFrame(callback: () => void) {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      callback();
    });
  }

  function applyAudioToVideo(volume: number, muted: boolean) {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    video.volume = Math.max(0, Math.min(1, volume));
    video.muted = muted;
  }

  function releaseVideoElement() {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    video.pause();
    video.playbackRate = 1;
    video.removeAttribute("src");
    video.load();
  }

  function stopAndReset(hideWindow: boolean) {
    const endedEntryId = clipRef.current?.payload.queueEntryId;
    activeRunIdRef.current += 1;
    clearPlaybackTimers();
    if (livePlayerRef.current) {
      livePlayerRef.current.destroy();
      livePlayerRef.current = null;
    }
    releaseVideoElement();
    clipRef.current = null;
    startedEntryIdRef.current = null;
    presentedEntryIdRef.current = null;
    lastReportedAspectRef.current = null;
    autoplayBlockedRef.current = false;
    setActiveClip(null);
    setPhase("idle");
    setRemainingMs(0);
    setLiveElapsedMs(0);
    setWaitingToStartMs(0);
    setAutoplayBlocked(false);
    setPlaybackNotice(null);
    updateSyncLockState("none");

    if (hideWindow) {
      void nativeBridge.hideOverlay(endedEntryId);
    }
  }

  function handleUnlockAudio() {
    const video = videoRef.current;
    autoplayBlockedRef.current = false;
    setAutoplayBlocked(false);
    setPlaybackNotice(null);
    updateSyncLockState("none");

    if (!video) {
      return;
    }
    applyAudioToVideo(audioRef.current.volume, audioRef.current.muted);
    void video.play().catch((err: unknown) => {
      if (isAutoplayNotAllowedError(err)) {
        autoplayBlockedRef.current = true;
        setAutoplayBlocked(true);
      }
    });
  }

  function startMediaPlaybackNow(clip: ActiveOverlayClip, runId: number) {
    if (activeRunIdRef.current !== runId) {
      return;
    }
    setWaitingToStartMs(0);
    setPhase("playing");
    if (syncLockStateRef.current === "syncing") {
      triggerSyncLockRelease(runId);
    }
    autoplayBlockedRef.current = false;
    setAutoplayBlocked(false);

    const { payload, clockOffsetMs } = clip;
    const elapsedNowMs = computeTargetPositionMs(
      payload.startAtMs,
      clockOffsetMs,
      Date.now(),
    );

    if (elapsedNowMs >= payload.durationMs) {
      stopAndReset(true);
      return;
    }

    const startRemaining = Math.max(
      0,
      payload.durationMs - Math.max(0, elapsedNowMs),
    );
    setRemainingMs(startRemaining);

    if (payload.mediaType === "video") {
      const beginVideo = () => {
        if (activeRunIdRef.current !== runId) {
          return;
        }
        const video = videoRef.current;
        if (!video) {
          return;
        }
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          notifyAspectRatio(video.videoWidth, video.videoHeight);
        }
        const targetNowMs = Math.max(
          0,
          computeTargetPositionMs(payload.startAtMs, clockOffsetMs, Date.now()),
        );
        const targetSec = targetNowMs / 1000;
        if (Number.isFinite(targetSec) && targetSec > 0.05) {
          try {
            video.currentTime = targetSec;
          } catch {
            // Seek will be applied by the drift correction loop once metadata loads.
          }
        }

        // Apply volume & muted strictly BEFORE calling play().
        video.playbackRate = 1;
        applyAudioToVideo(audioRef.current.volume, audioRef.current.muted);

        void video.play().catch((err: unknown) => {
          if (activeRunIdRef.current !== runId) {
            return;
          }
          const currentVideo = videoRef.current;
          if (!currentVideo) {
            return;
          }
          if (isAutoplayNotAllowedError(err)) {
            // Keep clip synchronized muted and present an explicit clickable unmute CTA.
            autoplayBlockedRef.current = true;
            setAutoplayBlocked(true);
            currentVideo.muted = true;
            void currentVideo.play().catch(() => {
              // Ignore if element was unmounted or browser blocked muted play as well.
            });
            return;
          }
          setPlaybackNotice("Nie udało się uruchomić wideo");
        });
      };

      // Give React one animation frame if the <video> element just mounted.
      scheduleAnimationFrame(beginVideo);

      driftIntervalRef.current = window.setInterval(() => {
        if (activeRunIdRef.current !== runId) {
          return;
        }
        const expectedMs = computeTargetPositionMs(
          payload.startAtMs,
          clockOffsetMs,
          Date.now(),
        );
        const rem = Math.max(0, payload.durationMs - Math.max(0, expectedMs));
        setRemainingMs(rem);

        if (expectedMs >= payload.durationMs + 250) {
          stopAndReset(true);
          return;
        }

        const video = videoRef.current;
        if (!video || video.readyState < 2 || expectedMs < 0) {
          return;
        }

        const currentMs = video.currentTime * 1000;
        const correction = computeDriftCorrection(currentMs, expectedMs);

        if (correction.action === "seek") {
          try {
            video.currentTime = correction.targetSec;
          } catch {
            // Ignore transient seek errors while buffering.
          }
          video.playbackRate = 1;
        } else if (correction.action === "rate") {
          video.playbackRate = correction.playbackRate;
        } else if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }
      }, DRIFT_LOOP_INTERVAL_MS);
      return;
    }

    // Image / GIF countdown loop
    countdownIntervalRef.current = window.setInterval(() => {
      if (activeRunIdRef.current !== runId) {
        return;
      }
      const elapsedMs = computeTargetPositionMs(
        payload.startAtMs,
        clockOffsetMs,
        Date.now(),
      );
      const rem = Math.max(0, payload.durationMs - Math.max(0, elapsedMs));
      setRemainingMs(rem);

      if (elapsedMs >= payload.durationMs) {
        stopAndReset(true);
      }
    }, COUNTDOWN_TICK_MS);
  }

  // Signal `main` on the exact paint frame the hologram frame mounts so
  // `hologram-in.mp3` fires in lockstep with the `hud-visor-snap` animation.
  useLayoutEffect(() => {
    const entryId = activeClip?.payload.queueEntryId ?? null;
    if (!entryId || !commandListenerReady || presentedEntryIdRef.current === entryId) {
      return;
    }
    presentedEntryIdRef.current = entryId;
    void nativeBridge.notifyOverlayPresented(entryId);
  }, [activeClip?.payload.queueEntryId, commandListenerReady]);

  useEffect(() => {
    let disposed = false;
    let receivedStopEvent = false;

    const handleCommand = (
      command: OverlayCommandEvent,
      fromInitHydration = false,
    ) => {
      if (!fromInitHydration && command.type === "stop") {
        receivedStopEvent = true;
      }

      switch (command.type) {
        case "set_audio": {
          const nextAudio = {
            volume: Math.max(0, Math.min(1, command.volume)),
            muted: command.muted,
          };
          audioRef.current = nextAudio;
          setAudio(nextAudio);
          setPlaybackNotice(null);
          const forceMuted = Boolean(clipRef.current?.forceMuted);
          applyAudioToVideo(
            forceMuted ? 0 : nextAudio.volume,
            forceMuted || nextAudio.muted || autoplayBlockedRef.current,
          );
          if (livePlayerRef.current) {
            livePlayerRef.current.setAudio(
              forceMuted ? 0 : nextAudio.volume,
              forceMuted || nextAudio.muted || autoplayBlockedRef.current,
            );
          }
          break;
        }

        case "prepare": {
          if (
            clipRef.current?.payload.queueEntryId === command.payload.queueEntryId
          ) {
            break;
          }
          activeRunIdRef.current += 1;
          const runId = activeRunIdRef.current;
          clearPlaybackTimers();
          if (livePlayerRef.current) {
            livePlayerRef.current.destroy();
            livePlayerRef.current = null;
          }
          startedEntryIdRef.current = null;
          autoplayBlockedRef.current = false;
          setAutoplayBlocked(false);

          const liveInfo = parseLiveUrl(command.payload.mediaUrl);
          if (liveInfo) {
            const liveClip: ActiveOverlayClip = {
              payload: command.payload,
              resolvedUrl: "",
              clockOffsetMs: 0,
              isLive: true,
              liveMimeType: liveInfo.mimeType,
              forceMuted: liveInfo.forceMuted,
            };
            clipRef.current = liveClip;
            startedEntryIdRef.current = command.payload.queueEntryId;
            setActiveClip(liveClip);
            setPhase("playing");
            setLiveElapsedMs(0);
            setWaitingToStartMs(0);
            setPlaybackNotice(null);
            updateSyncLockState("none");

            const player = new LiveMsePlayer(liveInfo.mimeType, {
              onError: (msg) => setPlaybackNotice(msg),
              onAutoplayBlocked: () => {
                autoplayBlockedRef.current = true;
                setAutoplayBlocked(true);
                const video = videoRef.current;
                if (video) {
                  video.muted = true;
                  void video.play().catch(() => {});
                }
              },
            });
            livePlayerRef.current = player;

            const startedAt = Date.now();
            countdownIntervalRef.current = window.setInterval(() => {
              if (activeRunIdRef.current !== runId) {
                return;
              }
              setLiveElapsedMs(Math.max(0, Date.now() - startedAt));
            }, 250);

            scheduleAnimationFrame(() => {
              if (activeRunIdRef.current !== runId || livePlayerRef.current !== player) {
                return;
              }
              const video = videoRef.current;
              if (video) {
                player.attach(
                  video,
                  liveInfo.forceMuted
                    ? { volume: 0, muted: true }
                    : audioRef.current,
                );
              }
            });
            break;
          }

          const resolvedUrl = ensureAbsoluteMediaUrl(command.payload.mediaUrl);
          const nextClip: ActiveOverlayClip = {
            payload: command.payload,
            resolvedUrl,
            clockOffsetMs: 0,
          };
          clipRef.current = nextClip;
          setActiveClip(nextClip);
          setPhase("prepared");
          setRemainingMs(command.payload.durationMs);
          setWaitingToStartMs(0);
          setPlaybackNotice(null);
          updateSyncLockState("syncing");

          scheduleAnimationFrame(() => {
            if (activeRunIdRef.current !== runId) {
              return;
            }
            const video = videoRef.current;
            if (video) {
              video.muted = true;
              video.pause();
              video.currentTime = 0;
            }
          });
          break;
        }

        case "start": {
          if (startedEntryIdRef.current === command.payload.queueEntryId) {
            break;
          }
          startedEntryIdRef.current = command.payload.queueEntryId;

          const wasSyncing =
            syncLockStateRef.current === "syncing" ||
            syncLockStateRef.current === "locking";
          activeRunIdRef.current += 1;
          const runId = activeRunIdRef.current;
          clearPlaybackTimers();
          autoplayBlockedRef.current = false;
          setAutoplayBlocked(false);

          const resolvedUrl = ensureAbsoluteMediaUrl(command.payload.mediaUrl);
          const nextClip: ActiveOverlayClip = {
            payload: command.payload,
            resolvedUrl,
            clockOffsetMs: command.clockOffsetMs,
          };
          clipRef.current = nextClip;
          setActiveClip(nextClip);
          setPlaybackNotice(null);

          const targetOffsetMs = computeTargetPositionMs(
            command.payload.startAtMs,
            command.clockOffsetMs,
            Date.now(),
          );

          if (targetOffsetMs >= command.payload.durationMs) {
            stopAndReset(true);
            return;
          }

          if (targetOffsetMs < 0) {
            const waitMs = Math.abs(targetOffsetMs);
            setPhase("prepared");
            setRemainingMs(command.payload.durationMs);
            setWaitingToStartMs(waitMs);
            updateSyncLockState("syncing");

            if (waitMs > 180) {
              preLockTimerRef.current = window.setTimeout(() => {
                preLockTimerRef.current = null;
                triggerSyncLockRelease(runId);
              }, Math.max(0, waitMs - SYNC_LOCK_TRANSITION_MS));
            }

            countdownIntervalRef.current = window.setInterval(() => {
              if (activeRunIdRef.current !== runId) {
                return;
              }
              const remWait = Math.max(
                0,
                -computeTargetPositionMs(
                  command.payload.startAtMs,
                  command.clockOffsetMs,
                  Date.now(),
                ),
              );
              setWaitingToStartMs(remWait);
            }, 80);

            startTimerRef.current = window.setTimeout(() => {
              if (countdownIntervalRef.current !== null) {
                window.clearInterval(countdownIntervalRef.current);
                countdownIntervalRef.current = null;
              }
              startMediaPlaybackNow(nextClip, runId);
            }, waitMs);
          } else {
            if (wasSyncing) {
              triggerSyncLockRelease(runId);
            } else {
              updateSyncLockState("none");
            }
            startMediaPlaybackNow(nextClip, runId);
          }
          break;
        }

        case "stop": {
          stopAndReset(false);
          break;
        }

        case "live_chunk": {
          if (
            clipRef.current?.isLive &&
            clipRef.current.payload.queueEntryId === command.streamId &&
            livePlayerRef.current
          ) {
            livePlayerRef.current.appendBase64Chunk(command.seq, command.data);
          }
          break;
        }

        case "live_stop": {
          if (
            clipRef.current?.isLive &&
            clipRef.current.payload.queueEntryId === command.streamId
          ) {
            if (livePlayerRef.current) {
              livePlayerRef.current.finish();
            }
            stopAndReset(true);
          }
          break;
        }
      }
    };

    const hydrateFromRustState = () => {
      void nativeBridge.getOverlayWindowState().then((initState) => {
        if (disposed || receivedStopEvent || !initState) {
          return;
        }
        if (initState.volume !== null && initState.muted !== null) {
          handleCommand(
            {
              type: "set_audio",
              volume: initState.volume,
              muted: initState.muted,
            },
            true,
          );
        }
        if (initState.startPayload) {
          handleCommand(
            {
              type: "start",
              payload: initState.startPayload,
              clockOffsetMs: initState.clockOffsetMs ?? 0,
            },
            true,
          );
        } else if (initState.preparePayload) {
          handleCommand(
            {
              type: "prepare",
              payload: initState.preparePayload,
            },
            true,
          );
        }
      });
    };

    // Hydrate immediately in parallel with registering the event listener to
    // eliminate an extra IPC roundtrip, then re-check once `listen()` is active
    // so a `start` event arriving mid-registration can never be missed.
    hydrateFromRustState();
    const unsubscribe = nativeBridge.onOverlayCommand(
      (cmd) => {
        handleCommand(cmd, false);
      },
      () => {
        if (!disposed) {
          setCommandListenerReady(true);
        }
        if (!startedEntryIdRef.current) {
          hydrateFromRustState();
        }
      },
    );

    return () => {
      disposed = true;
      activeRunIdRef.current += 1;
      unsubscribe();
      clearPlaybackTimers();
      if (livePlayerRef.current) {
        livePlayerRef.current.destroy();
        livePlayerRef.current = null;
      }
      releaseVideoElement();
    };
  }, []);

  if (!activeClip && nativeBridge.isTauriRuntime()) {
    return null;
  }

  const playInstanceKey = activeClip ? activeClip.payload.queueEntryId : "idle";
  const mediaSyncClass =
    syncLockState === "syncing"
      ? " is-syncing"
      : syncLockState === "locking"
        ? " is-locking"
        : "";

  const isLocalPreview = Boolean(
    activeClip?.payload.queueEntryId.startsWith("preview:"),
  );

  return (
    <main
      key={playInstanceKey}
      className="hud-media-frame"
      data-window="overlay"
    >
      <div
        className={`hud-media-shell${syncLockState === "locking" ? " is-locking" : ""}`}
      >
        <div className="hud-media-inner">
          {/* Top telemetry dragbar — strictly 32px tall; close button only for local history previews */}
          <header className="hud-media-dragbar" data-tauri-drag-region>
            <div className="hud-media-dragbar-left" data-tauri-drag-region>
              {activeClip ? (
                <>
                  {isLocalPreview ? (
                    <span
                      className="hud-sender-tag hud-preview-tag"
                      data-tauri-drag-region
                    >
                      PODGLĄD
                    </span>
                  ) : (
                    activeClip.payload.roomName && (
                      <span
                        className="hud-sender-tag"
                        data-tauri-drag-region
                        style={{ opacity: 0.85 }}
                      >
                        [{activeClip.payload.roomName}]
                      </span>
                    )
                  )}
                  <span className="hud-sender-tag" data-tauri-drag-region>
                    {activeClip.payload.sender.username}
                  </span>
                  <span className="hud-media-title" data-tauri-drag-region>
                    {activeClip.payload.title}
                  </span>
                </>
              ) : (
                <>
                  <span className="hud-sender-tag" data-tauri-drag-region>
                    HUD
                  </span>
                  <span className="hud-media-title" data-tauri-drag-region>
                    Media Share Overlay
                  </span>
                </>
              )}
            </div>

            <span
              className="hud-dragbar-divider"
              aria-hidden="true"
              data-tauri-drag-region
            />

            <div className="hud-media-dragbar-right" data-tauri-drag-region>
              {!activeClip?.forceMuted && (audio.muted || autoplayBlocked) && (
                <span className="hud-muted-tag" data-tauri-drag-region>
                  [WYCISZONO]
                </span>
              )}
              {activeClip?.isLive && (
                <span
                  className="hud-sender-tag"
                  data-tauri-drag-region
                  style={{
                    backgroundColor: "#e55248",
                    color: "#0b0d0f",
                    boxShadow: "0 0 10px rgba(229, 82, 72, 0.5)",
                  }}
                >
                  NA ŻYWO
                </span>
              )}
              <span className="hud-timer" data-tauri-drag-region>
                {activeClip
                  ? activeClip.isLive
                    ? formatCountdownMs(liveElapsedMs)
                    : phase === "prepared" && waitingToStartMs > 0
                      ? `Start za ${(waitingToStartMs / 1000).toFixed(1)}s`
                      : formatCountdownMs(remainingMs)
                  : "--:--"}
              </span>
              {isLocalPreview && (
                <button
                  type="button"
                  className="hud-preview-close-btn"
                  onClick={() => stopAndReset(true)}
                  aria-label="Zamknij podgląd"
                  title="Zamknij podgląd"
                >
                  ×
                </button>
              )}
            </div>
          </header>

          <section className="hud-media-stage" aria-label="Odtwarzacz overlay">
            {!activeClip ? (
              <div className="hud-media-idle">
                <span className="hud-media-idle-label">
                  GOTOWOŚĆ // OCZEKIWANIE NA SYGNAŁ
                </span>
              </div>
            ) : activeClip.payload.mediaType === "video" ? (
              <video
                key={activeClip.payload.queueEntryId}
                ref={videoRef}
                className={`hud-media-element${mediaSyncClass}`}
                src={activeClip.isLive ? undefined : activeClip.resolvedUrl}
                preload="auto"
                playsInline
                muted={
                  Boolean(activeClip.forceMuted) ||
                  phase !== "playing" ||
                  audio.muted ||
                  autoplayBlocked
                }
                onLoadedMetadata={(e) => {
                  notifyAspectRatio(
                    e.currentTarget.videoWidth,
                    e.currentTarget.videoHeight,
                  );
                }}
                onEnded={() => stopAndReset(true)}
                onError={() => {
                  if (!activeClip.isLive) {
                    setPlaybackNotice("Nie udało się załadować wideo");
                  }
                }}
              />
            ) : (
              <img
                key={activeClip.payload.queueEntryId}
                className={`hud-media-element${mediaSyncClass}`}
                src={activeClip.resolvedUrl}
                alt={activeClip.payload.title}
                onLoad={(e) => {
                  notifyAspectRatio(
                    e.currentTarget.naturalWidth,
                    e.currentTarget.naturalHeight,
                  );
                }}
                onError={() => {
                  setPlaybackNotice("Nie udało się załadować obrazka");
                }}
              />
            )}

            {syncLockState !== "none" && activeClip && (
              <div
                className={`hud-crt-sync-layer${syncLockState === "locking" ? " is-locking" : ""}`}
                aria-hidden="true"
              >
                <div className="hud-crt-scan-beam" />
              </div>
            )}

            {/* 12x12, 2px amber reticle corner brackets */}
            <span className="hud-reticle hud-reticle-tl" aria-hidden="true" />
            <span className="hud-reticle hud-reticle-tr" aria-hidden="true" />
            <span className="hud-reticle hud-reticle-bl" aria-hidden="true" />
            <span className="hud-reticle hud-reticle-br" aria-hidden="true" />

            {((phase === "prepared" && activeClip) ||
              (autoplayBlocked && phase === "playing" && activeClip) ||
              playbackNotice) && (
              <div className="hud-stage-hud-stack">
                {phase === "prepared" && activeClip && (
                  <div className="hud-sync-bar">
                    <span>
                      {waitingToStartMs > 0
                        ? `SYNCHRONIZACJA // ${(waitingToStartMs / 1000).toFixed(1)}S`
                        : "SYNCHRONIZACJA"}
                    </span>
                    <span className="hud-blink-cursor" aria-hidden="true">
                      _
                    </span>
                  </div>
                )}

                {autoplayBlocked && phase === "playing" && activeClip && (
                  <button
                    type="button"
                    className="hud-unlock-btn"
                    onClick={handleUnlockAudio}
                  >
                    <span className="hud-unlock-hazard" aria-hidden="true" />
                    <span className="hud-unlock-label">
                      AUDIO ZABLOKOWANE // ODBLOKUJ
                    </span>
                  </button>
                )}

                {playbackNotice && (
                  <div className="hud-alert-bar" role="status">
                    <span className="hud-alert-hazard" aria-hidden="true" />
                    <span className="hud-alert-text">{playbackNotice}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
