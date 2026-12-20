import { describe, expect, it } from "vitest";
import { analyzeMediaLinkInput } from "../src/utils/mediaProviderUi";

describe("analyzeMediaLinkInput", () => {
  it("returns idle for empty or whitespace-only input", () => {
    expect(analyzeMediaLinkInput("")).toEqual({ status: "idle" });
    expect(analyzeMediaLinkInput("   \t\n  ")).toEqual({ status: "idle" });
  });

  it("detects Reddit links across reddit.com, old.reddit.com, redd.it and v.redd.it", () => {
    const urls = [
      "https://www.reddit.com/r/videos/comments/abc123/test/",
      "https://old.reddit.com/r/funny/comments/xyz789/clip/",
      "https://redd.it/abc123",
      "https://v.redd.it/samplevideo",
    ];
    for (const url of urls) {
      const result = analyzeMediaLinkInput(`  ${url}  `);
      expect(result.status).toBe("detected");
      if (result.status === "detected") {
        expect(result.provider.id).toBe("reddit");
        expect(result.provider.label).toBe("Reddit");
        expect(result.normalizedUrl).toBe(url);
      }
    }
  });

  it("detects YouTube, TikTok, Facebook and Instagram links", () => {
    const cases = [
      { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", id: "youtube", label: "YouTube" },
      { url: "https://youtu.be/dQw4w9WgXcQ", id: "youtube", label: "YouTube" },
      { url: "https://www.tiktok.com/@user/video/1234567890", id: "tiktok", label: "TikTok" },
      { url: "https://www.facebook.com/watch/?v=123456", id: "facebook", label: "Facebook" },
      { url: "https://fb.watch/abc123/", id: "facebook", label: "Facebook" },
      { url: "https://www.instagram.com/reel/C1abcDEF234/", id: "instagram", label: "Instagram" },
      { url: "https://instagr.am/p/C1abcDEF234/", id: "instagram", label: "Instagram" },
    ] as const;

    for (const item of cases) {
      const result = analyzeMediaLinkInput(item.url);
      expect(result.status).toBe("detected");
      if (result.status === "detected") {
        expect(result.provider.id).toBe(item.id);
        expect(result.provider.label).toBe(item.label);
        expect(result.normalizedUrl).toBe(item.url);
      }
    }
  });

  it("returns unsupported for plain words, multi-word text, or unknown domains", () => {
    const inputs = [
      "siema",
      "hello world",
      "https://example.com/video.mp4",
      "https://vimeo.com/123456",
      "javascript:alert(1)",
    ];
    for (const input of inputs) {
      const result = analyzeMediaLinkInput(input);
      expect(result.status).toBe("unsupported");
    }
  });
});
