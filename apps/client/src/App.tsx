import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_ROOM_HISTORY_LIMIT,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  PREBUFFER_LEAD_MS,
} from "@media-share/shared";
import type {
  ActivePresenceStatus,
  AuthResponse,
  ChatMessage,
  PlaybackPayload,
  QueueEntry,
  RoomMember,
  RoomSummary,
  ServerWsMessage,
  UserPublic,
  VoteSkipState,
} from "@media-share/shared";
import { AuthScreen } from "./components/AuthScreen";
import {
  ChatOverlayWindow,
  WalkieTalkieOverlayStack,
  pushWalkieTalkieOverlayItem,
} from "./components/ChatOverlayWindow";
import { MediaComposer } from "./components/MediaComposer";
import { HardwareKitPreview } from "./components/hardware/HardwareKitPreview";
import type { ActiveMediaJob } from "./components/MediaComposer";
import {
  CreateRoomModal,
  JoinPasswordModal,
  RoomSettingsModal,
  UpdateAvailableModal,
} from "./components/Modals";
import type { PendingUpdateInfo } from "./components/Modals";
import { OverlayWindow } from "./components/OverlayWindow";
import { PresenceToastStack } from "./components/PresenceToastStack";
import type { PresenceToastItem } from "./components/PresenceToastStack";
import { QueueAndHistoryPanel } from "./components/QueueAndHistoryPanel";
import { ReceiverControlBar } from "./components/ReceiverControlBar";
import {
  BellIcon,
  BuddyFishMascot,
  GearIcon,
  LockIcon,
} from "./components/RetroIcons";
import { RoomSidebar } from "./components/RoomSidebar";
import { WalkieTalkieChatPanel } from "./components/WalkieTalkieChatPanel";
import { ApiClientError, apiClient } from "./services/apiClient";
import { nativeBridge } from "./services/nativeBridge";
import type { TrayActionEvent } from "./services/nativeBridge";
import { retroSounds } from "./services/retroSounds";
import {
  applyDocumentTheme,
  clearAuthToken,
  loadAudioSettings,
  loadAuthToken,
  loadLastRoomId,
  loadPresenceStatus,
  loadServerUrl,
  loadSfxVolume,
  loadTheme,
  saveAudioSettings,
  saveAuthToken,
  saveLastRoomId,
  savePresenceStatus,
  saveServerUrl,
  saveSfxVolume,
  saveTheme,
} from "./services/storage";
import type { AeroTheme } from "./services/storage";
import { RealtimeWsClient } from "./services/wsClient";
import type { WsConnectionStatus } from "./services/wsClient";
import {
  clampImageDisplaySec,
  countUserActiveSlots,
  resolveAuthenticatedMediaUrl,
  shouldPlayOverlayForEvent,
} from "./utils/mediaLimits";
import { computeTargetPositionMs } from "./utils/playbackSync";

const BROWSER_CHAT_OVERLAY_TTL_MS = 7000;

function detectWindowMode(): "main" | "overlay" | "chat-overlay" {
  const params = new URLSearchParams(window.location.search);
  const win = params.get("window");
  if (win === "overlay") {
    return "overlay";
  }
  if (win === "chat-overlay") {
    return "chat-overlay";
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
  const [restoringSession, setRestoringSession] = useState<boolean>(
    () => loadAuthToken() !== null,
  );
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);

  // --- Audio, SFX, Theme, Presence, Tray & Autostart ---
  const [volume, setVolume] = useState<number>(initialAudio.volume);
  const [muted, setMuted] = useState<boolean>(initialAudio.muted);
  const [sfxVolume, setSfxVolume] = useState<number>(() => loadSfxVolume());
  const [theme, setTheme] = useState<AeroTheme>(() => loadTheme());
  const [presence, setPresence] = useState<ActivePresenceStatus>(initialPresence);
  const [autostartEnabled, setAutostartEnabled] = useState<boolean>(false);
  const [contextMenuSupported, setContextMenuSupported] = useState<boolean>(false);
  const [contextMenuEnabled, setContextMenuEnabled] = useState<boolean>(false);
  const [contextMenuTargets, setContextMenuTargets] = useState<string[]>([]);

  // --- Realtime & Room state ---
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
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
  const [toasts, setToasts] = useState<PresenceToastItem[]>([]);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // --- Modals & Updates ---
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [joinPasswordRoom, setJoinPasswordRoom] = useState<RoomSummary | null>(null);
  const [joinPasswordError, setJoinPasswordError] = useState<string | null>(null);
  const [joinPasswordSubmitting, setJoinPasswordSubmitting] = useState(false);
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<PendingUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);

  // --- Mutable refs for WS & Tray listeners ---
  const wsClientRef = useRef<RealtimeWsClient | null>(null);
  const serverBaseUrlRef = useRef(serverBaseUrl);
  const tokenRef = useRef(token);
  const userRef = useRef(user);
  const activeRoomIdRef = useRef<string | null>(null);
  const presenceRef = useRef<ActivePresenceStatus>(presence);
  const audioRef = useRef({ volume, muted });
  const clockOffsetRef = useRef<number>(0);
  const overlayHideTimerRef = useRef<number | null>(null);
  const nudgeShakeTimerRef = useRef<number | null>(null);
  const updateFeedbackTimerRef = useRef<number | null>(null);
  const startupUpdateCheckedForUserRef = useRef<string | null>(null);
  const browserChatOverlayTimersRef = useRef<Map<string, number>>(new Map());
  const activeOverlayEntryIdRef = useRef<string | null>(null);
  const overlayCommandChainRef = useRef<Promise<void>>(Promise.resolve());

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

  const clearOverlayHideTimer = useCallback(() => {
    if (overlayHideTimerRef.current !== null) {
      window.clearTimeout(overlayHideTimerRef.current);
      overlayHideTimerRef.current = null;
    }
  }, []);

  const clearAllChatOverlays = useCallback(() => {
    for (const timerId of browserChatOverlayTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    browserChatOverlayTimersRef.current.clear();
    setBrowserChatOverlayItems([]);
    void nativeBridge.hideChatOverlay();
  }, []);

  const pushBrowserChatOverlay = useCallback((message: ChatMessage) => {
    setBrowserChatOverlayItems((prev) => {
      const next = pushWalkieTalkieOverlayItem(prev, message, 4);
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

    const timerId = window.setTimeout(() => {
      browserChatOverlayTimersRef.current.delete(message.id);
      setBrowserChatOverlayItems((prev) =>
        prev.filter((item) => item.id !== message.id),
      );
    }, BROWSER_CHAT_OVERLAY_TTL_MS);

    browserChatOverlayTimersRef.current.set(message.id, timerId);
  }, []);

  const stopOverlayNow = useCallback(() => {
    clearOverlayHideTimer();
    activeOverlayEntryIdRef.current = null;
    enqueueOverlayTask(async () => {
      await nativeBridge.sendOverlayCommand({ type: "stop" });
      await nativeBridge.hideOverlay();
    });
  }, [clearOverlayHideTimer, enqueueOverlayTask]);

  const scheduleOverlayCompletionCleanup = useCallback(
    (payload: PlaybackPayload) => {
      clearOverlayHideTimer();
      activeOverlayEntryIdRef.current = payload.queueEntryId;
      const elapsedMs = computeTargetPositionMs(
        payload.startAtMs,
        clockOffsetRef.current,
        Date.now(),
      );
      const remainingMs = Math.max(0, payload.durationMs - elapsedMs);
      overlayHideTimerRef.current = window.setTimeout(() => {
        if (activeOverlayEntryIdRef.current === payload.queueEntryId) {
          activeOverlayEntryIdRef.current = null;
          setNowPlaying((prev) =>
            prev?.queueEntryId === payload.queueEntryId ? null : prev,
          );
          setVoteSkip((prev) =>
            prev?.queueEntryId === payload.queueEntryId ? null : prev,
          );
          enqueueOverlayTask(async () => {
            await nativeBridge.hideOverlay(payload.queueEntryId);
          });
        }
      }, remainingMs + 600);
    },
    [clearOverlayHideTimer, enqueueOverlayTask],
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
      if (
        !shouldPlayOverlayForEvent(
          presenceRef.current,
          activeRoomIdRef.current,
          payload.roomId,
        )
      ) {
        return;
      }
      clearOverlayHideTimer();
      const authedPayload = buildAuthenticatedPayload(payload);
      activeOverlayEntryIdRef.current = payload.queueEntryId;
      overlayHideTimerRef.current = window.setTimeout(() => {
        if (activeOverlayEntryIdRef.current === payload.queueEntryId) {
          activeOverlayEntryIdRef.current = null;
          setNowPlaying((prev) =>
            prev?.queueEntryId === payload.queueEntryId ? null : prev,
          );
          setVoteSkip((prev) =>
            prev?.queueEntryId === payload.queueEntryId ? null : prev,
          );
          enqueueOverlayTask(async () => {
            await nativeBridge.hideOverlay(payload.queueEntryId);
          });
        }
      }, PREBUFFER_LEAD_MS + payload.durationMs + 2500);
      enqueueOverlayTask(async () => {
        await nativeBridge.showOverlay(authedPayload);
        await nativeBridge.sendOverlayCommand({
          type: "set_audio",
          volume: audioRef.current.volume,
          muted: audioRef.current.muted,
        });
      });
    },
    [buildAuthenticatedPayload, clearOverlayHideTimer, enqueueOverlayTask],
  );

  const dispatchOverlayStart = useCallback(
    (payload: PlaybackPayload) => {
      const alreadyPrepared = activeOverlayEntryIdRef.current === payload.queueEntryId;
      scheduleOverlayCompletionCleanup(payload);
      if (
        !shouldPlayOverlayForEvent(
          presenceRef.current,
          activeRoomIdRef.current,
          payload.roomId,
        )
      ) {
        return;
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
    [buildAuthenticatedPayload, enqueueOverlayTask, scheduleOverlayCompletionCleanup],
  );

  const pushPresenceToast = useCallback((username: string, subtitle: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { id, username, subtitle }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5200);
  }, []);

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
  }, []);

  const applySfxVolume = useCallback((nextSfxVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextSfxVolume));
    setSfxVolume(clamped);
    saveSfxVolume(clamped);
    retroSounds.setSfxVolume(clamped);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const nextTheme: AeroTheme = prev === "vista" ? "dark" : "vista";
      saveTheme(nextTheme);
      applyDocumentTheme(nextTheme);
      void nativeBridge.broadcastTheme(nextTheme);
      retroSounds.playClick();
      return nextTheme;
    });
  }, []);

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
      }
    },
    [clearAllChatOverlays, stopOverlayNow],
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

  // --- Initial SFX, theme, tray & autostart sync on mount ---
  useEffect(() => {
    retroSounds.setSfxVolume(sfxVolume);
  }, [sfxVolume]);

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
      for (const timerId of browserChatOverlayTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      browserChatOverlayTimersRef.current.clear();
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
      }
    };

    const unsubscribe = nativeBridge.onTrayAction(handleTrayAction);
    return unsubscribe;
  }, [applyAudio, applyPresence, handleCheckForUpdates]);

  // --- Automatic session restoration on startup ---
  useEffect(() => {
    const savedToken = loadAuthToken();
    if (!savedToken) {
      setRestoringSession(false);
      return;
    }
    const savedUrl = loadServerUrl();
    let cancelled = false;

    void apiClient
      .getMe(savedUrl, savedToken)
      .then((me) => {
        if (cancelled) {
          return;
        }
        setServerBaseUrl(savedUrl);
        setToken(savedToken);
        setUser(me.user);
        setSessionMessage(null);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          clearAuthToken();
          setToken(null);
          setUser(null);
          setSessionMessage("Zapisana sesja wygasła — zaloguj się ponownie.");
        } else {
          setUser(null);
          setSessionMessage(
            "Nie udało się automatycznie połączyć z serwerem. Zaloguj się ręcznie.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setRestoringSession(false);
        }
      });

    return () => {
      cancelled = true;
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
          setNowPlaying(msg.nowPlaying);
          setVoteSkip(msg.voteSkip ?? null);
          setChatMessages((msg.chatMessages ?? []).slice(-CHAT_ROOM_HISTORY_LIMIT));
          saveLastRoomId(msg.room.id);
          setRooms((prev) => {
            const exists = prev.some((r) => r.id === msg.room.id);
            return exists
              ? prev.map((r) => (r.id === msg.room.id ? msg.room : r))
              : [...prev, msg.room];
          });

          if (msg.nowPlaying) {
            const elapsedMs = computeTargetPositionMs(
              msg.nowPlaying.startAtMs,
              clockOffsetRef.current,
              Date.now(),
            );
            if (elapsedMs < msg.nowPlaying.durationMs - 500) {
              dispatchOverlayStart(msg.nowPlaying);
            } else {
              stopOverlayNow();
            }
          } else {
            stopOverlayNow();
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
            retroSounds.playBuddyOnline();
            pushPresenceToast(msg.username, "właśnie dołączył(a) online!");
          }
          void refreshRoomsList().catch(() => {
            // Silent background room count refresh.
          });
          break;
        }

        case "playback:prepare": {
          if (msg.roomId === activeRoomIdRef.current) {
            setNowPlaying(msg);
            setVoteSkip(null);
            if (presenceRef.current === "online") {
              retroSounds.playNewClipPop();
            }
            dispatchOverlayPrepare(msg);
          }
          break;
        }

        case "playback:start": {
          if (msg.roomId === activeRoomIdRef.current) {
            setNowPlaying(msg);
            dispatchOverlayStart(msg);
          }
          break;
        }

        case "playback:skip": {
          if (msg.roomId === activeRoomIdRef.current) {
            setVoteSkip(null);
            setNowPlaying((prev) => {
              if (!prev || prev.queueEntryId === msg.queueEntryId) {
                stopOverlayNow();
                return null;
              }
              return prev;
            });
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
            retroSounds.playNudge();
            pushPresenceToast(msg.from.username, "szturchnął(a) pokój!");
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
            if (presenceRef.current !== "afk") {
              retroSounds.playWalkieTalkieBlip();
              if (isTauri) {
                void nativeBridge.pushChatOverlayMessage(msg.message);
              } else {
                pushBrowserChatOverlay(msg.message);
              }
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
            }, 5000);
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
      clearOverlayHideTimer();
    };
  }, [
    user?.id,
    token,
    serverBaseUrl,
    isTauri,
    clearAllChatOverlays,
    clearOverlayHideTimer,
    dispatchOverlayPrepare,
    dispatchOverlayStart,
    fetchRoomHistory,
    performJoinRoom,
    pushBrowserChatOverlay,
    pushPresenceToast,
    refreshRoomsList,
    stopOverlayNow,
    triggerNudgeShake,
  ]);

  // --- Handlers ---
  function handleAuthenticated(normalizedUrl: string, auth: AuthResponse) {
    saveServerUrl(normalizedUrl);
    saveAuthToken(auth.token);
    setServerBaseUrl(normalizedUrl);
    setToken(auth.token);
    setUser(auth.user);
    setSessionMessage(null);
    setBannerError(null);
  }

  async function handleLogout() {
    const currentToken = tokenRef.current;
    stopOverlayNow();
    clearAllChatOverlays();
    wsClientRef.current?.disconnect();
    wsClientRef.current = null;

    if (currentToken) {
      void apiClient.logout(serverBaseUrlRef.current, currentToken).catch(() => {
        // Ignore network errors during logout.
      });
    }

    startupUpdateCheckedForUserRef.current = null;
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
      retroSounds.playSuccess();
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
      retroSounds.playNewClipPop();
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
      retroSounds.playClick();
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

  // --- Auth screen ---
  if (!user || !token) {
    return (
      <AuthScreen
        initialServerUrl={serverBaseUrl}
        restoringSession={restoringSession}
        sessionMessage={sessionMessage}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const isAdmin = user.role === "admin";
  const isRoomOwner = activeRoom !== null && activeRoom.ownerId === user.id;
  const canModerate = isAdmin || isRoomOwner;
  const userQueueSlots = countUserActiveSlots(queue, user.id);
  const activeNonAfkCount = members.filter((m) => m.status === "online").length;

  return (
    <main
      className={`lobby-shell${isNudgeShaking ? " nudge-shake" : ""}`}
      data-window="main"
    >
      <header className="lobby-header">
        <div className="lobby-header-left">
          <BuddyFishMascot size={32} />
          <div className="lobby-header-title">
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span>Media Share Comms</span>
              {activeRoom && (
                <>
                  <span>·</span>
                  {activeRoom.hasPassword && <LockIcon size={14} />}
                  <span>{activeRoom.name}</span>
                </>
              )}
            </strong>
            <span>
              Serwer: {serverBaseUrl}
              {activeRoom ? ` · Limit klipu: ${activeRoom.maxClipSec}s` : ""}
            </span>
          </div>
        </div>

        <div className="lobby-header-actions">
          <button
            type="button"
            className="aero-btn aero-btn-sm aero-btn-amber"
            disabled={!activeRoom || nudgeCooldownSec > 0 || nudgeBusy}
            title={
              nudgeCooldownSec > 0
                ? `Cooldown szturchnięcia: ${nudgeCooldownSec}s`
                : "Szturchnij wszystkich w pokoju (cooldown 30s, wyciszone u AFK)"
            }
            onClick={() => void handleSendNudge()}
          >
            <BellIcon size={14} />
            <span>
              {nudgeCooldownSec > 0
                ? `Szturchnij (${nudgeCooldownSec}s)`
                : "Szturchnij"}
            </span>
          </button>

          {canModerate && activeRoom && (
            <button
              type="button"
              className="aero-btn aero-btn-sm"
              onClick={() => {
                retroSounds.playClick();
                setRoomSettingsOpen(true);
              }}
            >
              <GearIcon size={14} />
              <span>{isAdmin ? "Ustawienia / Admin" : "Ustawienia pokoju"}</span>
            </button>
          )}
        </div>
      </header>

      <div className="lobby-grid">
        <RoomSidebar
          currentUser={user}
          presence={presence}
          rooms={rooms}
          activeRoom={activeRoom}
          members={members}
          canModerate={canModerate}
          onSelectRoom={handleSelectRoom}
          onOpenCreateRoom={() => setCreateRoomOpen(true)}
          onKickMember={(member) => void handleKickMember(member)}
          onBanMember={(member) => void handleBanMember(member)}
          onLogout={() => void handleLogout()}
        />

        <div className="workspace-column">
          {bannerError && (
            <div
              className="aero-alert aero-alert-error"
              role="alert"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>{bannerError}</span>
              <button
                type="button"
                className="aero-btn aero-btn-xs"
                onClick={() => setBannerError(null)}
              >
                Zamknij
              </button>
            </div>
          )}

          <MediaComposer
            serverBaseUrl={serverBaseUrl}
            token={token}
            activeRoom={activeRoom}
            userQueueSlots={userQueueSlots}
            activeJobs={activeJobs}
            onTrackJob={(job) =>
              setActiveJobs((prev) => [
                job,
                ...prev.filter((existing) => existing.jobId !== job.jobId),
              ].slice(0, 5))
            }
            onDismissJob={(jobId) =>
              setActiveJobs((prev) => prev.filter((job) => job.jobId !== jobId))
            }
            onMediaSubmitted={() => {
              if (activeRoom) {
                void fetchRoomHistory(activeRoom.id);
              }
            }}
          />

          <QueueAndHistoryPanel
            currentUserId={user.id}
            isAdmin={isAdmin}
            canModerate={canModerate}
            activeRoom={activeRoom}
            activeNonAfkCount={activeNonAfkCount}
            serverBaseUrl={serverBaseUrl}
            token={token}
            queue={queue}
            nowPlaying={nowPlaying}
            voteSkip={voteSkip}
            voteSkipSubmitting={voteSkipSubmitting}
            cancellingEntryId={cancellingEntryId}
            history={history}
            historyLoading={historyLoading}
            historyError={historyError}
            userQueueSlots={userQueueSlots}
            replayingId={replayingId}
            wsStatus={wsStatus}
            clockRttMs={clockRttMs}
            clockOffsetMs={clockOffsetMs}
            isTauri={isTauri}
            onRefreshHistory={() => {
              if (activeRoom) {
                void fetchRoomHistory(activeRoom.id);
              }
            }}
            onReplayHistoryItem={(entry) => void handleReplayHistoryItem(entry)}
            onCancelQueueEntry={(entryId) => void handleCancelQueueEntry(entryId)}
            onVoteSkip={() => void handleVoteSkip()}
            onModSkip={(entryId) => void handleModSkip(entryId)}
            onModClearQueue={() => void handleModClearQueue()}
          />
        </div>

        <WalkieTalkieChatPanel
          currentUserId={user.id}
          activeRoom={activeRoom}
          messages={chatMessages}
          wsStatus={wsStatus}
          onSendMessage={handleSendChatMessage}
        />
      </div>

      <ReceiverControlBar
        volume={volume}
        muted={muted}
        sfxVolume={sfxVolume}
        theme={theme}
        presence={presence}
        autostartEnabled={autostartEnabled}
        contextMenuSupported={contextMenuSupported}
        contextMenuEnabled={contextMenuEnabled}
        contextMenuTargets={contextMenuTargets}
        isTauri={isTauri}
        wsStatus={wsStatus}
        clockRttMs={clockRttMs}
        clockOffsetMs={clockOffsetMs}
        checkingUpdate={checkingUpdate}
        updateFeedback={updateFeedback}
        onVolumeChange={(nextVol) => applyAudio(nextVol, nextVol <= 0.001 ? true : false)}
        onToggleMute={() => {
          retroSounds.playClick();
          applyAudio(volume, !muted);
        }}
        onSfxVolumeChange={applySfxVolume}
        onToggleTheme={handleToggleTheme}
        onTogglePresence={() => {
          retroSounds.playClick();
          applyPresence(presence === "online" ? "afk" : "online");
        }}
        onToggleAutostart={(enabled) => void handleToggleAutostart(enabled)}
        onToggleContextMenu={(enabled) => void handleToggleContextMenu(enabled)}
        onCheckUpdates={() => {
          retroSounds.playClick();
          void handleCheckForUpdates();
        }}
      />

      {!isTauri && browserChatOverlayItems.length > 0 && (
        <WalkieTalkieOverlayStack messages={browserChatOverlayItems} />
      )}

      <PresenceToastStack
        toasts={toasts}
        onDismiss={(id) =>
          setToasts((prev) => prev.filter((item) => item.id !== id))
        }
      />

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
    </main>
  );
}

export function App() {
  const isKitPreview = new URLSearchParams(window.location.search).get("kit") === "1";
  const mode = detectWindowMode();

  useEffect(() => {
    if (isKitPreview) {
      return;
    }
    applyDocumentTheme(loadTheme());
    const unsubscribeTheme = nativeBridge.onThemeChange((nextTheme) => {
      applyDocumentTheme(nextTheme);
    });

    document.body.classList.remove("overlay-mode", "chat-overlay-mode");
    if (mode === "overlay") {
      document.body.classList.add("overlay-mode");
    } else if (mode === "chat-overlay") {
      document.body.classList.add("chat-overlay-mode");
    }

    return () => {
      unsubscribeTheme();
      document.body.classList.remove("overlay-mode", "chat-overlay-mode");
    };
  }, [isKitPreview, mode]);

  if (isKitPreview) {
    return <HardwareKitPreview />;
  }
  if (mode === "overlay") {
    return <OverlayWindow />;
  }
  if (mode === "chat-overlay") {
    return <ChatOverlayWindow />;
  }
  return <MainApp />;
}
