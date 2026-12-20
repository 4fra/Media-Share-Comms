import { z } from "zod";
import {
  ALLOWED_MEDIA_DOMAIN_MAP,
  type MediaProvider,
} from "./constants.js";

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, "");
}

function matchesDomain(hostname: string, allowedDomain: string): boolean {
  return hostname === allowedDomain || hostname.endsWith(`.${allowedDomain}`);
}

/**
 * Validates that a URL is safe for server-side media preview/fetching and
 * belongs to one of the supported providers (YouTube, TikTok, Reddit, Facebook, Instagram).
 * Rejects non-HTTP(S) schemes, embedded credentials, explicit ports, IP literals,
 * and all non-allowlisted domains.
 */
export function detectMediaProvider(rawUrl: string): MediaProvider | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  if (parsed.port !== "") {
    return null;
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname || hostname === "localhost") {
    return null;
  }

  for (const [provider, domains] of Object.entries(ALLOWED_MEDIA_DOMAIN_MAP) as [
    MediaProvider,
    readonly string[],
  ][]) {
    if (domains.some((domain) => matchesDomain(hostname, domain))) {
      return provider;
    }
  }

  return null;
}

export function isAllowedMediaUrl(rawUrl: string): boolean {
  return detectMediaProvider(rawUrl) !== null;
}

export const allowedMediaUrlSchema = z
  .string()
  .trim()
  .min(1, "URL is required")
  .max(2048, "URL is too long")
  .refine(isAllowedMediaUrl, {
    message:
      "URL must be a valid HTTP(S) link from YouTube, TikTok, Reddit, Facebook, or Instagram without credentials or custom ports",
  });
