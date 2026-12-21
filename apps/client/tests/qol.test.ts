import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RETRO_SOUND_ASSETS,
  RetroSoundEngine,
  type RetroSoundId,
} from "../src/services/retroSounds";
import {
  DEFAULT_SFX_VOLUME,
  applyDocumentTheme,
  loadSfxVolume,
  loadTheme,
  saveSfxVolume,
  saveTheme,
} from "../src/services/storage";
import {
  extractPastedMedia,
  type ClipboardDataLike,
} from "../src/utils/clipboardMedia";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("extractPastedMedia (Ctrl+V composer helper)", () => {
  it("extracts a pasted image File from clipboard items and normalizes missing names", () => {
    const pngBlob = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "", {
      type: "image/png",
    });
    const clipboard: ClipboardDataLike = {
      items: [
        {
          kind: "file",
          type: "image/png",
          getAsFile: () => pngBlob,
        },
      ],
    };

    const result = extractPastedMedia(clipboard);
    expect(result.kind).toBe("file");
    if (result.kind === "file") {
      expect(result.file.name).toBe("clipboard-image.png");
      expect(result.file.type).toBe("image/png");
    }
  });

  it("extracts an animated GIF or video file from clipboard.files preserving filename", () => {
    const gifFile = new File([new Uint8Array([0x47, 0x49, 0x46, 0x38])], "reaction.gif", {
      type: "image/gif",
    });
    const clipboard: ClipboardDataLike = {
      files: [gifFile],
    };

    const result = extractPastedMedia(clipboard);
    expect(result.kind).toBe("file");
    if (result.kind === "file") {
      expect(result.file.name).toBe("reaction.gif");
    }
  });

  it("extracts a pasted audio file from clipboard.items and normalizes missing names", () => {
    const mp3Blob = new File([new Uint8Array([0x49, 0x44, 0x33])], "", {
      type: "audio/mpeg",
    });
    const clipboard: ClipboardDataLike = {
      items: [
        {
          kind: "file",
          type: "audio/mpeg",
          getAsFile: () => mp3Blob,
        },
      ],
    };

    const result = extractPastedMedia(clipboard);
    expect(result.kind).toBe("file");
    if (result.kind === "file") {
      expect(result.file.name).toBe("clipboard-audio.mp3");
      expect(result.file.type).toBe("audio/mpeg");
    }
  });

  it("extracts an audio file from clipboard.files by extension when MIME type is empty", () => {
    const wavFile = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], "sound.wav", {
      type: "",
    });
    const clipboard: ClipboardDataLike = {
      files: [wavFile],
    };

    const result = extractPastedMedia(clipboard);
    expect(result.kind).toBe("file");
    if (result.kind === "file") {
      expect(result.file.name).toBe("sound.wav");
    }
  });

  it("ignores non-media files (e.g. text/plain or PDF) and falls back cleanly", () => {
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "doc.pdf", {
      type: "application/pdf",
    });
    const clipboard: ClipboardDataLike = {
      files: [pdfFile],
      getData: () => "https://youtu.be/dQw4w9WgXcQ",
    };

    const result = extractPastedMedia(clipboard);
    expect(result).toEqual({
      kind: "link",
      url: "https://youtu.be/dQw4w9WgXcQ",
    });
  });

  it("extracts supported URLs from YouTube, TikTok, Reddit, Facebook, and Instagram including shortlinks", () => {
    const supported = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://vm.tiktok.com/ZNe123456/",
      "https://redd.it/abc123",
      "https://fb.watch/xyz987/",
      "https://www.instagram.com/reel/C1abcDEF234/",
      "https://instagr.am/p/C1abcDEF234/",
    ];

    for (const url of supported) {
      const clipboard: ClipboardDataLike = {
        getData: () => `  ${url}  `,
      };
      expect(extractPastedMedia(clipboard)).toEqual({ kind: "link", url });
    }
  });

  it("rejects unsupported domains, plain prose, and multiline text", () => {
    const rejectedInputs = [
      "just some random chat text",
      "https://example.com/video.mp4",
      "http://localhost:3000/test.webm",
      "https://youtu.be/abc\nsecond line",
      "",
    ];

    for (const text of rejectedInputs) {
      const clipboard: ClipboardDataLike = {
        getData: () => text,
      };
      expect(extractPastedMedia(clipboard)).toEqual({ kind: "none" });
    }
  });
});

describe("Theme & SFX volume persistence", () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }

    if (originalDocumentDescriptor) {
      Object.defineProperty(globalThis, "document", originalDocumentDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
  });

  function installDomStubs() {
    const mem = createMemoryStorage();
    const dataset: Record<string, string | undefined> = {};
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: mem },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "document", {
      value: { documentElement: { dataset } },
      configurable: true,
      writable: true,
    });
    return { dataset };
  }

  it("defaults to vista theme, persists dark/vista toggle, and sets data-theme", () => {
    const { dataset } = installDomStubs();

    expect(loadTheme()).toBe("vista");
    saveTheme("dark");
    expect(loadTheme()).toBe("dark");
    applyDocumentTheme("dark");
    expect(dataset.theme).toBe("dark");

    saveTheme("vista");
    expect(loadTheme()).toBe("vista");
    applyDocumentTheme("vista");
    expect(dataset.theme).toBe("vista");
  });

  it("persists and clamps independent SFX volume between 0 and 1", () => {
    installDomStubs();

    expect(loadSfxVolume()).toBe(DEFAULT_SFX_VOLUME);
    saveSfxVolume(0.35);
    expect(loadSfxVolume()).toBe(0.35);

    saveSfxVolume(2.5);
    expect(loadSfxVolume()).toBe(1);

    saveSfxVolume(-0.4);
    expect(loadSfxVolume()).toBe(0);
  });
});

describe("RetroSoundEngine (bundled WAV/MP3 playback)", () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const originalAudioDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Audio");

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }

    if (originalFetchDescriptor) {
      Object.defineProperty(globalThis, "fetch", originalFetchDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "fetch");
    }

    if (originalAudioDescriptor) {
      Object.defineProperty(globalThis, "Audio", originalAudioDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "Audio");
    }
  });

  it("maps all UI sound IDs to bundled WAV/MP3 assets", () => {
    const ids: RetroSoundId[] = [
      "buddyOnline",
      "buddyOffline",
      "messageIn",
      "messageOut",
      "hologramIn",
      "hologramOut",
      "roomSwitch",
      "ptt",
      "ack",
      "call1",
      "call2",
      "call3",
      "subscribe",
      "volumeClick",
      "click",
      "errorBonk",
    ];
    for (const id of ids) {
      expect(typeof RETRO_SOUND_ASSETS[id]).toBe("string");
      expect(RETRO_SOUND_ASSETS[id]).toMatch(
        /\.(?:wav|mp3)(?:$|\?)|^data:audio\/(?:wav|mpeg)/,
      );
    }
  });

  it("clamps SFX volume and suppresses all playback when muted (0)", () => {
    const fetchSpy = vi.fn();
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: vi.fn() },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "fetch", {
      value: fetchSpy,
      configurable: true,
      writable: true,
    });

    const engine = new RetroSoundEngine();
    engine.setSfxVolume(1.5);
    expect(engine.getSfxVolume()).toBe(1);
    engine.setSfxVolume(-1);
    expect(engine.getSfxVolume()).toBe(0);

    engine.playBuddyOnline();
    engine.playBuddyOffline();
    engine.playMessageIn();
    engine.playMessageOut();
    engine.playHologramIn();
    engine.playHologramOut();
    engine.playRoomSwitch();
    engine.playPtt();
    engine.playClick();
    engine.playSuccess();
    engine.playErrorBonk();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("decodes, caches, and plays WAV buffers via Web Audio API without re-fetching", async () => {
    const starts: number[] = [];
    const gains: number[] = [];
    const decodeSpy = vi.fn(async (buf: ArrayBuffer) => ({
      duration: 0.6,
      byteLength: buf.byteLength,
    }));

    class FakeAudioContext {
      state = "running";
      destination = {};
      resume = vi.fn(async () => undefined);
      decodeAudioData = decodeSpy;
      createBufferSource() {
        return {
          buffer: null,
          connect: vi.fn(),
          start: (when: number) => {
            starts.push(when);
          },
        };
      }
      createGain() {
        const node = {
          gain: { value: 1 },
          connect: vi.fn(),
        };
        gains.push(0);
        Object.defineProperty(node.gain, "value", {
          get() {
            return gains[gains.length - 1] ?? 1;
          },
          set(v: number) {
            gains[gains.length - 1] = v;
          },
        });
        return node;
      }
    }

    const fetchedUrls: string[] = [];
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: FakeAudioContext },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "fetch", {
      value: vi.fn(async (url: string) => {
        fetchedUrls.push(url);
        return {
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(16),
        };
      }),
      configurable: true,
      writable: true,
    });

    const engine = new RetroSoundEngine();
    engine.setSfxVolume(0.5);
    engine.playClick();

    await vi.waitFor(() => {
      expect(starts.length).toBe(1);
    });
    expect(gains[0]).toBeCloseTo(0.35, 5);

    const fetchCountAfterWarmup = fetchedUrls.length;
    engine.playClick();
    engine.playSuccess();
    await vi.waitFor(() => {
      expect(starts.length).toBe(3);
    });
    // Cached buffers should not trigger additional fetches
    expect(fetchedUrls.length).toBe(fetchCountAfterWarmup);
  });

  it("falls back to HTMLAudioElement when AudioContext is unavailable", () => {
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
    engine.setSfxVolume(0.8);
    engine.playBuddyOnline();

    expect(played).toHaveLength(1);
    expect(played[0]?.src).toBe(RETRO_SOUND_ASSETS.buddyOnline);
    expect(played[0]?.volume).toBeCloseTo(0.8, 5);
  });
});
