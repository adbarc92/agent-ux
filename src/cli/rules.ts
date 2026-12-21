import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AuditFinding, AuditRuleResult, AuditRuleStatus } from "../types.js";

export interface ScannedFile {
  relPath: string;
  content: string;
  lineOffset: number;
}

export interface ScanContext {
  targetDir: string;
  styleFiles: ScannedFile[];
  markupFiles: ScannedFile[];
  moduleFiles: ScannedFile[];
}

function lineAt(content: string, index: number, offset = 0): number {
  let line = 1 + offset;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

function snippetAt(content: string, index: number): string {
  const start = content.lastIndexOf("\n", index) + 1;
  const endIdx = content.indexOf("\n", index);
  const end = endIdx === -1 ? content.length : endIdx;
  const clipped = content.slice(start, end).trim().slice(0, 120);
  // Never leave a dangling high surrogate (half of an astral code point) at the cut.
  return /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
}

export interface RuleMeta {
  readonly id: string;
  readonly title: string;
  readonly fixHint: string;
}

/**
 * Shared metadata for the 10 Skydive-UX rules, in report order. Both the static
 * auditor (`evaluateRules`) and the live-URL auditor (`live-audit.ts`) build their
 * results from this single source of truth.
 */
export const RULE_META = {
  hoverOnly: {
    id: "no-hover-only-actions",
    title: "No hover-only actions",
    fixHint:
      "Pair `:hover` visibility rules with `:focus-within` / `:focus-visible` or keep actions visible.",
  },
  dragOnly: {
    id: "no-drag-only-controls",
    title: "No drag-only controls",
    fixHint:
      "Pair `draggable`/`onDragStart` with keyboard handlers (`onKeyDown`) or `data-agent-action`.",
  },
  transitionLatency: {
    id: "transition-latency",
    title: "Low transition latency / instant override",
    fixHint:
      "Keep transitions <= 150ms or add `agent-ux` Instant Mode / `@media (prefers-reduced-motion: reduce)`.",
  },
  reducedMotion: {
    id: "prefers-reduced-motion",
    title: "Reduced-motion / Instant Mode support",
    fixHint:
      "Import `@adbarc92/agent-ux` (Instant Mode) or add `@media (prefers-reduced-motion: reduce)`.",
  },
  iconLabels: {
    id: "labeled-icon-controls",
    title: "All icon controls labeled",
    fixHint:
      "Add `aria-label`, `title`, `data-agent-label`, or visible text to icon-only buttons/links.",
  },
  cursorFree: {
    id: "cursor-free-surface",
    title: "Cursor-free programmatic action surface",
    fixHint:
      "Expose actions via `agent-ux` (`registerAction` / `data-agent-action`) or WebMCP `document.modelContext`.",
  },
  destructive: {
    id: "guarded-destructive-actions",
    title: "Destructive actions guarded",
    fixHint:
      "Add `data-agent-confirm=\"...\"` or `destructive: true` to destructive buttons and actions.",
  },
  state: {
    id: "video-legible-state",
    title: "Video-legible explicit state signals",
    fixHint:
      "Expose state with `data-agent-state` / `setState()` or pair `aria-live` with `role=\"status\"`/`aria-busy`.",
  },
  overlays: {
    id: "no-overlay-traps",
    title: "No unguarded floating overlay traps",
    fixHint:
      "Mark high z-index fixed overlays with `role=\"dialog\"` + `aria-modal=\"true\"` and Escape dismissal.",
  },
  llmsTxt: {
    id: "aeo-llms-txt",
    title: "AEO machine-readable llms.txt present",
    fixHint:
      "Add a root `llms.txt` (or `public/llms.txt` / `docs/llms.txt`) describing your app and actions.",
  },
} as const satisfies Record<string, RuleMeta>;

/** Violation-count scoring: 0 findings → pass (10), 1–2 → warn (5), 3+ → fail (0). */
export function scoreViolation(meta: RuleMeta, findings: AuditFinding[]): AuditRuleResult {
  const count = findings.length;
  const status: AuditRuleStatus = count === 0 ? "pass" : count <= 2 ? "warn" : "fail";
  const score = status === "pass" ? 10 : status === "warn" ? 5 : 0;
  return {
    id: meta.id,
    title: meta.title,
    status,
    score,
    maxScore: 10,
    findingsCount: count,
    findings: findings.slice(0, 5),
    fixHint: meta.fixHint,
  };
}

/** Presence scoring: pass → 10, warn → 5, fail → 0. */
export function scorePresence(
  meta: RuleMeta,
  status: AuditRuleStatus,
  findings: AuditFinding[] = [],
): AuditRuleResult {
  const score = status === "pass" ? 10 : status === "warn" ? 5 : 0;
  return {
    id: meta.id,
    title: meta.title,
    status,
    score,
    maxScore: 10,
    findingsCount: findings.length,
    findings: findings.slice(0, 5),
    fixHint: meta.fixHint,
  };
}

interface ParsedTag {
  tag: string;
  attrs: string;
  inner: string;
  index: number;
}

function skipString(s: string, i: number): number {
  const q = s[i]!;
  i++;
  while (i < s.length) {
    if (s[i] === "\\") {
      i += 2;
      continue;
    }
    if (s[i] === q) return i + 1;
    i++;
  }
  return i;
}

function scanTags(content: string, tagNames: Set<string>): ParsedTag[] {
  const out: ParsedTag[] = [];
  const openRe = /<([a-zA-Z][\w-]*)(?=[\s/>])/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(content)) !== null) {
    const tag = m[1]!.toLowerCase();
    if (!tagNames.has(tag)) continue;
    let i = m.index + m[0].length;
    let braceDepth = 0;
    let selfClosing = false;
    while (i < content.length) {
      const ch = content[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        i = skipString(content, i);
        continue;
      }
      if (ch === "{") {
        braceDepth++;
        i++;
        continue;
      }
      if (ch === "}" && braceDepth > 0) {
        braceDepth--;
        i++;
        continue;
      }
      if (braceDepth === 0 && ch === ">") {
        selfClosing = content[i - 1] === "/";
        break;
      }
      i++;
    }
    if (i >= content.length) continue;
    const attrs = content.slice(m.index + m[0].length, selfClosing ? i - 1 : i);
    if (selfClosing) {
      out.push({ tag, attrs, inner: "", index: m.index });
      continue;
    }
    const closeRe = new RegExp(`</${tag}\\s*>`, "gi");
    closeRe.lastIndex = i + 1;
    const cm = closeRe.exec(content);
    if (!cm) continue;
    out.push({
      tag,
      attrs,
      inner: content.slice(i + 1, cm.index),
      index: m.index,
    });
  }
  return out;
}

function scanActionObjectBodies(content: string): Array<{ body: string; index: number }> {
  const out: Array<{ body: string; index: number }> = [];
  const callRe = /\b(?:registerAction|useAgentAction)\s*\(\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(content)) !== null) {
    let i = m.index + m[0].length;
    let depth = 1;
    const start = i;
    while (i < content.length && depth > 0) {
      const ch = content[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        i = skipString(content, i);
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      i++;
    }
    if (depth === 0) {
      out.push({ body: content.slice(start, i - 1), index: m.index });
    }
  }
  return out;
}

/** Length of leading whitespace, so a selector's position is its first real character. */
function leadingWs(s: string): number {
  return s.length - s.trimStart().length;
}

/**
 * True when a label attribute is present with a usable value. Quoted literals must be
 * non-blank; unquoted values and JSX expressions (`{...}`) are treated as labels.
 */
function hasNonEmptyLabelAttr(attrs: string): boolean {
  const re = /\b(?:aria-label|aria-labelledby|title|data-agent-label)\s*=\s*(?:"([^"]*)"|'([^']*)'|(?=\S))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrs)) !== null) {
    const literal = m[1] ?? m[2];
    if (literal === undefined || literal.trim() !== "") return true;
  }
  return false;
}

function parseDurationMs(raw: string): number {
  const m = raw.trim().match(/^([\d.]+)\s*(ms|s)$/i);
  if (!m) return 0;
  const val = Number(m[1]);
  return m[2]!.toLowerCase() === "s" ? val * 1000 : val;
}

export function evaluateRules(ctx: ScanContext): AuditRuleResult[] {
  const allCode = [...ctx.markupFiles, ...ctx.moduleFiles];
  // Accept both the published scoped name and the legacy unscoped name.
  const hasAgentUXImport = allCode.some((f) =>
    /from\s+["'](?:@adbarc92\/)?agent-ux(?:\/react)?["']|require\(["'](?:@adbarc92\/)?agent-ux(?:\/react)?["']\)/.test(
      f.content,
    ),
  );
  const hasReducedMotionCss = ctx.styleFiles.some((f) =>
    /@media\s*\([^)]*prefers-reduced-motion/i.test(f.content),
  );
  const hasInstantModeCss = ctx.styleFiles.some((f) =>
    /data-agent-mode\s*=\s*["']instant["']/i.test(f.content),
  );
  const hasLatencyOverride = hasReducedMotionCss || hasInstantModeCss || hasAgentUXImport;

  // 1. no-hover-only-actions
  const hoverFindings: AuditFinding[] = [];
  const cssBlockRe = /([^{}]+)\{([^{}]+)\}/g;
  for (const f of ctx.styleFiles) {
    let m: RegExpExecArray | null;
    cssBlockRe.lastIndex = 0;
    while ((m = cssBlockRe.exec(f.content)) !== null) {
      const selector = m[1]!.trim();
      const body = m[2]!;
      if (selector.startsWith("@") || !/:hover\b/.test(selector)) continue;
      if (/:focus-within\b|:focus-visible\b|:focus\b/.test(selector)) continue;
      if (/\b(display\s*:\s*(block|flex|inline|grid)|visibility\s*:\s*visible|opacity\s*:\s*1(\.0)?\b)/i.test(body)) {
        hoverFindings.push({
          file: f.relPath,
          line: lineAt(f.content, m.index + leadingWs(m[1]!), f.lineOffset),
          snippet: `${selector.replace(/\s+/g, " ").slice(0, 70)} { ... }`,
        });
      }
    }
  }

  // 2. no-drag-only-controls
  const dragFindings: AuditFinding[] = [];
  const dragRe = /\b(draggable\s*=\s*["']?true["']?|onDragStart\s*=)/gi;
  for (const f of ctx.markupFiles) {
    let m: RegExpExecArray | null;
    dragRe.lastIndex = 0;
    while ((m = dragRe.exec(f.content)) !== null) {
      const start = Math.max(0, m.index - 200);
      const end = Math.min(f.content.length, m.index + 240);
      const windowStr = f.content.slice(start, end);
      if (!/\b(onKeyDown|onkeydown|data-agent-action)\b/.test(windowStr)) {
        dragFindings.push({
          file: f.relPath,
          line: lineAt(f.content, m.index, f.lineOffset),
          snippet: snippetAt(f.content, m.index),
        });
      }
    }
  }

  // 3. transition-latency
  const latencyFindings: AuditFinding[] = [];
  if (!hasLatencyOverride) {
    const durRe = /\b(transition(?:-duration)?|animation(?:-duration)?)\s*:\s*([^;{}]+)/gi;
    const smoothRe = /\bscroll-behavior\s*:\s*smooth\b/gi;
    for (const f of ctx.styleFiles) {
      let m: RegExpExecArray | null;
      durRe.lastIndex = 0;
      while ((m = durRe.exec(f.content)) !== null) {
        const val = m[2]!;
        const times = val.match(/\d*\.?\d+\s*(?:ms|s)\b/gi) ?? [];
        if (times.some((t) => parseDurationMs(t) > 150)) {
          latencyFindings.push({
            file: f.relPath,
            line: lineAt(f.content, m.index, f.lineOffset),
            snippet: snippetAt(f.content, m.index),
          });
        }
      }
      smoothRe.lastIndex = 0;
      while ((m = smoothRe.exec(f.content)) !== null) {
        latencyFindings.push({
          file: f.relPath,
          line: lineAt(f.content, m.index, f.lineOffset),
          snippet: snippetAt(f.content, m.index),
        });
      }
    }
  }

  // 4. prefers-reduced-motion
  const reducedMotionStatus: AuditRuleStatus =
    hasReducedMotionCss || hasAgentUXImport ? "pass" : "fail";

  // 5. labeled-icon-controls (quote/brace-aware tag scan handles JSX arrow handlers)
  const iconFindings: AuditFinding[] = [];
  const btnTags = new Set(["button", "a"]);
  for (const f of ctx.markupFiles) {
    for (const el of scanTags(f.content, btnTags)) {
      const hasSvgOrIcon = /<svg\b|<[A-Z]\w*Icon\b/.test(el.inner);
      if (!hasSvgOrIcon) continue;
      if (hasNonEmptyLabelAttr(el.attrs)) continue;
      const textOnly = el.inner
        .replace(/<svg[\s\S]*?<\/svg>/gi, "")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (!textOnly) {
        iconFindings.push({
          file: f.relPath,
          line: lineAt(f.content, el.index, f.lineOffset),
          snippet: snippetAt(f.content, el.index),
        });
      }
    }
  }

  // 6. cursor-free-surface
  const hasStructuredActions = allCode.some((f) =>
    /(?:\.modelContext\b|\bregisterAction\b|\buseAgentAction\b)|data-agent-action\s*=/.test(
      f.content,
    ),
  );
  const hasCommandPaletteOnly = allCode.some((f) =>
    /\b(cmdk|kbar|Cmd\+K|Ctrl\+K|Mod\+K)\b/i.test(f.content),
  );
  const cursorFreeStatus: AuditRuleStatus = hasStructuredActions
    ? "pass"
    : hasCommandPaletteOnly
      ? "warn"
      : "fail";

  // 7. guarded-destructive-actions
  const destructiveFindings: AuditFinding[] = [];
  const destructiveWordRe = /\b(delete|remove|destroy|drop|reset|revoke|purge)\b/i;
  for (const f of ctx.markupFiles) {
    for (const el of scanTags(f.content, btnTags)) {
      const textOnly = el.inner.replace(/<[^>]+>/g, " ").trim();
      if (!destructiveWordRe.test(textOnly)) continue;
      if (
        /\b(data-agent-confirm|confirm|onConfirm)\b/i.test(el.attrs) ||
        /\bwindow\.confirm\s*\(/.test(el.attrs)
      ) {
        continue;
      }
      destructiveFindings.push({
        file: f.relPath,
        line: lineAt(f.content, el.index, f.lineOffset),
        snippet: snippetAt(f.content, el.index),
      });
    }
  }
  for (const f of allCode) {
    for (const { body, index } of scanActionObjectBodies(f.content)) {
      const titleMatch = body.match(/\btitle\s*:\s*["'`]([^"'`]+)["'`]/);
      if (!titleMatch || !destructiveWordRe.test(titleMatch[1]!)) continue;
      if (!/\bdestructive\s*:\s*true\b/.test(body)) {
        destructiveFindings.push({
          file: f.relPath,
          line: lineAt(f.content, index, f.lineOffset),
          snippet: snippetAt(f.content, index),
        });
      }
    }
  }

  // 8. video-legible-state
  const hasAgentState = allCode.some((f) =>
    /data-agent-state\s*=|\b(?:setState|useAgentState)\s*\(/.test(f.content),
  );
  const hasAriaLive = ctx.markupFiles.some((f) => /\baria-live\s*=/i.test(f.content));
  const hasAriaBusyOrStatus = ctx.markupFiles.some((f) =>
    /\baria-busy\s*=|\brole\s*=\s*["']status["']/i.test(f.content),
  );
  const stateStatus: AuditRuleStatus =
    hasAgentState || (hasAriaLive && hasAriaBusyOrStatus)
      ? "pass"
      : hasAriaLive || hasAriaBusyOrStatus
        ? "warn"
        : "fail";

  // 9. no-overlay-traps
  const overlayFindings: AuditFinding[] = [];
  for (const f of ctx.styleFiles) {
    let m: RegExpExecArray | null;
    cssBlockRe.lastIndex = 0;
    while ((m = cssBlockRe.exec(f.content)) !== null) {
      const selector = m[1]!.trim();
      const body = m[2]!;
      const isFixed = /\bposition\s*:\s*fixed\b/i.test(body);
      const zMatch = body.match(/\bz-index\s*:\s*(\d+)/i);
      const highZ = zMatch ? Number(zMatch[1]) >= 1000 : false;
      if (isFixed && highZ) {
        const hasDialogA11y = ctx.markupFiles.some((mf) =>
          /\brole\s*=\s*["'](dialog|alertdialog)["']|\baria-modal\s*=\s*["']true["']/i.test(
            mf.content,
          ),
        );
        if (!hasDialogA11y) {
          overlayFindings.push({
            file: f.relPath,
            line: lineAt(f.content, m.index + leadingWs(m[1]!), f.lineOffset),
            snippet: `${selector.replace(/\s+/g, " ").slice(0, 70)} { ... }`,
          });
        }
      }
    }
  }
  const fixedOverlayTagRe = /<([a-z]+)\b([^>]*\b(?:cookie|chat-widget|floating-toast|intercom)[^>]*)>/gi;
  for (const f of ctx.markupFiles) {
    let m: RegExpExecArray | null;
    fixedOverlayTagRe.lastIndex = 0;
    while ((m = fixedOverlayTagRe.exec(f.content)) !== null) {
      const attrs = m[2]!;
      if (!/\brole\s*=\s*["'](dialog|alertdialog)["']|\baria-modal\b/i.test(attrs)) {
        overlayFindings.push({
          file: f.relPath,
          line: lineAt(f.content, m.index, f.lineOffset),
          snippet: snippetAt(f.content, m.index),
        });
      }
    }
  }

  // 10. aeo-llms-txt
  const hasLlmsTxt =
    existsSync(join(ctx.targetDir, "llms.txt")) ||
    existsSync(join(ctx.targetDir, "public", "llms.txt")) ||
    existsSync(join(ctx.targetDir, "docs", "llms.txt"));

  return [
    scoreViolation(RULE_META.hoverOnly, hoverFindings),
    scoreViolation(RULE_META.dragOnly, dragFindings),
    scoreViolation(RULE_META.transitionLatency, latencyFindings),
    scorePresence(RULE_META.reducedMotion, reducedMotionStatus),
    scoreViolation(RULE_META.iconLabels, iconFindings),
    scorePresence(RULE_META.cursorFree, cursorFreeStatus),
    scoreViolation(RULE_META.destructive, destructiveFindings),
    scorePresence(RULE_META.state, stateStatus),
    scoreViolation(RULE_META.overlays, overlayFindings),
    scorePresence(RULE_META.llmsTxt, hasLlmsTxt ? "pass" : "fail"),
  ];
}
