import { randomUUID } from "node:crypto";
import { PREBUFFER_LEAD_MS } from "@media-share/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from "../../src/modules/auth/index.js";
import { createRoomsService } from "../../src/modules/rooms/index.js";
import { WsHub } from "../../src/modules/ws/index.js";
import { ServerEventBus } from "../../src/types.js";
import {
  FakeWsSocket,
  InMemoryStore,
  flushMicrotasks,
} from "./helpers/in-memory-store.js";

describe("Multi-room WS membership & per-room FIFO queue", () => {
  const hubsToShutdown: WsHub[] = [];

  afterEach(() => {
    while (hubsToShutdown.length > 0) {
      hubsToShutdown.pop()?.shutdown();
    }
    vi.useRealTimers();
  });

  async function setupEnv() {
    const store = new InMemoryStore(() => Date.now());
    const { defaultRoom } = await store.seedDefaults();
    const events = new ServerEventBus();
    const hub = new WsHub({
      repo: store,
      events,
      latestClientVersion: "0.2.0",
      authTimeoutMs: 5000,
    });
    hubsToShutdown.push(hub);

    const roomsService = createRoomsService({
      repo: store,
      getCoordinator: () => hub,
      now: () => Date.now(),
    });

    async function createUserWithToken(
      username: string,
      role: "admin" | "user" = "user",
    ) {
      const id = randomUUID();
      const nowDate = new Date(Date.now());
      store.users.set(id, {
        id,
        username,
        passwordHash: await hashPassword("password1234"),
        role,
        createdAt: nowDate,
      });
      const token = generateSessionToken();
      await store.createSession(
        id,
        hashSessionToken(token),
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      );
      return {
        id,
        username,
        role,
        token,
        createdAt: nowDate.toISOString(),
      };
    }

    return { store, defaultRoom, events, hub, roomsService, createUserWithToken };
  }

  it("allows a single connection to join multiple rooms simultaneously and receive chat & videos from all of them", async () => {
    const { store, defaultRoom, events, hub, createUserWithToken } =
      await setupEnv();
    const alice = await createUserWithToken("alice", "admin");
    const bob = await createUserWithToken("bob", "user");

    const roomB = await store.createRoom({
      slug: "room-b",
      name: "Pokój B",
      passwordHash: null,
      ownerId: alice.id,
      maxClipSec: 60,
      maxVoiceSec: 60,
      fifoQueue: false,
    });

    const aliceSock = new FakeWsSocket();
    const bobSock = new FakeWsSocket();
    hub.handleConnection(aliceSock);
    hub.handleConnection(bobSock);

    aliceSock.receive({ type: "auth", token: alice.token });
    bobSock.receive({ type: "auth", token: bob.token });
    await flushMicrotasks();

    // Both join roomB WITHOUT leaving defaultRoom
    aliceSock.receive({ type: "room:join", roomId: roomB.id });
    bobSock.receive({ type: "room:join", roomId: roomB.id });
    await flushMicrotasks();

    expect(hub.getRoomOnlineCount(defaultRoom.id)).toBe(2);
    expect(hub.getRoomOnlineCount(roomB.id)).toBe(2);

    bobSock.clearMessages();

    // Chat in both rooms arrives on bobSock
    aliceSock.receive({
      type: "chat:send",
      roomId: defaultRoom.id,
      text: "Wiadomość z Głównego",
    });
    aliceSock.receive({
      type: "chat:send",
      roomId: roomB.id,
      text: "Wiadomość z Pokoju B",
    });
    await flushMicrotasks();

    const chatMsgs = bobSock.messages().filter((m) => m.type === "chat:message");
    expect(chatMsgs).toHaveLength(2);
    expect(chatMsgs.map((m) => m.message.roomId)).toEqual([
      defaultRoom.id,
      roomB.id,
    ]);

    // Videos in both rooms arrive on bobSock simultaneously
    bobSock.clearMessages();
    store.enqueueTestMedia({
      roomId: defaultRoom.id,
      submittedByUserId: alice.id,
      title: "Clip A",
      durationMs: 5000,
    });
    store.enqueueTestMedia({
      roomId: roomB.id,
      submittedByUserId: alice.id,
      title: "Clip B",
      durationMs: 5000,
    });
    events.emit("media:enqueued", { roomId: defaultRoom.id, queueEntryId: "1" });
    events.emit("media:enqueued", { roomId: roomB.id, queueEntryId: "2" });
    await flushMicrotasks(10);

    const prepares = bobSock
      .messages()
      .filter((m) => m.type === "playback:prepare");
    expect(prepares).toHaveLength(2);
    expect(new Set(prepares.map((m) => m.roomId))).toEqual(
      new Set([defaultRoom.id, roomB.id]),
    );

    // Leaving roomB stops events from roomB while keeping defaultRoom connected
    bobSock.clearMessages();
    bobSock.receive({ type: "room:leave", roomId: roomB.id });
    await flushMicrotasks();

    expect(
      bobSock.messages().some((m) => m.type === "room:left" && m.roomId === roomB.id),
    ).toBe(true);
    expect(hub.getRoomOnlineCount(defaultRoom.id)).toBe(2);
    expect(hub.getRoomOnlineCount(roomB.id)).toBe(1);

    bobSock.clearMessages();
    aliceSock.receive({
      type: "chat:send",
      roomId: roomB.id,
      text: "Tego Bob już nie dostanie",
    });
    aliceSock.receive({
      type: "chat:send",
      roomId: defaultRoom.id,
      text: "To Bob nadal dostanie",
    });
    await flushMicrotasks();

    const afterLeaveChats = bobSock
      .messages()
      .filter((m) => m.type === "chat:message");
    expect(afterLeaveChats).toHaveLength(1);
    expect(afterLeaveChats[0]?.message.roomId).toBe(defaultRoom.id);
  });

  it("ejects a kicked/banned user only from the moderated room without closing their WS connection", async () => {
    const { store, defaultRoom, hub, createUserWithToken } = await setupEnv();
    const owner = await createUserWithToken("owner", "user");
    const guest = await createUserWithToken("guest", "user");

    const roomB = await store.createRoom({
      slug: "mod-room",
      name: "Mod Room",
      passwordHash: null,
      ownerId: owner.id,
      maxClipSec: 60,
      maxVoiceSec: 60,
      fifoQueue: false,
    });

    const ownerSock = new FakeWsSocket();
    const guestSock = new FakeWsSocket();
    hub.handleConnection(ownerSock);
    hub.handleConnection(guestSock);

    ownerSock.receive({ type: "auth", token: owner.token });
    guestSock.receive({ type: "auth", token: guest.token });
    await flushMicrotasks();

    ownerSock.receive({ type: "room:join", roomId: roomB.id });
    guestSock.receive({ type: "room:join", roomId: roomB.id });
    await flushMicrotasks();

    guestSock.clearMessages();
    ownerSock.receive({
      type: "mod:kick",
      roomId: roomB.id,
      targetUserId: guest.id,
      reason: "Przerwa",
    });
    await flushMicrotasks();

    // Socket stays open and still connected to defaultRoom
    expect(guestSock.closed).toBe(false);
    expect(
      guestSock.messages().some(
        (m) =>
          m.type === "room:ejected" &&
          m.roomId === roomB.id &&
          m.action === "kicked" &&
          m.reason === "Przerwa",
      ),
    ).toBe(true);
    expect(hub.getRoomOnlineCount(roomB.id)).toBe(1);
    expect(hub.getRoomOnlineCount(defaultRoom.id)).toBe(2);
  });

  it("enforces FIFO queue strictly per room without blocking simultaneous playback in other joined rooms", async () => {
    vi.useFakeTimers();
    const T0 = 1_797_454_800_000;
    vi.setSystemTime(T0);

    const { store, events, hub, roomsService, createUserWithToken } =
      await setupEnv();
    const admin = await createUserWithToken("fifo_admin", "admin");
    const viewer = await createUserWithToken("fifo_viewer", "user");

    const fifoRoom = await store.createRoom({
      slug: "fifo-room",
      name: "FIFO Pokój",
      passwordHash: null,
      ownerId: admin.id,
      maxClipSec: 60,
      maxVoiceSec: 60,
      fifoQueue: true,
    });
    const parallelRoom = await store.createRoom({
      slug: "parallel-room",
      name: "Równoległy Pokój",
      passwordHash: null,
      ownerId: admin.id,
      maxClipSec: 60,
      maxVoiceSec: 60,
      fifoQueue: false,
    });

    const viewerSock = new FakeWsSocket();
    hub.handleConnection(viewerSock);
    viewerSock.receive({ type: "auth", token: viewer.token });
    await flushMicrotasks();

    viewerSock.receive({ type: "room:join", roomId: fifoRoom.id });
    viewerSock.receive({ type: "room:join", roomId: parallelRoom.id });
    await flushMicrotasks();
    viewerSock.clearMessages();

    // 1. Enqueue 2 clips in FIFO room -> only Clip 1 starts; Clip 2 stays queued
    const fifoClip1 = store.enqueueTestMedia({
      roomId: fifoRoom.id,
      submittedByUserId: admin.id,
      title: "FIFO Clip 1",
      durationMs: 4000,
    });
    const fifoClip2 = store.enqueueTestMedia({
      roomId: fifoRoom.id,
      submittedByUserId: admin.id,
      title: "FIFO Clip 2",
      durationMs: 4000,
    });
    events.emit("media:enqueued", {
      roomId: fifoRoom.id,
      queueEntryId: fifoClip1.queueEntry.id,
    });
    await flushMicrotasks(10);

    expect(store.queueEntries.get(fifoClip1.queueEntry.id)?.status).toBe("playing");
    expect(store.queueEntries.get(fifoClip2.queueEntry.id)?.status).toBe("queued");
    expect(hub.getRoomActivePlaybacks(fifoRoom.id)).toHaveLength(1);

    // 2. Simultaneously enqueue a clip in parallelRoom -> BOTH fifoClip1 and parallelClip1 play at the same time!
    const parallelClip1 = store.enqueueTestMedia({
      roomId: parallelRoom.id,
      submittedByUserId: admin.id,
      title: "Parallel Clip 1",
      durationMs: 4000,
    });
    events.emit("media:enqueued", {
      roomId: parallelRoom.id,
      queueEntryId: parallelClip1.queueEntry.id,
    });
    await flushMicrotasks(10);

    expect(store.queueEntries.get(parallelClip1.queueEntry.id)?.status).toBe("playing");
    expect(store.queueEntries.get(fifoClip1.queueEntry.id)?.status).toBe("playing");
    expect(store.queueEntries.get(fifoClip2.queueEntry.id)?.status).toBe("queued");

    const prepares = viewerSock
      .messages()
      .filter((m) => m.type === "playback:prepare");
    expect(prepares.map((p) => p.queueEntryId)).toEqual([
      fifoClip1.queueEntry.id,
      parallelClip1.queueEntry.id,
    ]);

    // 3. Advance time until fifoClip1 finishes -> fifoClip2 automatically starts
    viewerSock.clearMessages();
    await vi.advanceTimersByTimeAsync(PREBUFFER_LEAD_MS + 4000);
    await flushMicrotasks(10);

    expect(store.queueEntries.get(fifoClip1.queueEntry.id)?.status).toBe("played");
    expect(store.queueEntries.get(fifoClip2.queueEntry.id)?.status).toBe("playing");

    // 4. Add 2 more clips to FIFO room, then disable FIFO via roomsService -> both queued clips start immediately
    const fifoClip3 = store.enqueueTestMedia({
      roomId: fifoRoom.id,
      submittedByUserId: admin.id,
      title: "FIFO Clip 3",
      durationMs: 4000,
    });
    const fifoClip4 = store.enqueueTestMedia({
      roomId: fifoRoom.id,
      submittedByUserId: admin.id,
      title: "FIFO Clip 4",
      durationMs: 4000,
    });
    events.emit("media:enqueued", {
      roomId: fifoRoom.id,
      queueEntryId: fifoClip3.queueEntry.id,
    });
    await flushMicrotasks(10);
    expect(store.queueEntries.get(fifoClip3.queueEntry.id)?.status).toBe("queued");
    expect(store.queueEntries.get(fifoClip4.queueEntry.id)?.status).toBe("queued");

    await roomsService.updateRoomSettings(admin, fifoRoom.id, {
      fifoQueue: false,
    });
    await flushMicrotasks(10);

    expect(store.queueEntries.get(fifoClip3.queueEntry.id)?.status).toBe("playing");
    expect(store.queueEntries.get(fifoClip4.queueEntry.id)?.status).toBe("playing");
  });

  it("allows room owner and admin to delete non-default channels, forbids regular users, and broadcasts room:deleted", async () => {
    const { store, defaultRoom, hub, roomsService, createUserWithToken } =
      await setupEnv();
    const admin = await createUserWithToken("del_admin", "admin");
    const owner = await createUserWithToken("del_owner", "user");
    const stranger = await createUserWithToken("del_stranger", "user");

    const ownerRoom = await store.createRoom({
      slug: "owner-channel",
      name: "Kanał Właściciela",
      passwordHash: null,
      ownerId: owner.id,
      maxClipSec: 60,
      maxVoiceSec: 60,
      fifoQueue: false,
    });

    const ownerSock = new FakeWsSocket();
    const strangerSock = new FakeWsSocket();
    hub.handleConnection(ownerSock);
    hub.handleConnection(strangerSock);
    ownerSock.receive({ type: "auth", token: owner.token });
    strangerSock.receive({ type: "auth", token: stranger.token });
    await flushMicrotasks();

    ownerSock.receive({ type: "room:join", roomId: ownerRoom.id });
    strangerSock.receive({ type: "room:join", roomId: ownerRoom.id });
    await flushMicrotasks();

    // Default room cannot be deleted even by admin
    await expect(roomsService.deleteRoom(admin, defaultRoom.id)).rejects.toThrow(
      /domyślnego/i,
    );

    // Regular non-owner user cannot delete ownerRoom
    await expect(
      roomsService.deleteRoom(stranger, ownerRoom.id),
    ).rejects.toThrow(/założyciel|administrator/i);

    // Owner deletes ownerRoom -> removed from store and room:deleted broadcast to all clients
    strangerSock.clearMessages();
    const res = await roomsService.deleteRoom(owner, ownerRoom.id);
    expect(res).toEqual({ ok: true, roomId: ownerRoom.id });
    expect(store.rooms.has(ownerRoom.id)).toBe(false);
    expect(hub.getRoomOnlineCount(ownerRoom.id)).toBe(0);
    expect(
      strangerSock
        .messages()
        .some((m) => m.type === "room:deleted" && m.roomId === ownerRoom.id),
    ).toBe(true);
    // Stranger remains connected to defaultRoom
    expect(hub.getRoomOnlineCount(defaultRoom.id)).toBe(2);
  });
});
