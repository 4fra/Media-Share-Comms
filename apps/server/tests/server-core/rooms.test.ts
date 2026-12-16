import {
  authResponseSchema,
  createRoomResponseSchema,
  joinRoomResponseSchema,
  listRoomsResponseSchema,
  moderationActionResponseSchema,
  updateRoomSettingsResponseSchema,
} from "@media-share/shared";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import {
  createAuthService,
  registerAuthRoutes,
} from "../../src/modules/auth/index.js";
import {
  canModerateRoom,
  canTargetForModeration,
  clampRoomMaxClipSec,
  createRoomsService,
  registerRoomsRoutes,
  slugifyRoomName,
} from "../../src/modules/rooms/index.js";
import { WsHub } from "../../src/modules/ws/index.js";
import { ServerEventBus, type ServerAuthBridge } from "../../src/types.js";
import {
  FakeWsSocket,
  InMemoryStore,
  flushMicrotasks,
} from "./helpers/in-memory-store.js";

describe("room permissions & helpers", () => {
  it("enforces owner/admin moderation permissions and protects server admins", () => {
    const admin = { id: "a1", role: "admin" as const };
    const owner = { id: "u1", role: "user" as const };
    const regular = { id: "u2", role: "user" as const };
    const room = { ownerId: owner.id };

    expect(canModerateRoom(admin, room)).toBe(true);
    expect(canModerateRoom(owner, room)).toBe(true);
    expect(canModerateRoom(regular, room)).toBe(false);

    // Owner can moderate regular user
    expect(canTargetForModeration(owner, regular, room)).toEqual({
      allowed: true,
    });
    // Admin can moderate room owner
    expect(canTargetForModeration(admin, owner, room)).toEqual({
      allowed: true,
    });
    // Regular user cannot moderate anyone
    expect(canTargetForModeration(regular, owner, room)).toMatchObject({
      allowed: false,
      statusCode: 403,
      code: "FORBIDDEN",
    });
    // Neither owner nor admin can kick/ban a server admin
    expect(canTargetForModeration(owner, admin, room)).toMatchObject({
      allowed: false,
      statusCode: 403,
      code: "CANNOT_MODERATE_ADMIN",
    });
    // Cannot self-kick/ban
    expect(canTargetForModeration(owner, owner, room)).toMatchObject({
      allowed: false,
      statusCode: 400,
      code: "CANNOT_MODERATE_SELF",
    });
  });

  it("clamps maxClipSec to 5..60 and slugifies Polish room names cleanly", () => {
    expect(clampRoomMaxClipSec(1)).toBe(5);
    expect(clampRoomMaxClipSec(30)).toBe(30);
    expect(clampRoomMaxClipSec(120)).toBe(60);

    expect(slugifyRoomName("Główny")).toBe("glowny");
    expect(slugifyRoomName("Wieczorne Klipy 2026!")).toBe(
      "wieczorne-klipy-2026",
    );
    expect(slugifyRoomName("!!!")).toBe("room");
  });
});

describe("Rooms & Moderation REST module", () => {
  const openCleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (openCleanups.length > 0) {
      const cleanup = openCleanups.pop();
      if (cleanup) {
        await cleanup();
      }
    }
  });

  async function setupRoomsApp() {
    let fakeNow = 1_797_454_800_000;
    const getNow = () => fakeNow;
    const store = new InMemoryStore(getNow);
    const seeded = await store.seedDefaults({
      serverPassword: "join-secret-123",
    });
    const events = new ServerEventBus();
    const hub = new WsHub({
      repo: store,
      events,
      latestClientVersion: "0.1.0",
      now: getNow,
    });

    const app = Fastify({ logger: false });
    const authBridge: ServerAuthBridge = {
      authenticateRequest: async () => null,
    };

    const authService = createAuthService(store, {
      sessionTtlDays: 30,
      latestClientVersion: "0.1.0",
      now: getNow,
    });
    const roomsService = createRoomsService({
      repo: store,
      getCoordinator: () => hub,
      now: getNow,
    });

    registerAuthRoutes(app, authService, authBridge);
    registerRoomsRoutes(app, roomsService, authBridge);
    await app.ready();

    openCleanups.push(async () => {
      hub.shutdown();
      await app.close();
    });

    async function registerUser(username: string) {
      fakeNow += 1000;
      const res = await app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: {
          username,
          password: "password1234",
          serverPassword: "join-secret-123",
        },
      });
      expect(res.statusCode).toBe(201);
      return authResponseSchema.parse(res.json());
    }

    return {
      app,
      store,
      hub,
      events,
      defaultRoom: seeded.defaultRoom,
      registerUser,
      advanceClock: (ms: number) => {
        fakeNow += ms;
      },
    };
  }

  it("lists rooms with Główny first, creates open/locked rooms, validates join passwords, and updates settings", async () => {
    const { app, hub, registerUser, advanceClock } = await setupRoomsApp();

    const admin = await registerUser("admin_boss");
    const owner = await registerUser("room_creator");
    const guest = await registerUser("guest_buddy");

    // Connect admin + guest via WS so Główny has live online count = 2
    const adminWs = new FakeWsSocket();
    const guestWs = new FakeWsSocket();
    const guestWs2 = new FakeWsSocket(); // duplicate tab should count as 1 user
    hub.handleConnection(adminWs);
    hub.handleConnection(guestWs);
    hub.handleConnection(guestWs2);
    adminWs.receive({ type: "auth", token: admin.token });
    guestWs.receive({ type: "auth", token: guest.token });
    guestWs2.receive({ type: "auth", token: guest.token });
    await flushMicrotasks();

    // Create open room
    advanceClock(1000);
    const openRoomRes = await app.inject({
      method: "POST",
      url: "/api/rooms",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: "Chill Zone", maxClipSec: 45 },
    });
    expect(openRoomRes.statusCode).toBe(201);
    const openRoom = createRoomResponseSchema.parse(openRoomRes.json()).room;
    expect(openRoom.hasPassword).toBe(false);
    expect(openRoom.ownerId).toBe(owner.user.id);
    expect(openRoom.maxClipSec).toBe(45);

    // Create password-protected room with same name -> gets unique slug
    advanceClock(1000);
    const lockedRoomRes = await app.inject({
      method: "POST",
      url: "/api/rooms",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: {
        name: "Chill Zone",
        password: "secret-club",
        maxClipSec: 20,
      },
    });
    expect(lockedRoomRes.statusCode).toBe(201);
    const lockedRoom = createRoomResponseSchema.parse(
      lockedRoomRes.json(),
    ).room;
    expect(lockedRoom.hasPassword).toBe(true);
    expect(lockedRoom.slug).not.toBe(openRoom.slug);

    // GET /api/rooms orders isDefault first, then createdAt ascending, with live counts
    const listRes = await app.inject({
      method: "GET",
      url: "/api/rooms",
      headers: { authorization: `Bearer ${guest.token}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRoomsResponseSchema.parse(listRes.json());
    expect(listBody.rooms.map((r) => r.name)).toEqual([
      "Główny",
      "Chill Zone",
      "Chill Zone",
    ]);
    expect(listBody.rooms[0]?.isDefault).toBe(true);
    expect(listBody.rooms[0]?.memberCount).toBe(2);

    // Guest joining password-protected room without password -> 403
    const joinNoPw = await app.inject({
      method: "POST",
      url: `/api/rooms/${lockedRoom.id}/join`,
      headers: { authorization: `Bearer ${guest.token}` },
      payload: {},
    });
    expect(joinNoPw.statusCode).toBe(403);

    // Guest joining with wrong password -> 403
    const joinWrongPw = await app.inject({
      method: "POST",
      url: `/api/rooms/${lockedRoom.id}/join`,
      headers: { authorization: `Bearer ${guest.token}` },
      payload: { password: "nope" },
    });
    expect(joinWrongPw.statusCode).toBe(403);

    // Admin bypasses room password
    const adminJoin = await app.inject({
      method: "POST",
      url: `/api/rooms/${lockedRoom.id}/join`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {},
    });
    expect(adminJoin.statusCode).toBe(200);

    // Guest succeeds with right password and sees live presence
    const guestJoin = await app.inject({
      method: "POST",
      url: `/api/rooms/${lockedRoom.id}/join`,
      headers: { authorization: `Bearer ${guest.token}` },
      payload: { password: "secret-club" },
    });
    expect(guestJoin.statusCode).toBe(200);
    const joinedData = joinRoomResponseSchema.parse(guestJoin.json());
    const guestMember = joinedData.members.find(
      (m) => m.userId === guest.user.id,
    );
    const ownerMember = joinedData.members.find(
      (m) => m.userId === owner.user.id,
    );
    expect(guestMember?.status).toBe("online");
    expect(ownerMember?.isRoomOwner).toBe(true);
    expect(ownerMember?.status).toBe("offline");

    // Regular guest cannot PATCH room settings -> 403
    const guestPatch = await app.inject({
      method: "PATCH",
      url: `/api/rooms/${lockedRoom.id}/settings`,
      headers: { authorization: `Bearer ${guest.token}` },
      payload: { name: "Hacked" },
    });
    expect(guestPatch.statusCode).toBe(403);

    // Owner updates name, maxClipSec, and clears password (null -> open room)
    const ownerPatch = await app.inject({
      method: "PATCH",
      url: `/api/rooms/${lockedRoom.id}/settings`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: "Now Open", maxClipSec: 15, password: null },
    });
    expect(ownerPatch.statusCode).toBe(200);
    const updated = updateRoomSettingsResponseSchema.parse(
      ownerPatch.json(),
    ).room;
    expect(updated.name).toBe("Now Open");
    expect(updated.maxClipSec).toBe(15);
    expect(updated.hasPassword).toBe(false);

    // Guest can now join without password
    const rejoinOpen = await app.inject({
      method: "POST",
      url: `/api/rooms/${lockedRoom.id}/join`,
      headers: { authorization: `Bearer ${guest.token}` },
    });
    expect(rejoinOpen.statusCode).toBe(200);
  });

  it("enforces moderation permissions and triggers live WS skip, clear-queue, kick, and ban", async () => {
    const { app, store, hub, events, registerUser } = await setupRoomsApp();

    const admin = await registerUser("global_admin");
    const owner = await registerUser("room_owner");
    const userA = await registerUser("troublemaker");
    const userB = await registerUser("bystander");

    // Owner creates custom room
    const roomRes = await app.inject({
      method: "POST",
      url: "/api/rooms",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: "Meme Arena" },
    });
    const room = createRoomResponseSchema.parse(roomRes.json()).room;

    // Connect all 4 via WS and join Meme Arena
    const adminWs = new FakeWsSocket();
    const ownerWs = new FakeWsSocket();
    const userAWs = new FakeWsSocket();
    const userBWs = new FakeWsSocket();
    for (const [sock, auth] of [
      [adminWs, admin],
      [ownerWs, owner],
      [userAWs, userA],
      [userBWs, userB],
    ] as const) {
      hub.handleConnection(sock);
      sock.receive({ type: "auth", token: auth.token });
      sock.receive({ type: "room:join", roomId: room.id });
    }
    await flushMicrotasks(12);
    ownerWs.clearMessages();
    userAWs.clearMessages();
    userBWs.clearMessages();

    // Enqueue 3 clips into Meme Arena
    const clip1 = store.enqueueTestMedia({
      roomId: room.id,
      submittedByUserId: userA.user.id,
      title: "Clip 1",
      durationMs: 10_000,
    });
    const clip2 = store.enqueueTestMedia({
      roomId: room.id,
      submittedByUserId: userB.user.id,
      title: "Clip 2",
      durationMs: 10_000,
    });
    const clip3 = store.enqueueTestMedia({
      roomId: room.id,
      submittedByUserId: owner.user.id,
      title: "Clip 3",
      durationMs: 10_000,
    });
    events.emit("media:enqueued", {
      roomId: room.id,
      queueEntryId: clip1.queueEntry.id,
    });
    await flushMicrotasks(10);

    expect(hub.getRoomNowPlaying(room.id)?.queueEntryId).toBe(
      clip1.queueEntry.id,
    );

    // Regular user rejected with 403 on all moderation endpoints
    for (const [path, payload] of [
      [`/api/rooms/${room.id}/moderation/skip`, {}],
      [`/api/rooms/${room.id}/moderation/clear-queue`, undefined],
      [`/api/rooms/${room.id}/moderation/kick`, { userId: userA.user.id }],
      [`/api/rooms/${room.id}/moderation/ban`, { userId: userA.user.id }],
    ] as const) {
      const forbidden = await app.inject({
        method: "POST",
        url: path,
        headers: { authorization: `Bearer ${userB.token}` },
        payload,
      });
      expect(forbidden.statusCode).toBe(403);
    }

    // Room owner CANNOT kick or ban global server admin
    const kickAdmin = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/kick`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { userId: admin.user.id },
    });
    expect(kickAdmin.statusCode).toBe(403);
    expect(kickAdmin.json().error.code).toBe("CANNOT_MODERATE_ADMIN");

    const banAdmin = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/ban`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { userId: admin.user.id },
    });
    expect(banAdmin.statusCode).toBe(403);

    // Owner skips active clip -> Clip 1 skipped, Clip 2 starts immediately
    ownerWs.clearMessages();
    const skipRes = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/skip`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: {},
    });
    expect(skipRes.statusCode).toBe(200);
    expect(moderationActionResponseSchema.parse(skipRes.json())).toEqual({
      ok: true,
      roomId: room.id,
    });
    expect(store.queueEntries.get(clip1.queueEntry.id)?.status).toBe("skipped");
    expect(hub.getRoomNowPlaying(room.id)?.queueEntryId).toBe(
      clip2.queueEntry.id,
    );
    const skipEvents = ownerWs.messages();
    expect(skipEvents.some((m) => m.type === "playback:skip")).toBe(true);
    expect(
      skipEvents.some(
        (m) =>
          m.type === "playback:prepare" &&
          m.queueEntryId === clip2.queueEntry.id,
      ),
    ).toBe(true);

    // Server admin clears queue -> Clip 2 and Clip 3 marked skipped, playback:clear + queue:state([])
    ownerWs.clearMessages();
    const clearRes = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/clear-queue`,
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(clearRes.statusCode).toBe(200);
    expect(hub.getRoomNowPlaying(room.id)).toBeNull();
    expect(store.queueEntries.get(clip2.queueEntry.id)?.status).toBe("skipped");
    expect(store.queueEntries.get(clip3.queueEntry.id)?.status).toBe("skipped");
    const clearEvents = ownerWs.messages();
    expect(clearEvents.some((m) => m.type === "playback:clear")).toBe(true);
    expect(
      clearEvents.some(
        (m) => m.type === "queue:state" && m.queue.length === 0,
      ),
    ).toBe(true);

    // Owner kicks userB -> removed from room_members and WS socket closed with ROOM_KICKED
    userBWs.clearMessages();
    const kickRes = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/kick`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { userId: userB.user.id, reason: "Too loud" },
    });
    expect(kickRes.statusCode).toBe(200);
    expect(await store.isRoomMember(room.id, userB.user.id)).toBe(false);
    expect(userBWs.closed).toBe(true);
    expect(userBWs.closeCode).toBe(4003);
    expect(
      userBWs
        .messages()
        .some((m) => m.type === "error" && m.code === "ROOM_KICKED"),
    ).toBe(true);

    // Kicked user CAN still rejoin an open room
    const rejoinAfterKick = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/join`,
      headers: { authorization: `Bearer ${userB.token}` },
    });
    expect(rejoinAfterKick.statusCode).toBe(200);

    // Admin bans userA -> added to room_bans, removed from room_members, WS socket closed
    userAWs.clearMessages();
    const banRes = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/moderation/ban`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { userId: userA.user.id, reason: "Spam" },
    });
    expect(banRes.statusCode).toBe(200);
    expect(await store.isUserBanned(room.id, userA.user.id)).toBe(true);
    expect(await store.isRoomMember(room.id, userA.user.id)).toBe(false);
    expect(userAWs.closed).toBe(true);
    expect(
      userAWs
        .messages()
        .some((m) => m.type === "error" && m.code === "ROOM_BANNED"),
    ).toBe(true);

    // Banned user cannot rejoin room via REST (403)
    const bannedJoin = await app.inject({
      method: "POST",
      url: `/api/rooms/${room.id}/join`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    expect(bannedJoin.statusCode).toBe(403);
    expect(bannedJoin.json().error.code).toBe("ROOM_BANNED");
  });
});
