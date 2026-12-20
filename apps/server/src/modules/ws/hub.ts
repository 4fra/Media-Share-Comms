import { randomUUID } from "node:crypto";
import {
  CHAT_RATE_LIMIT_MAX_MESSAGES,
  CHAT_RATE_LIMIT_WINDOW_MS,
  CHAT_ROOM_HISTORY_LIMIT,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  NUDGE_COOLDOWN_MS,
  NUDGE_COOLDOWN_SEC,
  PREBUFFER_LEAD_MS,
  clientWsMessageSchema,
} from "@media-share/shared";
import type {
  ActivePresenceStatus,
  ChatAudioAttachment,
  ChatMessage,
  ClientWsMessage,
  PlaybackPayload,
  PresenceStatus,
  QueueEntry,
  ServerWsMessage,
  UserPublic,
  VoteSkipState,
  WsServerMediaStatus,
} from "@media-share/shared";
import type { ServerEventBus } from "../../types.js";
import { hashSessionToken, verifyPassword } from "../auth/crypto.js";
import {
  canModerateRoom,
  canTargetForModeration,
} from "../rooms/permissions.js";
import { toRoomMembers, toRoomSummary } from "../rooms/service.js";
import type {
  BroadcastClientUpdateInput,
  BroadcastClientUpdateResult,
  CancelClipActor,
  CancelQueuedClipResult,
  ModerationActor,
  NudgeRoomResult,
  SkipClipResult,
  VoteSkipClipResult,
  WsHubCoordinator,
} from "./coordinator.js";
import type { WsQueueEntryRecord, WsRepository } from "./repository.js";
import { isSemverOlder } from "./semver.js";

const WS_READY_STATE_OPEN = 1;
const DEFAULT_AUTH_TIMEOUT_MS = 15_000;
const MIN_DURATION_MS = MIN_VIDEO_DURATION_SEC * 1000;
const MAX_DURATION_MS = MAX_VIDEO_DURATION_SEC * 1000;

export function computeVoteSkipThreshold(activeNonAfkCount: number): number {
  return Math.max(1, Math.ceil(Math.max(1, activeNonAfkCount) / 2));
}

export interface WsSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (data: unknown) => void): void;
  on(event: "close", listener: () => void): void;
  on(event: "error", listener: (err: Error) => void): void;
}

export interface WsLoggerLike {
  error(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
}

export interface WsHubOptions {
  repo: WsRepository;
  events: ServerEventBus;
  latestClientVersion: string;
  logger?: WsLoggerLike;
  now?: () => number;
  authTimeoutMs?: number;
}

interface ClientConnection {
  id: number;
  socket: WsSocketLike;
  user: UserPublic | null;
  sessionId: string | null;
  clientVersion: string | null;
  activeRoomId: string | null;
  authTimer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
  messageChain: Promise<void>;
}

interface ActiveRoomPlayback {
  queueEntryId: string;
  payload: PlaybackPayload;
  voteSkipVoters: Set<string>;
  startTimer: ReturnType<typeof setTimeout> | null;
  endTimer: ReturnType<typeof setTimeout> | null;
}

function clampDurationMs(rawDurationMs: number): number {
  const rounded = Math.round(rawDurationMs);
  return Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, rounded));
}

function decodeWsMessageData(data: unknown): string | null {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    const buffers = data.filter((chunk): chunk is Buffer =>
      Buffer.isBuffer(chunk),
    );
    return Buffer.concat(buffers).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
      "utf8",
    );
  }
  return null;
}

function toQueueEntry(record: WsQueueEntryRecord): QueueEntry {
  return {
    id: record.id,
    roomId: record.roomId,
    mediaItemId: record.mediaItemId,
    position: record.position,
    status: record.status,
    media: {
      id: record.media.id,
      roomId: record.media.roomId,
      kind: record.media.kind,
      source: record.media.source,
      title: record.media.title,
      mimeType: record.media.mimeType,
      sizeBytes: record.media.sizeBytes,
      durationMs: clampDurationMs(record.media.durationMs),
      mediaUrl: `/api/media/${record.media.id}`,
      sender: record.sender,
      createdAt: record.media.createdAt.toISOString(),
      expiresAt: record.media.expiresAt.toISOString(),
    },
    createdAt: record.createdAt.toISOString(),
    startedAt: record.startedAt ? record.startedAt.toISOString() : null,
    endedAt: record.endedAt ? record.endedAt.toISOString() : null,
  };
}

export class WsHub implements WsHubCoordinator {
  private readonly repo: WsRepository;
  private readonly events: ServerEventBus;
  private latestClientVersion: string;
  private latestClientUpdateNotes: string | undefined;
  private latestClientUpdateMandatory = false;
  private readonly logger: WsLoggerLike | undefined;
  private readonly now: () => number;
  private readonly authTimeoutMs: number;
  private publishedAtIso: string;

  private nextConnId = 1;
  private shuttingDown = false;
  private readonly allConnections = new Set<ClientConnection>();
  private readonly userConnections = new Map<string, Set<ClientConnection>>();
  private readonly userPresence = new Map<string, ActivePresenceStatus>();
  private readonly userLastNudgeAtMs = new Map<string, number>();
  private readonly roomConnections = new Map<string, Set<ClientConnection>>();
  private readonly roomPlayback = new Map<
    string,
    Map<string, ActiveRoomPlayback>
  >();
  private readonly roomLocks = new Map<string, Promise<void>>();
  private readonly roomChatHistory = new Map<string, ChatMessage[]>();
  private readonly userChatTimestamps = new Map<string, number[]>();

  private readonly onMediaStatusListener: (event: WsServerMediaStatus) => void;
  private readonly onMediaEnqueuedListener: (payload: {
    roomId: string;
    queueEntryId: string;
  }) => void;
  private readonly onMediaDeletedListener: (payload: {
    mediaItemId: string;
  }) => void;

  constructor(options: WsHubOptions) {
    this.repo = options.repo;
    this.events = options.events;
    this.latestClientVersion = options.latestClientVersion;
    this.logger = options.logger;
    this.now = options.now ?? (() => Date.now());
    this.authTimeoutMs = options.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
    this.publishedAtIso = new Date(this.now()).toISOString();

    this.onMediaStatusListener = (event) => {
      this.handleMediaStatus(event);
    };
    this.onMediaEnqueuedListener = ({ roomId }) => {
      void this.handleMediaEnqueued(roomId).catch((err: unknown) => {
        this.logger?.error({ err, roomId }, "Failed to process media:enqueued");
      });
    };
    this.onMediaDeletedListener = ({ mediaItemId }) => {
      void this.handleMediaDeleted(mediaItemId).catch((err: unknown) => {
        this.logger?.error(
          { err, mediaItemId },
          "Failed to process media:deleted",
        );
      });
    };

    this.events.on("media:status", this.onMediaStatusListener);
    this.events.on("media:enqueued", this.onMediaEnqueuedListener);
    this.events.on("media:deleted", this.onMediaDeletedListener);
  }

  handleConnection(socket: WsSocketLike): void {
    if (this.shuttingDown) {
      socket.close(1001, "Server shutting down");
      return;
    }

    const conn: ClientConnection = {
      id: this.nextConnId++,
      socket,
      user: null,
      sessionId: null,
      clientVersion: null,
      activeRoomId: null,
      authTimer: null,
      closed: false,
      messageChain: Promise.resolve(),
    };

    this.allConnections.add(conn);

    conn.authTimer = setTimeout(() => {
      if (!conn.user && !conn.closed) {
        this.send(conn, {
          type: "error",
          code: "AUTH_TIMEOUT",
          message: "Authentication timeout",
        });
        this.closeConnection(conn, 4001, "Authentication timeout");
      }
    }, this.authTimeoutMs);

    socket.on("message", (rawData: unknown) => {
      if (conn.closed) {
        return;
      }

      const text = decodeWsMessageData(rawData);
      if (text === null) {
        this.send(conn, {
          type: "error",
          code: "INVALID_MESSAGE",
          message: "Unsupported WebSocket frame format",
        });
        return;
      }

      let decoded: unknown;
      try {
        decoded = JSON.parse(text);
      } catch {
        this.send(conn, {
          type: "error",
          code: "INVALID_JSON",
          message: "WebSocket message must be valid JSON",
        });
        return;
      }

      const parsed = clientWsMessageSchema.safeParse(decoded);
      if (!parsed.success) {
        this.send(conn, {
          type: "error",
          code: "INVALID_MESSAGE",
          message:
            parsed.error.issues[0]?.message ?? "Invalid WebSocket message",
        });
        return;
      }

      const message = parsed.data;
      // Respond to sync:ping immediately without queueing behind DB operations
      if (message.type === "sync:ping") {
        this.send(conn, {
          type: "sync:pong",
          clientTimeMs: message.clientTimeMs,
          serverTimeMs: this.now(),
        });
        return;
      }

      conn.messageChain = conn.messageChain
        .then(() => this.handleClientMessage(conn, message))
        .catch((err: unknown) => {
          this.logger?.error(
            { err, connId: conn.id, msgType: message.type },
            "Error handling WebSocket message",
          );
          if (!conn.closed) {
            this.send(conn, {
              type: "error",
              code: "INTERNAL_ERROR",
              message: "Internal server error while processing message",
            });
          }
        });
    });

    socket.on("close", () => {
      this.cleanupConnection(conn);
    });

    socket.on("error", (err: Error) => {
      this.logger?.warn({ err, connId: conn.id }, "WebSocket socket error");
      this.cleanupConnection(conn);
    });
  }

  getRoomOnlineCount(roomId: string): number {
    const conns = this.roomConnections.get(roomId);
    if (!conns || conns.size === 0) {
      return 0;
    }
    const uniqueUsers = new Set<string>();
    for (const conn of conns) {
      if (conn.user) {
        uniqueUsers.add(conn.user.id);
      }
    }
    return uniqueUsers.size;
  }

  getRoomActiveNonAfkCount(roomId: string): number {
    const conns = this.roomConnections.get(roomId);
    if (!conns || conns.size === 0) {
      return 0;
    }
    const uniqueActiveUsers = new Set<string>();
    for (const conn of conns) {
      if (conn.user && this.getUserPresence(conn.user.id) === "online") {
        uniqueActiveUsers.add(conn.user.id);
      }
    }
    return uniqueActiveUsers.size;
  }

  getActiveRoomsCount(): number {
    let activeRooms = 0;
    for (const roomId of this.roomConnections.keys()) {
      if (this.getRoomOnlineCount(roomId) > 0) {
        activeRooms += 1;
      }
    }
    return activeRooms;
  }

  getOnlineUsersCount(): number {
    return this.userConnections.size;
  }

  private getLatestRoomPlayback(roomId: string): ActiveRoomPlayback | null {
    const roomMap = this.roomPlayback.get(roomId);
    if (!roomMap || roomMap.size === 0) {
      return null;
    }
    let latest: ActiveRoomPlayback | null = null;
    for (const active of roomMap.values()) {
      latest = active;
    }
    return latest;
  }

  private removeRoomPlayback(roomId: string, queueEntryId: string): void {
    const roomMap = this.roomPlayback.get(roomId);
    if (!roomMap) {
      return;
    }
    roomMap.delete(queueEntryId);
    if (roomMap.size === 0) {
      this.roomPlayback.delete(roomId);
    }
  }

  getRoomVoteSkipState(roomId: string): VoteSkipState | null {
    const active = this.getLatestRoomPlayback(roomId);
    if (!active) {
      return null;
    }
    return {
      roomId,
      queueEntryId: active.queueEntryId,
      votes: active.voteSkipVoters.size,
      required: computeVoteSkipThreshold(this.getRoomActiveNonAfkCount(roomId)),
      voterUserIds: [...active.voteSkipVoters],
    };
  }

  getUserPresence(userId: string): PresenceStatus {
    const conns = this.userConnections.get(userId);
    if (!conns || conns.size === 0) {
      return "offline";
    }
    return this.userPresence.get(userId) ?? "online";
  }

  getRoomActivePlaybacks(roomId: string): PlaybackPayload[] {
    const roomMap = this.roomPlayback.get(roomId);
    if (!roomMap || roomMap.size === 0) {
      return [];
    }
    const nowMs = this.now();
    return [...roomMap.values()].map((active) => ({
      ...active.payload,
      serverTimeMs: nowMs,
    }));
  }

  getRoomNowPlaying(roomId: string): PlaybackPayload | null {
    const active = this.getLatestRoomPlayback(roomId);
    if (!active) {
      return null;
    }
    return {
      ...active.payload,
      serverTimeMs: this.now(),
    };
  }

  getRoomChatHistory(roomId: string): ChatMessage[] {
    const history = this.roomChatHistory.get(roomId);
    return history ? [...history] : [];
  }

  async skipClip(
    roomId: string,
    actor: ModerationActor,
    queueEntryId?: string,
  ): Promise<SkipClipResult> {
    return this.withRoomLock(roomId, async () => {
      const nowMs = this.now();
      const roomMap = this.roomPlayback.get(roomId);
      const active = queueEntryId
        ? roomMap?.get(queueEntryId) ?? null
        : this.getLatestRoomPlayback(roomId);

      if (active) {
        this.clearRoomPlaybackTimers(active);
        this.removeRoomPlayback(roomId, active.queueEntryId);
        await this.repo.markQueueEntrySkipped(
          active.queueEntryId,
          roomId,
          new Date(nowMs),
        );

        this.broadcastToRoom(roomId, {
          type: "playback:skip",
          roomId,
          queueEntryId: active.queueEntryId,
          skippedBy: actor,
          serverTimeMs: nowMs,
        });

        await this.startAllQueuedClipsLocked(roomId);
        return { skipped: true, found: true };
      }

      if (queueEntryId) {
        const updated = await this.repo.markQueueEntrySkipped(
          queueEntryId,
          roomId,
          new Date(nowMs),
        );
        if (!updated) {
          return { skipped: false, found: false };
        }

        this.broadcastToRoom(roomId, {
          type: "playback:skip",
          roomId,
          queueEntryId,
          skippedBy: actor,
          serverTimeMs: nowMs,
        });

        const queue = await this.loadQueueEntries(roomId);
        this.broadcastToRoom(roomId, {
          type: "queue:state",
          roomId,
          queue,
          serverTimeMs: this.now(),
        });

        return { skipped: true, found: true };
      }

      return { skipped: false, found: true };
    });
  }

  async clearRoomQueue(roomId: string, actor: ModerationActor): Promise<void> {
    await this.withRoomLock(roomId, async () => {
      const nowMs = this.now();
      const roomMap = this.roomPlayback.get(roomId);
      if (roomMap) {
        for (const active of roomMap.values()) {
          this.clearRoomPlaybackTimers(active);
        }
        this.roomPlayback.delete(roomId);
      }

      await this.repo.markRoomQueueCleared(roomId, new Date(nowMs));

      this.broadcastToRoom(roomId, {
        type: "playback:clear",
        roomId,
        clearedBy: actor,
        serverTimeMs: nowMs,
      });

      this.broadcastToRoom(roomId, {
        type: "queue:state",
        roomId,
        queue: [],
        serverTimeMs: nowMs,
      });
    });
  }

  async cancelQueuedClip(
    roomId: string,
    actor: CancelClipActor,
    queueEntryId: string,
  ): Promise<CancelQueuedClipResult> {
    return this.withRoomLock(roomId, async () => {
      const room = await this.repo.findRoomById(roomId);
      if (!room) {
        return {
          ok: false,
          statusCode: 404,
          code: "ROOM_NOT_FOUND",
          message: "Room not found",
        };
      }

      const banned = await this.repo.isUserBanned(room.id, actor.id);
      if (banned) {
        return {
          ok: false,
          statusCode: 403,
          code: "ROOM_BANNED",
          message: "You are banned from this room",
        };
      }

      const entry = await this.repo.findQueueEntryById(roomId, queueEntryId);
      if (!entry) {
        return {
          ok: false,
          statusCode: 404,
          code: "QUEUE_ENTRY_NOT_FOUND",
          message: "Specified queue entry was not found in this room",
        };
      }

      const canModerate = canModerateRoom(actor, room);
      const isOwner = entry.submittedByUserId === actor.id;
      if (!isOwner && !canModerate) {
        return {
          ok: false,
          statusCode: 403,
          code: "FORBIDDEN",
          message: "You can only cancel your own queued clips",
        };
      }

      if (entry.status === "playing") {
        return {
          ok: false,
          statusCode: 409,
          code: "ENTRY_ALREADY_PLAYING",
          message: "Cannot cancel a clip that is already playing; use skip or vote-skip instead",
        };
      }

      if (entry.status !== "queued") {
        return {
          ok: false,
          statusCode: 404,
          code: "QUEUE_ENTRY_NOT_FOUND",
          message: "Queue entry is no longer waiting in the queue",
        };
      }

      const cancelled = await this.repo.cancelQueuedEntry(
        roomId,
        queueEntryId,
        new Date(this.now()),
      );
      if (!cancelled) {
        return {
          ok: false,
          statusCode: 409,
          code: "QUEUE_STATE_CONFLICT",
          message: "Queue entry state changed before cancellation",
        };
      }

      const queue = await this.loadQueueEntries(roomId);
      this.broadcastToRoom(roomId, {
        type: "queue:state",
        roomId,
        queue,
        serverTimeMs: this.now(),
      });

      return { ok: true };
    });
  }

  async voteSkipActiveClip(
    roomId: string,
    actor: ModerationActor,
    queueEntryId?: string,
  ): Promise<VoteSkipClipResult> {
    return this.withRoomLock(roomId, async () => {
      if (this.getUserPresence(actor.id) === "afk") {
        return {
          ok: false,
          statusCode: 403,
          code: "AFK_CANNOT_VOTE",
          message: "Users in AFK mode cannot vote to skip",
        };
      }

      const roomMap = this.roomPlayback.get(roomId);
      if (!roomMap || roomMap.size === 0) {
        return {
          ok: false,
          statusCode: 404,
          code: "NO_ACTIVE_PLAYBACK",
          message: "No clip is currently playing in this room",
        };
      }

      const active = queueEntryId
        ? roomMap.get(queueEntryId)
        : this.getLatestRoomPlayback(roomId);

      if (!active) {
        return {
          ok: false,
          statusCode: 409,
          code: "CLIP_CHANGED",
          message: "Current clip has already changed",
        };
      }

      const alreadyVoted = active.voteSkipVoters.has(actor.id);
      if (!alreadyVoted) {
        active.voteSkipVoters.add(actor.id);
      }

      const required = computeVoteSkipThreshold(
        this.getRoomActiveNonAfkCount(roomId),
      );
      const votes = active.voteSkipVoters.size;
      const nowMs = this.now();

      this.broadcastToRoom(roomId, {
        type: "playback:vote_skip_state",
        roomId,
        queueEntryId: active.queueEntryId,
        votes,
        required,
        voterUserIds: [...active.voteSkipVoters],
        serverTimeMs: nowMs,
      });

      if (votes >= required) {
        this.clearRoomPlaybackTimers(active);
        this.removeRoomPlayback(roomId, active.queueEntryId);
        await this.repo.markQueueEntrySkipped(
          active.queueEntryId,
          roomId,
          new Date(nowMs),
        );

        this.broadcastToRoom(roomId, {
          type: "playback:skip",
          roomId,
          queueEntryId: active.queueEntryId,
          skippedBy: actor,
          serverTimeMs: nowMs,
        });

        await this.startAllQueuedClipsLocked(roomId);
        return {
          ok: true,
          queueEntryId: active.queueEntryId,
          votes,
          required,
          skipped: true,
          alreadyVoted,
        };
      }

      return {
        ok: true,
        queueEntryId: active.queueEntryId,
        votes,
        required,
        skipped: false,
        alreadyVoted,
      };
    });
  }

  nudgeRoom(roomId: string, actor: ModerationActor): NudgeRoomResult {
    const nowMs = this.now();
    const lastAt = this.userLastNudgeAtMs.get(actor.id);
    if (lastAt !== undefined && nowMs - lastAt < NUDGE_COOLDOWN_MS) {
      const remainingMs = NUDGE_COOLDOWN_MS - (nowMs - lastAt);
      return {
        ok: false,
        retryAfterSec: Math.max(1, Math.ceil(remainingMs / 1000)),
        nextAllowedAtMs: lastAt + NUDGE_COOLDOWN_MS,
      };
    }

    this.userLastNudgeAtMs.set(actor.id, nowMs);

    const conns = this.roomConnections.get(roomId);
    if (conns && conns.size > 0) {
      const encoded = JSON.stringify({
        type: "room:nudge",
        roomId,
        from: actor,
        serverTimeMs: nowMs,
      } satisfies ServerWsMessage);

      for (const conn of conns) {
        if (!conn.user || conn.user.id === actor.id) {
          continue;
        }
        if (this.getUserPresence(conn.user.id) === "afk") {
          continue;
        }
        this.sendRaw(conn, encoded);
      }
    }

    return {
      ok: true,
      cooldownSec: NUDGE_COOLDOWN_SEC,
      nextAllowedAtMs: nowMs + NUDGE_COOLDOWN_MS,
    };
  }

  async ejectUserFromRoom(
    roomId: string,
    userId: string,
    action: "kicked" | "banned",
    reason?: string,
  ): Promise<void> {
    const conns = this.userConnections.get(userId);
    if (!conns || conns.size === 0) {
      return;
    }

    const targets = [...conns].filter((conn) => conn.activeRoomId === roomId);
    if (targets.length === 0) {
      return;
    }

    const code = action === "banned" ? "ROOM_BANNED" : "ROOM_KICKED";
    const baseMessage =
      action === "banned"
        ? "You have been banned from this room"
        : "You have been kicked from this room";
    const message = reason ? `${baseMessage}: ${reason}` : baseMessage;
    const closeReason =
      action === "banned" ? "Banned from room" : "Kicked from room";

    for (const conn of targets) {
      this.detachFromRoom(conn);
      this.send(conn, {
        type: "error",
        code,
        message,
      });
      this.closeConnection(conn, 4003, closeReason);
    }
  }

  async broadcastRoomState(roomId: string): Promise<void> {
    const conns = this.roomConnections.get(roomId);
    if (!conns || conns.size === 0) {
      return;
    }

    const stateMsg = await this.buildRoomStateMessage(roomId);
    if (!stateMsg) {
      return;
    }

    this.broadcastToRoom(roomId, stateMsg);
  }

  broadcastClientUpdate(
    input: BroadcastClientUpdateInput,
  ): BroadcastClientUpdateResult {
    const publishedAt = new Date(this.now()).toISOString();
    const normalizedNotes =
      input.notes !== undefined && input.notes.trim().length > 0
        ? input.notes.trim()
        : undefined;

    this.latestClientVersion = input.version;
    this.latestClientUpdateNotes = normalizedNotes;
    this.latestClientUpdateMandatory = input.mandatory;
    this.publishedAtIso = publishedAt;

    const payload: ServerWsMessage = {
      type: "client:update_available",
      version: input.version,
      notes:
        normalizedNotes ?? `Client version ${input.version} is available.`,
      mandatory: input.mandatory,
      publishedAt,
    };
    const encoded = JSON.stringify(payload);

    let notifiedClients = 0;
    for (const conn of [...this.allConnections]) {
      if (
        conn.closed ||
        !conn.user ||
        conn.socket.readyState !== WS_READY_STATE_OPEN
      ) {
        continue;
      }
      if (
        conn.clientVersion !== null &&
        !isSemverOlder(conn.clientVersion, input.version)
      ) {
        continue;
      }
      this.sendRaw(conn, encoded);
      if (!conn.closed) {
        notifiedClients += 1;
      }
    }

    return {
      version: input.version,
      notifiedClients,
      publishedAt,
    };
  }

  publishChatAudioMessage(input: {
    roomId: string;
    sender: ModerationActor;
    audio: ChatAudioAttachment;
    text?: string;
  }): { ok: true; message: ChatMessage } | { ok: false; code: string; message: string } {
    const nowMs = this.now();
    const prevTimestamps = this.userChatTimestamps.get(input.sender.id) ?? [];
    const recentTimestamps = prevTimestamps.filter(
      (ts) => nowMs - ts < CHAT_RATE_LIMIT_WINDOW_MS,
    );
    if (recentTimestamps.length >= CHAT_RATE_LIMIT_MAX_MESSAGES) {
      this.userChatTimestamps.set(input.sender.id, recentTimestamps);
      return {
        ok: false,
        code: "CHAT_RATE_LIMITED",
        message:
          "Wysyłasz za szybko — odczekaj chwilę przed kolejną wiadomością.",
      };
    }

    recentTimestamps.push(nowMs);
    this.userChatTimestamps.set(input.sender.id, recentTimestamps);

    const chatMessage: ChatMessage = {
      id: randomUUID(),
      roomId: input.roomId,
      sender: {
        id: input.sender.id,
        username: input.sender.username,
      },
      text: (input.text ?? "").trim(),
      audio: input.audio,
      createdAt: new Date(nowMs).toISOString(),
    };

    const history = this.roomChatHistory.get(input.roomId) ?? [];
    history.push(chatMessage);
    if (history.length > CHAT_ROOM_HISTORY_LIMIT) {
      history.splice(0, history.length - CHAT_ROOM_HISTORY_LIMIT);
    }
    this.roomChatHistory.set(input.roomId, history);

    this.broadcastToRoom(input.roomId, {
      type: "chat:message",
      message: chatMessage,
      serverTimeMs: nowMs,
    });

    return { ok: true, message: chatMessage };
  }

  shutdown(): void {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;

    this.events.off("media:status", this.onMediaStatusListener);
    this.events.off("media:enqueued", this.onMediaEnqueuedListener);
    this.events.off("media:deleted", this.onMediaDeletedListener);

    for (const roomMap of this.roomPlayback.values()) {
      for (const active of roomMap.values()) {
        this.clearRoomPlaybackTimers(active);
      }
    }
    this.roomPlayback.clear();

    for (const conn of [...this.allConnections]) {
      if (conn.authTimer) {
        clearTimeout(conn.authTimer);
        conn.authTimer = null;
      }
      conn.closed = true;
      try {
        conn.socket.close(1001, "Server shutting down");
      } catch {
        // Ignore close errors during shutdown
      }
    }

    this.allConnections.clear();
    this.userConnections.clear();
    this.userPresence.clear();
    this.userLastNudgeAtMs.clear();
    this.roomConnections.clear();
    this.roomLocks.clear();
    this.roomChatHistory.clear();
    this.userChatTimestamps.clear();
  }

  private async handleClientMessage(
    conn: ClientConnection,
    message: ClientWsMessage,
  ): Promise<void> {
    if (conn.closed) {
      return;
    }

    if (message.type === "auth") {
      await this.handleAuth(conn, message.token, message.clientVersion);
      return;
    }

    if (!conn.user) {
      this.send(conn, {
        type: "error",
        code: "UNAUTHORIZED",
        message: "Authenticate first before sending room or moderation events",
      });
      return;
    }

    switch (message.type) {
      case "room:join":
        await this.handleRoomJoin(conn, message.roomId, message.password);
        break;
      case "room:leave":
        this.handleRoomLeave(conn, message.roomId);
        break;
      case "presence:set":
        this.handleSetPresence(conn, message.status);
        break;
      case "mod:skip":
        await this.handleModSkip(conn, message.roomId, message.queueEntryId);
        break;
      case "mod:clear_queue":
        await this.handleModClearQueue(conn, message.roomId);
        break;
      case "mod:kick":
        await this.handleModKick(
          conn,
          message.roomId,
          message.targetUserId,
          message.reason,
        );
        break;
      case "mod:ban":
        await this.handleModBan(
          conn,
          message.roomId,
          message.targetUserId,
          message.reason,
        );
        break;
      case "queue:cancel":
        await this.handleQueueCancel(conn, message.roomId, message.queueEntryId);
        break;
      case "playback:vote_skip":
        await this.handleVoteSkip(conn, message.roomId, message.queueEntryId);
        break;
      case "room:nudge":
        await this.handleRoomNudge(conn, message.roomId);
        break;
      case "chat:send":
        await this.handleChatSend(conn, message.roomId, message.text);
        break;
      case "sync:ping":
        this.send(conn, {
          type: "sync:pong",
          clientTimeMs: message.clientTimeMs,
          serverTimeMs: this.now(),
        });
        break;
    }
  }

  private async handleAuth(
    conn: ClientConnection,
    token: string,
    clientVersion?: string,
  ): Promise<void> {
    const tokenHash = hashSessionToken(token);
    const session = await this.repo.findSessionWithUser(
      tokenHash,
      new Date(this.now()),
    );

    if (conn.closed) {
      return;
    }

    if (!session) {
      this.send(conn, {
        type: "error",
        code: "INVALID_TOKEN",
        message: "Invalid or expired session token",
      });
      this.closeConnection(conn, 4001, "Invalid token");
      return;
    }

    const defaultRoom = await this.repo.findDefaultRoom();
    if (conn.closed) {
      return;
    }
    if (!defaultRoom) {
      this.send(conn, {
        type: "error",
        code: "SERVER_NOT_INITIALIZED",
        message: "Default room is not initialized",
      });
      this.closeConnection(conn, 1011, "Default room missing");
      return;
    }

    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }

    // If re-authenticating an already authenticated socket, detach previous registration first
    if (conn.user) {
      this.detachFromRoom(conn);
      const prevSet = this.userConnections.get(conn.user.id);
      prevSet?.delete(conn);
      if (prevSet && prevSet.size === 0) {
        this.userConnections.delete(conn.user.id);
        this.userPresence.delete(conn.user.id);
      }
    }

    const user: UserPublic = {
      id: session.user.id,
      username: session.user.username,
      role: session.user.role,
      createdAt: session.user.createdAt.toISOString(),
    };

    const existingConns = this.userConnections.get(user.id);
    const wasOffline = !existingConns || existingConns.size === 0;

    conn.user = user;
    conn.sessionId = session.sessionId;
    conn.clientVersion = clientVersion ?? null;

    if (existingConns) {
      existingConns.add(conn);
    } else {
      this.userConnections.set(user.id, new Set([conn]));
    }

    if (wasOffline) {
      this.userPresence.set(user.id, "online");
    }

    this.send(conn, {
      type: "auth:ok",
      user,
      defaultRoomId: defaultRoom.id,
      serverTimeMs: this.now(),
    });

    if (
      clientVersion !== undefined &&
      isSemverOlder(clientVersion, this.latestClientVersion)
    ) {
      this.send(conn, {
        type: "client:update_available",
        version: this.latestClientVersion,
        notes:
          this.latestClientUpdateNotes ??
          `Client version ${this.latestClientVersion} is available.`,
        mandatory: this.latestClientUpdateMandatory,
        publishedAt: this.publishedAtIso,
      });
    }

    const bannedFromDefault = await this.repo.isUserBanned(
      defaultRoom.id,
      user.id,
    );
    if (conn.closed) {
      return;
    }

    if (!bannedFromDefault) {
      await this.repo.addRoomMember(defaultRoom.id, user.id);
      if (conn.closed) {
        return;
      }
      this.attachToRoom(conn, defaultRoom.id);

      const roomState = await this.buildRoomStateMessage(defaultRoom.id);
      if (roomState && !conn.closed) {
        this.send(conn, roomState);
      }
    }

    this.broadcastPresenceUpdate(
      {
        userId: user.id,
        username: user.username,
        status: this.getUserPresence(user.id),
        roomId: conn.activeRoomId,
        notifyToast: wasOffline,
      },
      user.id,
    );
  }

  private async handleRoomJoin(
    conn: ClientConnection,
    roomId: string,
    password?: string,
  ): Promise<void> {
    const user = conn.user;
    if (!user) {
      return;
    }

    const room = await this.repo.findRoomById(roomId);
    if (conn.closed) {
      return;
    }
    if (!room) {
      this.send(conn, {
        type: "error",
        code: "ROOM_NOT_FOUND",
        message: "Room not found",
      });
      return;
    }

    const banned = await this.repo.isUserBanned(room.id, user.id);
    if (conn.closed) {
      return;
    }
    if (banned) {
      this.send(conn, {
        type: "error",
        code: "ROOM_BANNED",
        message: "You are banned from this room",
      });
      return;
    }

    const isAdminOrOwner = canModerateRoom(user, room);
    if (room.passwordHash !== null && !isAdminOrOwner) {
      if (password !== undefined) {
        const valid = await verifyPassword(room.passwordHash, password);
        if (conn.closed) {
          return;
        }
        if (!valid) {
          this.send(conn, {
            type: "error",
            code: "INVALID_ROOM_PASSWORD",
            message: "Invalid room password",
          });
          return;
        }
      } else {
        const alreadyMember = await this.repo.isRoomMember(room.id, user.id);
        if (conn.closed) {
          return;
        }
        if (!alreadyMember) {
          this.send(conn, {
            type: "error",
            code: "INVALID_ROOM_PASSWORD",
            message: "A valid room password is required to join this room",
          });
          return;
        }
      }
    }

    await this.repo.addRoomMember(room.id, user.id);
    if (conn.closed) {
      return;
    }

    this.attachToRoom(conn, room.id);

    const roomState = await this.buildRoomStateMessage(room.id);
    if (roomState && !conn.closed) {
      this.send(conn, roomState);
    }

    this.broadcastPresenceUpdate(
      {
        userId: user.id,
        username: user.username,
        status: this.getUserPresence(user.id),
        roomId: room.id,
        notifyToast: false,
      },
      user.id,
    );
  }

  private handleRoomLeave(conn: ClientConnection, roomId: string): void {
    const user = conn.user;
    if (!user || conn.activeRoomId !== roomId) {
      return;
    }

    this.detachFromRoom(conn);

    if (!this.shuttingDown) {
      const stillInRoom = [...(this.userConnections.get(user.id) ?? [])].some(
        (other) => other.activeRoomId === roomId,
      );
      if (!stillInRoom) {
        void this.reconcileVoteSkipForRoom(roomId, user.id).catch(() => {
          // Ignore secondary cleanup errors
        });
      }
    }

    this.broadcastPresenceUpdate(
      {
        userId: user.id,
        username: user.username,
        status: this.getUserPresence(user.id),
        roomId: null,
        notifyToast: false,
      },
      user.id,
    );
  }

  private handleSetPresence(
    conn: ClientConnection,
    status: ActivePresenceStatus,
  ): void {
    const user = conn.user;
    if (!user) {
      return;
    }

    this.userPresence.set(user.id, status);

    if (conn.activeRoomId && !this.shuttingDown) {
      void this.reconcileVoteSkipForRoom(
        conn.activeRoomId,
        status === "afk" ? user.id : undefined,
      ).catch(() => {
        // Ignore secondary cleanup errors
      });
    }

    this.broadcastPresenceUpdate({
      userId: user.id,
      username: user.username,
      status,
      roomId: conn.activeRoomId,
      notifyToast: false,
    });
  }

  private async handleModSkip(
    conn: ClientConnection,
    roomId: string,
    queueEntryId?: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }

    const room = await this.repo.findRoomById(roomId);
    if (!room) {
      this.send(conn, {
        type: "error",
        code: "ROOM_NOT_FOUND",
        message: "Room not found",
      });
      return;
    }

    if (!canModerateRoom(actor, room)) {
      this.send(conn, {
        type: "error",
        code: "FORBIDDEN",
        message: "Only the room owner or a server administrator can skip clips",
      });
      return;
    }

    const result = await this.skipClip(
      room.id,
      { id: actor.id, username: actor.username },
      queueEntryId,
    );
    if (!result.found) {
      this.send(conn, {
        type: "error",
        code: "QUEUE_ENTRY_NOT_FOUND",
        message: "Specified queue entry was not found in this room",
      });
    }
  }

  private async handleModClearQueue(
    conn: ClientConnection,
    roomId: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }

    const room = await this.repo.findRoomById(roomId);
    if (!room) {
      this.send(conn, {
        type: "error",
        code: "ROOM_NOT_FOUND",
        message: "Room not found",
      });
      return;
    }

    if (!canModerateRoom(actor, room)) {
      this.send(conn, {
        type: "error",
        code: "FORBIDDEN",
        message:
          "Only the room owner or a server administrator can clear the queue",
      });
      return;
    }

    await this.clearRoomQueue(room.id, {
      id: actor.id,
      username: actor.username,
    });
  }

  private async handleModKick(
    conn: ClientConnection,
    roomId: string,
    targetUserId: string,
    reason?: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }

    const room = await this.repo.findRoomById(roomId);
    if (!room) {
      this.send(conn, {
        type: "error",
        code: "ROOM_NOT_FOUND",
        message: "Room not found",
      });
      return;
    }

    if (!canModerateRoom(actor, room)) {
      this.send(conn, {
        type: "error",
        code: "FORBIDDEN",
        message: "Only the room owner or a server administrator can kick users",
      });
      return;
    }

    const target = await this.repo.findUserById(targetUserId);
    if (!target) {
      this.send(conn, {
        type: "error",
        code: "USER_NOT_FOUND",
        message: "Target user not found",
      });
      return;
    }

    const check = canTargetForModeration(actor, target, room);
    if (!check.allowed) {
      this.send(conn, {
        type: "error",
        code: check.code,
        message: check.message,
      });
      return;
    }

    await this.repo.removeRoomMember(room.id, target.id);
    await this.ejectUserFromRoom(room.id, target.id, "kicked", reason);
  }

  private async handleModBan(
    conn: ClientConnection,
    roomId: string,
    targetUserId: string,
    reason?: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }

    const room = await this.repo.findRoomById(roomId);
    if (!room) {
      this.send(conn, {
        type: "error",
        code: "ROOM_NOT_FOUND",
        message: "Room not found",
      });
      return;
    }

    if (!canModerateRoom(actor, room)) {
      this.send(conn, {
        type: "error",
        code: "FORBIDDEN",
        message: "Only the room owner or a server administrator can ban users",
      });
      return;
    }

    const target = await this.repo.findUserById(targetUserId);
    if (!target) {
      this.send(conn, {
        type: "error",
        code: "USER_NOT_FOUND",
        message: "Target user not found",
      });
      return;
    }

    const check = canTargetForModeration(actor, target, room);
    if (!check.allowed) {
      this.send(conn, {
        type: "error",
        code: check.code,
        message: check.message,
      });
      return;
    }

    await this.repo.banUserFromRoom({
      roomId: room.id,
      userId: target.id,
      bannedByUserId: actor.id,
      reason: reason ?? null,
      now: new Date(this.now()),
    });
    await this.ejectUserFromRoom(room.id, target.id, "banned", reason);
  }

  private async handleQueueCancel(
    conn: ClientConnection,
    roomId: string,
    queueEntryId: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }
    const result = await this.cancelQueuedClip(roomId, actor, queueEntryId);
    if (!result.ok) {
      this.send(conn, {
        type: "error",
        code: result.code,
        message: result.message,
      });
    }
  }

  private async handleVoteSkip(
    conn: ClientConnection,
    roomId: string,
    queueEntryId?: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }
    if (conn.activeRoomId !== roomId) {
      this.send(conn, {
        type: "error",
        code: "NOT_IN_ROOM",
        message: "Join the room before voting to skip",
      });
      return;
    }

    const result = await this.voteSkipActiveClip(
      roomId,
      { id: actor.id, username: actor.username },
      queueEntryId,
    );
    if (!result.ok) {
      this.send(conn, {
        type: "error",
        code: result.code,
        message: result.message,
      });
    }
  }

  private async handleRoomNudge(
    conn: ClientConnection,
    roomId: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }
    if (conn.activeRoomId !== roomId) {
      this.send(conn, {
        type: "error",
        code: "NOT_IN_ROOM",
        message: "Join the room before sending a nudge",
      });
      return;
    }

    const banned = await this.repo.isUserBanned(roomId, actor.id);
    if (banned) {
      this.send(conn, {
        type: "error",
        code: "ROOM_BANNED",
        message: "You are banned from this room",
      });
      return;
    }

    const result = this.nudgeRoom(roomId, {
      id: actor.id,
      username: actor.username,
    });
    if (!result.ok) {
      this.send(conn, {
        type: "error",
        code: "NUDGE_COOLDOWN",
        message: `Odczekaj ${result.retryAfterSec}s przed kolejnym szturchnięciem.`,
      });
    }
  }

  private async handleChatSend(
    conn: ClientConnection,
    roomId: string,
    text: string,
  ): Promise<void> {
    const actor = conn.user;
    if (!actor) {
      return;
    }
    if (conn.activeRoomId !== roomId) {
      this.send(conn, {
        type: "error",
        code: "NOT_IN_ROOM",
        message: "Join the room before sending chat messages",
      });
      return;
    }

    const banned = await this.repo.isUserBanned(roomId, actor.id);
    if (conn.closed) {
      return;
    }
    if (conn.activeRoomId !== roomId) {
      this.send(conn, {
        type: "error",
        code: "NOT_IN_ROOM",
        message: "Join the room before sending chat messages",
      });
      return;
    }
    if (banned) {
      this.send(conn, {
        type: "error",
        code: "ROOM_BANNED",
        message: "You are banned from this room",
      });
      return;
    }

    const nowMs = this.now();
    const prevTimestamps = this.userChatTimestamps.get(actor.id) ?? [];
    const recentTimestamps = prevTimestamps.filter(
      (ts) => nowMs - ts < CHAT_RATE_LIMIT_WINDOW_MS,
    );
    if (recentTimestamps.length >= CHAT_RATE_LIMIT_MAX_MESSAGES) {
      this.userChatTimestamps.set(actor.id, recentTimestamps);
      this.send(conn, {
        type: "error",
        code: "CHAT_RATE_LIMITED",
        message:
          "Piszesz za szybko — odczekaj chwilę przed kolejną wiadomością.",
      });
      return;
    }

    recentTimestamps.push(nowMs);
    this.userChatTimestamps.set(actor.id, recentTimestamps);

    const chatMessage: ChatMessage = {
      id: randomUUID(),
      roomId,
      sender: {
        id: actor.id,
        username: actor.username,
      },
      text: text.trim(),
      createdAt: new Date(nowMs).toISOString(),
    };

    const history = this.roomChatHistory.get(roomId) ?? [];
    history.push(chatMessage);
    if (history.length > CHAT_ROOM_HISTORY_LIMIT) {
      history.splice(0, history.length - CHAT_ROOM_HISTORY_LIMIT);
    }
    this.roomChatHistory.set(roomId, history);

    this.broadcastToRoom(roomId, {
      type: "chat:message",
      message: chatMessage,
      serverTimeMs: nowMs,
    });
  }

  private async reconcileVoteSkipForRoom(
    roomId: string,
    inactiveUserId?: string,
  ): Promise<void> {
    await this.withRoomLock(roomId, async () => {
      if (this.shuttingDown) {
        return;
      }
      const roomMap = this.roomPlayback.get(roomId);
      if (!roomMap || roomMap.size === 0) {
        return;
      }

      const required = computeVoteSkipThreshold(
        this.getRoomActiveNonAfkCount(roomId),
      );
      const nowMs = this.now();

      for (const active of [...roomMap.values()]) {
        if (active.voteSkipVoters.size === 0) {
          continue;
        }
        if (inactiveUserId) {
          active.voteSkipVoters.delete(inactiveUserId);
        }

        const votes = active.voteSkipVoters.size;

        if (votes >= required && votes > 0) {
          const lastVoterId = [...active.voteSkipVoters].pop();
          const lastVoter = lastVoterId
            ? await this.repo.findUserById(lastVoterId)
            : null;
          const actor: ModerationActor = {
            id: lastVoter?.id ?? active.payload.sender.id,
            username: lastVoter?.username ?? active.payload.sender.username,
          };

          this.clearRoomPlaybackTimers(active);
          this.removeRoomPlayback(roomId, active.queueEntryId);
          await this.repo.markQueueEntrySkipped(
            active.queueEntryId,
            roomId,
            new Date(nowMs),
          );

          this.broadcastToRoom(roomId, {
            type: "playback:skip",
            roomId,
            queueEntryId: active.queueEntryId,
            skippedBy: actor,
            serverTimeMs: nowMs,
          });
          continue;
        }

        this.broadcastToRoom(roomId, {
          type: "playback:vote_skip_state",
          roomId,
          queueEntryId: active.queueEntryId,
          votes,
          required,
          voterUserIds: [...active.voteSkipVoters],
          serverTimeMs: nowMs,
        });
      }
    });
  }

  private handleMediaStatus(event: WsServerMediaStatus): void {
    const recipients = new Set<ClientConnection>();

    const roomConns = this.roomConnections.get(event.roomId);
    if (roomConns) {
      for (const conn of roomConns) {
        recipients.add(conn);
      }
    }

    const submitterConns = this.userConnections.get(event.submittedByUserId);
    if (submitterConns) {
      for (const conn of submitterConns) {
        recipients.add(conn);
      }
    }

    const encoded = JSON.stringify(event);
    for (const conn of recipients) {
      this.sendRaw(conn, encoded);
    }
  }

  private async handleMediaEnqueued(roomId: string): Promise<void> {
    await this.withRoomLock(roomId, async () => {
      if (this.shuttingDown) {
        return;
      }
      // Immediate concurrent playback: start every newly queued clip right away
      // alongside any already-playing clips instead of waiting in a FIFO queue.
      await this.startAllQueuedClipsLocked(roomId);
    });
  }

  private async handleMediaDeleted(mediaItemId: string): Promise<void> {
    const affected: Array<{ roomId: string; queueEntryId: string }> = [];
    for (const [roomId, roomMap] of this.roomPlayback.entries()) {
      for (const active of roomMap.values()) {
        if (active.payload.clipId === mediaItemId) {
          affected.push({ roomId, queueEntryId: active.queueEntryId });
        }
      }
    }

    for (const { roomId, queueEntryId } of affected) {
      await this.withRoomLock(roomId, async () => {
        const roomMap = this.roomPlayback.get(roomId);
        const active = roomMap?.get(queueEntryId);
        if (!active || active.payload.clipId !== mediaItemId) {
          return;
        }
        this.clearRoomPlaybackTimers(active);
        this.removeRoomPlayback(roomId, queueEntryId);
        await this.repo.markQueueEntrySkipped(
          active.queueEntryId,
          roomId,
          new Date(this.now()),
        );
      });
    }
  }

  private async startAllQueuedClipsLocked(roomId: string): Promise<void> {
    if (this.shuttingDown) {
      return;
    }

    const queuedRecords = await this.repo.listQueuedEntries(roomId);
    if (queuedRecords.length === 0) {
      this.broadcastToRoom(roomId, {
        type: "queue:state",
        roomId,
        queue: [],
        serverTimeMs: this.now(),
      });
      return;
    }

    let roomMap = this.roomPlayback.get(roomId);
    if (!roomMap) {
      roomMap = new Map<string, ActiveRoomPlayback>();
      this.roomPlayback.set(roomId, roomMap);
    }

    const preparedPayloads: PlaybackPayload[] = [];
    const remainingRecords: WsQueueEntryRecord[] = [];

    for (const record of queuedRecords) {
      const startedAtMs = this.now();
      const marked = await this.repo.markQueueEntryPlaying(
        record.id,
        new Date(startedAtMs),
      );
      if (!marked) {
        remainingRecords.push(record);
        continue;
      }

      const startAtMs = startedAtMs + PREBUFFER_LEAD_MS;
      const durationMs = clampDurationMs(record.media.durationMs);

      const payload: PlaybackPayload = {
        roomId,
        queueEntryId: record.id,
        clipId: record.media.id,
        mediaUrl: `/api/media/${record.media.id}`,
        mediaType: record.media.kind,
        title: record.media.title,
        durationMs,
        sender: record.sender,
        serverTimeMs: startedAtMs,
        startAtMs,
      };

      const activeState: ActiveRoomPlayback = {
        queueEntryId: record.id,
        payload,
        voteSkipVoters: new Set<string>(),
        startTimer: null,
        endTimer: null,
      };

      activeState.startTimer = setTimeout(() => {
        const currentMap = this.roomPlayback.get(roomId);
        const current = currentMap?.get(record.id);
        if (this.shuttingDown || !current) {
          return;
        }
        current.startTimer = null;
        const startPayload: PlaybackPayload = {
          ...current.payload,
          serverTimeMs: this.now(),
        };
        current.payload = startPayload;
        this.broadcastToRoom(roomId, {
          type: "playback:start",
          ...startPayload,
        });
      }, PREBUFFER_LEAD_MS);

      activeState.endTimer = setTimeout(() => {
        void this.finishClipAndAdvance(roomId, record.id).catch(
          (err: unknown) => {
            this.logger?.error(
              { err, roomId, queueEntryId: record.id },
              "Failed to finish concurrent clip",
            );
          },
        );
      }, PREBUFFER_LEAD_MS + durationMs);

      roomMap.set(record.id, activeState);
      preparedPayloads.push(payload);
    }

    if (roomMap.size === 0) {
      this.roomPlayback.delete(roomId);
    }

    this.broadcastToRoom(roomId, {
      type: "queue:state",
      roomId,
      queue: remainingRecords.map(toQueueEntry),
      serverTimeMs: this.now(),
    });

    for (const payload of preparedPayloads) {
      this.broadcastToRoom(roomId, {
        type: "playback:prepare",
        ...payload,
      });
    }
  }

  private async finishClipAndAdvance(
    roomId: string,
    queueEntryId: string,
  ): Promise<void> {
    await this.withRoomLock(roomId, async () => {
      if (this.shuttingDown) {
        return;
      }

      const roomMap = this.roomPlayback.get(roomId);
      const active = roomMap?.get(queueEntryId);
      if (!active) {
        return;
      }

      this.clearRoomPlaybackTimers(active);
      this.removeRoomPlayback(roomId, queueEntryId);

      await this.repo.markQueueEntryPlayed(
        queueEntryId,
        new Date(this.now()),
      );

      await this.startAllQueuedClipsLocked(roomId);
    });
  }

  private async buildRoomStateMessage(
    roomId: string,
  ): Promise<Extract<ServerWsMessage, { type: "room:state" }> | null> {
    const room = await this.repo.findRoomById(roomId);
    if (!room) {
      return null;
    }

    const [memberRows, queue] = await Promise.all([
      this.repo.listRoomMembers(room.id),
      this.loadQueueEntries(room.id),
    ]);

    return {
      type: "room:state",
      room: toRoomSummary(room, this.getRoomOnlineCount(room.id)),
      members: toRoomMembers(memberRows, room.ownerId, (userId) =>
        this.getUserPresence(userId),
      ),
      queue,
      nowPlaying: this.getRoomNowPlaying(room.id),
      activePlaybacks: this.getRoomActivePlaybacks(room.id),
      voteSkip: this.getRoomVoteSkipState(room.id),
      chatMessages: this.getRoomChatHistory(room.id),
      serverTimeMs: this.now(),
    };
  }

  private async loadQueueEntries(roomId: string): Promise<QueueEntry[]> {
    const records = await this.repo.listQueuedEntries(roomId);
    return records.map(toQueueEntry);
  }

  private attachToRoom(conn: ClientConnection, roomId: string): void {
    if (conn.activeRoomId === roomId) {
      return;
    }
    this.detachFromRoom(conn);
    let roomSet = this.roomConnections.get(roomId);
    if (!roomSet) {
      roomSet = new Set();
      this.roomConnections.set(roomId, roomSet);
    }
    roomSet.add(conn);
    conn.activeRoomId = roomId;
  }

  private detachFromRoom(conn: ClientConnection): void {
    if (!conn.activeRoomId) {
      return;
    }
    const roomSet = this.roomConnections.get(conn.activeRoomId);
    if (roomSet) {
      roomSet.delete(conn);
      if (roomSet.size === 0) {
        this.roomConnections.delete(conn.activeRoomId);
      }
    }
    conn.activeRoomId = null;
  }

  private closeConnection(
    conn: ClientConnection,
    code: number,
    reason: string,
  ): void {
    try {
      conn.socket.close(code, reason);
    } catch {
      // Ignore close errors
    }
    this.cleanupConnection(conn);
  }

  private cleanupConnection(conn: ClientConnection): void {
    if (conn.closed) {
      return;
    }
    conn.closed = true;

    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }

    this.allConnections.delete(conn);
    const previousRoomId = conn.activeRoomId;
    this.detachFromRoom(conn);

    const user = conn.user;
    if (!user) {
      return;
    }

    const userSet = this.userConnections.get(user.id);
    if (userSet) {
      userSet.delete(conn);
      if (userSet.size === 0) {
        this.userConnections.delete(user.id);
        this.userPresence.delete(user.id);
        if (!this.shuttingDown) {
          if (previousRoomId) {
            void this.reconcileVoteSkipForRoom(previousRoomId, user.id).catch(
              () => {
                // Ignore secondary cleanup errors
              },
            );
          }
          this.broadcastPresenceUpdate(
            {
              userId: user.id,
              username: user.username,
              status: "offline",
              roomId: null,
              notifyToast: true,
            },
            user.id,
          );
        }
      } else if (previousRoomId && !this.shuttingDown) {
        const stillInPrevRoom = [...userSet].some(
          (other) => other.activeRoomId === previousRoomId,
        );
        if (!stillInPrevRoom) {
          void this.reconcileVoteSkipForRoom(previousRoomId, user.id).catch(
            () => {
              // Ignore secondary cleanup errors
            },
          );
          const fallbackRoomId =
            [...userSet].find((other) => other.activeRoomId !== null)
              ?.activeRoomId ?? null;
          this.broadcastPresenceUpdate(
            {
              userId: user.id,
              username: user.username,
              status: this.getUserPresence(user.id),
              roomId: fallbackRoomId,
              notifyToast: false,
            },
            user.id,
          );
        }
      }
    }
  }

  private clearRoomPlaybackTimers(active: ActiveRoomPlayback): void {
    if (active.startTimer) {
      clearTimeout(active.startTimer);
      active.startTimer = null;
    }
    if (active.endTimer) {
      clearTimeout(active.endTimer);
      active.endTimer = null;
    }
  }

  private broadcastPresenceUpdate(
    payload: {
      userId: string;
      username: string;
      status: PresenceStatus;
      roomId: string | null;
      notifyToast: boolean;
    },
    excludeUserId?: string,
  ): void {
    const message: ServerWsMessage = {
      type: "presence:update",
      userId: payload.userId,
      username: payload.username,
      status: payload.status,
      roomId: payload.roomId,
      notifyToast: payload.notifyToast,
      serverTimeMs: this.now(),
    };
    const encoded = JSON.stringify(message);

    for (const [userId, conns] of this.userConnections.entries()) {
      if (excludeUserId !== undefined && userId === excludeUserId) {
        continue;
      }
      for (const conn of conns) {
        this.sendRaw(conn, encoded);
      }
    }
  }

  private broadcastToRoom(roomId: string, message: ServerWsMessage): void {
    const conns = this.roomConnections.get(roomId);
    if (!conns || conns.size === 0) {
      return;
    }
    const encoded = JSON.stringify(message);
    for (const conn of conns) {
      this.sendRaw(conn, encoded);
    }
  }

  private send(conn: ClientConnection, message: ServerWsMessage): void {
    this.sendRaw(conn, JSON.stringify(message));
  }

  private sendRaw(conn: ClientConnection, encoded: string): void {
    if (conn.closed || conn.socket.readyState !== WS_READY_STATE_OPEN) {
      return;
    }
    try {
      conn.socket.send(encoded);
    } catch {
      this.cleanupConnection(conn);
    }
  }

  private async withRoomLock<T>(
    roomId: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const previous = this.roomLocks.get(roomId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextChain = previous.then(() => gate);
    this.roomLocks.set(roomId, nextChain);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.roomLocks.get(roomId) === nextChain) {
        this.roomLocks.delete(roomId);
      }
    }
  }
}
