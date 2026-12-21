export type CallVariant = 1 | 2 | 3;

/**
 * Picks one of the three CALL ringtone variants. When possible avoids
 * repeating the previously used variant so consecutive presses vary.
 */
export function pickRandomCallVariant(
  lastVariant: CallVariant | null,
  random: () => number = Math.random,
): CallVariant {
  const raw = random();
  const normalized = Number.isFinite(raw) ? Math.abs(raw) % 1 : 0;
  const base = (Math.floor(normalized * 3) + 1) as CallVariant;
  if (lastVariant === null || base !== lastVariant) {
    return base;
  }
  return ((base % 3) + 1) as CallVariant;
}
