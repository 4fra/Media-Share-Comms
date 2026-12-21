export const PLUTOMIERZ_WS_URL = "wss://api.plutomierz.ovh";
export const PLUTA_DOMAIN_MIN = -30;
export const PLUTA_DOMAIN_MAX = 50;
export const PLUTOMIERZ_CACHE_KEY = "msc:plutomierzCache";
export const PLUTOMETER_SEGMENT_COUNT = 20;

export interface PlutomierzCache {
  value: number | null;
  activeUsers: number | null;
  lastUpdatedMs: number | null;
}

export type PlutomierzMessage =
  | { kind: "pluta"; value: number }
  | { kind: "activeUsers"; count: number };

export function parsePlutomierzMessage(raw: unknown): PlutomierzMessage | null {
  let payload: unknown = raw;
  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type.toLowerCase() : "";
  if (type === "pluta" && typeof record.value === "number" && Number.isFinite(record.value)) {
    return { kind: "pluta", value: record.value };
  }
  if (
    type === "activeusers" &&
    typeof record.count === "number" &&
    Number.isFinite(record.count)
  ) {
    return { kind: "activeUsers", count: Math.max(0, Math.round(record.count)) };
  }
  return null;
}

export function clampPlutaValue(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(PLUTA_DOMAIN_MIN, Math.min(PLUTA_DOMAIN_MAX, value));
}

export function plutometerRatio(value: number): number {
  const clamped = clampPlutaValue(value);
  return (
    (clamped - PLUTA_DOMAIN_MIN) / (PLUTA_DOMAIN_MAX - PLUTA_DOMAIN_MIN)
  );
}

/**
 * Needle rotation in degrees: -90deg points to the left edge of the arc
 * (value -30), +90deg points to the right edge (value +50).
 */
export function plutaNeedleAngleDeg(value: number): number {
  return -90 + plutometerRatio(value) * 180;
}

export function formatPlutaValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "--";
  }
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function loadPlutomierzCache(): PlutomierzCache {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { value: null, activeUsers: null, lastUpdatedMs: null };
    }
    const raw = window.localStorage.getItem(PLUTOMIERZ_CACHE_KEY);
    if (!raw) {
      return { value: null, activeUsers: null, lastUpdatedMs: null };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { value: null, activeUsers: null, lastUpdatedMs: null };
    }
    const record = parsed as Record<string, unknown>;
    const value =
      typeof record.value === "number" && Number.isFinite(record.value)
        ? record.value
        : null;
    const activeUsers =
      typeof record.activeUsers === "number" &&
      Number.isFinite(record.activeUsers)
        ? Math.max(0, Math.round(record.activeUsers))
        : null;
    const lastUpdatedMs =
      typeof record.lastUpdatedMs === "number" &&
      Number.isFinite(record.lastUpdatedMs)
        ? record.lastUpdatedMs
        : null;
    return { value, activeUsers, lastUpdatedMs };
  } catch {
    return { value: null, activeUsers: null, lastUpdatedMs: null };
  }
}

export function savePlutomierzCache(cache: PlutomierzCache): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(PLUTOMIERZ_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export type PlutometerSegmentColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "mint";

export interface PlutometerSegment {
  index: number;
  color: PlutometerSegmentColor;
  lit: boolean;
}

function segmentColorForValue(value: number): PlutometerSegmentColor {
  if (value < -20) {
    return "red";
  }
  if (value < -10) {
    return "orange";
  }
  if (value < 10) {
    return "yellow";
  }
  if (value < 25) {
    return "green";
  }
  return "mint";
}

export function buildPlutometerSegments(
  value: number | null,
): PlutometerSegment[] {
  const span =
    (PLUTA_DOMAIN_MAX - PLUTA_DOMAIN_MIN) / PLUTOMETER_SEGMENT_COUNT;
  const clampedValue =
    value !== null && Number.isFinite(value) ? clampPlutaValue(value) : null;
  return Array.from({ length: PLUTOMETER_SEGMENT_COUNT }, (_, index) => {
    const segMin = PLUTA_DOMAIN_MIN + index * span;
    const mid = segMin + span / 2;
    return {
      index,
      color: segmentColorForValue(mid),
      lit: clampedValue !== null && clampedValue >= segMin - 0.001,
    };
  });
}
