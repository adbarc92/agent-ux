import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import type { AuditReport } from "../types.js";
import type { LiveAuditReport } from "./live-audit.js";
import { evaluateRules, stripMarkupComments, type ScannedFile } from "./rules.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  ".superpowers",
]);

const STYLE_EXTS = new Set([".css", ".scss"]);
const MARKUP_EXTS = new Set([".html", ".htm", ".jsx", ".tsx", ".vue", ".svelte"]);
const MODULE_EXTS = new Set([".ts", ".js", ".mjs"]);

function shouldIgnoreFile(name: string): boolean {
  return (
    /\.min\.[^.]+$/i.test(name) ||
    /\.d\.ts$/i.test(name) ||
    /\.(test|spec)\.[^.]+$/i.test(name)
  );
}

function toPosix(p: string): string {
  return p.split("\\").join("/");
}

/**
 * Extract live `<style>` bodies. Blocks are located in the comment-stripped source, which has
 * the same offsets as the original, so bodies (and their snippets) come from the original.
 */
function extractInlineStyles(relPath: string, content: string): ScannedFile[] {
  const out: ScannedFile[] = [];
  const clean = stripMarkupComments(content);
  const re = /(<style\b[^>]*>)([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const bodyStart = m.index + m[1]!.length;
    const offset = content.slice(0, bodyStart).split("\n").length - 1;
    const body = content.slice(bodyStart, bodyStart + m[2]!.length);
    out.push({ relPath, content: body, lineOffset: offset });
  }
  return out;
}

async function walk(dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await walk(join(dir, entry.name), out);
    } else if (entry.isFile()) {
      if (shouldIgnoreFile(entry.name)) continue;
      const ext = extname(entry.name).toLowerCase();
      if (STYLE_EXTS.has(ext) || MARKUP_EXTS.has(ext) || MODULE_EXTS.has(ext)) {
        out.push(join(dir, entry.name));
      }
    }
  }
}

export function gradeFor(score: number): "A" | "B" | "C" | "D" | "F" {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

export async function auditDirectory(targetDir: string): Promise<AuditReport> {
  const root = resolve(targetDir);
  const paths: string[] = [];
  await walk(root, paths);

  if (paths.length === 0) {
    return {
      targetDir: root,
      filesScanned: 0,
      score: null,
      grade: null,
      error: "no_ui_files",
      rules: [],
    };
  }

  const styleFiles: ScannedFile[] = [];
  const markupFiles: ScannedFile[] = [];
  const moduleFiles: ScannedFile[] = [];

  for (const fullPath of paths) {
    const relPath = toPosix(relative(root, fullPath));
    const ext = extname(fullPath).toLowerCase();
    const content = await readFile(fullPath, "utf8");
    if (STYLE_EXTS.has(ext)) {
      styleFiles.push({ relPath, content, lineOffset: 0 });
    } else if (MARKUP_EXTS.has(ext)) {
      markupFiles.push({ relPath, content, lineOffset: 0 });
      styleFiles.push(...extractInlineStyles(relPath, content));
    } else if (MODULE_EXTS.has(ext)) {
      moduleFiles.push({ relPath, content, lineOffset: 0 });
    }
  }

  const rules = evaluateRules({
    targetDir: root,
    styleFiles,
    markupFiles,
    moduleFiles,
  });

  const score = rules.reduce((sum, r) => sum + r.score, 0);
  return {
    targetDir: root,
    filesScanned: paths.length,
    score,
    grade: gradeFor(score),
    rules,
  };
}

export function formatAuditTerminal(report: AuditReport | LiveAuditReport): string {
  if (report.error === "no_ui_files" || report.score === null) {
    return `agent-ux audit: No scannable UI files found in ${report.targetDir}`;
  }
  const targetLine =
    "mode" in report && report.mode === "live"
      ? `Target: ${report.targetUrl} (live browser audit)`
      : `Target: ${report.targetDir} (${report.filesScanned} files scanned)`;
  const lines: string[] = [
    `agent-ux Skydive Readiness Audit — ${report.score}/100 (Grade ${report.grade})`,
    targetLine,
    "",
  ];
  for (const r of report.rules) {
    const tag = r.status === "pass" ? "PASS" : r.status === "warn" ? "WARN" : "FAIL";
    lines.push(`[${tag}] ${r.score.toString().padStart(2)}/${r.maxScore}  ${r.id} — ${r.title}`);
    if (r.status !== "pass") {
      for (const f of r.findings) {
        lines.push(`       - ${f.file}:${f.line}  ${f.snippet}`);
      }
      if (r.findingsCount > r.findings.length) {
        lines.push(`       ... and ${r.findingsCount - r.findings.length} more`);
      }
      lines.push(`       Fix: ${r.fixHint}`);
    }
  }
  return lines.join("\n");
}
