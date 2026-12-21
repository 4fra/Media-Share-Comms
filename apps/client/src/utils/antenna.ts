export const ANTENNA_TIP_HEIGHT = 14;
export const ANTENNA_STRAIN_HEIGHT = 22;
export const ANTENNA_COLLAR_HEIGHT = 22;
export const ANTENNA_FIXED_HEIGHT =
  ANTENNA_TIP_HEIGHT + ANTENNA_STRAIN_HEIGHT + ANTENNA_COLLAR_HEIGHT;

export const ANTENNA_WIDTH = 34;
export const ANTENNA_MIN_MAST_HEIGHT = 18;
export const ANTENNA_MAX_MAST_HEIGHT = 142;
export const ANTENNA_DEFAULT_MAST_HEIGHT = 118;

export const ANTENNA_TOP_ZONE_HEIGHT = 208;
export const ANTENNA_MOUNT_LEFT = 30 + 28; // left rail width + antenna left offset inside top zone // left rail width + antenna left offset inside top zone
export const ANTENNA_MOUNT_BOTTOM_OFFSET = 2;
export const ANTENNA_SNAP_DISTANCE = 44;

export interface AntennaState {
  mastHeight: number;
  detached: boolean;
  x: number;
  y: number;
}

export function clampAntennaMastHeight(value: number): number {
  if (!Number.isFinite(value)) {
    return ANTENNA_DEFAULT_MAST_HEIGHT;
  }
  return Math.max(
    ANTENNA_MIN_MAST_HEIGHT,
    Math.min(ANTENNA_MAX_MAST_HEIGHT, Math.round(value)),
  );
}

export function antennaTotalHeight(mastHeight: number): number {
  return clampAntennaMastHeight(mastHeight) + ANTENNA_FIXED_HEIGHT;
}

export function antennaMountPosition(mastHeight: number): { x: number; y: number } {
  return {
    x: ANTENNA_MOUNT_LEFT,
    y: ANTENNA_TOP_ZONE_HEIGHT + ANTENNA_MOUNT_BOTTOM_OFFSET - antennaTotalHeight(mastHeight),
  };
}

export function clampAntennaPosition(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  mastHeight: number,
): { x: number; y: number } {
  const height = antennaTotalHeight(mastHeight);
  const maxX = Math.max(0, Math.floor(viewportWidth - ANTENNA_WIDTH));
  const maxY = Math.max(0, Math.floor(viewportHeight - height));
  const safeX = Number.isFinite(x) ? Math.round(x) : 0;
  const safeY = Number.isFinite(y) ? Math.round(y) : 0;
  return {
    x: Math.max(0, Math.min(maxX, safeX)),
    y: Math.max(0, Math.min(maxY, safeY)),
  };
}

export function isNearAntennaMount(
  x: number,
  y: number,
  mastHeight: number,
  threshold: number = ANTENNA_SNAP_DISTANCE,
): boolean {
  const mount = antennaMountPosition(mastHeight);
  return Math.hypot(x - mount.x, y - mount.y) <= threshold;
}

export function defaultAntennaState(): AntennaState {
  const mount = antennaMountPosition(ANTENNA_DEFAULT_MAST_HEIGHT);
  return {
    mastHeight: ANTENNA_DEFAULT_MAST_HEIGHT,
    detached: false,
    x: mount.x,
    y: mount.y,
  };
}

export function normalizeAntennaState(raw: unknown): AntennaState {
  const fallback = defaultAntennaState();
  if (typeof raw !== "object" || raw === null) {
    return fallback;
  }
  const candidate = raw as Partial<Record<keyof AntennaState, unknown>>;
  const mastHeight = clampAntennaMastHeight(
    typeof candidate.mastHeight === "number"
      ? candidate.mastHeight
      : fallback.mastHeight,
  );
  const mount = antennaMountPosition(mastHeight);
  const x =
    typeof candidate.x === "number" && Number.isFinite(candidate.x)
      ? Math.round(candidate.x)
      : mount.x;
  const y =
    typeof candidate.y === "number" && Number.isFinite(candidate.y)
      ? Math.round(candidate.y)
      : mount.y;
  return {
    mastHeight,
    detached: candidate.detached === true,
    x,
    y,
  };
}
