import { describe, expect, it } from "vitest";
import {
  classifyUploadKind,
  extractDroppedFiles,
  fileNameFromPath,
  isAudioUploadFile,
  isImageUploadFile,
  stripFileExtension,
  validateUploadFileSize,
  type UploadBatchItem,
} from "../src/utils/uploadBatch";
import { MAX_FILE_SIZE_BYTES, MAX_VOICE_FILE_SIZE_BYTES } from "@media-share/shared";

describe("upload batch utilities", () => {
  it("extracts a display filename from POSIX and Windows paths", () => {
    expect(fileNameFromPath("/home/user/Videos/clip.mp4")).toBe("clip.mp4");
    expect(fileNameFromPath("C:\\Users\\me\\song.mp3")).toBe("song.mp3");
    expect(fileNameFromPath("/tmp/dir/")).toBe("dir");
    expect(fileNameFromPath("")).toBe("plik");
  });

  it("strips extensions only when a filename stem exists", () => {
    expect(stripFileExtension("holiday.video.mp4")).toBe("holiday.video");
    expect(stripFileExtension("clip")).toBe("clip");
    expect(stripFileExtension(".hidden")).toBe(".hidden");
  });

  it("classifies audio (including voice extensions) separately from media", () => {
    expect(classifyUploadKind("voice.mp3")).toBe("voice");
    expect(classifyUploadKind("recording.wav", "application/octet-stream")).toBe("voice");
    expect(classifyUploadKind("sound.bin", "audio/ogg")).toBe("voice");
    expect(classifyUploadKind("movie.mp4")).toBe("media");
    expect(classifyUploadKind("photo.jpeg")).toBe("media");
    expect(isAudioUploadFile("clip.m4a")).toBe(true);
    expect(isImageUploadFile("snap.webp")).toBe(true);
  });

  it("validates size limits per upload kind", () => {
    expect(validateUploadFileSize("media", 0)).toMatch(/pusty/i);
    expect(validateUploadFileSize("media", MAX_FILE_SIZE_BYTES)).toBeNull();
    expect(validateUploadFileSize("media", MAX_FILE_SIZE_BYTES + 1)).toMatch(/limit/i);
    expect(validateUploadFileSize("voice", MAX_VOICE_FILE_SIZE_BYTES)).toBeNull();
    expect(validateUploadFileSize("voice", MAX_VOICE_FILE_SIZE_BYTES + 1)).toMatch(
      /głosowych/i,
    );
  });

  it("extracts every dropped file from files and falls back to items", () => {
    const fileA = new File(["a"], "a.mp4", { type: "video/mp4" });
    const fileB = new File(["b"], "b.png", { type: "image/png" });
    const files = extractDroppedFiles({
      files: [fileA, fileB],
    } as unknown as DataTransfer);
    expect(files.map((file) => file.name)).toEqual(["a.mp4", "b.png"]);

    const fromItems = extractDroppedFiles({
      files: [],
      items: [
        { kind: "string" },
        { kind: "file", getAsFile: () => fileB },
      ],
    } as unknown as DataTransfer);
    expect(fromItems.map((file) => file.name)).toEqual(["b.png"]);
    expect(extractDroppedFiles(null)).toEqual([]);
  });

  it("supports batch item status shape", () => {
    const item: UploadBatchItem = {
      id: "batch-1",
      roomId: "room-1",
      name: "clip.mp4",
      title: "clip",
      kind: "media",
      status: "pending",
    };
    expect(item.kind).toBe("media");
  });
});
