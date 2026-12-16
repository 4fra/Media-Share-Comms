import { describe, expect, it, vi } from "vitest";
import {
  SsrfError,
  assertSafeMediaUrl,
  isPrivateOrReservedIp,
  parseTimestampSecFromUrl,
  type DnsLookupFn,
} from "../../src/modules/media/ssrf.js";

const publicDnsLookup: DnsLookupFn = async () => [
  { address: "142.250.190.46", family: 4 },
  { address: "2607:f8b0:4005:80b::200e", family: 6 },
];

describe("SSRF Protection (ssrf.ts)", () => {
  describe("isPrivateOrReservedIp", () => {
    it.each([
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "10.255.255.255",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "169.254.0.1",
      "0.0.0.0",
      "0.12.34.56",
      "100.64.0.1",
      "100.127.255.254",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "fe80::1%eth0",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "::ffff:192.168.1.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "not-an-ip",
      "",
    ])("blocks private, loopback, link-local, or reserved address %s", (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    });

    it.each([
      "8.8.8.8",
      "1.1.1.1",
      "142.250.190.46",
      "172.15.255.255",
      "172.32.0.1",
      "100.63.255.255",
      "100.128.0.1",
      "2607:f8b0:4005:80b::200e",
      "2606:4700:4700::1111",
    ])("allows public routable address %s", (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    });
  });

  describe("assertSafeMediaUrl", () => {
    it.each([
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"],
      ["https://youtu.be/dQw4w9WgXcQ?t=42", "youtube"],
      ["https://www.tiktok.com/@user/video/1234567890", "tiktok"],
      ["https://www.reddit.com/r/videos/comments/abc123/test/", "reddit"],
      ["https://v.redd.it/abc123xyz", "reddit"],
      ["https://www.facebook.com/watch/?v=123456789", "facebook"],
      ["https://fb.watch/abc123/", "facebook"],
    ] as const)(
      "allows valid HTTPS %s (%s) resolving to public IPs",
      async (url, expectedProvider) => {
        const result = await assertSafeMediaUrl(url, publicDnsLookup);
        expect(result.provider).toBe(expectedProvider);
        expect(result.href.startsWith("https://")).toBe(true);
        expect(result.resolvedAddresses).toEqual([
          "142.250.190.46",
          "2607:f8b0:4005:80b::200e",
        ]);
      },
    );

    it.each([
      "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "http://youtu.be/dQw4w9WgXcQ",
      "file:///etc/passwd",
      "ftp://youtube.com/file.mp4",
      "https://localhost/video",
      "http://localhost:3000/secret",
      "https://sub.localhost/video",
      "https://127.0.0.1/video",
      "http://127.0.0.1/video",
      "https://192.168.1.1/admin",
      "https://10.0.0.5/internal",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/video",
      "https://[fc00::1]/video",
      "https://user:pass@www.youtube.com/watch?v=abc",
      "https://www.youtube.com:8443/watch?v=abc",
      "https://evil.example.com/watch?v=abc",
      "https://youtube.com.evil.com/watch?v=abc",
      "https://notyoutube.com/watch?v=abc",
      "not a url",
    ])("rejects unsafe or disallowed URL %s before DNS lookup", async (url) => {
      const dnsSpy = vi.fn(publicDnsLookup);
      await expect(assertSafeMediaUrl(url, dnsSpy)).rejects.toBeInstanceOf(
        SsrfError,
      );
      expect(dnsSpy).not.toHaveBeenCalled();
    });

    it.each([
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.4",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.1.2",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:192.168.1.1",
    ])(
      "rejects allowlisted domain when DNS resolves to private IP %s",
      async (privateIp) => {
        const dnsLookup: DnsLookupFn = async () => [
          { address: privateIp, family: privateIp.includes(":") ? 6 : 4 },
        ];
        await expect(
          assertSafeMediaUrl(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            dnsLookup,
          ),
        ).rejects.toThrow(/blocked private or reserved/i);
      },
    );

    it("rejects allowlisted domain if ANY DNS record in a mixed response is private", async () => {
      const mixedDnsLookup: DnsLookupFn = async () => [
        { address: "142.250.190.46", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ];
      await expect(
        assertSafeMediaUrl(
          "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          mixedDnsLookup,
        ),
      ).rejects.toBeInstanceOf(SsrfError);
    });

    it("rejects when DNS lookup fails or returns empty records", async () => {
      const failingDns: DnsLookupFn = async () => {
        throw new Error("ENOTFOUND");
      };
      const emptyDns: DnsLookupFn = async () => [];

      await expect(
        assertSafeMediaUrl(
          "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          failingDns,
        ),
      ).rejects.toBeInstanceOf(SsrfError);

      await expect(
        assertSafeMediaUrl(
          "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          emptyDns,
        ),
      ).rejects.toBeInstanceOf(SsrfError);
    });
  });

  describe("parseTimestampSecFromUrl", () => {
    it("parses numeric, suffix, HMS, start, and hash timestamps", () => {
      expect(
        parseTimestampSecFromUrl("https://youtu.be/abc?t=90"),
      ).toBe(90);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc&t=45s"),
      ).toBe(45);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc&t=1m30s"),
      ).toBe(90);
      expect(
        parseTimestampSecFromUrl(
          "https://www.youtube.com/watch?v=abc&t=1h2m3s",
        ),
      ).toBe(3723);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc&start=15"),
      ).toBe(15);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc#t=2m"),
      ).toBe(120);
    });

    it("returns 0 for missing or invalid timestamps", () => {
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc"),
      ).toBe(0);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc&t=-10"),
      ).toBe(0);
      expect(
        parseTimestampSecFromUrl("https://www.youtube.com/watch?v=abc&t=bogus"),
      ).toBe(0);
    });
  });
});
