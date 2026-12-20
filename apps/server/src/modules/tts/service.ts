import { createHash } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TtsAnnouncementKind } from "@media-share/shared";

export const TTS_VOICE = "google-translate-en-US";
export const TTS_SYNTHESIS_TIMEOUT_MS = 8_000;
const MAX_MEMORY_CACHE_ENTRIES = 128;
const GOOGLE_TRANSLATE_TTS_URL = "https://translate.google.com/translate_tts";

export type TtsSynthesizer = (text: string, voice: string) => Promise<Buffer>;

export function formatSpokenUsername(username: string): string {
  const normalized = username
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length > 0 ? normalized : username;
}

export function buildAnnouncementText(
  kind: TtsAnnouncementKind,
  username?: string,
): string {
  switch (kind) {
    case "system_online":
      return "System online";
    case "system_offline":
      return "Shutting down";
    case "online":
      return `${formatSpokenUsername(username ?? "")} online`;
    case "offline":
      return `${formatSpokenUsername(username ?? "")} offline`;
    case "ptt":
      return `${formatSpokenUsername(username ?? "")} has requested your attention. Agent - remain concentrated`;
  }
}

export async function synthesizeWithGoogleTranslateTts(
  text: string,
  _voice: string = TTS_VOICE,
  timeoutMs: number = TTS_SYNTHESIS_TIMEOUT_MS,
): Promise<Buffer> {
  const url = new URL(GOOGLE_TRANSLATE_TTS_URL);
  url.searchParams.set("ie", "UTF-8");
  url.searchParams.set("client", "tw-ob");
  url.searchParams.set("tl", "en-US");
  url.searchParams.set("q", text);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "audio/mpeg, audio/*;q=0.9",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(
        `Google Translate TTS returned HTTP ${response.status}`,
      );
    }

    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) {
      throw new Error("Google Translate TTS returned empty audio buffer");
    }
    return audio;
  } finally {
    clearTimeout(timer);
  }
}

export interface TtsServiceOptions {
  cacheDir: string;
  voice?: string;
  synthesizer?: TtsSynthesizer;
  maxMemoryEntries?: number;
}

export interface TtsService {
  getAnnouncementAudio(
    kind: TtsAnnouncementKind,
    username?: string,
  ): Promise<Buffer>;
}

export function createTtsService(options: TtsServiceOptions): TtsService {
  const voice = options.voice ?? TTS_VOICE;
  const synthesizer = options.synthesizer ?? synthesizeWithGoogleTranslateTts;
  const maxMemoryEntries = options.maxMemoryEntries ?? MAX_MEMORY_CACHE_ENTRIES;
  const memoryCache = new Map<string, Buffer>();
  const inFlight = new Map<string, Promise<Buffer>>();
  let cacheDirReady = false;

  function cacheKey(kind: TtsAnnouncementKind, username?: string): string {
    const scope =
      kind === "system_online" || kind === "system_offline"
        ? "__system__"
        : (username ?? "").toLowerCase();
    return createHash("sha256")
      .update(`${voice}:${kind}:${scope}`)
      .digest("hex");
  }

  function rememberInMemory(key: string, audio: Buffer): void {
    if (memoryCache.has(key)) {
      memoryCache.delete(key);
    } else if (memoryCache.size >= maxMemoryEntries) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        memoryCache.delete(oldestKey);
      }
    }
    memoryCache.set(key, audio);
  }

  async function ensureCacheDir(): Promise<void> {
    if (cacheDirReady) {
      return;
    }
    await mkdir(options.cacheDir, { recursive: true });
    cacheDirReady = true;
  }

  async function readDiskCache(key: string): Promise<Buffer | null> {
    const filePath = path.join(options.cacheDir, `${key}.mp3`);
    try {
      const data = await readFile(filePath);
      return data.length > 0 ? data : null;
    } catch {
      return null;
    }
  }

  async function writeDiskCache(key: string, audio: Buffer): Promise<void> {
    await ensureCacheDir();
    const targetPath = path.join(options.cacheDir, `${key}.mp3`);
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tmpPath, audio);
      await rename(tmpPath, targetPath);
    } catch {
      await unlink(tmpPath).catch(() => {});
    }
  }

  return {
    async getAnnouncementAudio(
      kind: TtsAnnouncementKind,
      username?: string,
    ): Promise<Buffer> {
      const key = cacheKey(kind, username);
      const memHit = memoryCache.get(key);
      if (memHit) {
        rememberInMemory(key, memHit);
        return memHit;
      }

      const pending = inFlight.get(key);
      if (pending) {
        return pending;
      }

      const task = (async (): Promise<Buffer> => {
        const diskHit = await readDiskCache(key);
        if (diskHit) {
          rememberInMemory(key, diskHit);
          return diskHit;
        }

        const text = buildAnnouncementText(kind, username);
        const audio = await synthesizer(text, voice);
        rememberInMemory(key, audio);
        await writeDiskCache(key, audio);
        return audio;
      })();

      inFlight.set(key, task);
      try {
        return await task;
      } finally {
        inFlight.delete(key);
      }
    },
  };
}
