import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const scriptSource = join(process.cwd(), "scripts", "formal-verify-coverage.mjs");
const tempRoots = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function validCoverage() {
  return {
    "src/cron/firings.ts": sha256("firings\n"),
    "src/cron/parse.ts": sha256("parse\n"),
  };
}

function coveragePath(root) {
  return join(root, ".agents", "skills", "formal-verify-cronsense", "coverage.json");
}

function makeRepo({
  coverageFiles = validCoverage(),
  mutateDuringOracle = false,
  oracleStatus = 0,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "cronsense-formal-coverage-"));
  tempRoots.push(root);
  mkdirSync(dirname(join(root, "scripts", "formal-verify-coverage.mjs")), { recursive: true });
  mkdirSync(dirname(coveragePath(root)), { recursive: true });
  mkdirSync(dirname(join(root, "src", "cron", "firings.ts")), { recursive: true });
  mkdirSync(dirname(join(root, "node_modules", "vitest", "bin", "run-vitest.mjs")), {
    recursive: true,
  });
  copyFileSync(scriptSource, join(root, "scripts", "formal-verify-coverage.mjs"));
  writeFileSync(join(root, "src", "cron", "firings.ts"), "firings\n");
  writeFileSync(join(root, "src", "cron", "parse.ts"), "parse\n");
  writeFileSync(
    join(root, "node_modules", "vitest", "package.json"),
    `${JSON.stringify({ bin: { vitest: "./bin/run-vitest.mjs" } })}\n`,
  );
  writeFileSync(
    join(root, "node_modules", "vitest", "bin", "run-vitest.mjs"),
    `import { writeFileSync } from "node:fs";\nconst expected = process.argv[2] === "run" && process.argv[3] === ".agents/skills/formal-verify-cronsense/check.test.ts";\nif (expected && ${mutateDuringOracle}) writeFileSync("src/cron/firings.ts", "mutated\\n");\nprocess.exit(expected ? ${oracleStatus} : 2);\n`,
  );
  writeFileSync(coveragePath(root), `${JSON.stringify({ files: coverageFiles }, null, 2)}\n`);
  return root;
}

function runCli(root, args = []) {
  return spawnSync(
    process.execPath,
    [join(root, "scripts", "formal-verify-coverage.mjs"), ...args],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
}

describe("formal verification coverage CLI", () => {
  it.each(["src/cron/firings.ts", "src/cron/parse.ts"])(
    "rejects a manifest missing %s",
    (missing) => {
      const coverageFiles = validCoverage();
      delete coverageFiles[missing];
      const root = makeRepo({ coverageFiles });

      const result = runCli(root);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("missing required pins");
      expect(result.stderr).toContain(missing);
    },
  );

  it("rejects a manifest with an unexpected pin", () => {
    const root = makeRepo({
      coverageFiles: { ...validCoverage(), "src/cron/unrelated.ts": sha256("unrelated\n") },
    });

    const result = runCli(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unexpected pins");
    expect(result.stderr).toContain("src/cron/unrelated.ts");
  });

  it("rejects a stale pin without writing", () => {
    const coverageFiles = validCoverage();
    coverageFiles["src/cron/firings.ts"] = sha256("stale\n");
    const root = makeRepo({ coverageFiles });
    const before = readFileSync(coveragePath(root), "utf8");

    const result = runCli(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("src/cron/firings.ts changed since the oracle was verified");
    expect(readFileSync(coveragePath(root), "utf8")).toBe(before);
  });

  it("does not write coverage when direct writer invocation fails the oracle", () => {
    const root = makeRepo({ oracleStatus: 1 });
    const before = readFileSync(coveragePath(root), "utf8");

    const result = runCli(root, ["--write"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("oracle failed");
    expect(readFileSync(coveragePath(root), "utf8")).toBe(before);
  });

  it("does not write coverage when an input changes during the oracle", () => {
    const root = makeRepo({ mutateDuringOracle: true });
    const before = readFileSync(coveragePath(root), "utf8");

    const result = runCli(root, ["--write"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("inputs changed while the oracle ran");
    expect(readFileSync(coveragePath(root), "utf8")).toBe(before);
  });

  it("refreshes required pins when direct writer invocation passes the oracle", () => {
    const coverageFiles = validCoverage();
    coverageFiles["src/cron/firings.ts"] = sha256("stale\n");
    const root = makeRepo({ coverageFiles });

    const result = runCli(root, ["--write"]);

    expect(result.status).toBe(0);
    const written = JSON.parse(readFileSync(coveragePath(root), "utf8"));
    expect(written.files).toEqual(validCoverage());
  });

  it("regenerates corrupt coverage after the oracle passes", () => {
    const root = makeRepo();
    writeFileSync(coveragePath(root), "not json\n");

    const result = runCli(root, ["--write"]);

    expect(result.status).toBe(0);
    const written = JSON.parse(readFileSync(coveragePath(root), "utf8"));
    expect(written.files).toEqual(validCoverage());
  });
});
