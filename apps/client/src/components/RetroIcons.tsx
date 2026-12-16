import type { MediaProvider, PresenceStatus } from "@media-share/shared";

interface IconSizeProps {
  size?: number;
  className?: string;
}

/**
 * Playful Freddi Fish-inspired cartoon buddy mascot (pure inline SVG).
 */
export function BuddyFishMascot({ size = 40, className }: IconSizeProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="fishBodyGrad" cx="38%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#fff28c" />
          <stop offset="48%" stopColor="#ffbc2e" />
          <stop offset="100%" stopColor="#e87a00" />
        </radialGradient>
        <linearGradient id="fishFinGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#48e5ff" />
          <stop offset="100%" stopColor="#0082c8" />
        </linearGradient>
        <radialGradient id="bubbleGrad" cx="32%" cy="28%" r="68%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#8ae8ff" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#1ca8e6" stopOpacity="0.3" />
        </radialGradient>
      </defs>
      {/* Floating glossy bubbles */}
      <circle cx="53" cy="12" r="5" fill="url(#bubbleGrad)" stroke="#ffffff" strokeWidth="1.1" />
      <circle cx="44" cy="7" r="3" fill="url(#bubbleGrad)" stroke="#ffffff" strokeWidth="0.9" />
      {/* Tail fin */}
      <path
        d="M15 35 C6 25, 4 21, 9 19 C14 17, 17 26, 20 31 C17 37, 14 48, 8 46 C4 44, 6 41, 15 35 Z"
        fill="url(#fishFinGrad)"
        stroke="#0a5180"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      {/* Top fin */}
      <path
        d="M25 22 C28 11, 39 11, 42 21 Z"
        fill="url(#fishFinGrad)"
        stroke="#0a5180"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      {/* Main fish body */}
      <ellipse
        cx="35"
        cy="35"
        rx="19"
        ry="15"
        fill="url(#fishBodyGrad)"
        stroke="#9a4b00"
        strokeWidth="2"
      />
      {/* Frutiger Aero top gloss highlight */}
      <ellipse
        cx="34"
        cy="26"
        rx="12"
        ry="5"
        fill="#ffffff"
        fillOpacity="0.45"
      />
      {/* Side playful fin */}
      <path
        d="M31 39 C26 42, 26 48, 32 47 C36 46, 36 41, 33 39 Z"
        fill="url(#fishFinGrad)"
        stroke="#0a5180"
        strokeWidth="1.5"
      />
      {/* Bright expressive cartoon eye */}
      <circle cx="43" cy="31" r="5.3" fill="#ffffff" stroke="#1b3a57" strokeWidth="1.5" />
      <circle cx="44.5" cy="30.8" r="2.6" fill="#0d355e" />
      <circle cx="45.4" cy="29.6" r="1" fill="#ffffff" />
      {/* Cheek blush */}
      <ellipse cx="42" cy="38.5" rx="2.8" ry="1.6" fill="#ff7369" fillOpacity="0.55" />
      {/* Cheerful smile */}
      <path
        d="M46 39 C48.5 41.2, 51.5 40.5, 53 38"
        stroke="#7a3200"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

/**
 * Playful Pajama Sam-inspired starry cape buddy emblem for headers & badges.
 */
export function PajamaStarBadge({ size = 20, className }: IconSizeProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="starBadgeGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fff7a8" />
          <stop offset="55%" stopColor="#ffc83b" />
          <stop offset="100%" stopColor="#e67e00" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="14" fill="#1778c2" stroke="#9be5ff" strokeWidth="2" />
      <path
        d="M16 5.5 L18.9 11.7 L25.7 12.6 L20.7 17.3 L22 24 L16 20.8 L10 24 L11.3 17.3 L6.3 12.6 L13.1 11.7 Z"
        fill="url(#starBadgeGrad)"
        stroke="#804100"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Glossy Frutiger Aero / MSN Messenger 3D glass presence orb.
 */
export function StatusOrb({
  status,
  size = 13,
  className,
}: {
  status: PresenceStatus;
  size?: number;
  className?: string;
}) {
  const colors =
    status === "online"
      ? { top: "#8bff9e", mid: "#23c44b", bot: "#0d7529", stroke: "#0c6322" }
      : status === "afk"
        ? { top: "#ffe885", mid: "#f59e0b", bot: "#b45309", stroke: "#92400e" }
        : { top: "#e2e8f0", mid: "#94a3b8", bot: "#475569", stroke: "#334155" };

  const gradId = `orb-${status}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-label={status}
    >
      <defs>
        <radialGradient id={gradId} cx="35%" cy="28%" r="70%">
          <stop offset="0%" stopColor={colors.top} />
          <stop offset="55%" stopColor={colors.mid} />
          <stop offset="100%" stopColor={colors.bot} />
        </radialGradient>
      </defs>
      <circle cx="8" cy="8" r="6.5" fill={`url(#${gradId})`} stroke={colors.stroke} strokeWidth="1.2" />
      <ellipse cx="6.5" cy="5.2" rx="3.2" ry="1.8" fill="#ffffff" fillOpacity="0.65" />
    </svg>
  );
}

export function LockIcon({ size = 14, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="9" width="12" height="9" rx="2" fill="#f5b82e" stroke="#855200" strokeWidth="1.5" />
      <path d="M6.5 9V6.5C6.5 4.57 8.07 3 10 3C11.93 3 13.5 4.57 13.5 6.5V9" stroke="#3b6b94" strokeWidth="2" strokeLinecap="round" />
      <circle cx="10" cy="13.5" r="1.4" fill="#6b3e00" />
    </svg>
  );
}

export function CrownIcon({ size = 15, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.5 15L4 6.5L8.2 10L10 4.5L11.8 10L16 6.5L17.5 15H2.5Z"
        fill="#ffd147"
        stroke="#9a5c00"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <rect x="3" y="15" width="14" height="2.2" rx="1" fill="#f59e0b" stroke="#9a5c00" strokeWidth="1" />
    </svg>
  );
}

export function VolumeIcon({
  muted,
  volume,
  size = 18,
  className,
}: {
  muted: boolean;
  volume: number;
  size?: number;
  className?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 9.5H8.2L13.5 5V19L8.2 14.5H4V9.5Z"
        fill={muted ? "#94a3b8" : "#1678c2"}
        stroke="#0e3a5e"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {muted || volume <= 0.01 ? (
        <path d="M16.5 9L21 15M21 9L16.5 15" stroke="#dc2626" strokeWidth="2.2" strokeLinecap="round" />
      ) : (
        <>
          <path d="M16.5 9.2C17.8 10.6 17.8 13.4 16.5 14.8" stroke="#0d9488" strokeWidth="2" strokeLinecap="round" />
          {volume > 0.45 && (
            <path d="M19 6.8C21.5 9.5 21.5 14.5 19 17.2" stroke="#1678c2" strokeWidth="2" strokeLinecap="round" />
          )}
        </>
      )}
    </svg>
  );
}

export function FilmIcon({ size = 16, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="4" width="15" height="12" rx="2" fill="#38bdf8" stroke="#0c4a6e" strokeWidth="1.5" />
      <path d="M8.5 7.5L13.5 10L8.5 12.5V7.5Z" fill="#ffffff" />
      <rect x="4" y="5.5" width="2" height="1.5" fill="#e0f2fe" />
      <rect x="4" y="13" width="2" height="1.5" fill="#e0f2fe" />
      <rect x="14" y="5.5" width="2" height="1.5" fill="#e0f2fe" />
      <rect x="14" y="13" width="2" height="1.5" fill="#e0f2fe" />
    </svg>
  );
}

export function ImageIcon({ size = 16, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="#bae6fd" stroke="#0c4a6e" strokeWidth="1.5" />
      <circle cx="7" cy="7.5" r="1.6" fill="#f59e0b" />
      <path d="M4 15L8.2 10.6L11.2 13.2L13.5 11L16.5 15H4Z" fill="#16a34a" />
    </svg>
  );
}

export function LinkGlobeIcon({ size = 16, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" fill="#38bdf8" stroke="#0c4a6e" strokeWidth="1.5" />
      <ellipse cx="10" cy="10" rx="3.5" ry="7.2" stroke="#e0f2fe" strokeWidth="1.2" />
      <path d="M3 10H17M4.2 6.5H15.8M4.2 13.5H15.8" stroke="#e0f2fe" strokeWidth="1.1" />
    </svg>
  );
}

export function GearIcon({ size = 16, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="6" fill="#7dd3fc" stroke="#0c4a6e" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="2.4" fill="#ffffff" stroke="#0c4a6e" strokeWidth="1.4" />
      <path d="M10 1.8V4M10 16V18.2M1.8 10H4M16 10H18.2M4.2 4.2L5.8 5.8M14.2 14.2L15.8 15.8M15.8 4.2L14.2 5.8M5.8 14.2L4.2 15.8" stroke="#0c4a6e" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function BellIcon({ size = 16, className }: IconSizeProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M10 3C6.8 3 5 5.2 5 8.5V12.5L3.5 14.5H16.5L15 12.5V8.5C15 5.2 13.2 3 10 3Z"
        fill="#fde047"
        stroke="#854d0e"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="16.2" r="1.6" fill="#ca8a04" />
    </svg>
  );
}

export function ProviderBadge({ provider }: { provider: MediaProvider }) {
  const labels: Record<MediaProvider, { text: string; bg: string; color: string }> = {
    youtube: { text: "YouTube", bg: "#fee2e2", color: "#b91c1c" },
    tiktok: { text: "TikTok", bg: "#e0e7ff", color: "#312e81" },
    reddit: { text: "Reddit", bg: "#ffedd5", color: "#c2410c" },
    facebook: { text: "Facebook", bg: "#dbeafe", color: "#1d4ed8" },
  };
  const info = labels[provider];
  return (
    <span
      className="aero-provider-badge"
      style={{ backgroundColor: info.bg, color: info.color }}
    >
      {info.text}
    </span>
  );
}
