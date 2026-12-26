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

/** Precomputed newline offsets for O(log L) line-number lookups instead of O(N) per finding. */
function buildLineIndex(content: string): number[] {
  const offsets: number[] = [];
  let pos = content.indexOf("\n");
  while (pos !== -1) {
    offsets.push(pos);
    pos = content.indexOf("\n", pos + 1);
  }
  return offsets;
}

function lineAtFast(lineOffsets: number[], index: number, offset = 0): number {
  let lo = 0;
  let hi = lineOffsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lineOffsets[mid]! < index) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1 + offset;
}

function snippetAt(content: string, index: number): string {
  const start = content.lastIndexOf("\n", index) + 1;
  const endIdx = content.indexOf("\n", index);
  const end = endIdx === -1 ? content.length : endIdx;
  const clipped = content.slice(start, end).trim().slice(0, 120);
  // Never leave a dangling high surrogate (half of an astral code point) at the cut.
  return /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
}

/**
 * Strip CSS block comments (`/* ... *\/`) while preserving exact byte offsets and newlines
 * so line numbers and snippets remain 100% aligned with the original source.
 */
function stripCssComments(css: string): string {
  if (!css.includes("/*")) return css;
  let out = "";
  let i = 0;
  const len = css.length;
  while (i < len) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const end = skipString(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const close = css.indexOf("*/", i + 2);
      const end = close === -1 ? len : close + 2;
      for (let k = i; k < end; k++) {
        out += css[k] === "\n" ? "\n" : " ";
      }
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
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
      "Keep transitions <= 150ms or add `@adbarc92/agent-ux` Instant Mode / `@media (prefers-reduced-motion: reduce)`.",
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
      "Expose actions via `@adbarc92/agent-ux` (`registerAction` / `data-agent-action`) or WebMCP `document.modelContext`.",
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

/** Replace everything except newlines with spaces, preserving length and line numbers. */
function blankOut(s: string): string {
  return s.replace(/[^\n]/g, " ");
}

function skipWhitespace(s: string, i: number): number {
  while (i < s.length && /\s/.test(s[i]!)) i++;
  return i;
}

/** Index just past the `>` ending an opening tag's header, or -1 if none within 8 KB. */
function openTagEnd(content: string, from: number): number {
  const limit = Math.min(content.length, from + 8192);
  let quote = "";
  let braceDepth = 0;
  for (let i = from; i < limit; i++) {
    const ch = content[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") braceDepth++;
    else if (ch === "}" && braceDepth > 0) braceDepth--;
    else if (ch === ">" && braceDepth === 0) return i + 1;
  }
  return -1;
}

/**
 * Strip HTML (`<!-- ... -->`) and JSX (`{/* ... *\/}`) comments while preserving newlines
 * and byte offsets so line numbers remain exact. `<style>` bodies are CSS, so only CSS
 * comments are stripped there and rule braces are kept.
 */
export function stripMarkupComments(content: string): string {
  if (!content.includes("<!--") && !content.includes("/*")) return content;
  const tokenRe = /<!--|\{\/\*|<style(?=[\s/>])/gi;
  const styleCloseRe = /<\/style\s*>/gi;
  // Once a closer is missing it is missing for the rest of the file: never search again.
  let hasBlockClose = true;
  let hasStyleClose = true;
  let out = "";
  let copied = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(content)) !== null) {
    const start = m.index;
    let end: number;
    let replacement: string;
    if (m[0] === "<!--") {
      const close = content.indexOf("-->", start + 4);
      end = close === -1 ? content.length : close + 3;
      replacement = blankOut(content.slice(start, end));
    } else if (m[0] === "{/*") {
      if (!hasBlockClose) continue;
      let close = content.indexOf("*/", start + 3);
      if (close === -1) {
        hasBlockClose = false;
        continue;
      }
      end = close + 2;
      let next = skipWhitespace(content, end);
      while (content.startsWith("/*", next)) {
        close = content.indexOf("*/", next + 2);
        if (close === -1) break;
        end = close + 2;
        next = skipWhitespace(content, end);
      }
      if (content[next] === "}") {
        end = next + 1;
        replacement = blankOut(content.slice(start, end));
      } else {
        // Code follows the comment inside the same braces: keep the brace and that code.
        replacement = "{" + blankOut(content.slice(start + 1, end));
      }
    } else {
      if (!hasStyleClose) continue;
      const bodyStart = openTagEnd(content, start + m[0].length);
      if (bodyStart === -1 || content[bodyStart - 2] === "/") continue;
      styleCloseRe.lastIndex = bodyStart;
      const close = styleCloseRe.exec(content);
      if (!close) {
        hasStyleClose = false;
        continue;
      }
      end = close.index;
      replacement =
        content.slice(start, bodyStart) + stripCssComments(content.slice(bodyStart, end));
    }
    out += content.slice(copied, start) + replacement;
    copied = end;
    tokenRe.lastIndex = end;
  }
  return out + content.slice(copied);
}

/**
 * Linear-time O(N) quote/brace-aware scanner for target tags.
 * Pre-indexes closing tags once per file so unclosed tags never trigger O(N^2) rescans.
 * An element ends at its closing tag or at the next opening tag of the same name, whichever
 * comes first (HTML implicitly closes `<button>`/`<a>` this way). `inner` ranges of the same
 * tag name therefore never overlap, so running regexes over every `inner` stays linear.
 */
function scanTags(content: string, tagNames: Set<string>): ParsedTag[] {
  const out: ParsedTag[] = [];
  const spans: Array<{ el: ParsedTag; start: number; end: number }> = [];
  const lastSpan = new Map<string, (typeof spans)[number]>();
  // Pre-index all closing tag start positions per tag name in a single O(N) pass.
  const closePositions = new Map<string, number[]>();
  const closeCursors = new Map<string, number>();
  const closeScanRe = /<\/([a-zA-Z][\w-]*)\s*>/g;
  let cm: RegExpExecArray | null;
  while ((cm = closeScanRe.exec(content)) !== null) {
    const tag = cm[1]!.toLowerCase();
    if (!tagNames.has(tag)) continue;
    let list = closePositions.get(tag);
    if (!list) {
      list = [];
      closePositions.set(tag, list);
      closeCursors.set(tag, 0);
    }
    list.push(cm.index);
  }

  const openRe = /<([a-zA-Z][\w-]*)(?=[\s/>])/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(content)) !== null) {
    const tag = m[1]!.toLowerCase();
    if (!tagNames.has(tag)) continue;
    let i = m.index + m[0].length;
    const headerLimit = Math.min(content.length, i + 8192);
    let braceDepth = 0;
    let selfClosing = false;
    while (i < headerLimit) {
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
    if (i >= headerLimit || content[i] !== ">") continue;
    openRe.lastIndex = i + 1;
    const attrs = content.slice(m.index + m[0].length, selfClosing ? i - 1 : i);
    if (selfClosing) {
      out.push({ tag, attrs, inner: "", index: m.index });
      continue;
    }
    const prev = lastSpan.get(tag);
    if (prev && prev.end > m.index) prev.end = m.index;
    const closes = closePositions.get(tag);
    if (!closes || closes.length === 0) continue;
    let cursor = closeCursors.get(tag) ?? 0;
    const afterOpen = i + 1;
    while (cursor < closes.length && closes[cursor]! < afterOpen) {
      cursor++;
    }
    closeCursors.set(tag, cursor);
    if (cursor >= closes.length) continue;
    const el: ParsedTag = { tag, attrs, inner: "", index: m.index };
    const span = { el, start: afterOpen, end: closes[cursor]! };
    out.push(el);
    spans.push(span);
    lastSpan.set(tag, span);
  }
  for (const { el, start, end } of spans) el.inner = content.slice(start, end);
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

function extractLabelAttrText(attrs: string): string {
  const re = /\b(?:aria-label|title|data-agent-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  const parts: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrs)) !== null) {
    const val = (m[1] ?? m[2] ?? "").trim();
    if (val) parts.push(val);
  }
  return parts.join(" ");
}

function parseDurationMs(raw: string): number {
  const m = raw.trim().match(/^(-?[\d.]+)\s*(ms|s)$/i);
  if (!m) return 0;
  const val = Number(m[1]);
  if (val < 0) return 0;
  return m[2]!.toLowerCase() === "s" ? val * 1000 : val;
}

function splitTopLevelCommas(val: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i]!;
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      parts.push(val.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(val.slice(start));
  return parts;
}

/**
 * Checks whether a CSS transition/animation value contains a duration > 150ms.
 * For shorthand `transition:` / `animation:`, only the first time token per comma-separated
 * layer is the duration (the second is delay per CSS spec); negative values are ignored.
 */
function hasSlowDuration(prop: string, val: string): boolean {
  const isDurationOnly = prop.toLowerCase().endsWith("-duration");
  const layers = splitTopLevelCommas(val);
  for (const layer of layers) {
    const matches = layer.match(/(?<![\w.-])-?\d*\.?\d+\s*(?:ms|s)\b/gi);
    if (!matches || matches.length === 0) continue;
    const relevant = isDurationOnly ? matches : [matches[0]!];
    if (relevant.some((t) => parseDurationMs(t) > 150)) return true;
  }
  return false;
}

const OVERLAY_KEYWORD_RE = /\b(?:cookie|chat-widget|floating-toast|intercom)\b/i;
const DIALOG_A11Y_RE = /\brole\s*=\s*["'](dialog|alertdialog)["']|\baria-modal\b/i;

/**
 * True when the word at `index` is an attribute of an opening tag rather than text or code.
 * Walks back over sibling attributes, so tags nested in JSX expressions resolve to their own tag.
 */
function isTagAttribute(s: string, index: number): boolean {
  if (!/\s/.test(s[index - 1] ?? "")) return false;
  const limit = Math.max(0, index - 8192);
  let braceDepth = 0;
  for (let i = index - 1; i >= limit; i--) {
    const ch = s[i]!;
    if (ch === '"' || ch === "'" || ch === "`") i = s.lastIndexOf(ch, i - 1);
    else if (ch === "}") braceDepth++;
    else if (ch === "{") {
      if (braceDepth === 0) return false;
      braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === ">") return false;
      if (ch === "<") return /[a-zA-Z]/.test(s[i + 1]!);
    }
  }
  return false;
}

/** Linear-time overlay tag scanner (eliminates nested `[^>]*` polynomial backtracking). */
function scanOverlayTags(
  cleanedContent: string,
  rawContent: string,
  lineOffsets: number[],
  relPath: string,
  lineOffset: number,
  out: AuditFinding[],
): void {
  const openRe = /<([a-zA-Z][\w-]*)(?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(cleanedContent)) !== null) {
    let i = m.index + m[0].length;
    const headerLimit = Math.min(cleanedContent.length, i + 8192);
    let braceDepth = 0;
    while (i < headerLimit) {
      const ch = cleanedContent[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        i = skipString(cleanedContent, i);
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
      if (braceDepth === 0 && ch === ">") break;
      i++;
    }
    if (i >= headerLimit || cleanedContent[i] !== ">") continue;
    openRe.lastIndex = i + 1;
    const attrs = cleanedContent.slice(m.index + m[0].length, i);
    if (OVERLAY_KEYWORD_RE.test(attrs) && !DIALOG_A11Y_RE.test(attrs)) {
      out.push({
        file: relPath,
        line: lineAtFast(lineOffsets, m.index, lineOffset),
        snippet: snippetAt(rawContent, m.index),
      });
    }
  }
}

export function evaluateRules(ctx: ScanContext): AuditRuleResult[] {
  const styleEntries = ctx.styleFiles.map((f) => ({
    file: f,
    clean: stripCssComments(f.content),
    lines: buildLineIndex(f.content),
  }));
  const markupEntries = ctx.markupFiles.map((f) => ({
    file: f,
    clean: stripMarkupComments(f.content),
    lines: buildLineIndex(f.content),
  }));
  const moduleEntries = ctx.moduleFiles.map((f) => ({
    file: f,
    clean: f.content,
    lines: buildLineIndex(f.content),
  }));
  const allCodeEntries = [...markupEntries, ...moduleEntries];

  // Accept both the published scoped name and the legacy unscoped name.
  const hasAgentUXImport = allCodeEntries.some((e) =>
    /from\s+["'](?:@adbarc92\/)?agent-ux(?:\/react)?["']|require\(["'](?:@adbarc92\/)?agent-ux(?:\/react)?["']\)/.test(
      e.clean,
    ),
  );
  // The feature may follow media types/combinators (`screen and (...)`). Stopping at `{`, `;`
  // and `@` keeps the match inside one prelude and the scan linear.
  const hasReducedMotionCss = styleEntries.some((e) =>
    /@media\b[^{;@]*\(\s*prefers-reduced-motion/i.test(e.clean),
  );
  const hasInstantModeCss = styleEntries.some((e) =>
    /data-agent-mode\s*=\s*["']instant["']/i.test(e.clean),
  );
  const hasLatencyOverride = hasReducedMotionCss || hasInstantModeCss || hasAgentUXImport;

  // Hoist dialog check once across markup files (eliminates O(S * M) inner-loop rescan).
  const hasDialogA11y = markupEntries.some((e) =>
    /\brole\s*=\s*["'](dialog|alertdialog)["']|\baria-modal\s*=\s*["']true["']/i.test(e.clean),
  );

  // 1. no-hover-only-actions & 9 (CSS part). no-overlay-traps — fused single CSS-block pass.
  const hoverFindings: AuditFinding[] = [];
  const overlayFindings: AuditFinding[] = [];
  const cssBlockRe = /([^{}]+)\{([^{}]+)\}/g;
  for (const { file: f, clean, lines } of styleEntries) {
    let m: RegExpExecArray | null;
    cssBlockRe.lastIndex = 0;
    while ((m = cssBlockRe.exec(clean)) !== null) {
      const selector = m[1]!.trim();
      const body = m[2]!;
      if (!selector.startsWith("@") && /:hover\b/.test(selector)) {
        if (
          !/:focus-within\b|:focus-visible\b|:focus\b/.test(selector) &&
          /\b(display\s*:\s*(block|flex|inline|grid)|visibility\s*:\s*visible|opacity\s*:\s*1(\.0)?\b)/i.test(
            body,
          )
        ) {
          hoverFindings.push({
            file: f.relPath,
            line: lineAtFast(lines, m.index + leadingWs(m[1]!), f.lineOffset),
            snippet: `${selector.replace(/\s+/g, " ").slice(0, 70)} { ... }`,
          });
        }
      }
      if (!hasDialogA11y) {
        const isFixed = /\bposition\s*:\s*fixed\b/i.test(body);
        if (isFixed) {
          const zMatch = body.match(/\bz-index\s*:\s*(\d+)/i);
          if (zMatch && Number(zMatch[1]) >= 1000) {
            overlayFindings.push({
              file: f.relPath,
              line: lineAtFast(lines, m.index + leadingWs(m[1]!), f.lineOffset),
              snippet: `${selector.replace(/\s+/g, " ").slice(0, 70)} { ... }`,
            });
          }
        }
      }
    }
  }

  // 2. no-drag-only-controls
  const dragFindings: AuditFinding[] = [];
  // Group 1 is a bare `draggable`: `true` in JSX, but an invalid value (not draggable) in HTML.
  const dragRe =
    /\b(?:draggable\s*=\s*(?:["']?true["']?|\{\s*true\s*\})|onDragStart\s*=|(draggable)(?=[\s/>])(?!\s*=))/gi;
  for (const { file: f, clean, lines } of markupEntries) {
    const isJsx = /\.[jt]sx$/i.test(f.relPath);
    let m: RegExpExecArray | null;
    dragRe.lastIndex = 0;
    while ((m = dragRe.exec(clean)) !== null) {
      if (m[1] && !(isJsx && isTagAttribute(clean, m.index))) continue;
      const start = Math.max(0, m.index - 200);
      const end = Math.min(clean.length, m.index + 240);
      const windowStr = clean.slice(start, end);
      if (!/\b(onKeyDown|onkeydown|data-agent-action)\b/.test(windowStr)) {
        dragFindings.push({
          file: f.relPath,
          line: lineAtFast(lines, m.index, f.lineOffset),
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
    for (const { file: f, clean, lines } of styleEntries) {
      let m: RegExpExecArray | null;
      durRe.lastIndex = 0;
      while ((m = durRe.exec(clean)) !== null) {
        if (hasSlowDuration(m[1]!, m[2]!)) {
          latencyFindings.push({
            file: f.relPath,
            line: lineAtFast(lines, m.index, f.lineOffset),
            snippet: snippetAt(f.content, m.index),
          });
        }
      }
      smoothRe.lastIndex = 0;
      while ((m = smoothRe.exec(clean)) !== null) {
        latencyFindings.push({
          file: f.relPath,
          line: lineAtFast(lines, m.index, f.lineOffset),
          snippet: snippetAt(f.content, m.index),
        });
      }
    }
  }

  // 4. prefers-reduced-motion
  const reducedMotionStatus: AuditRuleStatus =
    hasReducedMotionCss || hasAgentUXImport ? "pass" : "fail";

  // 5. labeled-icon-controls & 7 (markup part). guarded-destructive-actions — fused single scanTags pass.
  const iconFindings: AuditFinding[] = [];
  const destructiveFindings: AuditFinding[] = [];
  const btnTags = new Set(["button", "a"]);
  const destructiveWordRe = /\b(delete|remove|destroy|drop|reset|revoke|purge)\b/i;
  const destructiveGuardRe = /\b(?:data-agent-confirm|onConfirm)\b|\b(?:window\.)?confirm\s*\(/i;

  for (const { file: f, clean, lines } of markupEntries) {
    const tags = scanTags(clean, btnTags);
    for (const el of tags) {
      const hasSvgOrIcon = /<svg\b|<[A-Z]\w*Icon\b|<i\b[^>]*\bclass(?:Name)?\s*=\s*["'][^"']*icon/i.test(
        el.inner,
      );
      if (hasSvgOrIcon && !hasNonEmptyLabelAttr(el.attrs)) {
        const textOnly = el.inner
          .replace(/<svg[\s\S]*?<\/svg>/gi, "")
          .replace(/<[^>]+>/g, "")
          .trim();
        if (!textOnly) {
          iconFindings.push({
            file: f.relPath,
            line: lineAtFast(lines, el.index, f.lineOffset),
            snippet: snippetAt(f.content, el.index),
          });
        }
      }

      const textOnly = el.inner.replace(/<[^>]+>/g, " ").trim();
      const labelText = extractLabelAttrText(el.attrs);
      if (destructiveWordRe.test(textOnly) || (labelText && destructiveWordRe.test(labelText))) {
        if (!destructiveGuardRe.test(el.attrs)) {
          destructiveFindings.push({
            file: f.relPath,
            line: lineAtFast(lines, el.index, f.lineOffset),
            snippet: snippetAt(f.content, el.index),
          });
        }
      }
    }

    // 9 (markup part). Linear-time overlay tag scan
    scanOverlayTags(clean, f.content, lines, f.relPath, f.lineOffset, overlayFindings);
  }

  // 6. cursor-free-surface
  const hasStructuredActions = allCodeEntries.some((e) =>
    /(?:\.modelContext\b|\bregisterAction\b|\buseAgentAction\b)|data-agent-action\s*=/.test(
      e.clean,
    ),
  );
  const hasCommandPaletteOnly = allCodeEntries.some((e) =>
    /\b(cmdk|kbar|Cmd\+K|Ctrl\+K|Mod\+K)\b/i.test(e.clean),
  );
  const cursorFreeStatus: AuditRuleStatus = hasStructuredActions
    ? "pass"
    : hasCommandPaletteOnly
      ? "warn"
      : "fail";

  // 7 (action-object part). guarded-destructive-actions
  for (const { file: f, clean, lines } of allCodeEntries) {
    for (const { body, index } of scanActionObjectBodies(clean)) {
      const titleMatch = body.match(/\btitle\s*:\s*["'`]([^"'`]+)["'`]/);
      if (!titleMatch || !destructiveWordRe.test(titleMatch[1]!)) continue;
      if (!/\bdestructive\s*:\s*true\b/.test(body)) {
        destructiveFindings.push({
          file: f.relPath,
          line: lineAtFast(lines, index, f.lineOffset),
          snippet: snippetAt(f.content, index),
        });
      }
    }
  }

  // 8. video-legible-state
  const hasAgentState = allCodeEntries.some((e) =>
    /data-agent-state\s*=|\b(?:setState|useAgentState)\s*\(/.test(e.clean),
  );
  const hasAriaLive = markupEntries.some((e) => /\baria-live\s*=/i.test(e.clean));
  const hasAriaBusyOrStatus = markupEntries.some((e) =>
    /\baria-busy\s*=|\brole\s*=\s*["']status["']/i.test(e.clean),
  );
  const stateStatus: AuditRuleStatus =
    hasAgentState || (hasAriaLive && hasAriaBusyOrStatus)
      ? "pass"
      : hasAriaLive || hasAriaBusyOrStatus
        ? "warn"
        : "fail";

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
