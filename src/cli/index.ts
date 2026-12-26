import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditDirectory, formatAuditTerminal } from "./audit.js";
import { initSkill, type InitTarget } from "./init.js";
import { auditUrl, type LiveAuditOptions, type WaitUntil } from "./live-audit.js";

export interface CliIO {
  log: (msg: string) => void;
  error: (msg: string) => void;
}

/** Injectable seams for tests (e.g. a `loadPlaywright` that simulates a missing peer). */
export interface CliDeps {
  loadPlaywright?: LiveAuditOptions["loadPlaywright"];
}

const WAIT_UNTIL_VALUES = new Set<string>(["load", "domcontentloaded", "networkidle"]);

/**
 * Windows-safe audit target classification. Only http(s) URLs are live targets; any other
 * explicit scheme of 2+ characters (`file:`, `javascript:`, `ftp:`, `data:`) is rejected.
 * Single-letter "schemes" are drive letters (`C:\proj`, `D:/app`) and stay directories.
 */
export function classifyAuditTarget(target: string): "url" | "dir" | "unsupported-scheme" {
  if (/^https?:\/\//i.test(target)) return "url";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(target)) return "unsupported-scheme";
  return "dir";
}

const VALID_TARGETS = new Set<InitTarget>([
  "auto",
  "claude",
  "antigravity",
  "cursor",
  "codex",
  "agents-md",
  "all",
]);

function readVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const rel of ["../../package.json", "../package.json"]) {
    const p = resolve(here, rel);
    if (existsSync(p)) {
      const pkg = JSON.parse(readFileSync(p, "utf8")) as { version?: string };
      if (pkg.version) return pkg.version;
    }
  }
  return "0.1.0";
}

const HELP = `agent-ux — Skydive-first, human-supplemental UI/UX toolkit

Usage:
  agent-ux audit [dir] [--json] [--min-score <0-100>]
  agent-ux audit <url> [--json] [--min-score <0-100>] [--timeout <ms>]
                 [--wait-until load|domcontentloaded|networkidle] [--viewport <WxH>]
  agent-ux init [--target auto|claude|antigravity|cursor|codex|agents-md|all] [--dir <path>] [--force]
  agent-ux --version
  agent-ux --help

Run without installing: npx @adbarc92/agent-ux <command>
Install: npm install @adbarc92/agent-ux`;

export async function runCli(
  argv: string[],
  io: CliIO = { log: console.log, error: console.error },
  deps: CliDeps = {},
): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    io.log(HELP);
    return 0;
  }
  if (cmd === "--version" || cmd === "-v") {
    io.log(readVersion());
    return 0;
  }

  if (cmd === "audit") {
    let target = ".";
    let targetSet = false;
    let asJson = false;
    let minScore: number | null = null;
    let timeout: number | null = null;
    let waitUntil: WaitUntil | null = null;
    let viewport: { width: number; height: number } | null = null;

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--min-score") {
        const raw = rest[++i] ?? "";
        const val = Number(raw);
        if (raw.trim() === "" || Number.isNaN(val) || val < 0 || val > 100) {
          io.error("Invalid --min-score value (expected 0-100)");
          return 1;
        }
        minScore = val;
      } else if (arg === "--timeout") {
        const raw = rest[++i] ?? "";
        const val = Number(raw);
        if (!/^\d+$/.test(raw) || val < 1000 || val > 120000) {
          io.error("Invalid --timeout value (expected integer ms in 1000-120000)");
          return 1;
        }
        timeout = val;
      } else if (arg === "--wait-until") {
        const val = rest[++i] ?? "";
        if (!WAIT_UNTIL_VALUES.has(val)) {
          io.error("Invalid --wait-until value (expected load|domcontentloaded|networkidle)");
          return 1;
        }
        waitUntil = val as WaitUntil;
      } else if (arg === "--viewport") {
        const m = /^(\d+)x(\d+)$/.exec(rest[++i] ?? "");
        const width = m ? Number(m[1]) : 0;
        const height = m ? Number(m[2]) : 0;
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
          io.error("Invalid --viewport value (expected <width>x<height>, e.g. 1280x800)");
          return 1;
        }
        viewport = { width, height };
      } else if (!arg.startsWith("-")) {
        if (targetSet) {
          io.error(`Unexpected extra positional argument: ${arg}`);
          return 1;
        }
        target = arg;
        targetSet = true;
      } else {
        io.error(`Unknown option: ${arg}`);
        return 1;
      }
    }

    const kind = classifyAuditTarget(target);
    if (kind === "unsupported-scheme") {
      io.error(
        `Unsupported audit target "${target}": only http:// and https:// URLs (or a directory) can be audited.`,
      );
      return 1;
    }

    if (kind === "url") {
      const result = await auditUrl(target, {
        ...(timeout !== null ? { timeout } : {}),
        ...(waitUntil !== null ? { waitUntil } : {}),
        ...(viewport !== null ? { viewport } : {}),
        ...(deps.loadPlaywright ? { loadPlaywright: deps.loadPlaywright } : {}),
      });
      if (result.score === null) {
        if (asJson) io.log(JSON.stringify(result, null, 2));
        else io.error(result.message);
        return 1;
      }
      io.log(asJson ? JSON.stringify(result, null, 2) : formatAuditTerminal(result));
      if (minScore !== null && result.score < minScore) return 1;
      return 0;
    }

    if (timeout !== null || waitUntil !== null || viewport !== null) {
      io.error(
        "--timeout, --wait-until and --viewport only apply to live URL targets (http:// or https://).",
      );
      return 1;
    }

    const report = await auditDirectory(target);
    io.log(asJson ? JSON.stringify(report, null, 2) : formatAuditTerminal(report));
    if (report.error === "no_ui_files" || report.score === null) return 2;
    if (minScore !== null && report.score < minScore) return 1;
    return 0;
  }

  if (cmd === "init") {
    let target: InitTarget = "auto";
    let dir = ".";
    let force = false;

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "--target") {
        const val = rest[++i] as InitTarget;
        if (!VALID_TARGETS.has(val)) {
          io.error(`Invalid --target "${val}"`);
          return 1;
        }
        target = val;
      } else if (arg === "--dir") {
        const val = rest[++i];
        if (!val || val.startsWith("-")) {
          io.error("Missing directory path for --dir");
          return 1;
        }
        dir = val;
      } else if (arg === "--force") {
        force = true;
      } else {
        io.error(`Unknown option: ${arg}`);
        return 1;
      }
    }

    const res = await initSkill({ target, dir, force });
    for (const p of res.written) io.log(`Installed: ${p}`);
    for (const p of res.skipped) io.log(`Skipped (exists, use --force): ${p}`);
    return 0;
  }

  io.error(`Unknown command: ${cmd}\n\n${HELP}`);
  return 1;
}

if (!process.env.VITEST) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
