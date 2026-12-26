/**
 * Sabotage fixtures proving every Atlas gate in docs/atlas/gates.json fails on violation.
 * All mutations and builds happen in a throwaway copy under the OS temp directory; the
 * working tree is only ever read, so an interrupted run cannot leave it sabotaged.
 */
import { execFileSync, execSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const GATES = JSON.parse(readFileSync(join(ROOT, "docs/atlas/gates.json"), "utf8")).gates;

const SABOTAGES = [
  {
    gateId: "live-auditor.G1",
    file: "src/cli/live-audit.ts",
    target: "if (a === 169 && b === 254) return `link-local/cloud-metadata IP ${host} is blocked`;",
    replacement:
      "if (false && a === 169 && b === 254) return `link-local/cloud-metadata IP ${host} is blocked`;",
  },
  {
    gateId: "static-auditor.G1",
    file: "src/cli/rules.ts",
    target: 'if (!css.includes("/*")) return css;',
    replacement: "return css; // sabotaged comment stripping",
  },
  {
    gateId: "runtime-core.G1",
    file: "src/confirm-gate.ts",
    target: 'if (e.key === "Escape") return done(false);',
    replacement: 'if (e.key === "Escape") return done(true);',
  },
];

function gateCmd(id) {
  const g = GATES.find((x) => x.id === id);
  if (!g) throw new Error(`Missing gate ${id}`);
  return g.check;
}

/** Copies tracked + untracked (non-ignored) files, including uncommitted edits. */
function populateSandbox(sandbox) {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  for (const rel of new Set(files.split("\0").filter(Boolean))) {
    const from = join(ROOT, rel);
    // Skips files deleted in the working tree and nested repository directories.
    if (!statSync(from, { throwIfNoEntry: false })?.isFile()) continue;
    const to = join(sandbox, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

function runGate(gateId, cwd) {
  try {
    execSync(gateCmd(gateId), { cwd, stdio: "pipe" });
    return { exitCode: 0, output: "" };
  } catch (err) {
    return {
      exitCode: typeof err.status === "number" ? err.status : 1,
      output: `${err.stdout ?? ""}${err.stderr ?? ""}`,
    };
  }
}

function runSabotage(sandbox, { gateId, file, target, replacement }) {
  const fullPath = join(sandbox, file);
  const original = readFileSync(fullPath, "utf8");
  if (!original.includes(target)) {
    throw new Error(`Sabotage target not found in ${file}`);
  }
  // Without a green baseline, a broken sandbox would look like a gate catching the sabotage.
  const baseline = runGate(gateId, sandbox);
  if (baseline.exitCode !== 0) {
    throw new Error(`${gateId} fails before sabotage:\n${baseline.output.slice(-4000)}`);
  }
  writeFileSync(fullPath, original.replace(target, () => replacement), "utf8");
  try {
    return runGate(gateId, sandbox).exitCode;
  } finally {
    writeFileSync(fullPath, original, "utf8");
  }
}

// realpath expands Windows 8.3 short names and the macOS /var symlink.
const sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-ux-sabotage-")));
const linkedModules = join(sandbox, "node_modules");
let linked = false;
const results = {};
try {
  populateSandbox(sandbox);
  symlinkSync(realpathSync.native(join(ROOT, "node_modules")), linkedModules, "junction");
  linked = true;
  for (const sabotage of SABOTAGES) {
    results[sabotage.gateId] = runSabotage(sandbox, sabotage);
  }
} finally {
  // Drop the link first so recursive cleanup can never reach the real node_modules.
  if (linked) unlinkSync(linkedModules);
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(JSON.stringify(results, null, 2));
const missed = Object.entries(results)
  .filter(([, rc]) => rc === 0)
  .map(([id]) => id);
if (missed.length > 0) {
  console.error(`ERROR: gates did not fail under sabotage: ${missed.join(", ")}`);
  process.exit(1);
}
