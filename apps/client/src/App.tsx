import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_ROOM_HISTORY_LIMIT,
  MAX_VIDEO_DURATION_SEC,
  MAX_VOICE_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  MIN_VOICE_DURATION_SEC,
  PREBUFFER_LEAD_MS,
} from "@media-share/shared";
import type {
  ActivePresenceStatus,
  AuthResponse,
  ChatMessage,
  LinkPreviewResponse,
  LiveStreamKind,
  PlaybackPayload,
  QueueEntry,
  RoomMember,
  RoomSummary,
  ServerWsMessage,
  UserPublic,
  VoteSkipState,
} from "@media-share/shared";
import { AuthScreen } from "./components/AuthScreen";
import type { StartupAuthState } from "./components/AuthScreen";
import {
  ChatOverlayWindow,
  MAX_CHAT_OVERLAY_ITEMS,
  WalkieTalkieOverlayStack,
  computeChatOverlayTtlMs,
  pushWalkieTalkieOverlayItem,
} from "./components/ChatOverlayWindow";
import type { ActiveLiveVoiceCard } from "./components/ChatOverlayWindow";
import type { ActiveMediaJob } from "./components/MediaComposer";
import {
  CreateRoomModal,
  JoinPasswordModal,
  RoomSettingsModal,
  UpdateAvailableModal,
} from "./components/Modals";
import type { PendingUpdateInfo } from "./components/Modals";
import { OverlayWindow } from "./components/OverlayWindow";
import {
  PresenceToastOverlayWindow,
  PresenceToastStack,
} from "./components/PresenceToastStack";
import type {
  PresenceToastItem,
  PresenceToastTone,
} from "./components/PresenceToastStack";
import { ChassisPlate } from "./components/hardware/ChassisPlate";
import { LedPip } from "./components/hardware/LedPip";
import { TactileKey } from "./components/hardware/TactileKey";
import { WalkieTalkieShell } from "./components/hardware/WalkieTalkieShell";
import { MediaDeck } from "./components/transceiver/MediaDeck";
import type {
  HandheldLcdTab,
  IncomingDropFile,
  LcdNotice,
  SubmitFilePayload,
  SubmitLinkPayload,
  SubmitVoicePayload,
} from "./components/transceiver/MediaDeck";
import { TopFaceplate } from "./components/transceiver/TopFaceplate";
import "./styles/hardware-tokens.css";
import "./styles/hardware-surfaces.css";
import {
  ApiClientError,
  apiClient,
  isServerUnavailableError,
} from "./services/apiClient";
import { nativeBridge } from "./services/nativeBridge";
import type { TrayActionEvent } from "./services/nativeBridge";
import { retroSounds } from "./services/retroSounds";
import { ServerWaiter } from "./services/serverWaiter";
import { ttsPlayer } from "./services/ttsPlayer";
import {
  applyDocumentTheme,
  clampUiScale,
  clearAuthToken,
  loadAudioSettings,
  loadAuthToken,
  loadLastRoomId,
  loadLiveBroadcastMode,
  loadPresenceStatus,
  loadSavedCredentials,
  loadServerUrl,
  loadSfxVolume,
  loadTheme,
  loadTtsEnabled,
  loadUiScale,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  saveAudioSettings,
  saveAuthToken,
  saveLastRoomId,
  saveLiveBroadcastMode,
  savePresenceStatus,
  saveServerUrl,
  saveSfxVolume,
  saveTtsEnabled,
  saveUiScale,
} from "./services/storage";
import type { AeroTheme } from "./services/storage";
import { RealtimeWsClient } from "./services/wsClient";
import type { WsConnectionStatus, WsReconnectState } from "./services/wsClient";
import {
  CLIENT_VERSION,
  clampImageDisplaySec,
  resolveAuthenticatedMediaUrl,
  shouldPlayOverlayForEvent,
} from "./utils/mediaLimits";
import { computeTargetPositionMs } from "./utils/playbackSync";
import { LiveMsePlayer } from "./utils/liveStreamPlayer";

const CHAT_OVERLAY_TTL_MS = 7000;
const CHAT_OVERLAY_EXIT_LEAD_MS = 320;
const HOLOGRAM_OUT_LEAD_MS = 320;

function detectWindowMode():
  | "main"
  | "overlay"
  | "chat-overlay"
  | "toast-overlay" {
  const params = new URLSearchParams(window.location.search);
  const win = params.get("window");
  if (win === "overlay") {
    return "overlay";
  }
  if (win === "chat-overlay") {
    return "chat-overlay";
  }
  if (win === "toast-overlay") {
    return "toast-overlay";
  }
  return "main";
}

function MainApp() {
  const initialAudio = loadAudioSettings();
  const initialPresence = loadPresenceStatus();
  const isTauri = nativeBridge.isTauriRuntime();

  // --- Auth & connection state ---
  const [serverBaseUrl, setServerBaseUrl] = useState<string>(() => loadServerUrl());
  const [token, setToken] = useState<string | null>(() => loadAuthToken());
  const [user, setUser] = useState<UserPublic | null>(null);
  const [startupAuthState, setStartupAuthState] = useState<StartupAuthState>(() => {
    const savedToken = loadAuthToken();
    if (!savedToken) {
      return { status: "idle" };
    }
    return {
      status: "checking",
      serverUrl: loadServerUrl(),
      message: "Automatyczne logowanie z zapisanej sesji...",
    };
  });
  const startupWaiterRef = useRef<ServerWaiter | null>(null);
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);

  // --- Audio, SFX, Theme, Presence, Tray & Autostart ---
  const [volume, setVolume] = useState<number>(initialAudio.volume);
  const [muted, setMuted] = useState<boolean>(initialAudio.muted);
  const [sfxVolume, setSfxVolume] = useState<number>(() => loadSfxVolume());
  const [theme] = useState<AeroTheme>(() => loadTheme());
  const [presence, setPresence] = useState<ActivePresenceStatus>(initialPresence);
  const [autostartEnabled, setAutostartEnabled] = useState<boolean>(false);
  const [liveBroadcastMode, setLiveBroadcastMode] = useState<boolean>(() =>
    loadLiveBroadcastMode(),
  );
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => loadTtsEnabled());
  const [uiScale, setUiScale] = useState<number>(() => loadUiScale());
  const [contextMenuSupported, setContextMenuSupported] = useState<boolean>(false);
  const [contextMenuEnabled, setContextMenuEnabled] = useState<boolean>(false);
  const [contextMenuTargets, setContextMenuTargets] = useState<string[]>([]);

  // --- Realtime & Room state ---
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
  const [wsReconnectState, setWsReconnectState] = useState<WsReconnectState | null>(null);
  const [wsReconnectNowMs, setWsReconnectNowMs] = useState<number>(() => Date.now());
  const [clockRttMs, setClockRttMs] = useState<number>(0);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [activeRoom, setActiveRoom] = useState<RoomSummary | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [nowPlaying, setNowPlaying] = useState<PlaybackPayload | null>(null);
  const [voteSkip, setVoteSkip] = useState<VoteSkipState | null>(null);
  const [voteSkipSubmitting, setVoteSkipSubmitting] = useState<boolean>(false);
  const [cancellingEntryId, setCancellingEntryId] = useState<string | null>(null);
  const [nudgeCooldownSec, setNudgeCooldownSec] = useState<number>(0);
  const [nudgeBusy, setNudgeBusy] = useState<boolean>(false);
  const [isNudgeShaking, setIsNudgeShaking] = useState<boolean>(false);
  const [history, setHistory] = useState<QueueEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [activeJobs, setActiveJobs] = useState<ActiveMediaJob[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [browserChatOverlayItems, setBrowserChatOverlayItems] = useState<
    ChatMessage[]
  >([]);
  const [browserLiveVoices, setBrowserLiveVoices] = useState<
    ActiveLiveVoiceCard[]
  >([]);
  const [toasts, setToasts] = useState<PresenceToastItem[]>([]);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // --- Modals & Updates ---
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [joinPasswordRoom, setJoinPasswordRoom] = useState<RoomSummary | null>(null);
  const [joinPasswordError, setJoinPasswordError] = useState<string | null>(null);
  const [joinPasswordSubmitting, setJoinPasswordSubmitting] = useState(false);
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<HandheldLcdTab>("media");
  const [mediaSubmitting, setMediaSubmitting] = useState(false);
  const [voiceSubmitting, setVoiceSubmitting] = useState(false);
  const [transientNotice, setTransientNotice] = useState<string | null>(null);
  const transientNoticeTimerRef = useRef<number | null>(null);
  const [incomingDropFile, setIncomingDropFile] = useState<IncomingDropFile | null>(
    null,
  );
  const dropFileSeqRef = useRef(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);
  const [pendingUpdate, setPendingUpdate] = useState<PendingUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string>(`v${CLIENT_VERSION}`);

  // --- Mutable refs for WS & Tray listeners ---
  const wsClientRef = useRef<RealtimeWsClient | null>(null);
  const serverBaseUrlRef = useRef(serverBaseUrl);
  const tokenRef = useRef(token);
  const userRef = useRef(user);
  const activeRoomIdRef = useRef<string | null>(null);
  const presenceRef = useRef<ActivePresenceStatus>(presence);
  const audioRef = useRef({ volume, muted });
  const clockOffsetRef = useRef<number>(0);
  const overlayHideTimersRef = useRef<Map<string, number>>(new Map());
  const overlayHologramOutTimersRef = useRef<Map<string, number>>(new Map());
  const hologramInPlayedEntryIdsRef = useRef<Set<string>>(new Set());
  const hologramOutPlayedEntryIdsRef = useRef<Set<string>>(new Set());
  const nudgeShakeTimerRef = useRef<number | null>(null);
  const updateFeedbackTimerRef = useRef<number | null>(null);
  const startupUpdateCheckedForUserRef = useRef<string | null>(null);
  const systemOnlineAnnouncedForUserRef = useRef<string | null>(null);
  const browserChatOverlayTimersRef = useRef<Map<string, number>>(new Map());
  const chatOverlayOutTimersRef = useRef<Map<string, number>>(new Map());
  const chatOverlayIdsRef = useRef<string[]>([]);
  const activeOverlayEntryIdsRef = useRef<Set<string>>(new Set());
  const activePlaybacksRef = useRef<Map<string, PlaybackPayload>>(new Map());
  const overlayCommandChainRef = useRef<Promise<void>>(Promise.resolve());
  const liveVideoPendingChunksRef = useRef<
    Map<string, Array<{ seq: number; data: string }>>
  >(new Map());
  const liveVideoReadyIdsRef = useRef<Set<string>>(new Set());
  const liveAudioReceiversRef = useRef<
    Map<string, { player: LiveMsePlayer; audioEl: HTMLAudioElement }>
  >(new Map());
  const ownLiveVoiceStreamIdsRef = useRef<Set<string>>(new Set());

  serverBaseUrlRef.current = serverBaseUrl;
  tokenRef.current = token;
  userRef.current = user;
  activeRoomIdRef.current = activeRoom?.id ?? null;
  presenceRef.current = presence;
  audioRef.current = { volume, muted };

  const enqueueOverlayTask = useCallback((task: () => Promise<void>) => {
    overlayCommandChainRef.current = overlayCommandChainRef.current
      .then(task)
      .catch(() => {
        // Keep the overlay command chain alive even if an individual IPC call fails.
      });
  }, []);

  const syncNowPlayingFromMap = useCallback(() => {
    let latest: PlaybackPayload | null = null;
    for (const clip of activePlaybacksRef.current.values()) {
      latest = clip;
    }
    setNowPlaying(latest);
  }, []);

  const clearOverlayTimersForEntry = useCallback((entryId: string) => {
    const hideTimer = overlayHideTimersRef.current.get(entryId);
    if (hideTimer !== undefined) {
      window.clearTimeout(hideTimer);
      overlayHideTimersRef.current.delete(entryId);
    }
    const outTimer = overlayHologramOutTimersRef.current.get(entryId);
    if (outTimer !== undefined) {
      window.clearTimeout(outTimer);
      overlayHologramOutTimersRef.current.delete(entryId);
    }
  }, []);

  const clearAllOverlayTimers = useCallback(() => {
    for (const timerId of overlayHideTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    overlayHideTimersRef.current.clear();
    for (const timerId of overlayHologramOutTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    overlayHologramOutTimersRef.current.clear();
  }, []);

  const playHologramInOnce = useCallback((entryId: string | null) => {
    if (!entryId || hologramInPlayedEntryIdsRef.current.has(entryId)) {
      return;
    }
    hologramInPlayedEntryIdsRef.current.add(entryId);
    retroSounds.playHologramIn();
  }, []);

  const playHologramOutOnce = useCallback((entryId: string | null) => {
    if (!entryId || hologramOutPlayedEntryIdsRef.current.has(entryId)) {
      return;
    }
    hologramOutPlayedEntryIdsRef.current.add(entryId);
    retroSounds.playHologramOut();
  }, []);

  const clearChatOverlayOutTimers = useCallback(() => {
    for (const timerId of chatOverlayOutTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    chatOverlayOutTimersRef.current.clear();
    chatOverlayIdsRef.current = [];
  }, []);

  const scheduleChatOverlayExitSound = useCallback(
    (messageId: string, ttlMs = CHAT_OVERLAY_TTL_MS) => {
      const prevIds = chatOverlayIdsRef.current;
      const nextIds = prevIds.includes(messageId)
        ? prevIds.slice(-MAX_CHAT_OVERLAY_ITEMS)
        : [...prevIds, messageId].slice(-MAX_CHAT_OVERLAY_ITEMS);
      chatOverlayIdsRef.current = nextIds;

      const activeIdSet = new Set(nextIds);
      for (const [id, timerId] of chatOverlayOutTimersRef.current.entries()) {
        if (!activeIdSet.has(id)) {
          window.clearTimeout(timerId);
          chatOverlayOutTimersRef.current.delete(id);
        }
      }

      const existingTimer = chatOverlayOutTimersRef.current.get(messageId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const delayMs = Math.max(0, ttlMs - CHAT_OVERLAY_EXIT_LEAD_MS);
      const timerId = window.setTimeout(() => {
        chatOverlayOutTimersRef.current.delete(messageId);
        chatOverlayIdsRef.current = chatOverlayIdsRef.current.filter(
          (id) => id !== messageId,
        );
        if (presenceRef.current !== "afk") {
          retroSounds.playMessageOut();
        }
      }, delayMs);

      chatOverlayOutTimersRef.current.set(messageId, timerId);
    },
    [],
  );

  const clearAllChatOverlays = useCallback(() => {
    clearChatOverlayOutTimers();
    for (const timerId of browserChatOverlayTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    browserChatOverlayTimersRef.current.clear();
    setBrowserChatOverlayItems([]);
    void nativeBridge.hideChatOverlay();
  }, [clearChatOverlayOutTimers]);

  const pushBrowserChatOverlay = useCallback((message: ChatMessage) => {
    setBrowserChatOverlayItems((prev) => {
      const next = pushWalkieTalkieOverlayItem(
        prev,
        message,
        MAX_CHAT_OVERLAY_ITEMS,
      );
      const nextIds = new Set(next.map((item) => item.id));
      for (const [id, timerId] of browserChatOverlayTimersRef.current.entries()) {
        if (!nextIds.has(id)) {
          window.clearTimeout(timerId);
          browserChatOverlayTimersRef.current.delete(id);
        }
      }
      return next;
    });

    const existingTimer = browserChatOverlayTimersRef.current.get(message.id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }

    const ttlMs = computeChatOverlayTtlMs(message);
    const timerId = window.setTimeout(() => {
      browserChatOverlayTimersRef.current.delete(message.id);
      setBrowserChatOverlayItems((prev) =>
        prev.filter((item) => item.id !== message.id),
      );
    }, ttlMs);

    browserChatOverlayTimersRef.current.set(message.id, timerId);
  }, []);

  const stopSingleOverlay = useCallback(
    (queueEntryId: string) => {
      clearOverlayTimersForEntry(queueEntryId);
      activePlaybacksRef.current.delete(queueEntryId);
      hologramInPlayedEntryIdsRef.current.delete(queueEntryId);
      syncNowPlayingFromMap();
      if (activeOverlayEntryIdsRef.current.delete(queueEntryId)) {
        playHologramOutOnce(queueEntryId);
        enqueueOverlayTask(async () => {
          await nativeBridge.hideOverlay(queueEntryId);
        });
      }
    },
    [
      clearOverlayTimersForEntry,
      enqueueOverlayTask,
      playHologramOutOnce,
      syncNowPlayingFromMap,
    ],
  );

  const stopOverlayNow = useCallback(() => {
    clearAllOverlayTimers();
    const hadActive = activeOverlayEntryIdsRef.current.size > 0;
    const firstActiveId = hadActive
      ? activeOverlayEntryIdsRef.current.values().next().value ?? null
      : null;
    activeOverlayEntryIdsRef.current.clear();
    activePlaybacksRef.current.clear();
    hologramInPlayedEntryIdsRef.current.clear();
    hologramOutPlayedEntryIdsRef.current.clear();
    setNowPlaying(null);
    if (firstActiveId) {
      playHologramOutOnce(firstActiveId);
    }
    enqueueOverlayTask(async () => {
      await nativeBridge.sendOverlayCommand({ type: "stop" });
      await nativeBridge.hideOverlay();
    });
  }, [clearAllOverlayTimers, enqueueOverlayTask, playHologramOutOnce]);

  const scheduleOverlayCompletionCleanup = useCallback(
    (payload: PlaybackPayload, overlayVisible: boolean) => {
      const entryId = payload.queueEntryId;
      clearOverlayTimersForEntry(entryId);
      activePlaybacksRef.current.set(entryId, payload);
      syncNowPlayingFromMap();

      if (overlayVisible) {
        activeOverlayEntryIdsRef.current.add(entryId);
      }

      const elapsedMs = computeTargetPositionMs(
        payload.startAtMs,
        clockOffsetRef.current,
        Date.now(),
      );
      const remainingMs = Math.max(0, payload.durationMs - elapsedMs);

      if (overlayVisible) {
        const outDelayMs = Math.max(0, remainingMs - HOLOGRAM_OUT_LEAD_MS);
        const outTimerId = window.setTimeout(() => {
          overlayHologramOutTimersRef.current.delete(entryId);
          if (activeOverlayEntryIdsRef.current.has(entryId)) {
            playHologramOutOnce(entryId);
          }
        }, outDelayMs);
        overlayHologramOutTimersRef.current.set(entryId, outTimerId);
      }

      const hideTimerId = window.setTimeout(() => {
        overlayHideTimersRef.current.delete(entryId);
        if (overlayVisible && activeOverlayEntryIdsRef.current.delete(entryId)) {
          playHologramOutOnce(entryId);
          enqueueOverlayTask(async () => {
            await nativeBridge.hideOverlay(entryId);
          });
        }
        hologramInPlayedEntryIdsRef.current.delete(entryId);
        activePlaybacksRef.current.delete(entryId);
        syncNowPlayingFromMap();
        setVoteSkip((prev) => (prev?.queueEntryId === entryId ? null : prev));
      }, remainingMs + 250);
      overlayHideTimersRef.current.set(entryId, hideTimerId);
    },
    [
      clearOverlayTimersForEntry,
      enqueueOverlayTask,
      playHologramOutOnce,
      syncNowPlayingFromMap,
    ],
  );

  const buildAuthenticatedPayload = useCallback(
    (payload: PlaybackPayload): PlaybackPayload => {
      const currentToken = tokenRef.current ?? "";
      return {
        ...payload,
        mediaUrl: resolveAuthenticatedMediaUrl(
          serverBaseUrlRef.current,
          payload.mediaUrl,
          currentToken,
        ),
      };
    },
    [],
  );

  const dispatchOverlayPrepare = useCallback(
    (payload: PlaybackPayload) => {
      const entryId = payload.queueEntryId;
      activePlaybacksRef.current.set(entryId, payload);
      syncNowPlayingFromMap();

      if (
        !shouldPlayOverlayForEvent(
          presenceRef.current,
          activeRoomIdRef.current,
          payload.roomId,
        )
      ) {
        return;
      }

      clearOverlayTimersForEntry(entryId);
      const authedPayload = buildAuthenticatedPayload(payload);
      const isNewOverlayClip = !activeOverlayEntryIdsRef.current.has(entryId);
      activeOverlayEntryIdsRef.current.add(entryId);
      if (isNewOverlayClip) {
        hologramInPlayedEntryIdsRef.current.delete(entryId);
        hologramOutPlayedEntryIdsRef.current.delete(entryId);
        // In Tauri desktop mode, `hologram-in.mp3` is triggered frame-locked
        // when the lazy overlay window emits `overlay:presented` on first paint.
        if (!isTauri) {
          playHologramInOnce(entryId);
        }
      }

      const prepareFallbackMs = PREBUFFER_LEAD_MS + payload.durationMs + 2500;
      const outTimerId = window.setTimeout(() => {
        overlayHologramOutTimersRef.current.delete(entryId);
        if (activeOverlayEntryIdsRef.current.has(entryId)) {
          playHologramOutOnce(entryId);
        }
      }, Math.max(0, PREBUFFER_LEAD_MS + payload.durationMs - HOLOGRAM_OUT_LEAD_MS));
      overlayHologramOutTimersRef.current.set(entryId, outTimerId);

      const hideTimerId = window.setTimeout(() => {
        overlayHideTimersRef.current.delete(entryId);
        if (activeOverlayEntryIdsRef.current.delete(entryId)) {
          playHologramOutOnce(entryId);
          hologramInPlayedEntryIdsRef.current.delete(entryId);
          activePlaybacksRef.current.delete(entryId);
          syncNowPlayingFromMap();
          setVoteSkip((prev) => (prev?.queueEntryId === entryId ? null : prev));
          enqueueOverlayTask(async () => {
            await nativeBridge.hideOverlay(entryId);
          });
        }
      }, prepareFallbackMs);
      overlayHideTimersRef.current.set(entryId, hideTimerId);

      enqueueOverlayTask(async () => {
        await nativeBridge.showOverlay(authedPayload);
        await nativeBridge.sendOverlayCommand({
          type: "set_audio",
          volume: audioRef.current.volume,
          muted: audioRef.current.muted,
        });
      });
    },
    [
      buildAuthenticatedPayload,
      clearOverlayTimersForEntry,
      enqueueOverlayTask,
      isTauri,
      playHologramInOnce,
      playHologramOutOnce,
      syncNowPlayingFromMap,
    ],
  );

  const dispatchOverlayStart = useCallback(
    (payload: PlaybackPayload) => {
      const entryId = payload.queueEntryId;
      const canPlayOverlay = shouldPlayOverlayForEvent(
        presenceRef.current,
        activeRoomIdRef.current,
        payload.roomId,
      );
      const alreadyPrepared = activeOverlayEntryIdsRef.current.has(entryId);
      scheduleOverlayCompletionCleanup(payload, canPlayOverlay);
      if (!canPlayOverlay) {
        return;
      }
      if (!alreadyPrepared) {
        hologramInPlayedEntryIdsRef.current.delete(entryId);
        hologramOutPlayedEntryIdsRef.current.delete(entryId);
        if (!isTauri) {
          playHologramInOnce(entryId);
        }
      }
      const authedPayload = buildAuthenticatedPayload(payload);
      const offsetMs = clockOffsetRef.current;
      enqueueOverlayTask(async () => {
        if (!alreadyPrepared) {
          await nativeBridge.showOverlay(authedPayload);
        }
        await nativeBridge.sendOverlayCommand({
          type: "set_audio",
          volume: audioRef.current.volume,
          muted: audioRef.current.muted,
        });
        await nativeBridge.sendOverlayCommand({
          type: "start",
          payload: authedPayload,
          clockOffsetMs: offsetMs,
        });
      });
    },
    [
      buildAuthenticatedPayload,
      enqueueOverlayTask,
      isTauri,
      playHologramInOnce,
      scheduleOverlayCompletionCleanup,
    ],
  );

  const pushPresenceToast = useCallback(
    (username: string, subtitle: string, tone: PresenceToastTone = "online") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const toast: PresenceToastItem = { id, username, subtitle, tone };
      if (isTauri) {
        void nativeBridge.pushPresenceToast(toast).catch((err) => {
          console.error("[toast-overlay] pushPresenceToast failed:", err);
        });
        return;
      }
      setToasts((prev) => [...prev.slice(-3), toast]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 5200);
    },
    [isTauri],
  );

  const triggerNudgeShake = useCallback(() => {
    if (nudgeShakeTimerRef.current !== null) {
      window.clearTimeout(nudgeShakeTimerRef.current);
      nudgeShakeTimerRef.current = null;
    }
    setIsNudgeShaking(false);
    window.requestAnimationFrame(() => {
      setIsNudgeShaking(true);
      nudgeShakeTimerRef.current = window.setTimeout(() => {
        setIsNudgeShaking(false);
        nudgeShakeTimerRef.current = null;
      }, 650);
    });
  }, []);

  const clearAllLiveReceivers = useCallback(() => {
    for (const [streamId, entry] of liveAudioReceiversRef.current.entries()) {
      entry.player.destroy();
      entry.audioEl.remove();
      void nativeBridge.pushChatOverlayLiveVoice({ action: "stop", streamId });
    }
    liveAudioReceiversRef.current.clear();
    for (const streamId of ownLiveVoiceStreamIdsRef.current) {
      void nativeBridge.pushChatOverlayLiveVoice({ action: "stop", streamId });
    }
    ownLiveVoiceStreamIdsRef.current.clear();
    setBrowserLiveVoices([]);

    for (const streamId of liveVideoReadyIdsRef.current) {
      void nativeBridge.sendOverlayCommand({ type: "live_stop", streamId });
      void nativeBridge.hideOverlay(streamId);
    }
    for (const streamId of liveVideoPendingChunksRef.current.keys()) {
      void nativeBridge.hideOverlay(streamId);
    }
    liveVideoReadyIdsRef.current.clear();
    liveVideoPendingChunksRef.current.clear();
  }, []);

  const applyAudio = useCallback((nextVolume: number, nextMuted: boolean) => {
    const clampedVol = Math.max(0, Math.min(1, nextVolume));
    setVolume(clampedVol);
    setMuted(nextMuted);
    audioRef.current = { volume: clampedVol, muted: nextMuted };
    saveAudioSettings({ volume: clampedVol, muted: nextMuted });
    void nativeBridge.setVolumeInTray(clampedVol, nextMuted);
    void nativeBridge.sendOverlayCommand({
      type: "set_audio",
      volume: clampedVol,
      muted: nextMuted,
    });
    for (const entry of liveAudioReceiversRef.current.values()) {
      entry.player.setAudio(clampedVol, nextMuted);
    }
  }, []);

  const applySfxVolume = useCallback((nextSfxVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextSfxVolume));
    setSfxVolume(clamped);
    saveSfxVolume(clamped);
    retroSounds.setSfxVolume(clamped);
    ttsPlayer.setVolume(clamped);
  }, []);

  const applyUiScale = useCallback((nextScale: number) => {
    const clamped = clampUiScale(nextScale);
    setUiScale(clamped);
    saveUiScale(clamped);
    void nativeBridge.setUiScale(clamped).catch(() => {
      // Ignore scale application errors outside desktop runtime.
    });
  }, []);

  const applyLiveBroadcastMode = useCallback((enabled: boolean) => {
    setLiveBroadcastMode(enabled);
    saveLiveBroadcastMode(enabled);
  }, []);

  const applyTtsEnabled = useCallback((enabled: boolean) => {
    setTtsEnabled(enabled);
    saveTtsEnabled(enabled);
    ttsPlayer.setEnabled(enabled);
  }, []);

  const handleLiveStart = useCallback(
    (payload: {
      streamId: string;
      kind: LiveStreamKind;
      mimeType: string;
      title?: string;
    }) => {
      const roomId = activeRoomIdRef.current;
      if (!roomId || !wsClientRef.current) {
        return false;
      }
      const sent = wsClientRef.current.send({
        type: "live:start",
        roomId,
        streamId: payload.streamId,
        kind: payload.kind,
        mimeType: payload.mimeType,
        ...(payload.title ? { title: payload.title } : {}),
      });
      if (
        sent &&
        payload.kind === "audio" &&
        userRef.current &&
        presenceRef.current !== "afk"
      ) {
        const startedAtMs = Date.now();
        ownLiveVoiceStreamIdsRef.current.add(payload.streamId);
        if (isTauri) {
          void nativeBridge.pushChatOverlayLiveVoice({
            action: "start",
            streamId: payload.streamId,
            senderUsername: userRef.current.username,
            startedAtMs,
            micLevel: 0,
          });
        } else {
          const username = userRef.current.username;
          setBrowserLiveVoices((prev) => [
            ...prev.filter((item) => item.streamId !== payload.streamId),
            {
              streamId: payload.streamId,
              senderUsername: username,
              startedAtMs,
              micLevel: 0,
            },
          ]);
        }
      }
      return sent;
    },
    [isTauri],
  );

  const handleLiveChunk = useCallback(
    (payload: {
      streamId: string;
      seq: number;
      data: string;
      micLevel?: number;
    }) => {
      const roomId = activeRoomIdRef.current;
      if (!roomId || !wsClientRef.current) {
        return false;
      }
      if (
        ownLiveVoiceStreamIdsRef.current.has(payload.streamId) &&
        payload.micLevel !== undefined
      ) {
        if (isTauri) {
          void nativeBridge.pushChatOverlayLiveVoice({
            action: "level",
            streamId: payload.streamId,
            micLevel: payload.micLevel,
          });
        } else {
          const level = payload.micLevel;
          setBrowserLiveVoices((prev) =>
            prev.map((item) =>
              item.streamId === payload.streamId
                ? { ...item, micLevel: level }
                : item,
            ),
          );
        }
      }
      return wsClientRef.current.send({
        type: "live:chunk",
        roomId,
        streamId: payload.streamId,
        seq: payload.seq,
        data: payload.data,
        ...(payload.micLevel !== undefined
          ? { micLevel: payload.micLevel }
          : {}),
      });
    },
    [isTauri],
  );

  const handleLiveStop = useCallback(
    (streamId: string) => {
      if (ownLiveVoiceStreamIdsRef.current.delete(streamId)) {
        if (isTauri) {
          void nativeBridge.pushChatOverlayLiveVoice({
            action: "stop",
            streamId,
          });
        } else {
          setBrowserLiveVoices((prev) =>
            prev.filter((item) => item.streamId !== streamId),
          );
        }
      }
      const roomId = activeRoomIdRef.current;
      if (!roomId || !wsClientRef.current) {
        return false;
      }
      return wsClientRef.current.send({
        type: "live:stop",
        roomId,
        streamId,
      });
    },
    [isTauri],
  );

  const applyPresence = useCallback(
    (nextPresence: ActivePresenceStatus) => {
      setPresence(nextPresence);
      presenceRef.current = nextPresence;
      savePresenceStatus(nextPresence);
      void nativeBridge.setPresenceInTray(nextPresence);
      wsClientRef.current?.send({
        type: "presence:set",
        status: nextPresence,
      });

      if (nextPresence === "afk") {
        stopOverlayNow();
        clearAllChatOverlays();
        clearAllLiveReceivers();
      }
    },
    [clearAllChatOverlays, clearAllLiveReceivers, stopOverlayNow],
  );

  const showUpdateFeedback = useCallback((text: string, durationMs: number) => {
    if (updateFeedbackTimerRef.current !== null) {
      window.clearTimeout(updateFeedbackTimerRef.current);
    }
    setUpdateFeedback(text);
    updateFeedbackTimerRef.current = window.setTimeout(() => {
      setUpdateFeedback(null);
      updateFeedbackTimerRef.current = null;
    }, durationMs);
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    setUpdateFeedback(null);
    try {
      const result = await nativeBridge.checkForUpdates();
      if (result.available && result.version) {
        setPendingUpdate({
          version: result.version,
          notes: result.notes,
          mandatory: false,
        });
      } else {
        showUpdateFeedback("Masz najnowszą wersję", 4000);
      }
    } catch (err: unknown) {
      const rawMessage =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "";
      const message = rawMessage.trim() || "Błąd sprawdzania aktualizacji";
      showUpdateFeedback(message, 9000);
    } finally {
      setCheckingUpdate(false);
    }
  }, [showUpdateFeedback]);

  // --- Initial SFX, theme, UI scale, tray & autostart sync on mount ---
  useEffect(() => {
    retroSounds.setSfxVolume(sfxVolume);
    ttsPlayer.setVolume(sfxVolume);
  }, [sfxVolume]);

  useEffect(() => {
    ttsPlayer.setEnabled(ttsEnabled);
  }, [ttsEnabled]);

  useEffect(() => {
    ttsPlayer.setCredentials(serverBaseUrl, token);
  }, [serverBaseUrl, token]);

  useEffect(() => {
    if (isTauri) {
      void nativeBridge
        .getUiScale()
        .then((scale) => {
          const clamped = clampUiScale(scale);
          setUiScale(clamped);
          saveUiScale(clamped);
        })
        .catch(() => {
          // Ignore UI scale read failures and keep local fallback.
        });
    } else if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.style.zoom = String(clampUiScale(loadUiScale()));
    }
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    const handleUiScaleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        applyUiScale(uiScale - 0.05);
      } else if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        applyUiScale(uiScale + 0.05);
      } else if (event.key === "0") {
        event.preventDefault();
        applyUiScale(1);
      }
    };
    window.addEventListener("keydown", handleUiScaleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleUiScaleKeyDown);
    };
  }, [isTauri, uiScale, applyUiScale]);

  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (nudgeCooldownSec <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setNudgeCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [nudgeCooldownSec > 0]);

  useEffect(() => {
    return () => {
      if (nudgeShakeTimerRef.current !== null) {
        window.clearTimeout(nudgeShakeTimerRef.current);
      }
      if (updateFeedbackTimerRef.current !== null) {
        window.clearTimeout(updateFeedbackTimerRef.current);
      }
      if (transientNoticeTimerRef.current !== null) {
        window.clearTimeout(transientNoticeTimerRef.current);
      }
      for (const timerId of browserChatOverlayTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      browserChatOverlayTimersRef.current.clear();
      for (const timerId of chatOverlayOutTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      chatOverlayOutTimersRef.current.clear();
      chatOverlayIdsRef.current = [];
    };
  }, []);

  // --- Silent startup update check 5s after authentication in Tauri ---
  useEffect(() => {
    if (!isTauri || !user?.id) {
      return;
    }
    if (startupUpdateCheckedForUserRef.current === user.id) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      startupUpdateCheckedForUserRef.current = user.id;
      void nativeBridge
        .checkForUpdates()
        .then((result) => {
          if (!cancelled && result.available && result.version) {
            setPendingUpdate((prev) =>
                prev ?? {
                  version: result.version!,
                  notes: result.notes,
                  mandatory: false,
                },
            );
          }
        })
        .catch(() => {
          // Silently ignore startup update errors.
        });
    }, 5000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isTauri, user?.id]);

  useEffect(() => {
    void nativeBridge.setVolumeInTray(audioRef.current.volume, audioRef.current.muted);
    void nativeBridge.setPresenceInTray(presenceRef.current);

    if (isTauri) {
      void nativeBridge
        .getAppVersion()
        .then((version) => {
          const trimmed = version.trim();
          if (trimmed.length > 0) {
            setAppVersion(trimmed.startsWith("v") ? trimmed : `v${trimmed}`);
          }
        })
        .catch(() => {
          // Keep Vite package version fallback.
        });
      void nativeBridge
        .getAutostartEnabled()
        .then((enabled) => setAutostartEnabled(enabled))
        .catch(() => {
          // Ignore if autostart plugin is unavailable.
        });
      void nativeBridge
        .getContextMenuStatus()
        .then((status) => {
          setContextMenuSupported(status.supported);
          setContextMenuEnabled(status.enabled);
          setContextMenuTargets(status.targets);
        })
        .catch(() => {
          // Ignore if context menu status command is unavailable.
        });
    }
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    if (token && serverBaseUrl && activeRoom?.id) {
      void nativeBridge
        .syncQuickSendSession({
          serverUrl: serverBaseUrl,
          token,
          roomId: activeRoom.id,
          roomName: activeRoom.name,
        })
        .catch(() => {
          // Ignore quick-send session sync errors outside Tauri runtime.
        });
    } else {
      void nativeBridge.clearQuickSendSession().catch(() => {
        // Ignore cleanup errors.
      });
    }
  }, [isTauri, token, serverBaseUrl, activeRoom?.id, activeRoom?.name]);

  // --- Frame-locked hologram-in SFX when lazy overlay window renders ---
  useEffect(() => {
    return nativeBridge.onOverlayPresented((queueEntryId) => {
      if (
        isTauri &&
        presenceRef.current !== "afk" &&
        activeOverlayEntryIdsRef.current.has(queueEntryId)
      ) {
        playHologramInOnce(queueEntryId);
      }
      const pending = liveVideoPendingChunksRef.current.get(queueEntryId);
      if (pending !== undefined) {
        liveVideoPendingChunksRef.current.delete(queueEntryId);
        liveVideoReadyIdsRef.current.add(queueEntryId);
        for (const chunk of pending) {
          void nativeBridge.sendOverlayCommand({
            type: "live_chunk",
            streamId: queueEntryId,
            seq: chunk.seq,
            data: chunk.data,
          });
        }
      }
    });
  }, [isTauri, playHologramInOnce]);

  // --- Two-way system tray action listener ---
  useEffect(() => {
    const handleTrayAction = (action: TrayActionEvent) => {
      switch (action.type) {
        case "toggle_mute": {
          applyAudio(audioRef.current.volume, !audioRef.current.muted);
          break;
        }
        case "set_presence": {
          applyPresence(action.status);
          break;
        }
        case "check_updates": {
          void handleCheckForUpdates();
          break;
        }
        case "focus_main": {
          window.focus();
          break;
        }
        case "request_quit": {
          void ttsPlayer
            .playShutdownAndWait()
            .finally(() => {
              void nativeBridge.confirmQuit();
            });
          break;
        }
      }
    };

    const unsubscribe = nativeBridge.onTrayAction(handleTrayAction);
    return unsubscribe;
  }, [applyAudio, applyPresence, handleCheckForUpdates]);

  // --- Automatic session restoration on startup ---
  useEffect(() => {
    const savedToken = loadAuthToken();
    if (!savedToken) {
      setStartupAuthState({ status: "idle" });
      return;
    }
    const savedUrl = loadServerUrl();
    let cancelled = false;

    const stopStartupWaiter = () => {
      startupWaiterRef.current?.stop();
      startupWaiterRef.current = null;
    };

    const startWaitingForServer = (message: string) => {
      if (cancelled) {
        return;
      }
      stopStartupWaiter();
      const waiter = new ServerWaiter({
        serverUrl: savedUrl,
        onStatusChange: (state) => {
          if (cancelled) {
            return;
          }
          setStartupAuthState({
            status: "waiting",
            serverUrl: savedUrl,
            attempt: state.attempt,
            checking: state.checking,
            nextRetryAtMs: state.nextRetryAtMs,
            message,
          });
        },
        onServerReady: async () => {
          if (cancelled) {
            return;
          }
          await attemptRestoreSession(true);
        },
      });
      startupWaiterRef.current = waiter;
      waiter.start();
    };

    const attemptAutoRelogin = async () => {
      const savedCreds = loadSavedCredentials(savedUrl);
      if (!savedCreds) {
        clearAuthToken();
        setToken(null);
        setUser(null);
        setStartupAuthState({ status: "idle" });
        setSessionMessage("Zapisana sesja wygasła — zaloguj się ponownie.");
        return;
      }

      setStartupAuthState({
        status: "checking",
        serverUrl: savedUrl,
        message: "Odświeżanie sesji zapisanymi danymi...",
      });

      try {
        const auth = await apiClient.login(savedUrl, savedCreds);
        if (cancelled) {
          return;
        }
        saveServerUrl(savedUrl);
        saveAuthToken(auth.token);
        setServerBaseUrl(savedUrl);
        setToken(auth.token);
        setUser(auth.user);
        setSessionMessage(null);
        setStartupAuthState({ status: "idle" });
      } catch (err: unknown) {
        if (cancelled) {
          return;
        }
        if (isServerUnavailableError(err)) {
          startWaitingForServer(
            "Serwer jest obecnie niedostępny. Czekamy na jego uruchomienie, aby zalogować się automatycznie.",
          );
          return;
        }
        clearAuthToken();
        setToken(null);
        setUser(null);
        setStartupAuthState({ status: "idle" });
        setSessionMessage(
          "Zapisana sesja wygasła i nie udało się zalogować zapisanymi danymi — sprawdź login i hasło.",
        );
      }
    };

    const attemptRestoreSession = async (isAfterWait: boolean) => {
      if (cancelled) {
        return;
      }
      setStartupAuthState({
        status: "checking",
        serverUrl: savedUrl,
        message: isAfterWait
          ? "Serwer online — logowanie z zapisanej sesji..."
          : "Automatyczne logowanie z zapisanej sesji...",
      });

      try {
        const me = await apiClient.getMe(savedUrl, savedToken);
        if (cancelled) {
          return;
        }
        setServerBaseUrl(savedUrl);
        setToken(savedToken);
        setUser(me.user);
        setSessionMessage(null);
        setStartupAuthState({ status: "idle" });
      } catch (err: unknown) {
        if (cancelled) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          await attemptAutoRelogin();
          return;
        }
        if (isServerUnavailableError(err)) {
          startWaitingForServer(
            "Serwer jest obecnie wyłączony lub niedostępny. Czekamy na jego uruchomienie — zalogujemy się automatycznie.",
          );
          return;
        }
        setUser(null);
        setStartupAuthState({ status: "idle" });
        setSessionMessage(
          "Nie udało się automatycznie połączyć z serwerem. Zaloguj się ręcznie.",
        );
      }
    };

    void attemptRestoreSession(false);

    return () => {
      cancelled = true;
      stopStartupWaiter();
    };
  }, []);

  const refreshRoomsList = useCallback(async (): Promise<RoomSummary[]> => {
    const currentToken = tokenRef.current;
    if (!currentToken) {
      return [];
    }
    const res = await apiClient.listRooms(serverBaseUrlRef.current, currentToken);
    setRooms(res.rooms);
    return res.rooms;
  }, []);

  const fetchRoomHistory = useCallback(async (roomId: string) => {
    const currentToken = tokenRef.current;
    if (!currentToken) {
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await apiClient.getRoomHistory(
        serverBaseUrlRef.current,
        currentToken,
        roomId,
        30,
      );
      setHistory(res.items);
    } catch (err) {
      setHistoryError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się pobrać historii pokoju.",
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const performJoinRoom = useCallback(
    async (roomId: string, password?: string) => {
      const currentToken = tokenRef.current;
      if (!currentToken) {
        return;
      }
      const previousRoomId = activeRoomIdRef.current;
      const joined = await apiClient.joinRoom(
        serverBaseUrlRef.current,
        currentToken,
        roomId,
        password ? { password } : {},
      );

      if (previousRoomId && previousRoomId !== roomId) {
        wsClientRef.current?.send({
          type: "room:leave",
          roomId: previousRoomId,
        });
        stopOverlayNow();
        clearAllChatOverlays();
        clearAllLiveReceivers();
        retroSounds.playRoomSwitch();
      }

      setActiveRoom(joined.room);
      setMembers(joined.members);
      setQueue([]);
      setNowPlaying(null);
      setVoteSkip(null);
      setNudgeCooldownSec(0);
      setHistory([]);
      setChatMessages([]);
      saveLastRoomId(joined.room.id);

      setRooms((prev) => {
        const exists = prev.some((r) => r.id === joined.room.id);
        return exists
          ? prev.map((r) => (r.id === joined.room.id ? joined.room : r))
          : [...prev, joined.room];
      });

      wsClientRef.current?.send({
        type: "room:join",
        roomId: joined.room.id,
        password,
      });

      void fetchRoomHistory(joined.room.id);
    },
    [clearAllChatOverlays, fetchRoomHistory, stopOverlayNow],
  );

  // --- Realtime WebSocket connection lifecycle ---
  useEffect(() => {
    if (!user || !token) {
      wsClientRef.current?.disconnect();
      wsClientRef.current = null;
      return;
    }

    const handleWsMessage = (msg: ServerWsMessage) => {
      switch (msg.type) {
        case "auth:ok": {
          setUser(msg.user);
          if (systemOnlineAnnouncedForUserRef.current !== msg.user.id) {
            systemOnlineAnnouncedForUserRef.current = msg.user.id;
            ttsPlayer.setCredentials(serverBaseUrlRef.current, tokenRef.current);
            ttsPlayer.enqueue("system_online");
            ttsPlayer.preload("system_offline");
          }
          wsClientRef.current?.send({
            type: "presence:set",
            status: presenceRef.current,
          });
          void refreshRoomsList()
            .then((listed) => {
              const savedRoomId = loadLastRoomId();
              const savedRoom = savedRoomId
                ? listed.find((r) => r.id === savedRoomId && !r.hasPassword)
                : undefined;
              const targetRoomId =
                activeRoomIdRef.current ??
                savedRoom?.id ??
                msg.defaultRoomId;
              return performJoinRoom(targetRoomId);
            })
            .catch((err: unknown) => {
              if (err instanceof ApiClientError) {
                setBannerError(err.message);
              }
            });
          break;
        }

        case "room:state": {
          setActiveRoom(msg.room);
          setMembers(msg.members);
          setQueue(msg.queue);
          setVoteSkip(msg.voteSkip ?? null);
          setChatMessages((msg.chatMessages ?? []).slice(-CHAT_ROOM_HISTORY_LIMIT));
          saveLastRoomId(msg.room.id);
          setRooms((prev) => {
            const exists = prev.some((r) => r.id === msg.room.id);
            return exists
              ? prev.map((r) => (r.id === msg.room.id ? msg.room : r))
              : [...prev, msg.room];
          });

          const activeList =
            msg.activePlaybacks && msg.activePlaybacks.length > 0
              ? msg.activePlaybacks
              : msg.nowPlaying
                ? [msg.nowPlaying]
                : [];
          const validActive = activeList.filter((clip) => {
            const elapsedMs = computeTargetPositionMs(
              clip.startAtMs,
              clockOffsetRef.current,
              Date.now(),
            );
            return elapsedMs < clip.durationMs - 500;
          });

          if (validActive.length === 0) {
            stopOverlayNow();
          } else {
            const validIds = new Set(validActive.map((c) => c.queueEntryId));
            for (const existingId of [...activeOverlayEntryIdsRef.current]) {
              if (!validIds.has(existingId)) {
                stopSingleOverlay(existingId);
              }
            }
            for (const existingId of [...activePlaybacksRef.current.keys()]) {
              if (!validIds.has(existingId)) {
                activePlaybacksRef.current.delete(existingId);
              }
            }
            for (const clip of validActive) {
              activePlaybacksRef.current.set(clip.queueEntryId, clip);
              if (!activeOverlayEntryIdsRef.current.has(clip.queueEntryId)) {
                dispatchOverlayStart(clip);
              }
            }
            syncNowPlayingFromMap();
          }
          break;
        }

        case "queue:state": {
          if (msg.roomId === activeRoomIdRef.current) {
            setQueue(msg.queue);
          }
          break;
        }

        case "presence:update": {
          setMembers((prev) =>
            prev.map((member) =>
              member.userId === msg.userId
                ? { ...member, status: msg.status }
                : member,
            ),
          );
          if (
            msg.notifyToast &&
            userRef.current &&
            msg.userId !== userRef.current.id
          ) {
            const playAudio = !msg.muteSound;
            if (msg.status === "offline") {
              if (playAudio) {
                const sfxDone = retroSounds.playBuddyOffline();
                ttsPlayer.enqueue("offline", msg.username, sfxDone);
              }
              pushPresenceToast(msg.username, "wyszedł(a) offline.", "offline");
            } else {
              if (playAudio) {
                const sfxDone = retroSounds.playBuddyOnline();
                ttsPlayer.enqueue("online", msg.username, sfxDone);
              }
              pushPresenceToast(
                msg.username,
                "właśnie dołączył(a) online!",
                "online",
              );
            }
          }
          void refreshRoomsList().catch(() => {
            // Silent background room count refresh.
          });
          break;
        }

        case "playback:prepare": {
          if (msg.roomId === activeRoomIdRef.current) {
            setVoteSkip(null);
            dispatchOverlayPrepare(msg);
          }
          break;
        }

        case "playback:start": {
          if (msg.roomId === activeRoomIdRef.current) {
            dispatchOverlayStart(msg);
          }
          break;
        }

        case "playback:skip": {
          if (msg.roomId === activeRoomIdRef.current) {
            setVoteSkip((prev) =>
              prev?.queueEntryId === msg.queueEntryId ? null : prev,
            );
            stopSingleOverlay(msg.queueEntryId);
            void fetchRoomHistory(msg.roomId);
          }
          break;
        }

        case "playback:clear": {
          if (msg.roomId === activeRoomIdRef.current) {
            setNowPlaying(null);
            setVoteSkip(null);
            setQueue([]);
            stopOverlayNow();
            void fetchRoomHistory(msg.roomId);
          }
          break;
        }

        case "playback:vote_skip_state": {
          if (msg.roomId === activeRoomIdRef.current) {
            setVoteSkip({
              roomId: msg.roomId,
              queueEntryId: msg.queueEntryId,
              votes: msg.votes,
              required: msg.required,
              voterUserIds: msg.voterUserIds,
            });
          }
          break;
        }

        case "room:nudge": {
          if (
            msg.roomId === activeRoomIdRef.current &&
            presenceRef.current !== "afk"
          ) {
            triggerNudgeShake();
            const sfxDone = retroSounds.playPtt();
            ttsPlayer.enqueue("ptt", msg.from.username, sfxDone);
            pushPresenceToast(msg.from.username, "szturchnął(a) pokój!", "nudge");
          }
          break;
        }

        case "chat:message": {
          if (msg.message.roomId === activeRoomIdRef.current) {
            setChatMessages((prev) => {
              if (prev.some((existing) => existing.id === msg.message.id)) {
                return prev;
              }
              return [...prev, msg.message].slice(-CHAT_ROOM_HISTORY_LIMIT);
            });
            const isLiveVoiceArchive =
              msg.message.audio?.title === "Głosówka na żywo" ||
              (!msg.message.audio &&
                msg.message.text.startsWith("● Głosówka na żywo"));
            if (presenceRef.current !== "afk" && !isLiveVoiceArchive) {
              retroSounds.playMessageIn();
              scheduleChatOverlayExitSound(
                msg.message.id,
                computeChatOverlayTtlMs(msg.message),
              );
              if (isTauri) {
                void nativeBridge.pushChatOverlayMessage(msg.message);
              } else {
                pushBrowserChatOverlay(msg.message);
              }
            }
          }
          break;
        }

        case "live:start": {
          if (
            msg.roomId !== activeRoomIdRef.current ||
            presenceRef.current === "afk"
          ) {
            break;
          }
          const isOwnStream = msg.sender.id === userRef.current?.id;
          if (msg.kind === "video") {
            const payload: PlaybackPayload = {
              roomId: msg.roomId,
              queueEntryId: msg.streamId,
              clipId: msg.streamId,
              mediaUrl: `live://${encodeURIComponent(msg.mimeType)}${isOwnStream ? "?muted=1" : ""}`,
              mediaType: "video",
              title: msg.title ?? "Transmisja na żywo",
              durationMs: Math.min(MAX_VIDEO_DURATION_SEC * 1000, Math.max(MIN_VIDEO_DURATION_SEC * 1000, msg.maxDurationMs)),
              sender: msg.sender,
              serverTimeMs: msg.serverTimeMs,
              startAtMs: msg.startedAtMs,
            };
            liveVideoPendingChunksRef.current.set(msg.streamId, []);
            activeOverlayEntryIdsRef.current.add(msg.streamId);
            playHologramInOnce(msg.streamId);
            enqueueOverlayTask(async () => {
              await nativeBridge.showOverlay(payload);
            });
          } else if (!isOwnStream) {
            const existing = liveAudioReceiversRef.current.get(msg.streamId);
            if (existing) {
              existing.player.destroy();
              existing.audioEl.remove();
            }
            const audioEl = document.createElement("audio");
            audioEl.autoplay = true;
            audioEl.style.display = "none";
            document.body.appendChild(audioEl);
            const player = new LiveMsePlayer(msg.mimeType);
            player.attach(audioEl, audioRef.current);
            liveAudioReceiversRef.current.set(msg.streamId, { player, audioEl });
            if (isTauri) {
              void nativeBridge.pushChatOverlayLiveVoice({
                action: "start",
                streamId: msg.streamId,
                senderUsername: msg.sender.username,
                startedAtMs: msg.startedAtMs,
                micLevel: 0,
              });
            } else {
              setBrowserLiveVoices((prev) => [
                ...prev.filter((item) => item.streamId !== msg.streamId),
                {
                  streamId: msg.streamId,
                  senderUsername: msg.sender.username,
                  startedAtMs: msg.startedAtMs,
                  micLevel: 0,
                },
              ]);
            }
          }
          break;
        }

        case "live:chunk": {
          if (msg.roomId !== activeRoomIdRef.current || presenceRef.current === "afk") {
            break;
          }
          const audioEntry = liveAudioReceiversRef.current.get(msg.streamId);
          if (audioEntry) {
            audioEntry.player.appendBase64Chunk(msg.seq, msg.data);
            if (msg.micLevel !== undefined) {
              if (isTauri) {
                void nativeBridge.pushChatOverlayLiveVoice({
                  action: "level",
                  streamId: msg.streamId,
                  micLevel: msg.micLevel,
                });
              } else {
                setBrowserLiveVoices((prev) =>
                  prev.map((item) =>
                    item.streamId === msg.streamId
                      ? { ...item, micLevel: msg.micLevel ?? item.micLevel }
                      : item,
                  ),
                );
              }
            }
            break;
          }
          if (liveVideoReadyIdsRef.current.has(msg.streamId)) {
            void nativeBridge.sendOverlayCommand({
              type: "live_chunk",
              streamId: msg.streamId,
              seq: msg.seq,
              data: msg.data,
            });
          } else {
            const buf = liveVideoPendingChunksRef.current.get(msg.streamId);
            if (buf) {
              buf.push({ seq: msg.seq, data: msg.data });
            }
          }
          break;
        }

        case "live:stop": {
          const audioEntry = liveAudioReceiversRef.current.get(msg.streamId);
          if (audioEntry) {
            liveAudioReceiversRef.current.delete(msg.streamId);
            audioEntry.player.finish();
            window.setTimeout(() => {
              audioEntry.player.destroy();
              audioEntry.audioEl.remove();
            }, 600);
            if (isTauri) {
              void nativeBridge.pushChatOverlayLiveVoice({
                action: "stop",
                streamId: msg.streamId,
              });
            } else {
              setBrowserLiveVoices((prev) =>
                prev.filter((item) => item.streamId !== msg.streamId),
              );
            }
            break;
          }
          const hadPending = liveVideoPendingChunksRef.current.delete(msg.streamId);
          const hadReady = liveVideoReadyIdsRef.current.delete(msg.streamId);
          if (hadPending || hadReady) {
            activeOverlayEntryIdsRef.current.delete(msg.streamId);
            playHologramOutOnce(msg.streamId);
            void nativeBridge.sendOverlayCommand({
              type: "live_stop",
              streamId: msg.streamId,
            });
            window.setTimeout(() => {
              void nativeBridge.hideOverlay(msg.streamId);
            }, 250);
            const roomId = activeRoomIdRef.current;
            if (roomId) {
              window.setTimeout(() => {
                if (activeRoomIdRef.current === roomId) {
                  void fetchRoomHistory(roomId);
                }
              }, 450);
            }
          }
          break;
        }

        case "media:status": {
          const nextJob: ActiveMediaJob = {
            jobId: msg.jobId,
            roomId: msg.roomId,
            status: msg.status,
            stage: msg.stage,
            title: msg.title,
            errorMessage: msg.errorMessage,
            updatedAtMs: Date.now(),
          };
          setActiveJobs((prev) => {
            const exists = prev.some((j) => j.jobId === msg.jobId);
            if (exists) {
              return prev.map((j) =>
                j.jobId === msg.jobId ? { ...j, ...nextJob, title: nextJob.title ?? j.title } : j,
              );
            }
            return [nextJob, ...prev].slice(0, 5);
          });

          if (msg.status === "ready" || msg.stage === "enqueued") {
            retroSounds.playSuccess();
            window.setTimeout(() => {
              setActiveJobs((prev) => prev.filter((j) => j.jobId !== msg.jobId));
            }, 2500);
          } else if (msg.status === "failed") {
            retroSounds.playErrorBonk();
          }
          break;
        }

        case "client:update_available": {
          setPendingUpdate({
            version: msg.version,
            notes: msg.notes,
            mandatory: msg.mandatory,
          });
          break;
        }

        case "sync:pong": {
          // Handled inside RealtimeWsClient via onClockSync.
          break;
        }

        case "error": {
          retroSounds.playErrorBonk();
          setBannerError(msg.message);
          if (
            msg.code.toUpperCase().includes("KICK") ||
            msg.code.toUpperCase().includes("BAN")
          ) {
            stopOverlayNow();
            clearAllChatOverlays();
            clearAllLiveReceivers();
            void refreshRoomsList().catch(() => {
              // Ignore secondary refresh error.
            });
          }
          break;
        }
      }
    };

    const client = new RealtimeWsClient(serverBaseUrl, token, {
      onStatusChange: (status) => setWsStatus(status),
      onReconnectStateChange: (state) => setWsReconnectState(state),
      onMessage: handleWsMessage,
      onClockSync: (offsetMs, rttMs) => {
        clockOffsetRef.current = offsetMs;
        setClockOffsetMs(offsetMs);
        setClockRttMs(rttMs);
      },
    });

    wsClientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      if (wsClientRef.current === client) {
        wsClientRef.current = null;
      }
      clearAllLiveReceivers();
      clearAllOverlayTimers();
    };
  }, [
    user?.id,
    token,
    serverBaseUrl,
    isTauri,
    clearAllChatOverlays,
    clearAllLiveReceivers,
    clearAllOverlayTimers,
    dispatchOverlayPrepare,
    dispatchOverlayStart,
    enqueueOverlayTask,
    fetchRoomHistory,
    performJoinRoom,
    playHologramInOnce,
    playHologramOutOnce,
    pushBrowserChatOverlay,
    pushPresenceToast,
    refreshRoomsList,
    scheduleChatOverlayExitSound,
    stopOverlayNow,
    stopSingleOverlay,
    syncNowPlayingFromMap,
    triggerNudgeShake,
  ]);

  // --- Handlers ---
  function handleAuthenticated(normalizedUrl: string, auth: AuthResponse) {
    startupWaiterRef.current?.stop();
    startupWaiterRef.current = null;
    setStartupAuthState({ status: "idle" });
    saveServerUrl(normalizedUrl);
    saveAuthToken(auth.token);
    setServerBaseUrl(normalizedUrl);
    setToken(auth.token);
    setUser(auth.user);
    setSessionMessage(null);
    setBannerError(null);
  }

  function handleCancelStartupWait() {
    startupWaiterRef.current?.stop();
    startupWaiterRef.current = null;
    setStartupAuthState({ status: "idle" });
  }

  function handleRetryStartupNow() {
    startupWaiterRef.current?.retryNow();
  }

  // Countdown tick while reconnecting WS overlay is visible.
  useEffect(() => {
    if (
      wsStatus !== "reconnecting" ||
      !wsReconnectState ||
      wsReconnectState.checking ||
      wsReconnectState.nextRetryAtMs === null
    ) {
      return;
    }
    setWsReconnectNowMs(Date.now());
    const id = window.setInterval(() => {
      setWsReconnectNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(id);
  }, [wsStatus, wsReconnectState]);

  function handleRetryWsNow() {
    wsClientRef.current?.retryNow();
  }

  function handleSwitchServer() {
    void handleLogout(false);
  }

  async function handleLogout(notifyServer = true) {
    const currentToken = tokenRef.current;
    stopOverlayNow();
    clearAllChatOverlays();
    clearAllLiveReceivers();
    setToasts([]);
    void nativeBridge.hidePresenceToastOverlay();
    wsClientRef.current?.disconnect();
    wsClientRef.current = null;
    setWsReconnectState(null);

    if (notifyServer && currentToken) {
      void apiClient.logout(serverBaseUrlRef.current, currentToken).catch(() => {
        // Ignore network errors during logout.
      });
    }

    startupUpdateCheckedForUserRef.current = null;
    systemOnlineAnnouncedForUserRef.current = null;
    if (currentToken) {
      void ttsPlayer.playShutdownAndWait();
    }
    clearAuthToken();
    if (isTauri) {
      void nativeBridge.clearQuickSendSession().catch(() => {
        // Ignore cleanup errors.
      });
    }
    setToken(null);
    setUser(null);
    setRooms([]);
    setActiveRoom(null);
    setMembers([]);
    setQueue([]);
    setNowPlaying(null);
    setVoteSkip(null);
    setNudgeCooldownSec(0);
    setClockOffsetMs(0);
    setHistory([]);
    setChatMessages([]);
    setActiveJobs([]);
    setBannerError(null);
  }

  function handleSendChatMessage(text: string): boolean {
    const roomId = activeRoomIdRef.current;
    const trimmed = text.trim();
    if (!roomId || !trimmed || !wsClientRef.current) {
      return false;
    }
    return wsClientRef.current.send({
      type: "chat:send",
      roomId,
      text: trimmed,
    });
  }

  function handleSelectRoom(room: RoomSummary) {
    if (activeRoom?.id === room.id) {
      return;
    }
    setBannerError(null);
    if (room.hasPassword) {
      setJoinPasswordRoom(room);
      setJoinPasswordError(null);
      return;
    }
    void performJoinRoom(room.id).catch((err: unknown) => {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się dołączyć do pokoju.",
      );
    });
  }

  async function handleSubmitRoomPassword(password: string) {
    if (!joinPasswordRoom) {
      return;
    }
    setJoinPasswordSubmitting(true);
    setJoinPasswordError(null);
    try {
      await performJoinRoom(joinPasswordRoom.id, password);
      setJoinPasswordRoom(null);
    } catch (err) {
      retroSounds.playErrorBonk();
      setJoinPasswordError(
        err instanceof ApiClientError
          ? err.message
          : "Nieprawidłowe hasło pokoju.",
      );
    } finally {
      setJoinPasswordSubmitting(false);
    }
  }

  async function handleModSkip(queueEntryId?: string) {
    if (!activeRoom || !token) {
      return;
    }
    setBannerError(null);
    try {
      await apiClient.modSkip(
        serverBaseUrl,
        token,
        activeRoom.id,
        queueEntryId ? { queueEntryId } : {},
      );
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError ? err.message : "Błąd pomijania klipu.",
      );
    }
  }

  async function handleModClearQueue() {
    if (!activeRoom || !token) {
      return;
    }
    setBannerError(null);
    try {
      await apiClient.modClearQueue(serverBaseUrl, token, activeRoom.id);
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError ? err.message : "Błąd czyszczenia kolejki.",
      );
    }
  }

  async function handleKickMember(member: RoomMember) {
    if (!activeRoom || !token) {
      return;
    }
    setBannerError(null);
    try {
      await apiClient.modKick(serverBaseUrl, token, activeRoom.id, {
        userId: member.userId,
      });
      retroSounds.playSuccess();
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError ? err.message : "Nie udało się wyrzucić użytkownika.",
      );
    }
  }

  async function handleBanMember(member: RoomMember) {
    if (!activeRoom || !token) {
      return;
    }
    setBannerError(null);
    try {
      await apiClient.modBan(serverBaseUrl, token, activeRoom.id, {
        userId: member.userId,
      });
      retroSounds.playSuccess();
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError ? err.message : "Nie udało się zbanować użytkownika.",
      );
    }
  }

  async function handleReplayHistoryItem(entry: QueueEntry) {
    if (!activeRoom || !token) {
      return;
    }
    setReplayingId(entry.id);
    setBannerError(null);
    try {
      if (entry.media.kind === "video") {
        const durationSec = Math.max(
          MIN_VIDEO_DURATION_SEC,
          Math.min(
            MAX_VIDEO_DURATION_SEC,
            activeRoom.maxClipSec,
            Number((entry.media.durationMs / 1000).toFixed(1)),
          ),
        );
        await apiClient.replayHistoryMedia(serverBaseUrl, token, {
          roomId: activeRoom.id,
          source: "upload",
          mediaItemId: entry.media.id,
          startSec: 0,
          endSec: durationSec,
        });
      } else {
        await apiClient.replayHistoryMedia(serverBaseUrl, token, {
          roomId: activeRoom.id,
          source: "upload",
          mediaItemId: entry.media.id,
          displaySec: clampImageDisplaySec(entry.media.durationMs / 1000),
        });
      }
      retroSounds.playMessageOut();
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się ponownie odtworzyć klipu.",
      );
    } finally {
      setReplayingId(null);
    }
  }

  async function handleToggleAutostart(enabled: boolean) {
    setAutostartEnabled(enabled);
    try {
      await nativeBridge.setAutostartEnabled(enabled);
      retroSounds.playClick();
    } catch {
      setAutostartEnabled(!enabled);
      retroSounds.playErrorBonk();
      setBannerError("Nie udało się zmienić ustawienia autostartu.");
    }
  }

  async function handleToggleContextMenu(enabled: boolean) {
    setContextMenuEnabled(enabled);
    try {
      const status = await nativeBridge.setContextMenuEnabled(enabled);
      setContextMenuSupported(status.supported);
      setContextMenuEnabled(status.enabled);
      setContextMenuTargets(status.targets);
      retroSounds.playClick();
    } catch (err) {
      setContextMenuEnabled(!enabled);
      retroSounds.playErrorBonk();
      const message =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Nie udało się zmienić ustawienia menu kontekstowego PPM.";
      setBannerError(message);
    }
  }

  async function handleCancelQueueEntry(queueEntryId: string) {
    if (!activeRoom || !token) {
      return;
    }
    setCancellingEntryId(queueEntryId);
    setBannerError(null);
    try {
      await apiClient.cancelQueueEntry(
        serverBaseUrl,
        token,
        activeRoom.id,
        queueEntryId,
      );
      setQueue((prev) => prev.filter((item) => item.id !== queueEntryId));
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się anulować klipu w kolejce.",
      );
    } finally {
      setCancellingEntryId(null);
    }
  }

  async function handleVoteSkip() {
    if (!activeRoom || !token || !user || !nowPlaying) {
      return;
    }
    setVoteSkipSubmitting(true);
    setBannerError(null);
    try {
      const result = await apiClient.voteSkip(
        serverBaseUrl,
        token,
        activeRoom.id,
        { queueEntryId: nowPlaying.queueEntryId },
      );
      if (result.skipped) {
        setVoteSkip(null);
      } else {
        setVoteSkip((prev) => {
          const baseVoters =
            prev && prev.queueEntryId === result.queueEntryId
              ? prev.voterUserIds
              : [];
          const nextVoters = baseVoters.includes(user.id)
            ? baseVoters
            : [...baseVoters, user.id];
          return {
            roomId: result.roomId,
            queueEntryId: result.queueEntryId,
            votes: result.votes,
            required: result.required,
            voterUserIds: nextVoters,
          };
        });
      }
    } catch (err) {
      retroSounds.playErrorBonk();
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się oddać głosu na pominięcie.",
      );
    } finally {
      setVoteSkipSubmitting(false);
    }
  }

  async function handleSendNudge() {
    if (!activeRoom || !token || nudgeCooldownSec > 0 || nudgeBusy) {
      return;
    }
    setNudgeBusy(true);
    setBannerError(null);
    try {
      const result = await apiClient.nudgeRoom(
        serverBaseUrl,
        token,
        activeRoom.id,
      );
      retroSounds.playPtt();
      setNudgeCooldownSec(Math.max(1, result.cooldownSec));
    } catch (err) {
      retroSounds.playErrorBonk();
      if (err instanceof ApiClientError && err.status === 429) {
        const retryDetails = err.details;
        const detailsRetry =
          typeof retryDetails === "object" &&
          retryDetails !== null &&
          "retryAfterSec" in retryDetails &&
          typeof retryDetails.retryAfterSec === "number" &&
          Number.isFinite(retryDetails.retryAfterSec)
            ? retryDetails.retryAfterSec
            : undefined;
        const retryAfter = err.retryAfterSec ?? detailsRetry;
        if (retryAfter !== undefined) {
          setNudgeCooldownSec(Math.max(1, Math.ceil(retryAfter)));
        }
        setBannerError(err.message);
      } else {
        setBannerError(
          err instanceof ApiClientError
            ? err.message
            : "Nie udało się wysłać szturchnięcia.",
        );
      }
    } finally {
      setNudgeBusy(false);
    }
  }

  const showTransientNotice = useCallback((text: string, durationMs = 3500) => {
    if (transientNoticeTimerRef.current !== null) {
      window.clearTimeout(transientNoticeTimerRef.current);
    }
    setTransientNotice(text);
    const effectiveMs = Math.max(400, Math.round(durationMs / 2));
    transientNoticeTimerRef.current = window.setTimeout(() => {
      setTransientNotice(null);
      transientNoticeTimerRef.current = null;
    }, effectiveMs);
  }, []);

  const handlePreviewLink = useCallback(
    async (rawUrl: string): Promise<LinkPreviewResponse> => {
      const currentToken = tokenRef.current;
      if (!currentToken) {
        throw new Error("Brak aktywnej sesji.");
      }
      return apiClient.previewLink(serverBaseUrlRef.current, currentToken, {
        url: rawUrl.trim(),
      });
    },
    [],
  );

  async function handleSubmitLink(payload: SubmitLinkPayload): Promise<boolean> {
    if (!activeRoom || !token || mediaSubmitting) {
      return false;
    }
    const url = payload.url.trim();
    if (!url) {
      return false;
    }
    setMediaSubmitting(true);
    setBannerError(null);
    showTransientNotice("Dodawanie linku do kolejki...", 6000);
    try {
      const roomMax = Math.max(
        MIN_VIDEO_DURATION_SEC,
        Math.min(MAX_VIDEO_DURATION_SEC, activeRoom.maxClipSec),
      );
      const startSec = Math.max(0, payload.startSec);
      const endSec = Math.max(
        startSec + MIN_VIDEO_DURATION_SEC,
        Math.min(startSec + roomMax, payload.endSec),
      );
      await apiClient.enqueueLink(serverBaseUrl, token, {
        roomId: activeRoom.id,
        source: "link",
        url,
        startSec,
        endSec,
        ...(payload.title ? { title: payload.title } : {}),
      });
      retroSounds.playMessageOut();
      showTransientNotice("Dodano link do kolejki.", 3000);
      return true;
    } catch (err) {
      retroSounds.playErrorBonk();
      setTransientNotice(null);
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się dodać linku do kolejki.",
      );
      return false;
    } finally {
      setMediaSubmitting(false);
    }
  }

  async function handleUploadFile(payload: SubmitFilePayload): Promise<boolean> {
    if (!activeRoom || !token || mediaSubmitting) {
      return false;
    }
    setMediaSubmitting(true);
    setBannerError(null);
    const displayTitle = payload.title?.trim() || payload.file.name;
    showTransientNotice(`Wysyłanie: ${displayTitle}`, 12000);
    try {
      const isImage = payload.file.type.startsWith("image/");
      const roomMax = Math.max(
        MIN_VIDEO_DURATION_SEC,
        Math.min(MAX_VIDEO_DURATION_SEC, activeRoom.maxClipSec),
      );
      const startSec = Math.max(0, payload.startSec ?? 0);
      const endSec = Math.max(
        startSec + MIN_VIDEO_DURATION_SEC,
        Math.min(startSec + roomMax, payload.endSec ?? roomMax),
      );
      await apiClient.uploadMedia(serverBaseUrl, token, {
        file: payload.file,
        roomId: activeRoom.id,
        ...(payload.title ? { title: payload.title } : {}),
        ...(isImage
          ? { displaySec: clampImageDisplaySec(payload.displaySec ?? 6) }
          : { startSec, endSec }),
      });
      retroSounds.playMessageOut();
      showTransientNotice(`Dodano plik: ${displayTitle}`, 3000);
      return true;
    } catch (err) {
      retroSounds.playErrorBonk();
      setTransientNotice(null);
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się przesłać pliku.",
      );
      return false;
    } finally {
      setMediaSubmitting(false);
    }
  }

  async function handleSendVoiceMessage(
    payload: SubmitVoicePayload,
  ): Promise<boolean> {
    if (!activeRoom || !token || voiceSubmitting) {
      return false;
    }
    setVoiceSubmitting(true);
    setBannerError(null);
    const displayLabel = payload.title?.trim() || "Głosówka";
    showTransientNotice(`Wysyłanie głosówki: ${displayLabel}`, 12000);
    try {
      const roomMaxVoice = Math.max(
        MIN_VOICE_DURATION_SEC,
        Math.min(
          MAX_VOICE_DURATION_SEC,
          activeRoom.maxVoiceSec ?? MAX_VOICE_DURATION_SEC,
        ),
      );
      const startSec = Math.max(0, payload.startSec ?? 0);
      const endSec = Math.max(
        startSec + MIN_VOICE_DURATION_SEC,
        Math.min(startSec + roomMaxVoice, payload.endSec ?? roomMaxVoice),
      );
      await apiClient.uploadVoiceMessage(serverBaseUrl, token, {
        file: payload.file,
        roomId: activeRoom.id,
        source: payload.source,
        ...(payload.title ? { title: payload.title } : {}),
        ...(payload.text ? { text: payload.text } : {}),
        startSec,
        endSec,
        ...(payload.waveform && payload.waveform.length > 0
          ? { waveform: payload.waveform }
          : {}),
      });
      retroSounds.playMessageOut();
      showTransientNotice("Wysłano wiadomość głosową.", 2500);
      return true;
    } catch (err) {
      retroSounds.playErrorBonk();
      setTransientNotice(null);
      setBannerError(
        err instanceof ApiClientError
          ? err.message
          : "Nie udało się wysłać wiadomości głosowej.",
      );
      return false;
    } finally {
      setVoiceSubmitting(false);
    }
  }

  // --- Auth screen ---
  if (!user || !token) {
    return (
      <AuthScreen
        initialServerUrl={serverBaseUrl}
        startupAuthState={startupAuthState}
        sessionMessage={sessionMessage}
        onCancelStartupWait={handleCancelStartupWait}
        onRetryStartupNow={handleRetryStartupNow}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const isAdmin = user.role === "admin";
  const isRoomOwner = activeRoom !== null && activeRoom.ownerId === user.id;
  const canModerate = isAdmin || isRoomOwner;
  const lcdNotice: LcdNotice | null = bannerError
    ? { kind: "error", text: bannerError }
    : transientNotice
      ? { kind: "info", text: transientNotice }
      : null;

  return (
    <main
      className={isNudgeShaking ? "nudge-shake" : undefined}
      data-window="main"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDraggingFile(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) {
            setIsDraggingFile(false);
          }
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && activeRoom) {
          dropFileSeqRef.current += 1;
          setIncomingDropFile({ id: dropFileSeqRef.current, file });
        }
      }}
      style={{
        height: "100vh",
        width: "100vw",
        background: "transparent",
        padding: 0,
        margin: 0,
        boxSizing: "border-box",
        overflow: "hidden",
        position: "relative",
      }}
    >
      <WalkieTalkieShell
        wsStatus={wsStatus}
        clockRttMs={clockRttMs}
        isPlaying={nowPlaying !== null}
        isAdmin={isAdmin}
        hasActiveRoom={activeRoom !== null}
        nudgeCooldownSec={nudgeCooldownSec}
        nudgeBusy={nudgeBusy}
        volume={volume}
        muted={muted}
        sfxVolume={sfxVolume}
        presence={presence}
        onSendNudge={() => void handleSendNudge()}
        onOpenSettings={() => {
          retroSounds.playClick();
          setSettingsOpen(true);
        }}
        onVolumeChange={(nextVol) => applyAudio(nextVol, nextVol <= 0.001)}
        onToggleMute={() => {
          retroSounds.playClick();
          applyAudio(volume, !muted);
        }}
        onSfxVolumeChange={applySfxVolume}
        onTogglePresence={() => {
          retroSounds.playClick();
          applyPresence(presence === "online" ? "afk" : "online");
        }}
        onKnobOsd={(text) => showTransientNotice(text, 1200)}
        modalOverlay={
          <>
            {wsStatus === "reconnecting" && (
              <div
                className="hw-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Utracono połączenie z serwerem"
                style={{ zIndex: 90 }}
              >
                <div className="hw-modal-card hw-lcd-scroll">
                  <div className="hw-modal-header">
                    <span className="hw-modal-title">
                      <LedPip state="amber" pulse label="Ponowne łączenie" />
                      <span
                        className="hw-silkscreen"
                        style={{ fontSize: 10, color: "#d6dce2" }}
                      >
                        Brak połączenia
                      </span>
                    </span>
                  </div>
                  <div
                    className="hw-modal-body"
                    style={{ display: "flex", flexDirection: "column", gap: 10 }}
                  >
                    <div
                      className="hw-info-box"
                      style={{ display: "flex", flexDirection: "column", gap: 6 }}
                      role="status"
                      aria-live="polite"
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <LedPip state="amber" pulse />
                        <strong>Nie można połączyć się z serwerem</strong>
                      </div>
                      <div>
                        Utracono połączenie. Próbujemy połączyć się ponownie automatycznie.
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          opacity: 0.85,
                          wordBreak: "break-all",
                        }}
                      >
                        Serwer: <code>{serverBaseUrl}</code>
                      </div>
                      <div style={{ fontSize: 11.5, opacity: 0.85 }}>
                        {wsReconnectState?.checking
                          ? `Łączenie z serwerem… (próba #${Math.max(1, wsReconnectState.attempt)})`
                          : wsReconnectState?.nextRetryAtMs != null
                            ? `Następna próba za ${Math.max(
                                0,
                                Math.ceil(
                                  (wsReconnectState.nextRetryAtMs - wsReconnectNowMs) / 1000,
                                ),
                              )} s${wsReconnectState.attempt > 0 ? ` (próba #${wsReconnectState.attempt})` : ""}`
                            : "Przygotowywanie kolejnej próby…"}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <TactileKey
                        type="button"
                        variant="primary"
                        disabled={Boolean(wsReconnectState?.checking)}
                        style={{ flex: 1, minHeight: 34 }}
                        onClick={() => {
                          retroSounds.playClick();
                          handleRetryWsNow();
                        }}
                      >
                        {wsReconnectState?.checking ? "Łączenie..." : "Spróbuj teraz"}
                      </TactileKey>
                      <TactileKey
                        type="button"
                        variant="default"
                        style={{ flex: 1, minHeight: 34 }}
                        onClick={() => {
                          retroSounds.playClick();
                          handleSwitchServer();
                        }}
                      >
                        Zmień serwer
                      </TactileKey>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {settingsOpen && (
              <div
                className="hw-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Ustawienia / Admin"
              >
                <ChassisPlate
                  variant="matte"
                  screws
                  style={{
                    width: "100%",
                    maxHeight: "100%",
                    overflowY: "auto",
                    padding: "11px 13px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 7,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span className="hw-silkscreen" style={{ fontSize: 10, color: "#d6dce2" }}>
                      {isAdmin ? "Ustawienia / Admin" : "Ustawienia"}
                    </span>
                    <TactileKey
                      onClick={() => setSettingsOpen(false)}
                      style={{ minHeight: 22, padding: "1px 8px", fontSize: 10 }}
                    >
                      Zamknij
                    </TactileKey>
                  </div>

                  <hr className="hw-seam" />

                  {/* Autostart & Menu kontekstowe */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Autostart i system
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 10.5, color: "#d6dce2" }}>
                          Uruchamiaj z systemem (Autostart)
                        </span>
                        <TactileKey
                          active={autostartEnabled}
                          led={autostartEnabled ? "green" : "off"}
                          disabled={!isTauri}
                          onClick={() => void handleToggleAutostart(!autostartEnabled)}
                          style={{ minHeight: 22, padding: "1px 8px", fontSize: 9.5 }}
                        >
                          {autostartEnabled ? "Włączony" : "Wyłączony"}
                        </TactileKey>
                      </div>

                      {isTauri && contextMenuSupported && (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <span
                            style={{ fontSize: 10.5, color: "#d6dce2" }}
                            title={contextMenuTargets.join(", ")}
                          >
                            Menu kontekstowe PPM
                          </span>
                          <TactileKey
                            active={contextMenuEnabled}
                            led={contextMenuEnabled ? "green" : "off"}
                            onClick={() => void handleToggleContextMenu(!contextMenuEnabled)}
                            style={{ minHeight: 22, padding: "1px 8px", fontSize: 9.5 }}
                          >
                            {contextMenuEnabled ? "Włączone" : "Wyłączone"}
                          </TactileKey>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Nadawanie na żywo (Live) */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Transmisja na żywo
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 10.5, color: "#d6dce2" }}>
                          Nadawanie na żywo (Live)
                        </span>
                        <TactileKey
                          active={liveBroadcastMode}
                          led={liveBroadcastMode ? "red" : "off"}
                          onClick={() => applyLiveBroadcastMode(!liveBroadcastMode)}
                          style={{ minHeight: 22, padding: "1px 8px", fontSize: 9.5 }}
                        >
                          {liveBroadcastMode ? "Włączone" : "Wyłączone"}
                        </TactileKey>
                      </div>
                      <span style={{ fontSize: 9.5, color: "#8b939c", lineHeight: 1.3 }}>
                        Głosówki i wideo są od razu streamowane live do pokoju bez edycji i bez audio feedback.
                      </span>
                    </div>
                  </div>

                  {/* Komunikaty głosowe (TTS) */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Komunikaty głosowe (TTS)
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 10.5, color: "#d6dce2" }}>
                          Lektor TTS (Google US)
                        </span>
                        <TactileKey
                          active={ttsEnabled}
                          led={ttsEnabled ? "green" : "off"}
                          onClick={() => applyTtsEnabled(!ttsEnabled)}
                          style={{ minHeight: 22, padding: "1px 8px", fontSize: 9.5 }}
                        >
                          {ttsEnabled ? "Włączony" : "Wyłączony"}
                        </TactileKey>
                      </div>
                      <span style={{ fontSize: 9.5, color: "#8b939c", lineHeight: 1.3 }}>
                        Czyta wejścia/wyjścia użytkowników oraz kliknięcia PTT (głośność podpięta pod SFX).
                      </span>
                    </div>
                  </div>

                  {/* Skala interfejsu */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Skala interfejsu
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 10.5, color: "#d6dce2" }}>
                          Skala okien i nakładek
                        </span>
                        <span
                          style={{
                            fontFamily: "var(--hw-font-mono)",
                            fontSize: 10,
                            color: "#f5a623",
                            minWidth: 34,
                            textAlign: "right",
                          }}
                        >
                          {Math.round(uiScale * 100)}%
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <TactileKey
                          disabled={uiScale <= MIN_UI_SCALE + 0.001}
                          onClick={() => applyUiScale(uiScale - 0.05)}
                          style={{ minHeight: 22, padding: "1px 8px", fontSize: 10 }}
                        >
                          −
                        </TactileKey>
                        <input
                          type="range"
                          min={Math.round(MIN_UI_SCALE * 100)}
                          max={Math.round(MAX_UI_SCALE * 100)}
                          step={5}
                          value={Math.round(uiScale * 100)}
                          onChange={(event) =>
                            applyUiScale(Number(event.target.value) / 100)
                          }
                          aria-label="Skala interfejsu"
                          style={{
                            flex: 1,
                            minWidth: 0,
                            accentColor: "#f5a623",
                          }}
                        />
                        <TactileKey
                          disabled={uiScale >= MAX_UI_SCALE - 0.001}
                          onClick={() => applyUiScale(uiScale + 0.05)}
                          style={{ minHeight: 22, padding: "1px 8px", fontSize: 10 }}
                        >
                          +
                        </TactileKey>
                        <TactileKey
                          onClick={() => applyUiScale(1)}
                          style={{ minHeight: 22, padding: "1px 7px", fontSize: 9.5 }}
                        >
                          100%
                        </TactileKey>
                      </div>
                      <span style={{ fontSize: 9.5, color: "#8b939c" }}>
                        Skróty: Ctrl + − / Ctrl + + / Ctrl + 0
                      </span>
                    </div>
                  </div>

                  {/* Aktualizacje */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Aktualizacje
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span style={{ fontSize: 10.5, color: "#8b939c" }}>
                        {updateFeedback ?? `Wersja: ${appVersion}`}
                      </span>
                      <TactileKey
                        disabled={checkingUpdate}
                        onClick={() => {
                          retroSounds.playClick();
                          void handleCheckForUpdates();
                        }}
                        style={{ minHeight: 22, padding: "1px 8px", fontSize: 9.5, whiteSpace: "nowrap" }}
                      >
                        {checkingUpdate ? "Sprawdzanie..." : "Sprawdź aktualizacje"}
                      </TactileKey>
                    </div>
                  </div>

                  {/* Diagnostyka */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span className="hw-silkscreen" style={{ fontSize: 8.5 }}>
                      Diagnostyka
                    </span>
                    <div
                      className="hw-recessed"
                      style={{
                        padding: "7px 9px",
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 4,
                        fontFamily: "var(--hw-font-mono)",
                        fontSize: 10,
                        color: "#f5a623",
                      }}
                    >
                      <span>Status: {wsStatus}</span>
                      <span>Ping: {clockRttMs}ms</span>
                      <span>Offset: {clockOffsetMs}ms</span>
                      <span>Tryb: {isTauri ? "Desktop" : "Web"}</span>
                      <span style={{ gridColumn: "1 / -1", color: "#8b939c" }}>
                        Serwer: {serverBaseUrl}
                      </span>
                    </div>
                  </div>

                  {canModerate && activeRoom && (
                    <>
                      <hr className="hw-seam" />
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <TactileKey
                          variant="primary"
                          onClick={() => {
                            setSettingsOpen(false);
                            setRoomSettingsOpen(true);
                          }}
                          style={{ minHeight: 24, padding: "2px 10px", fontSize: 10 }}
                        >
                          Ustawienia pokoju
                        </TactileKey>
                      </div>
                    </>
                  )}
                </ChassisPlate>
              </div>
            )}

            {createRoomOpen && (
              <CreateRoomModal
                serverBaseUrl={serverBaseUrl}
                token={token}
                onClose={() => setCreateRoomOpen(false)}
                onCreated={(room, roomPassword) => {
                  setCreateRoomOpen(false);
                  setRooms((prev) => [...prev, room]);
                  void performJoinRoom(room.id, roomPassword).catch((err: unknown) => {
                    setBannerError(
                      err instanceof ApiClientError
                        ? err.message
                        : "Utworzono pokój, ale nie udało się do niego dołączyć.",
                    );
                  });
                }}
              />
            )}

            {joinPasswordRoom && (
              <JoinPasswordModal
                room={joinPasswordRoom}
                error={joinPasswordError}
                submitting={joinPasswordSubmitting}
                onClose={() => {
                  setJoinPasswordRoom(null);
                  setJoinPasswordError(null);
                }}
                onSubmit={(pw) => void handleSubmitRoomPassword(pw)}
              />
            )}

            {roomSettingsOpen && activeRoom && (
              <RoomSettingsModal
                serverBaseUrl={serverBaseUrl}
                token={token}
                room={activeRoom}
                isAdmin={isAdmin}
                onClose={() => setRoomSettingsOpen(false)}
                onRoomUpdated={(updated) => {
                  setActiveRoom(updated);
                  setRooms((prev) =>
                    prev.map((room) => (room.id === updated.id ? updated : room)),
                  );
                }}
              />
            )}

            {pendingUpdate && (
              <UpdateAvailableModal
                update={pendingUpdate}
                onClose={() => setPendingUpdate(null)}
              />
            )}

            {isDraggingFile && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: "inherit",
                  backgroundColor: "rgba(10, 12, 14, 0.84)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 16,
                  zIndex: 60,
                  pointerEvents: "none",
                }}
              >
                <ChassisPlate
                  variant="brushed"
                  screws
                  style={{
                    padding: "20px 26px",
                    borderColor: "#f5a623",
                    textAlign: "center",
                  }}
                >
                  <span
                    className="hw-silkscreen"
                    style={{ fontSize: 12, color: "#f5a623" }}
                  >
                    Upuść plik, aby dodać do kolejki
                  </span>
                </ChassisPlate>
              </div>
            )}
          </>
        }
      >
        <TopFaceplate
          currentUser={user}
          presence={presence}
          rooms={rooms}
          activeRoom={activeRoom}
          members={members}
          canModerate={canModerate}
          onSelectRoom={handleSelectRoom}
          onOpenCreateRoom={() => {
            retroSounds.playClick();
            setCreateRoomOpen(true);
          }}
          onKickMember={(member) => void handleKickMember(member)}
          onBanMember={(member) => void handleBanMember(member)}
          onLogout={() => void handleLogout()}
        />

        <MediaDeck
          activeTab={activeTab}
          onChangeTab={(nextTab) => {
            if (nextTab !== activeTab) {
              retroSounds.playClick();
              setActiveTab(nextTab);
            }
          }}
          currentUser={user}
          wsStatus={wsStatus}
          canModerate={canModerate}
          activeRoom={activeRoom}
          queue={queue}
          nowPlaying={nowPlaying}
          voteSkip={voteSkip}
          voteSkipSubmitting={voteSkipSubmitting}
          cancellingEntryId={cancellingEntryId}
          history={history}
          historyLoading={historyLoading}
          historyError={historyError}
          replayingId={replayingId}
          activeJobs={activeJobs}
          chatMessages={chatMessages}
          mediaSubmitting={mediaSubmitting}
          voiceSubmitting={voiceSubmitting}
          notice={lcdNotice}
          incomingDropFile={incomingDropFile}
          onDismissNotice={() => {
            setBannerError(null);
            setTransientNotice(null);
          }}
          onPreviewLink={handlePreviewLink}
          onSubmitLink={handleSubmitLink}
          onSelectFile={handleUploadFile}
          onDismissJob={(jobId) =>
            setActiveJobs((prev) => prev.filter((job) => job.jobId !== jobId))
          }
          onRefreshHistory={() => {
            retroSounds.playClick();
            if (activeRoom) {
              void fetchRoomHistory(activeRoom.id);
            }
          }}
          onReplayHistoryItem={(entry) => void handleReplayHistoryItem(entry)}
          onCancelQueueEntry={(entryId) => {
            retroSounds.playClick();
            void handleCancelQueueEntry(entryId);
          }}
          onVoteSkip={() => {
            retroSounds.playClick();
            void handleVoteSkip();
          }}
          onModSkip={(entryId) => {
            retroSounds.playClick();
            void handleModSkip(entryId);
          }}
          onModClearQueue={() => {
            retroSounds.playClick();
            void handleModClearQueue();
          }}
          onSendChatMessage={handleSendChatMessage}
          onSendVoiceMessage={handleSendVoiceMessage}
          liveBroadcastMode={liveBroadcastMode}
          onLiveStart={handleLiveStart}
          onLiveChunk={handleLiveChunk}
          onLiveStop={handleLiveStop}
        />
      </WalkieTalkieShell>

      {!isTauri && (browserChatOverlayItems.length > 0 || browserLiveVoices.length > 0) && (
        <WalkieTalkieOverlayStack
          messages={browserChatOverlayItems}
          liveVoices={browserLiveVoices}
          onPruneOldest={(messageId) => {
            const timer = browserChatOverlayTimersRef.current.get(messageId);
            if (timer !== undefined) {
              window.clearTimeout(timer);
              browserChatOverlayTimersRef.current.delete(messageId);
            }
            setBrowserChatOverlayItems((prev) =>
              prev.filter((item) => item.id !== messageId),
            );
          }}
        />
      )}

      {!isTauri && (
        <PresenceToastStack
          toasts={toasts}
          onDismiss={(id) =>
            setToasts((prev) => prev.filter((item) => item.id !== id))
          }
        />
      )}
    </main>
  );
}

export function App() {
  const mode = detectWindowMode();

  useEffect(() => {
    applyDocumentTheme(loadTheme());
    const unsubscribeTheme = nativeBridge.onThemeChange((nextTheme) => {
      applyDocumentTheme(nextTheme);
    });

    document.body.classList.remove(
      "overlay-mode",
      "chat-overlay-mode",
      "toast-overlay-mode",
    );
    if (mode === "overlay") {
      document.body.classList.add("overlay-mode");
    } else if (mode === "chat-overlay") {
      document.body.classList.add("chat-overlay-mode");
    } else if (mode === "toast-overlay") {
      document.body.classList.add("toast-overlay-mode");
    }

    return () => {
      unsubscribeTheme();
      document.body.classList.remove(
        "overlay-mode",
        "chat-overlay-mode",
        "toast-overlay-mode",
      );
    };
  }, [mode]);

  if (mode === "overlay") {
    return <OverlayWindow />;
  }
  if (mode === "chat-overlay") {
    return <ChatOverlayWindow />;
  }
  if (mode === "toast-overlay") {
    return <PresenceToastOverlayWindow />;
  }
  return <MainApp />;
}
