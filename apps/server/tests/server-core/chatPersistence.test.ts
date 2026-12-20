import { randomUUID } from "node:crypto";
import type { ChatMessage } from "@media-share/shared";
import { describe, expect, it } from "vitest";
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from "../../src/modules/auth/index.js";
import { WsHub } from "../../src/modules/ws/index.js";
import type { WsRepository } from "../../src/modules/ws/repository.js";
import { ServerEventBus } from "../../src/types.js";
import {
  FakeWsSocket,
  InMemoryStore,
  flushMicrotasks,
} from "./helpers/in-memory-store.js";

describe("Persistent room chat history", () => {
  it("persists text and audio messages and restores them on a new WsHub instance", async () => {
    const store = new InMemoryStore(() => Date.now());
    const { defaultRoom } = await store.seedDefaults();

    const persistedRows: Array<{
      id: string;
      roomId: string;
      senderUserId: string;
      text: string;
      audio?: ChatMessage["audio"] | null;
      createdAt: Date;
    }> = [];

    const repo: WsRepository = Object.assign(store, {
      async saveChatMessage(params: {
        id: string;
        roomId: string;
        senderUserId: string;
        text: string;
        audio?: ChatMessage["audio"] | null;
        createdAt: Date;
      }) {
        persistedRows.push(params);
      },
      async listRecentChatMessages(
        roomId: string,
        limit: number,
      ): Promise<ChatMessage[]> {
        return persistedRows
          .filter((row) => row.roomId === roomId)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .slice(-limit)
          .map((row) => {
            const user = store.users.get(row.senderUserId);
            return {
              id: row.id,
              roomId: row.roomId,
              sender: user
                ? { id: user.id, username: user.username }
                : {
                    id: "00000000-0000-4000-8000-000000000000",
                    username: "deleted_user",
                  },
              text: row.text,
              ...(row.audio ? { audio: row.audio } : {}),
              createdAt: row.createdAt.toISOString(),
            };
          });
      },
    });

    const userId = randomUUID();
    store.users.set(userId, {
      id: userId,
      username: "alice",
      passwordHash: await hashPassword("secret123"),
      role: "admin",
      createdAt: new Date(),
    });
    const token = generateSessionToken();
    store.sessions.set(randomUUID(), {
      id: randomUUID(),
      userId,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
    });

    // First hub instance sends text + audio chat messages
    const hub1 = new WsHub({
      repo,
      events: new ServerEventBus(),
      latestClientVersion: "0.1.0",
    });
    const sock1 = new FakeWsSocket();
    hub1.handleConnection(sock1);
    sock1.receive({ type: "auth", token });
    await flushMicrotasks();

    sock1.receive({
      type: "chat:send",
      roomId: defaultRoom.id,
      text: "Wiadomość sprzed restartu",
    });
    await flushMicrotasks();

    const mediaId = randomUUID();
    const published = hub1.publishChatAudioMessage({
      roomId: defaultRoom.id,
      sender: { id: userId, username: "alice" },
      text: "",
      audio: {
        mediaId,
        mediaUrl: `/api/media/${mediaId}`,
        mimeType: "audio/webm",
        durationMs: 2500,
        source: "voice",
      },
    });
    expect(published.ok).toBe(true);
    await flushMicrotasks();

    expect(persistedRows).toHaveLength(2);
    hub1.shutdown();

    // Second fresh hub instance (simulating server rebuild/restart)
    const hub2 = new WsHub({
      repo,
      events: new ServerEventBus(),
      latestClientVersion: "0.1.0",
    });
    const sock2 = new FakeWsSocket();
    hub2.handleConnection(sock2);
    sock2.receive({ type: "auth", token });
    await flushMicrotasks();

    const roomState = sock2
      .messages()
      .find((m) => m.type === "room:state" && m.room.id === defaultRoom.id);
    expect(roomState?.type).toBe("room:state");
    if (roomState?.type === "room:state") {
      expect(roomState.chatMessages).toHaveLength(2);
      expect(roomState.chatMessages?.[0]?.text).toBe("Wiadomość sprzed restartu");
      expect(roomState.chatMessages?.[1]?.audio?.mediaId).toBe(mediaId);
    }

    hub2.shutdown();
  });
});
