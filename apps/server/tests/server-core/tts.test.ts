import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TTS_VOICE,
  buildAnnouncementText,
  createTtsService,
  registerTtsRoutes,
} from "../../src/modules/tts/index.js";

describe("TTS module", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("builds expected announcement texts for online, offline, ptt, and system events", () => {
    expect(buildAnnouncementText("online", "Chaineek")).toBe("Chaineek online");
    expect(buildAnnouncementText("offline", "Chaineek")).toBe(
      "Chaineek offline",
    );
    expect(buildAnnouncementText("ptt", "Chaineek")).toBe(
      "Chaineek has requested your attention. Agent - remain concentrated",
    );
    expect(buildAnnouncementText("online", "Agent_07-Alpha")).toBe(
      "Agent 07 Alpha online",
    );
    expect(buildAnnouncementText("system_online")).toBe("System online");
    expect(buildAnnouncementText("system_offline")).toBe("Shutting down");
  });

  it("caches synthesized audio in memory and on disk and deduplicates concurrent calls", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "msc-tts-test-"));
    tempDirs.push(cacheDir);

    const fakeAudio = Buffer.from("ID3-fake-mp3-bytes");
    const synthesizer = vi.fn(async (_text: string, _voice: string) => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return fakeAudio;
    });

    const service1 = createTtsService({ cacheDir, synthesizer });

    // Parallel requests for the same announcement should deduplicate into 1 synthesis call.
    const [a, b] = await Promise.all([
      service1.getAnnouncementAudio("online", "Chaineek"),
      service1.getAnnouncementAudio("online", "chaineek"),
    ]);
    expect(a.equals(fakeAudio)).toBe(true);
    expect(b.equals(fakeAudio)).toBe(true);
    expect(synthesizer).toHaveBeenCalledTimes(1);
    expect(synthesizer).toHaveBeenCalledWith("Chaineek online", TTS_VOICE);

    // A fresh service instance pointing to the same disk cache should not call synthesizer again.
    const service2 = createTtsService({ cacheDir, synthesizer });
    const c = await service2.getAnnouncementAudio("online", "Chaineek");
    expect(c.equals(fakeAudio)).toBe(true);
    expect(synthesizer).toHaveBeenCalledTimes(1);
  });

  it("serves authenticated /api/tts/announcement and validates parameters", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "msc-tts-route-"));
    tempDirs.push(cacheDir);

    const fakeAudio = Buffer.from("ID3-route-mp3");
    let shouldFail = false;
    const service = createTtsService({
      cacheDir,
      synthesizer: async () => {
        if (shouldFail) {
          throw new Error("upstream down");
        }
        return fakeAudio;
      },
    });

    const app = Fastify();
    registerTtsRoutes(app, service, {
      authenticateRequest: async (request) =>
        request.headers.authorization === "Bearer valid-token"
          ? {
              sessionId: "sess-1",
              user: {
                id: "00000000-0000-4000-8000-000000000001",
                username: "Tester",
                role: "user",
                createdAt: new Date().toISOString(),
              },
            }
          : null,
    });

    try {
      const unauth = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=online&username=Chaineek",
      });
      expect(unauth.statusCode).toBe(401);

      const invalid = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=invalid&username=Chaineek",
        headers: { authorization: "Bearer valid-token" },
      });
      expect(invalid.statusCode).toBe(400);

      const ok = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=ptt&username=Chaineek",
        headers: { authorization: "Bearer valid-token" },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["content-type"]).toContain("audio/mpeg");
      expect(ok.rawPayload.equals(fakeAudio)).toBe(true);

      const sysOnline = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=system_online",
        headers: { authorization: "Bearer valid-token" },
      });
      expect(sysOnline.statusCode).toBe(200);
      expect(sysOnline.rawPayload.equals(fakeAudio)).toBe(true);

      const missingUser = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=online",
        headers: { authorization: "Bearer valid-token" },
      });
      expect(missingUser.statusCode).toBe(400);

      shouldFail = true;
      const unavailable = await app.inject({
        method: "GET",
        url: "/api/tts/announcement?kind=offline&username=OtherUser",
        headers: { authorization: "Bearer valid-token" },
      });
      expect(unavailable.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});
