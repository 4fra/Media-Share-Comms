import { afterEach, describe, expect, it } from "vitest";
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

  it("extracts supported URLs from YouTube, TikTok, Reddit, and Facebook including shortlinks", () => {
    const supported = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://vm.tiktok.com/ZNe123456/",
      "https://redd.it/abc123",
      "https://fb.watch/xyz987/",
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
