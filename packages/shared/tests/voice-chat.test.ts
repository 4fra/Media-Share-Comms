import { describe, expect, it } from "vitest";
import {
  chatMessageSchema,
  createRoomRequestSchema,
  roomSummarySchema,
  updateRoomSettingsRequestSchema,
} from "../src/index.js";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";
const VALID_ISO = "2026-12-20T18:00:00.000Z";

describe("Voice chat & room maxVoiceSec schemas", () => {
  it("accepts audio-only chat messages and audio messages with caption", () => {
    const audioOnly = chatMessageSchema.parse({
      id: VALID_UUID,
      roomId: VALID_UUID,
      sender: { id: VALID_UUID, username: "operator" },
      text: "",
      audio: {
        mediaId: VALID_UUID,
        mediaUrl: `/api/media/${VALID_UUID}`,
        mimeType: "audio/webm",
        durationMs: 4200,
        title: "Głosówka",
        waveform: [0.2, 0.8, 0.5],
      },
      createdAt: VALID_ISO,
    });
    expect(audioOnly.audio?.durationMs).toBe(4200);
    expect(audioOnly.text).toBe("");

    const withCaption = chatMessageSchema.parse({
      id: VALID_UUID,
      roomId: VALID_UUID,
      sender: { id: VALID_UUID, username: "operator" },
      text: "Sprawdź to nagranie",
      audio: {
        mediaId: VALID_UUID,
        mediaUrl: `/api/media/${VALID_UUID}`,
        mimeType: "audio/webm",
        durationMs: 9500,
      },
      createdAt: VALID_ISO,
    });
    expect(withCaption.text).toBe("Sprawdź to nagranie");
  });

  it("rejects empty chat message with neither text nor audio", () => {
    const res = chatMessageSchema.safeParse({
      id: VALID_UUID,
      roomId: VALID_UUID,
      sender: { id: VALID_UUID, username: "operator" },
      text: "   ",
      createdAt: VALID_ISO,
    });
    expect(res.success).toBe(false);
  });

  it("validates configurable maxVoiceSec on room schemas", () => {
    const createParsed = createRoomRequestSchema.parse({
      name: "Radio Alfa",
      maxClipSec: 45,
      maxVoiceSec: 25,
    });
    expect(createParsed.maxVoiceSec).toBe(25);

    const updateOnlyVoice = updateRoomSettingsRequestSchema.parse({
      maxVoiceSec: 15,
    });
    expect(updateOnlyVoice.maxVoiceSec).toBe(15);

    const summary = roomSummarySchema.parse({
      id: VALID_UUID,
      slug: "radio-alfa",
      name: "Radio Alfa",
      isDefault: false,
      hasPassword: false,
      ownerId: VALID_UUID,
      maxClipSec: 45,
      maxVoiceSec: 25,
      memberCount: 3,
      createdAt: VALID_ISO,
    });
    expect(summary.maxVoiceSec).toBe(25);

    expect(
      createRoomRequestSchema.safeParse({ name: "Bad", maxVoiceSec: 2 }).success,
    ).toBe(false);
    expect(
      createRoomRequestSchema.safeParse({ name: "Bad", maxVoiceSec: 120 })
        .success,
    ).toBe(false);
  });
});
