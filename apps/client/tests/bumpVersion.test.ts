import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("release version bump script", () => {
  it("accepts a v-prefixed semver and stores it without the prefix", () => {
    const fixtureRoot = mkdtempSync(path.join(os.tmpdir(), "media-share-version-bump-"));
    const scriptPath = path.join(fixtureRoot, "scripts", "bump-version.mjs");
    const files = [
      "package.json",
      "apps/client/package.json",
      "apps/server/package.json",
      "apps/mobile/package.json",
      "apps/client/src-tauri/tauri.conf.json",
    ];

    try {
      mkdirSync(path.dirname(scriptPath), { recursive: true });
      copyFileSync(
        fileURLToPath(new URL("../../../scripts/bump-version.mjs", import.meta.url)),
        scriptPath,
      );

      for (const relativePath of files) {
        const filePath = path.join(fixtureRoot, relativePath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, JSON.stringify({ version: "0.1.1" }));
      }

      const cargoPath = path.join(fixtureRoot, "apps/client/src-tauri/Cargo.toml");
      writeFileSync(cargoPath, '[package]\nname = "client"\nversion = "0.1.1"\n');

      const gradlePath = path.join(fixtureRoot, "apps/mobile/android/app/build.gradle");
      mkdirSync(path.dirname(gradlePath), { recursive: true });
      writeFileSync(
        gradlePath,
        'defaultConfig {\n  versionCode 1\n  versionName "0.1.1"\n}\n',
      );

      execFileSync(process.execPath, [scriptPath, "v0.2.0"]);

      for (const relativePath of files) {
        expect(JSON.parse(readFileSync(path.join(fixtureRoot, relativePath), "utf8")).version).toBe(
          "0.2.0",
        );
      }
      expect(readFileSync(cargoPath, "utf8")).toContain('version = "0.2.0"');
      const updatedGradle = readFileSync(gradlePath, "utf8");
      expect(updatedGradle).toContain("versionCode 2");
      expect(updatedGradle).toContain('versionName "0.2.0"');
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });
});
