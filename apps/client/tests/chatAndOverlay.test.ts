import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@media-share/shared";
import { pushWalkieTalkieOverlayItem } from "../src/components/ChatOverlayWindow";
import {
  extractDroppedFile,
  type DropDataTransferLike,
} from "../src/components/MediaComposer";
import { RetroSoundEngine } from "../src/services/retroSounds";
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

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  it("plays squelch + roger beep when AudioContext is available and no-ops safely when muted or missing", () => {
    const oscStarts: number[] = [];
    const bufferStarts: number[] = [];

    class FakeAudioContext {
      state = "running";
      currentTime = 1.0;
      sampleRate = 44100;
      destination = {};
      resume = vi.fn(async () => undefined);
      createBuffer(_channels: number, length: number) {
        const data = new Float32Array(length);
        return {
          getChannelData: () => data,
        };
      }
      createBufferSource() {
        return {
          buffer: null,
          connect: vi.fn(),
          start: (t: number) => bufferStarts.push(t),
        };
      }
      createBiquadFilter() {
        return {
          type: "bandpass",
          frequency: { value: 0 },
          Q: { value: 0 },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: "triangle",
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: (t: number) => oscStarts.push(t),
          stop: vi.fn(),
        };
      }
      createGain() {
        return {
          gain: {
            value: 1,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
    }

    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: FakeAudioContext },
      configurable: true,
      writable: true,
    });

    const engine = new RetroSoundEngine();
    engine.setSfxVolume(0.6);
    engine.playWalkieTalkieBlip();

    expect(bufferStarts).toHaveLength(1);
    expect(oscStarts).toHaveLength(2);

    // Muted should produce zero nodes
    engine.setSfxVolume(0);
    engine.playWalkieTalkieBlip();
    expect(bufferStarts).toHaveLength(1);
    expect(oscStarts).toHaveLength(2);

    // Missing AudioContext should no-op without throwing
    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
      writable: true,
    });
    const noCtxEngine = new RetroSoundEngine();
    noCtxEngine.setSfxVolume(0.8);
    expect(() => noCtxEngine.playWalkieTalkieBlip()).not.toThrow();
  });
});
