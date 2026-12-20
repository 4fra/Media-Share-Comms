import type { AvatarPhase } from "@media-share/shared";
import { loadAuthToken, loadServerUrl } from "../../services/storage";
import { resolveAuthenticatedMediaUrl } from "../../utils/mediaLimits";

function buildDefaultAvatarSvg(isOpen: boolean): string {
  const jawProfile = isOpen
    ? "L83 68 L66 74 L82 81 Q80 88 71 89 L66 89"
    : "L83 78 Q83 87 73 88 L66 88";
  const micFill = isOpen ? "#ffd27d" : "#f5a623";
  const arcColor = isOpen ? "#ffd27d" : "#f5a623";
  const arcInnerOpacity = isOpen ? "1" : "0.14";
  const arcOuterOpacity = isOpen ? "0.8" : "0.08";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<rect width="128" height="128" fill="#0d110e"/>
<path d="M34 45 L25 16" fill="none" stroke="#f5a623" stroke-width="3" stroke-linecap="round"/>
<circle cx="25" cy="15" r="2.3" fill="#f5a623"/>
<path d="M14 128 L19 104 L34 95 L42 91 L41 81 L31 76 Q25 65 27 50 Q30 22 58 21 Q81 21 89 41 L95 45 L93 49 L83 49 L85 57 L86 64 L83 67 ${jawProfile} L67 92 L82 96 L95 106 L100 128 Z" fill="#f5a623"/>
<path d="M88 47 L61 47 Q46 47 38 60 L30 74" fill="none" stroke="#0d110e" stroke-width="3" stroke-linecap="round"/>
<path d="M66 51 L86 51 L85 58 L67 58 Q64 58 64 54.5 Q64 51 66 51 Z" fill="#0d110e"/>
<rect x="44" y="55" width="13" height="19" rx="6.5" fill="#f5a623" stroke="#0d110e" stroke-width="3.2"/>
<path d="M35 97 L78 97" fill="none" stroke="#0d110e" stroke-width="3.2" stroke-linecap="round"/>
<path d="M52 72 Q65 89 89 82" fill="none" stroke="#0d110e" stroke-width="5.2" stroke-linecap="round"/>
<path d="M52 72 Q65 89 89 82" fill="none" stroke="#f5a623" stroke-width="2.5" stroke-linecap="round"/>
<rect x="86" y="79" width="7.5" height="5" rx="2.5" fill="${micFill}"/>
<path d="M99 68 Q106 75 99 82" fill="none" stroke="${arcColor}" stroke-width="3" stroke-linecap="round" opacity="${arcInnerOpacity}"/>
<path d="M106 62 Q116 75 106 88" fill="none" stroke="${arcColor}" stroke-width="3" stroke-linecap="round" opacity="${arcOuterOpacity}"/>
</svg>`;
}

function toSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const DEFAULT_AVATAR_CLOSED_URL = toSvgDataUri(buildDefaultAvatarSvg(false));
export const DEFAULT_AVATAR_OPEN_URL = toSvgDataUri(buildDefaultAvatarSvg(true));

export function getDefaultAvatarUrl(phase: AvatarPhase): string {
  return phase === "open" ? DEFAULT_AVATAR_OPEN_URL : DEFAULT_AVATAR_CLOSED_URL;
}

export function resolveAvatarUrl(
  rawUrl: string | null | undefined,
  phase: AvatarPhase,
  serverBaseUrl?: string,
  token?: string,
): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return getDefaultAvatarUrl(phase);
  }
  if (/^(data:|blob:|https?:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  const base = serverBaseUrl ?? loadServerUrl();
  const authToken = token ?? loadAuthToken() ?? "";
  return resolveAuthenticatedMediaUrl(base, trimmed, authToken);
}
