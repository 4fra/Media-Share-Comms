import { describe, expect, it } from "vitest";
import {
  banUserRequestSchema,
  changeServerPasswordRequestSchema,
  createRoomRequestSchema,
  joinRoomRequestSchema,
  kickUserRequestSchema,
  loginRequestSchema,
  meResponseSchema,
  registerRequestSchema,
  updateRoomSettingsRequestSchema,
} from "../src/index.js";

const SAMPLE_UUID = "550e8400-e29b-41d4-a716-446655440000";
const SAMPLE_ISO = "2026-12-16T21:00:00.000Z";

describe("Auth REST schemas", () => {
  it("accepts valid register, login, me, and changeServerPassword payloads", () => {
    expect(
      registerRequestSchema.safeParse({
        username: "Danrejk_01",
        password: "super-secret-password",
        serverPassword: "party-password",
      }).success,
    ).toBe(true);

    expect(
      loginRequestSchema.safeParse({
        username: "Danrejk_01",
        password: "super-secret-password",
      }).success,
    ).toBe(true);

    expect(
      meResponseSchema.safeParse({
        user: {
          id: SAMPLE_UUID,
          username: "Danrejk_01",
          role: "admin",
          createdAt: SAMPLE_ISO,
        },
        serverVersion: "0.1.0",
        latestClientVersion: "0.1.0",
      }).success,
    ).toBe(true);

    expect(
      changeServerPasswordRequestSchema.safeParse({
        newServerPassword: "new-party-password",
      }).success,
    ).toBe(true);
  });

  it("rejects invalid auth payloads", () => {
    // Username with spaces / too short
    expect(
      registerRequestSchema.safeParse({
        username: "a b",
        password: "super-secret-password",
        serverPassword: "party",
      }).success,
    ).toBe(false);

    // Password too short (< 8)
    expect(
      registerRequestSchema.safeParse({
        username: "valid_user",
        password: "123",
        serverPassword: "party",
      }).success,
    ).toBe(false);

    // Missing serverPassword
    expect(
      registerRequestSchema.safeParse({
        username: "valid_user",
        password: "super-secret-password",
      }).success,
    ).toBe(false);

    // Server password too short
    expect(
      changeServerPasswordRequestSchema.safeParse({
        newServerPassword: "12",
      }).success,
    ).toBe(false);
  });
});

describe("Rooms & Moderation REST schemas", () => {
  it("accepts valid room creation, join, settings, kick, and ban payloads", () => {
    const created = createRoomRequestSchema.parse({
      name: "Piątkowy chill",
      password: "tajne",
    });
    expect(created.maxClipSec).toBe(60);

    expect(
      createRoomRequestSchema.safeParse({
        name: "Krótkie memy",
        maxClipSec: 30,
      }).success,
    ).toBe(true);

    expect(joinRoomRequestSchema.safeParse({}).success).toBe(true);
    expect(joinRoomRequestSchema.safeParse({ password: "tajne" }).success).toBe(true);

    expect(
      updateRoomSettingsRequestSchema.safeParse({
        maxClipSec: 45,
        password: null,
      }).success,
    ).toBe(true);

    expect(
      kickUserRequestSchema.safeParse({
        userId: SAMPLE_UUID,
        reason: "Spam",
      }).success,
    ).toBe(true);

    expect(
      banUserRequestSchema.safeParse({
        userId: SAMPLE_UUID,
      }).success,
    ).toBe(true);
  });

  it("rejects invalid room limits and empty settings updates", () => {
    // Clip limit > 60s
    expect(
      createRoomRequestSchema.safeParse({
        name: "Za długie",
        maxClipSec: 61,
      }).success,
    ).toBe(false);

    // Clip limit < 5s
    expect(
      createRoomRequestSchema.safeParse({
        name: "Za krótkie",
        maxClipSec: 2,
      }).success,
    ).toBe(false);

    // Empty settings update
    expect(updateRoomSettingsRequestSchema.safeParse({}).success).toBe(false);

    // Non-UUID target for ban
    expect(
      banUserRequestSchema.safeParse({
        userId: "not-a-uuid",
      }).success,
    ).toBe(false);
  });
});
