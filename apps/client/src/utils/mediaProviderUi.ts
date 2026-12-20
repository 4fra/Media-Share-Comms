import { detectMediaProvider, type MediaProvider } from "@media-share/shared";

export interface ProviderMeta {
  id: MediaProvider;
  label: string;
  shortTag: string;
  accentColor: string;
}

export const MEDIA_PROVIDER_META: Readonly<Record<MediaProvider, ProviderMeta>> = {
  youtube: {
    id: "youtube",
    label: "YouTube",
    shortTag: "YT",
    accentColor: "#ff5a4f",
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    shortTag: "TT",
    accentColor: "#4de8d6",
  },
  reddit: {
    id: "reddit",
    label: "Reddit",
    shortTag: "REDDIT",
    accentColor: "#ff7a3c",
  },
  facebook: {
    id: "facebook",
    label: "Facebook",
    shortTag: "FB",
    accentColor: "#5aa2ff",
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    shortTag: "IG",
    accentColor: "#e1306c",
  },
};

export type LinkDetectionState =
  | { status: "idle" }
  | { status: "detected"; provider: ProviderMeta; normalizedUrl: string }
  | { status: "unsupported"; rawValue: string };

/**
 * Analyzes raw user input in the MED link field and classifies it as:
 * - "idle" when empty/whitespace
 * - "detected" when it matches an allowed provider (YouTube, TikTok, Reddit, Facebook, Instagram)
 * - "unsupported" for arbitrary words or non-allowlisted URLs
 */
export function analyzeMediaLinkInput(rawInput: string): LinkDetectionState {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { status: "idle" };
  }

  if (/\s/.test(trimmed)) {
    return { status: "unsupported", rawValue: trimmed };
  }

  const providerId = detectMediaProvider(trimmed);
  if (!providerId) {
    return { status: "unsupported", rawValue: trimmed };
  }

  return {
    status: "detected",
    provider: MEDIA_PROVIDER_META[providerId],
    normalizedUrl: trimmed,
  };
}
