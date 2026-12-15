import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditDirectory, formatAuditTerminal } from "./audit.js";
import { initSkill, type InitTarget } from "./init.js";

export interface CliIO {
  log: (msg: string) => void;
  error: (msg: string) => void;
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
  agent-ux init [--target auto|claude|antigravity|cursor|codex|agents-md|all] [--dir <path>] [--force]
  agent-ux --version
  agent-ux --help`;

export async function runCli(
  argv: string[],
  io: CliIO = { log: console.log, error: console.error },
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
    let dir = ".";
    let asJson = false;
    let minScore: number | null = null;

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--min-score") {
        const val = Number(rest[++i]);
        if (Number.isNaN(val) || val < 0 || val > 100) {
          io.error("Invalid --min-score value (expected 0-100)");
          return 1;
        }
        minScore = val;
      } else if (!arg.startsWith("-")) {
        dir = arg;
      } else {
        io.error(`Unknown option: ${arg}`);
        return 1;
      }
    }

    const report = await auditDirectory(dir);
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
        dir = rest[++i] ?? ".";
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
