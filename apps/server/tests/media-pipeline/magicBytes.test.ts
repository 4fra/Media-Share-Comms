import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  StoragePathError,
  detectAudioFromMagicBytes,
  detectMediaFromMagicBytes,
  generateSafeMediaFilename,
  resolveSafeStoragePath,
} from "../../src/modules/media/magicBytes.js";

describe("Magic Bytes & Safe Storage (magicBytes.ts)", () => {
  describe("detectMediaFromMagicBytes", () => {
    it("detects MP4 (isom and mp42) via ftyp header", () => {
      const mp4Isom = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
        0x00, 0x00, 0x02, 0x00,
      ]);
      expect(detectMediaFromMagicBytes(mp4Isom)).toEqual({
        kind: "video",
        mimeType: "video/mp4",
        extension: "mp4",
      });

      const mp42 = Buffer.from([
        0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
      ]);
      expect(detectMediaFromMagicBytes(mp42)).toEqual({
        kind: "video",
        mimeType: "video/mp4",
        extension: "mp4",
      });
    });

    it("detects QuickTime MOV via ftyp qt  header", () => {
      const mov = Buffer.from([
        0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20,
      ]);
      expect(detectMediaFromMagicBytes(mov)).toEqual({
        kind: "video",
        mimeType: "video/quicktime",
        extension: "mov",
      });
    });

    it("detects WebM and MKV via EBML header (1A 45 DF A3)", () => {
      const webm = Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]),
        Buffer.from("webm", "ascii"),
      ]);
      expect(detectMediaFromMagicBytes(webm)).toEqual({
        kind: "video",
        mimeType: "video/webm",
        extension: "webm",
      });

      const mkv = Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x88]),
        Buffer.from("matroska", "ascii"),
      ]);
      expect(detectMediaFromMagicBytes(mkv)).toEqual({
        kind: "video",
        mimeType: "video/x-matroska",
        extension: "mkv",
      });
    });

    it("detects JPEG, PNG, WebP, and GIF (GIF87a & GIF89a)", () => {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      expect(detectMediaFromMagicBytes(jpeg)).toEqual({
        kind: "image",
        mimeType: "image/jpeg",
        extension: "jpg",
      });

      const png = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      expect(detectMediaFromMagicBytes(png)).toEqual({
        kind: "image",
        mimeType: "image/png",
        extension: "png",
      });

      const webp = Buffer.concat([
        Buffer.from("RIFF", "ascii"),
        Buffer.from([0x24, 0x00, 0x00, 0x00]),
        Buffer.from("WEBP", "ascii"),
        Buffer.from("VP8 ", "ascii"),
      ]);
      expect(detectMediaFromMagicBytes(webp)).toEqual({
        kind: "image",
        mimeType: "image/webp",
        extension: "webp",
      });

      const gif87a = Buffer.from("GIF87a\x01\x00\x01\x00", "latin1");
      expect(detectMediaFromMagicBytes(gif87a)).toEqual({
        kind: "gif",
        mimeType: "image/gif",
        extension: "gif",
      });

      const gif89a = Buffer.from("GIF89a\x01\x00\x01\x00", "latin1");
      expect(detectMediaFromMagicBytes(gif89a)).toEqual({
        kind: "gif",
        mimeType: "image/gif",
        extension: "gif",
      });
    });

    it("rejects spoofed ELF, PE, HTML, SVG, PDF, HEIC, AVIF, and arbitrary bytes", () => {
      const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
      const pe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
      const html = Buffer.from("<!DOCTYPE html><script>alert(1)</script>");
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const pdf = Buffer.from("%PDF-1.7\n1 0 obj");
      const riffWav = Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1");
      const avif = Buffer.from([
        0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
      ]);
      const heic = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
      ]);

      expect(detectMediaFromMagicBytes(elf)).toBeNull();
      expect(detectMediaFromMagicBytes(pe)).toBeNull();
      expect(detectMediaFromMagicBytes(html)).toBeNull();
      expect(detectMediaFromMagicBytes(svg)).toBeNull();
      expect(detectMediaFromMagicBytes(pdf)).toBeNull();
      expect(detectMediaFromMagicBytes(riffWav)).toBeNull();
      expect(detectMediaFromMagicBytes(avif)).toBeNull();
      expect(detectMediaFromMagicBytes(heic)).toBeNull();
      expect(detectMediaFromMagicBytes(Buffer.alloc(0))).toBeNull();
      expect(detectMediaFromMagicBytes(Buffer.from("ab"))).toBeNull();
    });
  });

  describe("detectAudioFromMagicBytes", () => {
    it("detects MP3 (ID3 and MPEG sync), WAV, OGG, FLAC, WebM, and M4A", () => {
      expect(
        detectAudioFromMagicBytes(Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00", "latin1")),
      ).toEqual({ kind: "audio", mimeType: "audio/mpeg", extension: "mp3" });

      expect(
        detectAudioFromMagicBytes(Buffer.from([0xff, 0xfb, 0x90, 0x64])),
      ).toEqual({ kind: "audio", mimeType: "audio/mpeg", extension: "mp3" });

      expect(
        detectAudioFromMagicBytes(Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1")),
      ).toEqual({ kind: "audio", mimeType: "audio/wav", extension: "wav" });

      expect(
        detectAudioFromMagicBytes(Buffer.from("OggS\x00\x02\x00\x00", "latin1")),
      ).toEqual({ kind: "audio", mimeType: "audio/ogg", extension: "ogg" });

      expect(
        detectAudioFromMagicBytes(Buffer.from("fLaC\x00\x00\x00\x22", "latin1")),
      ).toEqual({ kind: "audio", mimeType: "audio/flac", extension: "flac" });

      expect(
        detectAudioFromMagicBytes(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f])),
      ).toEqual({ kind: "audio", mimeType: "audio/webm", extension: "webm" });

      const m4a = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
      ]);
      expect(detectAudioFromMagicBytes(m4a)).toEqual({
        kind: "audio",
        mimeType: "audio/mp4",
        extension: "m4a",
      });
    });

    it("rejects non-audio files (PNG, ELF, HTML)", () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
      expect(detectAudioFromMagicBytes(png)).toBeNull();
      expect(detectAudioFromMagicBytes(elf)).toBeNull();
      expect(detectAudioFromMagicBytes(Buffer.from("<html></html>"))).toBeNull();
    });
  });

  describe("resolveSafeStoragePath & generateSafeMediaFilename", () => {
    it("generates UUID filenames with allowlisted extensions", () => {
      const name = generateSafeMediaFilename("webm");
      expect(name).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webm$/,
      );
    });

    it("resolves valid relative paths inside MEDIA_STORAGE_DIR", () => {
      const base = "/tmp/media-storage-test";
      const resolved = resolveSafeStoragePath(base, "clip-123.webm");
      expect(resolved).toBe(path.resolve(base, "clip-123.webm"));
    });

    it.each([
      "../etc/passwd",
      "nested/../../etc/passwd",
      "/etc/passwd",
      "",
      ".",
      "clip\0.webm",
    ])("rejects traversal or unsafe storage path %j", (unsafePath) => {
      expect(() =>
        resolveSafeStoragePath("/tmp/media-storage-test", unsafePath),
      ).toThrow(StoragePathError);
    });
  });
});
