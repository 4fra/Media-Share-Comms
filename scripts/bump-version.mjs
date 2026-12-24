#!/usr/bin/env node

import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const rawVersion = process.argv[2]?.trim().replace(/^v(?=\d)/, "") ?? "";

if (!rawVersion || !SEMVER_REGEX.test(rawVersion)) {
  console.error(
    "Usage: node scripts/bump-version.mjs <semver> (expected [v]X.Y.Z or [v]X.Y.Z-prerelease, e.g. 0.2.0)",
  );
  process.exit(1);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

function updateJsonVersion(relativePath, newVersion) {
  const filePath = path.join(repoRoot, relativePath);
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  parsed.version = newVersion;
  fs.writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return relativePath;
}

function updateCargoTomlPackageVersion(relativePath, newVersion) {
  const filePath = path.join(repoRoot, relativePath);
  const raw = fs.readFileSync(filePath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let inPackageSection = false;
  let updated = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      inPackageSection = trimmed === "[package]";
      continue;
    }
    if (inPackageSection && /^version\s*=\s*"[^"]*"/.test(trimmed)) {
      lines[i] = lines[i].replace(/^(version\s*=\s*)"[^"]*"/, `$1"${newVersion}"`);
      updated = true;
      break;
    }
  }

  if (!updated) {
    throw new Error(`Could not find [package] version in ${relativePath}`);
  }

  fs.writeFileSync(filePath, lines.join(eol), "utf8");
  return relativePath;
}

function updateAndroidGradleVersion(relativePath, newVersion) {
  const filePath = path.join(repoRoot, relativePath);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  let next = raw;

  const codeMatch = next.match(/versionCode\s+(\d+)/);
  if (codeMatch) {
    const nextCode = Number.parseInt(codeMatch[1], 10) + 1;
    next = next.replace(/versionCode\s+\d+/, `versionCode ${nextCode}`);
  } else {
    throw new Error(`Could not find versionCode in ${relativePath}`);
  }

  if (/versionName\s+"[^"]*"/.test(next)) {
    next = next.replace(/versionName\s+"[^"]*"/, `versionName "${newVersion}"`);
  } else {
    throw new Error(`Could not find versionName in ${relativePath}`);
  }

  fs.writeFileSync(filePath, next, "utf8");
  return relativePath;
}

const updatedFiles = [
  updateJsonVersion("package.json", rawVersion),
  updateJsonVersion("apps/client/package.json", rawVersion),
  updateJsonVersion("apps/server/package.json", rawVersion),
  updateJsonVersion("apps/client/src-tauri/tauri.conf.json", rawVersion),
  updateCargoTomlPackageVersion("apps/client/src-tauri/Cargo.toml", rawVersion),
];

if (fs.existsSync(path.join(repoRoot, "apps/mobile/package.json"))) {
  updatedFiles.push(updateJsonVersion("apps/mobile/package.json", rawVersion));
}

const updatedGradle = updateAndroidGradleVersion(
  "apps/mobile/android/app/build.gradle",
  rawVersion,
);
if (updatedGradle) {
  updatedFiles.push(updatedGradle);
}

console.log(`Updated version to ${rawVersion} in:\n- ${updatedFiles.join("\n- ")}`);
