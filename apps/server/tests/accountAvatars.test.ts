import { describe, expect, it } from "vitest";
import {
  buildUserAvatarUrls,
  detectAvatarFormatFromMagicBytes,
} from "../src/modules/auth/avatars.js";
import { createAuthService } from "../src/modules/auth/service.js";
import type {
  AuthRepository,
  AuthUserRecord,
} from "../src/modules/auth/repository.js";

function createInMemoryAuthRepo(initialUsers: AuthUserRecord[]): AuthRepository {
  const users = new Map<string, AuthUserRecord>(
    initialUsers.map((u) => [u.id, { ...u }]),
  );

  return {
    async getServerJoinPasswordHash() {
      return null;
    },
    async updateServerJoinPasswordHash(_hash, _by, updatedAt) {
      return updatedAt;
    },
    async findUserByUsername(username) {
      for (const u of users.values()) {
        if (u.username === username) {
          return u;
        }
      }
      return null;
    },
    async findUserById(userId) {
      const u = users.get(userId);
      if (!u) return null;
      const { passwordHash: _pw, ...rest } = u;
      return rest;
    },
    async updateUsername(userId, username) {
      for (const u of users.values()) {
        if (u.username === username && u.id !== userId) {
          return { conflict: true };
        }
      }
      const target = users.get(userId);
      if (!target) return null;
      target.username = username;
      const { passwordHash: _pw, ...rest } = target;
      return rest;
    },
    async updateUserAvatarPath(userId, phase, filePath, updatedAt) {
      const target = users.get(userId);
      if (!target) return null;
      const previousPath =
        phase === "closed"
          ? (target.avatarClosedPath ?? null)
          : (target.avatarOpenPath ?? null);
      if (phase === "closed") {
        target.avatarClosedPath = filePath;
      } else {
        target.avatarOpenPath = filePath;
      }
      target.avatarUpdatedAt = updatedAt;
      const { passwordHash: _pw, ...rest } = target;
      return { user: rest, previousPath };
    },
    async findSessionWithUser() {
      return null;
    },
    async createSession() {
      return { id: "00000000-0000-0000-0000-000000000099" };
    },
    async deleteSession() {},
    async registerUserWithFirstAdminRule() {
      return { conflict: true };
    },
  };
}

describe("Account profile & avatar helpers", () => {
  it("detects PNG, JPEG, and WebP magic bytes and rejects GIF/text", () => {
    expect(
      detectAvatarFormatFromMagicBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toEqual({ mimeType: "image/png", extension: "png" });

    expect(
      detectAvatarFormatFromMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    ).toEqual({ mimeType: "image/jpeg", extension: "jpg" });

    expect(
      detectAvatarFormatFromMagicBytes(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toEqual({ mimeType: "image/webp", extension: "webp" });

    // GIF89a should be rejected for static avatars
    expect(
      detectAvatarFormatFromMagicBytes(
        new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
      ),
    ).toBeNull();
  });

  it("builds versioned avatar URLs when paths are present and null otherwise", () => {
    const ts = new Date("2026-12-20T21:00:00.000Z");
    const urls = buildUserAvatarUrls({
      id: "11111111-1111-4111-8111-111111111111",
      avatarClosedPath: "avatars/a.png",
      avatarOpenPath: null,
      avatarUpdatedAt: ts,
    });
    expect(urls.avatarClosedUrl).toBe(
      `/api/avatars/11111111-1111-4111-8111-111111111111/closed?v=${ts.getTime()}`,
    );
    expect(urls.avatarOpenUrl).toBeNull();
  });

  it("updates username and rejects duplicate usernames with 409 USERNAME_TAKEN", async () => {
    const repo = createInMemoryAuthRepo([
      {
        id: "11111111-1111-4111-8111-111111111111",
        username: "Wiktor",
        passwordHash: "hash",
        role: "admin",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        username: "Marek",
        passwordHash: "hash",
        role: "user",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ]);
    const service = createAuthService(repo, {
      sessionTtlDays: 7,
      latestClientVersion: "1.0.0",
      now: () => 1_797_800_000_000,
    });

    await expect(
      service.updateProfile("11111111-1111-4111-8111-111111111111", "Marek"),
    ).rejects.toMatchObject({ statusCode: 409, code: "USERNAME_TAKEN" });

    const res = await service.updateProfile(
      "11111111-1111-4111-8111-111111111111",
      "Wiktor_New",
    );
    expect(res.user.username).toBe("Wiktor_New");
  });

  it("updates and resets closed/open avatar paths and returns previous path for cleanup", async () => {
    const repo = createInMemoryAuthRepo([
      {
        id: "11111111-1111-4111-8111-111111111111",
        username: "Wiktor",
        passwordHash: "hash",
        role: "admin",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ]);
    const service = createAuthService(repo, {
      sessionTtlDays: 7,
      latestClientVersion: "1.0.0",
      now: () => 1_797_800_000_000,
    });

    const first = await service.updateAvatar(
      "11111111-1111-4111-8111-111111111111",
      "closed",
      "avatars/u1-closed-1.webp",
    );
    expect(first.previousPath).toBeNull();
    expect(first.user.avatarClosedUrl).toBe(
      "/api/avatars/11111111-1111-4111-8111-111111111111/closed?v=1797800000000",
    );
    expect(first.user.avatarOpenUrl).toBeNull();

    const replaced = await service.updateAvatar(
      "11111111-1111-4111-8111-111111111111",
      "closed",
      null,
    );
    expect(replaced.previousPath).toBe("avatars/u1-closed-1.webp");
    expect(replaced.user.avatarClosedUrl).toBeNull();
  });
});
