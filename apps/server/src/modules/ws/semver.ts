export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly (string | number)[];
}

const SEMVER_REGEX =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_REGEX.exec(raw.trim());
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prereleaseRaw = match[4];
  const prerelease = prereleaseRaw
    ? prereleaseRaw
        .split(".")
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];

  return { major, minor, patch, prerelease };
}

export function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) {
    return a.major < b.major ? -1 : 1;
  }
  if (a.minor !== b.minor) {
    return a.minor < b.minor ? -1 : 1;
  }
  if (a.patch !== b.patch) {
    return a.patch < b.patch ? -1 : 1;
  }

  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) {
    return 0;
  }
  if (aPre.length === 0) {
    return 1;
  }
  if (bPre.length === 0) {
    return -1;
  }

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) {
      return -1;
    }
    if (bi === undefined) {
      return 1;
    }
    if (ai === bi) {
      continue;
    }
    if (typeof ai === "number" && typeof bi === "number") {
      return ai < bi ? -1 : 1;
    }
    if (typeof ai === "number") {
      return -1;
    }
    if (typeof bi === "number") {
      return 1;
    }
    return ai < bi ? -1 : 1;
  }

  return 0;
}

/**
 * Returns true if `clientVersion` is strictly older than `latestVersion`
 * according to Semantic Versioning 2.0.0.
 */
export function isSemverOlder(
  clientVersion: string,
  latestVersion: string,
): boolean {
  const client = parseSemver(clientVersion);
  const latest = parseSemver(latestVersion);
  if (!client || !latest) {
    return false;
  }
  return compareSemver(client, latest) < 0;
}
