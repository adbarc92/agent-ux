import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Page } from "playwright";
import type { AuditFinding, AuditReport, AuditRuleResult, AuditRuleStatus } from "../types.js";
import { gradeFor } from "./audit.js";
import { RULE_META, scorePresence, scoreViolation } from "./rules.js";

/** Successful live-URL audit report (v0.2). Static directory reports never carry `mode`. */
export interface LiveAuditReport extends AuditReport {
  mode: "live";
  targetUrl: string;
  filesScanned: 1;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
}

export type LiveAuditErrorCode =
  | "playwright_not_installed"
  | "browser_not_installed"
  | "browser_context_failed"
  | "navigation_failed"
  | "http_error";

/** Fail-closed envelope returned (and printed with `--json`) when a live audit cannot run. */
export interface LiveAuditFailure {
  mode: "live";
  targetUrl: string;
  score: null;
  grade: null;
  error: LiveAuditErrorCode;
  message: string;
  rules: [];
}

export type LiveAuditResult = LiveAuditReport | LiveAuditFailure;

export type WaitUntil = "load" | "domcontentloaded" | "networkidle";

/** Minimal structural slice of the `playwright` module the auditor uses. */
export interface PlaywrightLike {
  chromium: {
    launch: (options?: { headless?: boolean }) => Promise<Browser>;
  };
}

export interface LiveAuditOptions {
  /** Navigation timeout in ms (`1000..120000`, default `15000`). */
  timeout?: number;
  /** Navigation readiness signal (default `load`). */
  waitUntil?: WaitUntil;
  /** Viewport size (default `1280x800`). */
  viewport?: { width: number; height: number };
  /** Injectable seam for tests; defaults to {@link loadPlaywright}. */
  loadPlaywright?: () => Promise<PlaywrightLike>;
}

export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_WAIT_UNTIL: WaitUntil = "load";
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const;

export const PLAYWRIGHT_NOT_INSTALLED_HINT = [
  'agent-ux audit <url> requires optional peer dependency "playwright".',
  "Install it to enable live-URL auditing:",
  "  npm install -D playwright && npx playwright install chromium",
  "Or run without installing locally:",
  "  npx -p @adbarc92/agent-ux -p playwright agent-ux audit <url>",
  "(Static directory auditing `agent-ux audit [dir]` works without Playwright.)",
].join("\n");

export const BROWSER_NOT_INSTALLED_HINT = [
  "Playwright is installed, but the Chromium browser binary is missing.",
  "Install it with:",
  "  npx playwright install chromium",
].join("\n");

function normalizePlaywright(mod: unknown): PlaywrightLike {
  const m = mod as Partial<PlaywrightLike> & { default?: Partial<PlaywrightLike> };
  if (m?.chromium) return m as PlaywrightLike;
  if (m?.default?.chromium) return m.default as PlaywrightLike;
  throw new Error('Module "playwright" does not export `chromium`.');
}

/**
 * Resolves the optional `playwright` peer from the caller's working directory first
 * (so local installs win even when running from the npx cache), then falls back to a
 * bare `import("playwright")`. Never bundled (tsup `external: ["playwright"]`).
 */
export async function loadPlaywright(): Promise<PlaywrightLike> {
  try {
    const req = createRequire(pathToFileURL(join(process.cwd(), "_")));
    const resolved = req.resolve("playwright");
    return normalizePlaywright(await import(pathToFileURL(resolved).href));
  } catch {
    return normalizePlaywright(await import("playwright"));
  }
}

function firstLine(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n")[0]!.trim();
}

function failure(targetUrl: string, error: LiveAuditErrorCode, message: string): LiveAuditFailure {
  return { mode: "live", targetUrl, score: null, grade: null, error, message, rules: [] };
}

function isMissingExecutable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /executable doesn't exist|executable.*not found|playwright install|ENOENT/i.test(msg);
}

/** Rejects with a timeout error if `promise` does not settle within `ms`. */
function bounded<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Installed before navigation. Sums ALL layout-shift entries, deliberately including
// `hadRecentInput === true` so Tab-triggered shifts are measured (unlike Web Vitals CLS).
const LAYOUT_SHIFT_INIT_SCRIPT = `(() => {
  window.__agentUxLayoutShift = 0;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        // entry.hadRecentInput === true is intentionally NOT filtered out.
        window.__agentUxLayoutShift += entry.value || 0;
      }
    }).observe({ entryTypes: ["layout-shift"] });
  } catch (_) {}
})();`;

interface ElementRef {
  path: string;
  desc: string;
}

interface MotionHit extends ElementRef {
  ms: number;
}

// ---------------------------------------------------------------------------
// In-page probes. Each function is serialized by Playwright and runs in the page,
// so it must be self-contained (no closures over module scope).
// ---------------------------------------------------------------------------

function pageHoverCandidates(max: number): Array<{ container: ElementRef; items: ElementRef[] }> {
  const cssPath = (el: Element): string => {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.documentElement) {
      const parent: Element | null = cur.parentElement;
      if (!parent) break;
      const idx = Array.prototype.indexOf.call(parent.children, cur) + 1;
      parts.unshift(`${cur.tagName.toLowerCase()}:nth-child(${idx})`);
      cur = parent;
    }
    return `html > ${parts.join(" > ")}`;
  };
  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const cls = Array.from(el.classList).slice(0, 2).map((c) => `.${c}`).join("");
    const text = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 30);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ""}`;
  };
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    let opacity = 1;
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      opacity *= Number(getComputedStyle(cur).opacity || "1");
    }
    return opacity > 0.05;
  };
  const groups = new Map<Element, ElementRef[]>();
  const hidden = Array.from(document.querySelectorAll("button, a[href], [role=button]")).filter(
    (el) => !visible(el),
  );
  for (const el of hidden.slice(0, 400)) {
    let container: Element | null = el.parentElement;
    while (container && !visible(container)) container = container.parentElement;
    if (!container || container === document.body || container === document.documentElement) {
      continue;
    }
    if (!groups.has(container)) {
      if (groups.size >= max) continue;
      groups.set(container, []);
    }
    groups.get(container)!.push({ path: cssPath(el), desc: describe(el) });
  }
  return Array.from(groups.entries()).map(([c, items]) => ({
    container: { path: cssPath(c), desc: describe(c) },
    items,
  }));
}

async function pageVisibility(args: { paths: string[]; settleMs: number }): Promise<boolean[]> {
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    let opacity = 1;
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      opacity *= Number(getComputedStyle(cur).opacity || "1");
    }
    return opacity > 0.05;
  };
  // Let in-flight hover/focus transitions finish (bounded) before measuring.
  const running = document.getAnimations().map((a) => a.finished.catch(() => undefined));
  if (running.length > 0) {
    await Promise.race([
      Promise.all(running),
      new Promise((resolve) => setTimeout(resolve, args.settleMs)),
    ]);
  }
  return args.paths.map((p) => {
    const el = document.querySelector(p);
    return el ? visible(el) : false;
  });
}

function pageFocus(path: string): boolean {
  const el = document.querySelector(path) as HTMLElement | null;
  if (!el) return false;
  el.focus();
  return document.activeElement === el;
}

function pageBlur(): void {
  (document.activeElement as HTMLElement | null)?.blur?.();
}

function pageMotionScan(args: { paths: string[] | null; max: number }): {
  hits: MotionHit[];
  smooth: string[];
  instant: boolean;
} {
  const cssPath = (el: Element): string => {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.documentElement) {
      const parent: Element | null = cur.parentElement;
      if (!parent) break;
      const idx = Array.prototype.indexOf.call(parent.children, cur) + 1;
      parts.unshift(`${cur.tagName.toLowerCase()}:nth-child(${idx})`);
      cur = parent;
    }
    return `html > ${parts.join(" > ")}`;
  };
  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const cls = Array.from(el.classList).slice(0, 2).map((c) => `.${c}`).join("");
    const text = ((el as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 30);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ""}`;
  };
  const maxMs = (list: string): number =>
    Math.max(
      0,
      ...list.split(",").map((t) => {
        const v = t.trim();
        const n = parseFloat(v);
        if (Number.isNaN(n)) return 0;
        return v.endsWith("ms") ? n : n * 1000;
      }),
    );
  const els = args.paths
    ? args.paths.map((p) => document.querySelector(p)).filter((e): e is Element => !!e)
    : Array.from(document.querySelectorAll("body *")).slice(0, args.max);
  const hits: MotionHit[] = [];
  for (const el of els) {
    const rect = el.getBoundingClientRect();
    if (!args.paths && (rect.width <= 0 || rect.height <= 0)) continue;
    const cs = getComputedStyle(el);
    if (!args.paths && (cs.display === "none" || cs.visibility === "hidden")) continue;
    const transition = maxMs(cs.transitionDuration);
    const animation = cs.animationName && cs.animationName !== "none" ? maxMs(cs.animationDuration) : 0;
    const ms = Math.max(transition, animation);
    if (args.paths || ms > 150) hits.push({ path: cssPath(el), desc: describe(el), ms });
  }
  const smooth = [document.documentElement, document.body]
    .filter((el) => el && getComputedStyle(el).scrollBehavior === "smooth")
    .map((el) => el.tagName.toLowerCase());
  const instant =
    document.documentElement.dataset.agentMode === "instant" ||
    document.querySelector('[data-agent-mode="instant"]') !== null;
  return { hits, smooth, instant };
}

function pageDomRules(): {
  drag: string[];
  icons: string[];
  destructive: string[];
  cursorFree: "pass" | "warn" | "fail";
  state: "pass" | "warn" | "fail";
} {
  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const cls = Array.from(el.classList).slice(0, 2).map((c) => `.${c}`).join("");
    const text = ((el as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 30);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ""}`;
  };
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  type Action = { id?: string; title?: string; destructive?: boolean };
  const w = window as unknown as {
    __agentUX?: { listActions?: () => Action[] };
  };
  let actions: Action[] = [];
  try {
    actions = w.__agentUX?.listActions?.() ?? [];
  } catch {
    actions = [];
  }

  // 2. drag-only controls
  const drag: string[] = [];
  for (const el of Array.from(document.querySelectorAll('[draggable="true"], [aria-grabbed]'))) {
    if (!visible(el)) continue;
    if (el.closest("[data-agent-action], [aria-keyshortcuts]")) continue;
    const focusable = (el as HTMLElement).tabIndex >= 0;
    const scope = el.parentElement ?? el;
    const alt = Array.from(
      scope.querySelectorAll('button, [role="button"], [role="menu"], [aria-haspopup]'),
    ).some((b) =>
      /\b(move|reorder|up|down|left|right|menu|options|more)\b/i.test(
        `${b.getAttribute("aria-label") ?? ""} ${(b as HTMLElement).innerText ?? ""} ${b.getAttribute("title") ?? ""}`,
      ) || b.hasAttribute("aria-haspopup"),
    );
    if (focusable && alt) continue;
    drag.push(`${describe(el)} — draggable without keyboard/programmatic alternative`);
  }

  const controls = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(visible);

  // 5. labeled icon controls
  const icons: string[] = [];
  for (const el of controls) {
    if (!el.querySelector('svg, i, [class*="icon" i]')) continue;
    if ((el as HTMLElement).innerText.trim() !== "") continue;
    if (
      ["aria-label", "aria-labelledby", "title", "data-agent-label"].some(
        (a) => (el.getAttribute(a) ?? "").trim() !== "",
      )
    ) {
      continue;
    }
    icons.push(`${describe(el)} — icon-only control has no accessible label`);
  }

  // 7. guarded destructive actions (never clicked)
  const destructive: string[] = [];
  const destructiveRe = /\b(delete|remove|destroy|drop|reset|revoke|purge)\b/i;
  for (const el of controls) {
    const name = (
      el.getAttribute("aria-label") ||
      (el as HTMLElement).innerText ||
      el.getAttribute("title") ||
      el.getAttribute("data-agent-label") ||
      ""
    ).trim();
    if (!destructiveRe.test(name)) continue;
    if (el.hasAttribute("data-agent-confirm")) continue;
    if (el.getAttribute("aria-haspopup") === "dialog") continue;
    const actionId = el.getAttribute("data-agent-action");
    const guardedAction = actions.some(
      (a) =>
        a.destructive === true &&
        ((actionId !== null && a.id === actionId) ||
          (a.title ?? "").trim().toLowerCase() === name.toLowerCase()),
    );
    if (guardedAction) continue;
    destructive.push(`${describe(el)} — destructive control without confirmation guard`);
  }

  // 6. cursor-free surface
  const doc = document as unknown as { modelContext?: unknown };
  const nav = navigator as unknown as { modelContext?: unknown };
  const structured =
    typeof doc.modelContext !== "undefined" ||
    typeof nav.modelContext !== "undefined" ||
    actions.length > 0 ||
    document.querySelector("[data-agent-action]") !== null;
  const paletteRe = /(?:⌘|cmd|command|ctrl|control|meta|mod)\s*\+?\s*k\b/i;
  const palette =
    document.querySelector("[cmdk-root], [data-cmdk-root], [cmdk-input], #kbar, [data-kbar]") !==
      null ||
    Array.from(document.querySelectorAll("[aria-keyshortcuts]")).some((el) =>
      paletteRe.test(el.getAttribute("aria-keyshortcuts") ?? ""),
    ) ||
    Array.from(document.querySelectorAll("kbd, button, [role=button]")).some(
      (el) => visible(el) && paletteRe.test((el as HTMLElement).innerText ?? ""),
    );
  const cursorFree = structured ? "pass" : palette ? "warn" : "fail";

  // 8. video-legible state (base status)
  const hasAgentState = document.querySelector("[data-agent-state]") !== null;
  const hasLive = document.querySelector("[aria-live]") !== null;
  const hasStatus = document.querySelector('[role="status"], [aria-busy]') !== null;
  const state =
    hasAgentState || (hasLive && hasStatus) ? "pass" : hasLive || hasStatus ? "warn" : "fail";

  return { drag, icons, destructive, cursorFree, state };
}

function pageOverlays(maxTargets: number): string[] {
  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const cls = Array.from(el.classList).slice(0, 2).map((c) => `.${c}`).join("");
    const text = ((el as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 30);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ""}`;
  };
  const isModal = (el: Element): boolean =>
    /^(dialog|alertdialog)$/.test(el.getAttribute("role") ?? "") ||
    el.getAttribute("aria-modal") === "true";
  const floatingAncestor = (el: Element | null): Element | null => {
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const pos = getComputedStyle(cur).position;
      if (pos === "fixed" || pos === "sticky") return cur;
    }
    return null;
  };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const findings: string[] = [];
  const overlayRe = /cookie|chat-widget|floating-toast|intercom/i;
  for (const el of Array.from(document.querySelectorAll("body *")).slice(0, 5000)) {
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed" && cs.position !== "sticky") continue;
    const z = parseInt(cs.zIndex, 10);
    if (Number.isNaN(z) || z < 1000) continue;
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    if (w * h <= 0) continue;
    const coverage = (w * h) / (vw * vh);
    const named = overlayRe.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`);
    if ((coverage > 0.1 || named) && !isModal(el)) {
      findings.push(
        `${describe(el)} — ${cs.position} z-index ${z} overlay (${Math.round(coverage * 100)}% of viewport) lacks role="dialog"/aria-modal="true"`,
      );
    }
  }
  const targets = Array.from(
    document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]'),
  )
    .filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && floatingAncestor(el) === null;
    })
    .slice(0, maxTargets);
  for (const el of targets) {
    const r = el.getBoundingClientRect();
    const top = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0];
    if (!top || top === el || el.contains(top) || top.contains(el)) continue;
    const overlay = floatingAncestor(top);
    if (!overlay || isModal(overlay) || overlay.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
      continue;
    }
    findings.push(`${describe(el)} — occluded by non-modal floating ${describe(overlay)}`);
  }
  return findings;
}

// ---------------------------------------------------------------------------

async function runLiveChecks(
  page: Page,
  url: string,
  timeout: number,
  pageErrors: string[],
): Promise<AuditRuleResult[]> {
  const probeTimeout = Math.min(1500, Math.floor(timeout / 5));
  const finding = (selector: string, detail?: string): AuditFinding => ({
    file: url,
    line: 0,
    snippet: detail === undefined ? selector : `${selector} — ${detail}`,
  });
  const probeError = (label: string, err: unknown): AuditFinding =>
    finding(label, `probe error: ${firstLine(err)}`);
  const scan = <T>(fn: () => Promise<T>, label: string) => bounded(fn(), timeout, label);

  // Static DOM rules (2, 5, 6, 7, 8-base).
  let dom: Awaited<ReturnType<typeof pageDomRules>> | null = null;
  let domError: AuditFinding | null = null;
  try {
    dom = await scan(() => page.evaluate(pageDomRules), "DOM scan");
  } catch (err) {
    domError = probeError("document", err);
  }
  const asFindings = (list: string[] | undefined): AuditFinding[] =>
    domError ? [domError] : (list ?? []).map((s) => finding(s));

  // 3 + 4. Transition latency, then reduced-motion re-measure.
  const latencyFindings: AuditFinding[] = [];
  let reducedMotionStatus: AuditRuleStatus = "fail";
  const reducedMotionFindings: AuditFinding[] = [];
  try {
    const before = await scan(
      () => page.evaluate(pageMotionScan, { paths: null, max: 5000 }),
      "motion scan",
    );
    let collapsed = true;
    if (before.hits.length > 0) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      try {
        const after = await scan(
          () => page.evaluate(pageMotionScan, { paths: before.hits.map((h) => h.path), max: 0 }),
          "reduced-motion scan",
        );
        for (const hit of after.hits) {
          if (hit.ms > 50) {
            collapsed = false;
            reducedMotionFindings.push(
              finding(hit.desc, `${hit.ms}ms under prefers-reduced-motion: reduce (expected <= 50ms)`),
            );
          }
        }
      } finally {
        await page.emulateMedia({ reducedMotion: null });
      }
    }
    reducedMotionStatus = before.instant || collapsed ? "pass" : "fail";
    if (!before.instant && reducedMotionStatus !== "pass") {
      for (const hit of before.hits) {
        latencyFindings.push(finding(hit.desc, `transition/animation ${hit.ms}ms > 150ms`));
      }
      for (const tag of before.smooth) {
        latencyFindings.push(finding(tag, "scroll-behavior: smooth"));
      }
    }
  } catch (err) {
    latencyFindings.push(probeError("motion", err));
    reducedMotionFindings.push(probeError("motion", err));
    reducedMotionStatus = "fail";
  }

  // 1. Hover-only actions: rest vs hover (force) vs keyboard focus.
  const hoverFindings: AuditFinding[] = [];
  try {
    const groups = await scan(() => page.evaluate(pageHoverCandidates, 25), "hover scan");
    const settleMs = Math.min(probeTimeout, 1000);
    const away = async () => {
      await page.mouse.move(0, 0);
      await page.evaluate(pageBlur);
    };
    for (const group of groups) {
      try {
        const paths = group.items.map((i) => i.path);
        await page
          .locator(group.container.path)
          .hover({ force: true, timeout: probeTimeout });
        const onHover = await bounded(
          page.evaluate(pageVisibility, { paths, settleMs }),
          probeTimeout + settleMs,
          "hover probe",
        );
        await away();
        const atRest = await bounded(
          page.evaluate(pageVisibility, { paths, settleMs }),
          probeTimeout + settleMs,
          "rest probe",
        );
        for (let i = 0; i < group.items.length; i++) {
          if (!onHover[i] || atRest[i]) continue;
          const item = group.items[i]!;
          const focused = await bounded(page.evaluate(pageFocus, item.path), probeTimeout, "focus probe");
          const [onFocus] = await bounded(
            page.evaluate(pageVisibility, { paths: [item.path], settleMs }),
            probeTimeout + settleMs,
            "focus visibility probe",
          );
          await page.evaluate(pageBlur);
          if (!focused || !onFocus) {
            hoverFindings.push(
              finding(
                item.desc,
                `appears on hover of ${group.container.desc} but is ${focused ? "hidden" : "unreachable"} on keyboard focus`,
              ),
            );
          }
        }
      } catch (err) {
        hoverFindings.push(probeError(group.container.desc, err));
      }
    }
    await away().catch(() => undefined);
  } catch (err) {
    hoverFindings.push(probeError("hover", err));
  }

  // 9. Overlay traps + real occlusion.
  let overlayFindings: AuditFinding[];
  try {
    overlayFindings = (await scan(() => page.evaluate(pageOverlays, 15), "overlay scan")).map((s) =>
      finding(s),
    );
  } catch (err) {
    overlayFindings = [probeError("overlays", err)];
  }

  // 8. Video-legible state + burst-stability probe (3 rapid Tabs, 10ms apart).
  let stateStatus: AuditRuleStatus = domError ? "fail" : dom!.state;
  const stateFindings: AuditFinding[] = domError ? [domError] : [];
  try {
    const readShift = () =>
      page.evaluate(
        () => (window as unknown as { __agentUxLayoutShift?: number }).__agentUxLayoutShift ?? 0,
      );
    const shiftBefore = await bounded(readShift(), probeTimeout, "layout-shift read");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(10);
    }
    await page.waitForTimeout(100);
    const delta = (await bounded(readShift(), probeTimeout, "layout-shift read")) - shiftBefore;
    let unstable = false;
    if (delta > 0.1) {
      unstable = true;
      stateFindings.push(finding("document", `layout shift ${delta.toFixed(3)} during Tab burst (> 0.1)`));
    }
    if (pageErrors.length > 0) {
      unstable = true;
      for (const e of pageErrors) stateFindings.push(finding("pageerror", e));
    }
    if (unstable) stateStatus = stateStatus === "pass" ? "warn" : "fail";
  } catch (err) {
    stateFindings.push(probeError("burst", err));
    stateStatus = stateStatus === "pass" ? "warn" : "fail";
  }

  // 10. llms.txt via APIRequestContext (bypasses page CSP).
  let llmsStatus: AuditRuleStatus = "fail";
  const llmsFindings: AuditFinding[] = [];
  const llmsUrl = new URL("/llms.txt", page.url() || url).href;
  try {
    const res = await page.request.get(llmsUrl, { timeout: Math.min(5000, timeout) });
    const type = res.headers()["content-type"] ?? "";
    const body = res.status() === 200 ? (await res.text()).trim() : "";
    if (res.status() === 200 && body !== "" && /text\/(plain|markdown)/i.test(type)) {
      llmsStatus = "pass";
    } else {
      llmsFindings.push(
        finding(llmsUrl, `HTTP ${res.status()}, content-type "${type}", ${body.length} bytes`),
      );
    }
  } catch (err) {
    llmsFindings.push(probeError(llmsUrl, err));
  }

  return [
    scoreViolation(RULE_META.hoverOnly, hoverFindings),
    scoreViolation(RULE_META.dragOnly, asFindings(dom?.drag)),
    scoreViolation(RULE_META.transitionLatency, latencyFindings),
    scorePresence(RULE_META.reducedMotion, reducedMotionStatus, reducedMotionFindings),
    scoreViolation(RULE_META.iconLabels, asFindings(dom?.icons)),
    scorePresence(RULE_META.cursorFree, domError ? "fail" : dom!.cursorFree, domError ? [domError] : []),
    scoreViolation(RULE_META.destructive, asFindings(dom?.destructive)),
    scorePresence(RULE_META.state, stateStatus, stateFindings),
    scoreViolation(RULE_META.overlays, overlayFindings),
    scorePresence(RULE_META.llmsTxt, llmsStatus, llmsFindings),
  ];
}

/**
 * Audits a live http(s) URL in headless Chromium against the 10 Skydive-UX rules.
 * Strictly read-only: never clicks, submits forms, or enters credentials. Never throws
 * for expected runtime failures; returns a {@link LiveAuditFailure} envelope instead.
 */
export async function auditUrl(url: string, options: LiveAuditOptions = {}): Promise<LiveAuditResult> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const waitUntil = options.waitUntil ?? DEFAULT_WAIT_UNTIL;
  const viewport = options.viewport ?? { ...DEFAULT_VIEWPORT };
  const load = options.loadPlaywright ?? loadPlaywright;

  let pw: PlaywrightLike;
  try {
    pw = await load();
  } catch {
    return failure(url, "playwright_not_installed", PLAYWRIGHT_NOT_INSTALLED_HINT);
  }

  let browser: Browser | undefined;
  try {
    try {
      browser = await pw.chromium.launch({ headless: true });
    } catch (err) {
      return failure(
        url,
        "browser_not_installed",
        isMissingExecutable(err)
          ? BROWSER_NOT_INSTALLED_HINT
          : `Failed to launch Chromium: ${firstLine(err)}\n${BROWSER_NOT_INSTALLED_HINT}`,
      );
    }

    let page: Page;
    try {
      const context = await browser.newContext({ viewport });
      page = await context.newPage();
    } catch (err) {
      return failure(url, "browser_context_failed", `Failed to create browser context: ${firstLine(err)}`);
    }
    page.setDefaultNavigationTimeout(timeout);
    page.setDefaultTimeout(Math.min(1500, Math.floor(timeout / 5)));

    const pageErrors: string[] = [];
    await page.addInitScript(LAYOUT_SHIFT_INIT_SCRIPT);
    page.on("pageerror", (err) => {
      pageErrors.push(firstLine(err).slice(0, 160));
    });

    let response;
    try {
      response = await page.goto(url, { waitUntil, timeout });
    } catch (err) {
      return failure(url, "navigation_failed", `Navigation to ${url} failed: ${firstLine(err)}`);
    }
    if (response && response.status() >= 400) {
      return failure(
        url,
        "http_error",
        `HTTP ${response.status()} ${response.statusText()} from ${url}`.replace(/\s+from/, " from"),
      );
    }

    const rules = await runLiveChecks(page, url, timeout, pageErrors);
    const score = rules.reduce((sum, r) => sum + r.score, 0);
    return {
      mode: "live",
      targetDir: url,
      targetUrl: url,
      filesScanned: 1,
      score,
      grade: gradeFor(score),
      rules,
    };
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
