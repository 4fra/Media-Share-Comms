import { useEffect, useState, type CSSProperties } from "react";
import type { AvatarPhase } from "@media-share/shared";
import {
  getDefaultAvatarUrl,
  resolveAvatarUrl,
} from "../assets/avatars/defaultAvatars";
import type { SpeechAvatarFrame } from "../utils/avatarLipSync";

export interface AvatarImageProps {
  src?: string | null;
  phase?: AvatarPhase;
  alt: string;
  title?: string;
  size: number;
  serverBaseUrl?: string;
  token?: string;
  className?: string;
  style?: CSSProperties;
}

export function AvatarImage({
  src,
  phase = "closed",
  alt,
  title,
  size,
  serverBaseUrl,
  token,
  className,
  style,
}: AvatarImageProps) {
  const resolved = resolveAvatarUrl(src, phase, serverBaseUrl, token);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [resolved]);

  const effectiveSrc =
    failedSrc === resolved ? getDefaultAvatarUrl(phase) : resolved;

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      title={title}
      width={size}
      height={size}
      draggable={false}
      onError={() => {
        if (effectiveSrc !== getDefaultAvatarUrl(phase)) {
          setFailedSrc(resolved);
        }
      }}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: "cover",
        display: "block",
        borderRadius: 2,
        flexShrink: 0,
        backgroundColor: "#0e1210",
        ...style,
      }}
    />
  );
}

export interface TalkingAvatarProps {
  closedUrl?: string | null;
  openUrl?: string | null;
  alt: string;
  frame: SpeechAvatarFrame;
  tone?: "amber" | "live";
  reducedMotion?: boolean;
  serverBaseUrl?: string;
  token?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * Dual-layer talking avatar that pre-mounts both closed and open phases simultaneously
 * so lip-sync transitions have zero flicker or network delay.
 */
export function TalkingAvatar({
  closedUrl,
  openUrl,
  alt,
  frame,
  tone = "amber",
  reducedMotion = false,
  serverBaseUrl,
  token,
  className,
  style,
}: TalkingAvatarProps) {
  const resolvedClosed = resolveAvatarUrl(
    closedUrl,
    "closed",
    serverBaseUrl,
    token,
  );
  const resolvedOpen = resolveAvatarUrl(openUrl, "open", serverBaseUrl, token);

  const [closedFailed, setClosedFailed] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);

  useEffect(() => {
    setClosedFailed(null);
  }, [resolvedClosed]);

  useEffect(() => {
    setOpenFailed(null);
  }, [resolvedOpen]);

  const effectiveClosed =
    closedFailed === resolvedClosed
      ? getDefaultAvatarUrl("closed")
      : resolvedClosed;
  const effectiveOpen =
    openFailed === resolvedOpen ? getDefaultAvatarUrl("open") : resolvedOpen;

  const isSpeaking = frame.energy > 0.08 || frame.isOpen;
  const borderColor =
    tone === "live"
      ? isSpeaking
        ? "rgba(255, 155, 147, 0.72)"
        : "rgba(229, 82, 72, 0.45)"
      : isSpeaking
        ? "rgba(255, 210, 125, 0.68)"
        : "rgba(245, 166, 35, 0.36)";

  return (
    <div
      className={className}
      style={{
        position: "relative",
        overflow: "hidden",
        backgroundColor: "#0c100d",
        borderRight: `1px solid ${borderColor}`,
        transition: "border-color 80ms linear",
        ...style,
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
        }}
      >
        <img
          src={effectiveClosed}
          alt={alt}
          draggable={false}
          onError={() => {
            if (effectiveClosed !== getDefaultAvatarUrl("closed")) {
              setClosedFailed(resolvedClosed);
            }
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
            opacity: frame.isOpen ? 0 : 1,
          }}
        />
        <img
          src={effectiveOpen}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => {
            if (effectiveOpen !== getDefaultAvatarUrl("open")) {
              setOpenFailed(resolvedOpen);
            }
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
            opacity: frame.isOpen ? 1 : 0,
          }}
        />
      </div>
    </div>
  );
}
