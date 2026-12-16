import {
  clientWsMessageSchema,
  serverWsMessageSchema,
} from "@media-share/shared";
import type { ClientWsMessage, ServerWsMessage } from "@media-share/shared";
import { CLIENT_VERSION } from "../utils/mediaLimits";
import {
  computeClockOffsetMs,
  updateRollingClockOffset,
} from "../utils/playbackSync";
import { buildWebSocketUrl } from "./storage";

export type WsConnectionStatus =
  | "disconnected"
  | "connecting"
  | "authenticating"
  | "connected"
  | "reconnecting";

export interface RealtimeWsCallbacks {
  onStatusChange: (status: WsConnectionStatus) => void;
  onMessage: (message: ServerWsMessage) => void;
  onClockSync: (clockOffsetMs: number, rttMs: number) => void;
}

const SYNC_PING_INTERVAL_MS = 15_000;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

export class RealtimeWsClient {
  private readonly serverBaseUrl: string;
  private readonly token: string;
  private readonly callbacks: RealtimeWsCallbacks;

  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
  private reconnectTimer: number | null = null;
  private syncIntervalTimer: number | null = null;
  private burstSyncTimers: number[] = [];

  private clockSamples: number[] = [];
  private clockOffsetMs = 0;
  private lastRttMs = 0;

  constructor(
    serverBaseUrl: string,
    token: string,
    callbacks: RealtimeWsCallbacks,
  ) {
    this.serverBaseUrl = serverBaseUrl;
    this.token = token;
    this.callbacks = callbacks;
  }

  connect(): void {
    this.closedManually = false;
    this.openSocket(false);
  }

  disconnect(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close(1000, "client_disconnect");
      }
    }
    this.callbacks.onStatusChange("disconnected");
  }

  getClockOffsetMs(): number {
    return this.clockOffsetMs;
  }

  getLastRttMs(): number {
    return this.lastRttMs;
  }

  send(message: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const parsed = clientWsMessageSchema.safeParse(message);
    if (!parsed.success) {
      return false;
    }
    this.ws.send(JSON.stringify(parsed.data));
    return true;
  }

  private openSocket(isReconnect: boolean): void {
    this.clearTimers();
    this.callbacks.onStatusChange(isReconnect ? "reconnecting" : "connecting");

    let wsUrl: string;
    try {
      wsUrl = buildWebSocketUrl(this.serverBaseUrl);
    } catch {
      this.callbacks.onStatusChange("disconnected");
      return;
    }

    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket || this.closedManually) {
        return;
      }
      this.callbacks.onStatusChange("authenticating");
      this.send({
        type: "auth",
        token: this.token,
        clientVersion: CLIENT_VERSION,
      });
    };

    socket.onmessage = (event: MessageEvent<unknown>) => {
      if (this.ws !== socket || this.closedManually) {
        return;
      }
      if (typeof event.data !== "string") {
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = serverWsMessageSchema.safeParse(raw);
      if (!parsed.success) {
        return;
      }

      const msg = parsed.data;
      if (msg.type === "auth:ok") {
        this.reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
        // Seed rough initial clock offset before the first sync:pong completes.
        const roughOffset = Math.round(msg.serverTimeMs - Date.now());
        if (this.clockSamples.length === 0) {
          this.clockOffsetMs = roughOffset;
        }
        this.callbacks.onStatusChange("connected");
        this.startClockSyncLoop();
      } else if (msg.type === "sync:pong") {
        const nowMs = Date.now();
        const sample = computeClockOffsetMs(
          msg.clientTimeMs,
          msg.serverTimeMs,
          nowMs,
        );
        const rolling = updateRollingClockOffset(
          this.clockSamples,
          sample.offsetMs,
        );
        this.clockSamples = rolling.samples;
        this.clockOffsetMs = rolling.offsetMs;
        this.lastRttMs = sample.rttMs;
        this.callbacks.onClockSync(this.clockOffsetMs, this.lastRttMs);
      }

      this.callbacks.onMessage(msg);
    };

    socket.onerror = () => {
      // onclose handles reconnect scheduling cleanly.
    };

    socket.onclose = () => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      this.clearSyncTimers();
      if (this.closedManually) {
        this.callbacks.onStatusChange("disconnected");
        return;
      }
      this.scheduleReconnect();
    };
  }

  private startClockSyncLoop(): void {
    this.clearSyncTimers();
    this.sendSyncPing();

    // Two quick burst pings converge the rolling median within ~1.5 seconds.
    const burst1 = window.setTimeout(() => this.sendSyncPing(), 500);
    const burst2 = window.setTimeout(() => this.sendSyncPing(), 1500);
    this.burstSyncTimers = [burst1, burst2];

    this.syncIntervalTimer = window.setInterval(() => {
      this.sendSyncPing();
    }, SYNC_PING_INTERVAL_MS);
  }

  private sendSyncPing(): void {
    this.send({
      type: "sync:ping",
      clientTimeMs: Date.now(),
    });
  }

  private scheduleReconnect(): void {
    this.callbacks.onStatusChange("reconnecting");
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(
      MAX_RECONNECT_DELAY_MS,
      this.reconnectDelayMs * 2,
    );
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.closedManually) {
        this.openSocket(true);
      }
    }, delay);
  }

  private clearSyncTimers(): void {
    if (this.syncIntervalTimer !== null) {
      window.clearInterval(this.syncIntervalTimer);
      this.syncIntervalTimer = null;
    }
    for (const timer of this.burstSyncTimers) {
      window.clearTimeout(timer);
    }
    this.burstSyncTimers = [];
  }

  private clearTimers(): void {
    this.clearSyncTimers();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
