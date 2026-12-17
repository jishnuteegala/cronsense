import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const coveragePath = join(root, ".agents", "skills", "formal-verify-cronsense", "coverage.json");
const oracleTest = ".agents/skills/formal-verify-cronsense/check.test.ts";
const require = createRequire(import.meta.url);
const coveredFiles = ["src/cron/firings.ts", "src/cron/parse.ts"];
const writeMode = process.argv.includes("--write");
const unknownArgs = process.argv.slice(2).filter((arg) => arg !== "--write");

if (unknownArgs.length > 0) {
  console.error(
    `usage: node scripts/formal-verify-coverage.mjs [--write]; unknown: ${unknownArgs.join(", ")}`,
  );
  process.exit(1);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readCoverage() {
  let text;
  try {
    text = readFileSync(coveragePath, "utf8");
  } catch {
    fail(
      "formal verification coverage is missing: run `pnpm run update:formal-verify-coverage` after verifying the oracle.",
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(
      "formal verification coverage is not valid JSON: repair `.agents/skills/formal-verify-cronsense/coverage.json` or regenerate it with `pnpm run update:formal-verify-coverage`.",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail("formal verification coverage must be an object with a `files` map.");
  }
  const files = parsed.files;
  if (!files || typeof files !== "object" || Array.isArray(files)) {
    fail("formal verification coverage must be an object with a `files` map.");
  }

  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  for (const [file, hash] of entries) {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      fail(`formal verification coverage has an invalid sha256 for ${file}.`);
    }
  }

  const pinned = new Set(entries.map(([file]) => file));
  const missing = coveredFiles.filter((file) => !pinned.has(file));
  if (missing.length > 0) {
    fail(`formal verification coverage is missing required pins: ${missing.join(", ")}`);
  }
  const extra = [...pinned].filter((file) => !coveredFiles.includes(file));
  if (extra.length > 0) {
    fail(`formal verification coverage has unexpected pins: ${extra.join(", ")}`);
  }
  return entries;
}

function digest(file) {
  try {
    return createHash("sha256")
      .update(readFileSync(join(root, file)))
      .digest("hex");
  } catch {
    fail(`formal verification coverage names missing file: ${file}`);
  }
}

function fingerprints() {
  return Object.fromEntries(coveredFiles.map((file) => [file, digest(file)]));
}

function vitestBinPath() {
  let packageJsonPath;
  try {
    packageJsonPath = require.resolve("vitest/package.json");
  } catch {
    fail("formal verification oracle requires the local `vitest` package: run `pnpm install`.");
  }

  let packageJson;
  try {
    packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  } catch {
    fail("formal verification oracle could not read vitest package metadata.");
  }
  const bin = typeof packageJson.bin === "string" ? packageJson.bin : packageJson.bin?.vitest;
  if (typeof bin !== "string")
    fail("formal verification oracle could not find the vitest bin entry.");
  return join(dirname(packageJsonPath), bin);
}

function runOracle() {
  const result = spawnSync(process.execPath, [vitestBinPath(), "run", oracleTest], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) fail(`formal verification oracle could not start: ${result.error.message}`);
  if (result.status !== 0) fail("formal verification oracle failed; coverage was not updated.");
}

function writeCoverage(files) {
  const temporaryPath = `${coveragePath}.${process.pid}.tmp`;
  try {
    writeFileSync(temporaryPath, `${JSON.stringify({ files }, null, 2)}\n`);
    renameSync(temporaryPath, coveragePath);
  } catch (error) {
    rmSync(temporaryPath, { force: true });
    fail(`formal verification coverage could not be written: ${error.message}`);
  }
}

if (writeMode) {
  const before = fingerprints();
  runOracle();
  const after = fingerprints();
  const changed = coveredFiles.filter((file) => before[file] !== after[file]);
  if (changed.length > 0) {
    fail(
      `formal verification inputs changed while the oracle ran: ${changed.join(", ")}; coverage was not updated.`,
    );
  }
  writeCoverage(after);
  console.log(`Formal verification coverage updated: ${coveredFiles.length} files pinned.`);
} else {
  const entries = readCoverage();
  const stale = entries
    .filter(([file, expected]) => digest(file) !== expected)
    .map(([file]) => file);
  if (stale.length > 0) {
    console.error("Formal verification coverage is stale:");
    for (const file of stale) console.error(`  ${file} changed since the oracle was verified.`);
    console.error(
      "Fix: review `.agents/skills/formal-verify-cronsense/check.test.ts` against the change, then run `pnpm run update:formal-verify-coverage`; it refreshes the fingerprint only after the oracle passes.",
    );
    process.exit(1);
  }

  console.log(`Formal verification coverage is current: ${entries.length} files pinned.`);
}
