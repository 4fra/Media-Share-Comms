import {
  wsClientAuthSchema,
  wsServerPresenceUpdateSchema,
} from "@media-share/shared";
import { describe, expect, it } from "vitest";
import { toRoomMembers } from "../../src/modules/rooms/service.js";

describe("multi-device presence schemas and room member projection", () => {
  it("accepts optional deviceKind in auth and devices in presence:update", () => {
    const authParsed = wsClientAuthSchema.safeParse({
      type: "auth",
      token: "1234567890abcdef1234567890abcdef",
      clientVersion: "0.1.1",
      deviceKind: "mobile",
    });
    expect(authParsed.success).toBe(true);

    const presenceParsed = wsServerPresenceUpdateSchema.safeParse({
      type: "presence:update",
      userId: "00000000-0000-4000-8000-000000000001",
      username: "fra",
      status: "online",
      devices: ["desktop", "mobile"],
      roomId: "00000000-0000-4000-8000-000000000002",
      notifyToast: false,
      serverTimeMs: 1700000000000,
    });
    expect(presenceParsed.success).toBe(true);
  });

  it("populates devices on online members and omits them on offline members", () => {
    const joinedAt = new Date("2026-12-23T20:00:00.000Z");
    const members = toRoomMembers(
      [
        {
          userId: "u-online",
          username: "fra",
          role: "admin",
          joinedAt,
          avatarClosedPath: null,
          avatarOpenPath: null,
          avatarUpdatedAt: null,
        },
        {
          userId: "u-offline",
          username: "jan",
          role: "user",
          joinedAt,
          avatarClosedPath: null,
          avatarOpenPath: null,
          avatarUpdatedAt: null,
        },
      ],
      "u-online",
      (id) => (id === "u-online" ? "online" : "offline"),
      (id) => (id === "u-online" ? ["desktop", "mobile"] : ["desktop"]),
    );

    expect(members[0]?.username).toBe("fra");
    expect(members[0]?.devices).toEqual(["desktop", "mobile"]);
    expect(members[1]?.username).toBe("jan");
    expect(members[1]?.devices).toBeUndefined();
  });
});
