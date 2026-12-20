import { afterEach, describe, expect, it } from "vitest";
import type { ChatMessage } from "@media-share/shared";
import {
  computeChatOverlayTtlMs,
  pushWalkieTalkieOverlayItem,
} from "../src/components/ChatOverlayWindow";
import {
  extractDroppedFile,
  type DropDataTransferLike,
} from "../src/components/MediaComposer";
import { RETRO_SOUND_ASSETS, RetroSoundEngine } from "../src/services/retroSounds";
import { CLIENT_VERSION } from "../src/utils/mediaLimits";

function makeChatMessage(id: string, text: string, username = "ziomek"): ChatMessage {
  return {
    id,
    roomId: "11111111-1111-4111-8111-111111111111",
    sender: {
      id: "22222222-2222-4222-8222-222222222222",
      username,
    },
    text,
    createdAt: "2026-12-17T21:00:00.000Z",
  };
}

describe("extractDroppedFile (Windows & cross-browser drag & drop)", () => {
  it("extracts the first file directly from dataTransfer.files when present", () => {
    const videoFile = new File([new Uint8Array([1, 2, 3, 4])], "clip.mp4", {
      type: "video/mp4",
    });
    const transfer: DropDataTransferLike = {
      files: [videoFile],
      items: [],
    };

    expect(extractDroppedFile(transfer)).toBe(videoFile);
  });

  it("falls back to scanning dataTransfer.items for kind === 'file' when files is empty", () => {
    const imageFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "meme.png", {
      type: "image/png",
    });
    const transfer: DropDataTransferLike = {
      files: [],
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => null },
        { kind: "file", getAsFile: () => imageFile },
      ],
    };

    expect(extractDroppedFile(transfer)).toBe(imageFile);
  });

  it("returns null cleanly for null dataTransfer or non-file drops", () => {
    expect(extractDroppedFile(null)).toBeNull();
    expect(
      extractDroppedFile({
        files: [],
        items: [{ kind: "string", getAsFile: () => null }],
      }),
    ).toBeNull();
  });
});

describe("pushWalkieTalkieOverlayItem", () => {
  it("deduplicates messages by id and caps the overlay stack at 4 newest entries", () => {
    const m1 = makeChatMessage("00000000-0000-4000-8000-000000000001", "pierwsza");
    const m2 = makeChatMessage("00000000-0000-4000-8000-000000000002", "druga");
    const m3 = makeChatMessage("00000000-0000-4000-8000-000000000003", "trzecia");
    const m4 = makeChatMessage("00000000-0000-4000-8000-000000000004", "czwarta");
    const m5 = makeChatMessage("00000000-0000-4000-8000-000000000005", "piąta");

    let items: ChatMessage[] = [];
    items = pushWalkieTalkieOverlayItem(items, m1);
    items = pushWalkieTalkieOverlayItem(items, m2);
    // Duplicate m1 should not create a second card
    items = pushWalkieTalkieOverlayItem(items, m1);
    expect(items).toEqual([m1, m2]);

    items = pushWalkieTalkieOverlayItem(items, m3);
    items = pushWalkieTalkieOverlayItem(items, m4);
    items = pushWalkieTalkieOverlayItem(items, m5);

    expect(items).toHaveLength(4);
    expect(items.map((m) => m.id)).toEqual([m2.id, m3.id, m4.id, m5.id]);
  });
});

describe("computeChatOverlayTtlMs", () => {
  it("keeps short messages at the 7s minimum floor", () => {
    const shortMsg = makeChatMessage("00000000-0000-4000-8000-000000000010", "siema");
    expect(computeChatOverlayTtlMs(shortMsg)).toBe(7000);
  });

  it("scales display duration smoothly for longer and multiline messages", () => {
    const medium = makeChatMessage(
      "00000000-0000-4000-8000-000000000011",
      "Hej, widziałeś ten nowy patch? Podobno znerfili całą metę wczoraj wieczorem.",
    );
    const longSingleLine = makeChatMessage(
      "00000000-0000-4000-8000-000000000012",
      "a".repeat(220),
    );
    const longMultiline = makeChatMessage(
      "00000000-0000-4000-8000-000000000013",
      `${"a".repeat(70)}\n${"b".repeat(70)}\n${"c".repeat(80)}`,
    );

    const mediumTtl = computeChatOverlayTtlMs(medium);
    const longTtl = computeChatOverlayTtlMs(longSingleLine);
    const multilineTtl = computeChatOverlayTtlMs(longMultiline);

    expect(mediumTtl).toBeGreaterThan(7000);
    expect(longTtl).toBeGreaterThan(mediumTtl);
    expect(multilineTtl).toBeGreaterThan(longTtl);
  });

  it("caps very long text messages at 35s", () => {
    const huge = makeChatMessage(
      "00000000-0000-4000-8000-000000000014",
      "x".repeat(1200),
    );
    expect(computeChatOverlayTtlMs(huge)).toBe(35000);
  });

  it("preserves audio duration + exit buffer for voice messages", () => {
    const voiceMsg: ChatMessage = {
      ...makeChatMessage("00000000-0000-4000-8000-000000000015", ""),
      audio: {
        mediaUrl: "/media/voice.ogg",
        durationMs: 12000,
        source: "voice",
      },
    };
    expect(computeChatOverlayTtlMs(voiceMsg)).toBe(14000);
  });
});

describe("CLIENT_VERSION", () => {
  it("is a valid semver string synced from client package metadata", () => {
    expect(CLIENT_VERSION).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  });
});

describe("RetroSoundEngine.playWalkieTalkieBlip", () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "window",
  );
  const originalAudioDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "Audio",
  );

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }

    if (originalAudioDescriptor) {
      Object.defineProperty(globalThis, "Audio", originalAudioDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "Audio");
    }
  });

  it("plays bundled message-in sound asset and suppresses playback when muted", () => {
    const played: Array<{ src: string; volume: number }> = [];

    class FakeAudio {
      src: string;
      volume = 1;
      constructor(src: string) {
        this.src = src;
      }
      play() {
        played.push({ src: this.src, volume: this.volume });
        return Promise.resolve();
      }
    }

    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "Audio", {
      value: FakeAudio,
      configurable: true,
      writable: true,
    });

    const engine = new RetroSoundEngine();
    engine.setSfxVolume(0.6);
    engine.playWalkieTalkieBlip();

    expect(played).toHaveLength(1);
    expect(played[0]?.src).toBe(RETRO_SOUND_ASSETS.messageIn);
    expect(played[0]?.volume).toBeCloseTo(0.6, 5);

    // Muted should produce zero play calls
    engine.setSfxVolume(0);
    engine.playWalkieTalkieBlip();
    expect(played).toHaveLength(1);

    // Missing Audio should no-op without throwing
    Reflect.deleteProperty(globalThis, "Audio");
    const noAudioEngine = new RetroSoundEngine();
    noAudioEngine.setSfxVolume(0.8);
    expect(() => noAudioEngine.playWalkieTalkieBlip()).not.toThrow();
  });
});
