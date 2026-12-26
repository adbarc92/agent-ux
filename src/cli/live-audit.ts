import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AuditFinding, AuditReport, AuditRuleResult, AuditRuleStatus } from "../types.js";
import { gradeFor } from "./audit.js";
import { RULE_META, scorePresence, scoreViolation } from "./rules.js";

/** Structural slice of Playwright's response object (avoids hard compile-time peer dependency). */
export interface ResponseLike {
  status: () => number;
  statusText: () => string;
}

export interface ApiResponseLike {
  status: () => number;
  headers: () => Record<string, string | undefined>;
  text: () => Promise<string>;
}

export interface FrameLike {
  parentFrame: () => FrameLike | null;
}

export interface RequestLike {
  url: () => string;
  method: () => string;
  headers: () => Record<string, string>;
  isNavigationRequest: () => boolean;
  frame: () => FrameLike;
}

export interface RouteLike {
  request: () => RequestLike;
  abort: (errorCode?: string) => Promise<void>;
  continue: () => Promise<void>;
  fetch: (options: {
    url?: string;
    headers?: Record<string, string>;
    maxRedirects: number;
    timeout: number;
  }) => Promise<ApiResponseLike>;
  fulfill: (options: { response: ApiResponseLike }) => Promise<void>;
}

/** Structural slice of Playwright's Page used by the live auditor. */
export interface PageLike {
  setDefaultNavigationTimeout: (timeout: number) => void;
  setDefaultTimeout: (timeout: number) => void;
  addInitScript: (script: string) => Promise<void>;
  on: (event: "pageerror", listener: (err: Error) => void) => void;
  route?: (url: string, handler: (route: RouteLike) => Promise<void> | void) => Promise<void>;
  goto: (url: string, options?: { waitUntil?: WaitUntil; timeout?: number }) => Promise<ResponseLike | null>;
  url: () => string;
  emulateMedia: (params: { reducedMotion?: "reduce" | "no-preference" | null }) => Promise<void>;
  evaluate: <R, A = undefined>(fn: ((arg: A) => R | Promise<R>) | (() => R | Promise<R>), arg?: A) => Promise<R>;
  locator: (selector: string) => { hover: (opts?: { force?: boolean; timeout?: number }) => Promise<void> };
  mouse: { move: (x: number, y: number) => Promise<void> };
  keyboard: { press: (key: string) => Promise<void> };
  waitForTimeout: (timeout: number) => Promise<void>;
  request: {
    get: (
      url: string,
      options?: { timeout?: number; maxRedirects?: number },
    ) => Promise<ApiResponseLike>;
  };
}

export interface BrowserContextLike {
  newPage: () => Promise<PageLike>;
}

export interface BrowserLike {
  newContext: (options?: { viewport?: { width: number; height: number } }) => Promise<BrowserContextLike>;
  close: () => Promise<void>;
}

/** Successful live-URL audit report (v0.2). Static directory reports never carry `mode`. */
export interface LiveAuditReport extends AuditReport {
  mode: "live";
  targetUrl: string;
  filesScanned: 1;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
}

export type LiveAuditErrorCode =
  | "invalid_url"
  | "blocked_url"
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
    launch: (options?: { headless?: boolean }) => Promise<BrowserLike>;
  };
}

export interface UrlValidationResult {
  ok: boolean;
  error?: "invalid_url" | "blocked_url";
  reason?: string;
  normalized?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
]);

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [
    number,
    number,
    number,
    number,
  ];
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function isBlockedIpOrHost(rawHost: string): string | null {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return "empty hostname";
  if (BLOCKED_HOSTNAMES.has(host)) return `cloud metadata host "${host}" is blocked`;

  // IPv4-mapped / IPv4-translated / NAT64 / IPv4-compatible IPv6
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice("::ffff:".length).replace(/^0:/, "");
    const v4 = parseIpv4Octets(mapped);
    if (v4) return isBlockedIpv4(v4, host);
    const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexPair) {
      const hi = parseInt(hexPair[1]!, 16);
      const lo = parseInt(hexPair[2]!, 16);
      return isBlockedIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff], host);
    }
  }
  if (host.startsWith("64:ff9b::")) {
    return "NAT64 IPv6 prefix (64:ff9b::/96) is blocked";
  }

  // IPv6 unspecified / link-local (fe80::/10) / ULA (fc00::/7, incl. AWS IMDS fd00:ec2::254)
  if (host === "::" || host === "0:0:0:0:0:0:0:0") return "unspecified IPv6 address is blocked";
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return "IPv6 link-local address is blocked";
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return "IPv6 unique-local/metadata address is blocked";
  if (/^::(?:a9fe:|169\.254\.)/i.test(host)) return "IPv4-compatible metadata IPv6 is blocked";

  const v4 = parseIpv4Octets(host);
  if (v4) return isBlockedIpv4(v4, host);
  return null;
}

function isBlockedIpv4(octets: [number, number, number, number], host: string): string | null {
  const [a, b] = octets;
  if (a === 0) return `unspecified/this-network IP ${host} is blocked`;
  if (a === 169 && b === 254) return `link-local/cloud-metadata IP ${host} is blocked`;
  if (a === 100 && b >= 64 && b <= 127) return `carrier-grade NAT IP ${host} is blocked`;
  return null;
}

/**
 * Validates an http(s) audit URL before launching Chromium or issuing sub-requests.
 * Rejects malformed URLs, non-http(s) schemes, embedded credentials, and SSRF targets
 * (cloud metadata endpoints, link-local ranges, unspecified addresses, and IPv4-mapped IPv6).
 * Loopback (`localhost`, `127.0.0.1`, `::1`) remains permitted for local dev auditing.
 */
export function validateAuditUrl(rawUrl: string): UrlValidationResult {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "" || /[\r\n\0]/.test(rawUrl)) {
    return { ok: false, error: "invalid_url", reason: "URL is empty or contains control characters" };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "invalid_url", reason: `Malformed URL: "${rawUrl}"` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "invalid_url",
      reason: `Unsupported protocol "${parsed.protocol}" (expected http: or https:)`,
    };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      error: "blocked_url",
      reason: "URLs with embedded credentials (user:pass@host) are rejected",
    };
  }
  const blocked = isBlockedIpOrHost(parsed.hostname);
  if (blocked) {
    return { ok: false, error: "blocked_url", reason: `Refusing to audit blocked target: ${blocked}` };
  }
  return { ok: true, normalized: parsed.href };
}

/** Maximum redirect hops followed per navigation or sub-request. */
export const MAX_REDIRECT_HOPS = 10;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Describes why a host is loopback/private/internal, or returns null for public hosts. */
function localNetworkReason(rawHost: string): string | null {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (host === "::1") return "loopback IPv6 address is blocked";
  if (!host.includes(":") && (!host.includes(".") || /\.(?:localhost|local|internal)$/.test(host))) {
    return `internal hostname "${host}" is blocked`;
  }
  const embedded = /^::(?:ffff:(?:0:)?)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  let octets = parseIpv4Octets(host);
  if (embedded) {
    const hi = parseInt(embedded[1]!, 16);
    const lo = parseInt(embedded[2]!, 16);
    octets = [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }
  if (!octets) return null;
  const [a, b] = octets;
  if (a === 127) return `loopback IP ${host} is blocked`;
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
    return `private IP ${host} is blocked`;
  }
  return null;
}

type RedirectResolution = { ok: true; url: URL } | { ok: false; reason: string };

/**
 * Resolves and validates one redirect hop before it is requested. Stricter than
 * {@link validateAuditUrl}: loopback/private targets are also rejected unless `allowLocal`
 * accepts them, so a public page can never bounce the auditor into the local network.
 */
function resolveRedirect(
  location: string,
  from: URL,
  allowLocal: (target: URL) => boolean,
): RedirectResolution {
  let target: URL;
  try {
    target = new URL(location, from);
  } catch {
    return { ok: false, reason: `Malformed redirect Location: "${location}"` };
  }
  const check = validateAuditUrl(target.href);
  if (!check.ok) return { ok: false, reason: check.reason ?? target.href };
  const local = localNetworkReason(target.hostname);
  if (local && !allowLocal(target)) return { ok: false, reason: local };
  if (target.hash === "") target.hash = from.hash;
  return { ok: true, url: target };
}

/** Outcome of the current main-frame navigation hop, reported by {@link guardRoute}. */
interface NavigationState {
  /** Validated next hop that `auditUrl` must navigate to. */
  redirect?: string;
  /** Reason the redirect target was rejected. */
  blocked?: string;
  /** Underlying network error. */
  error?: string;
}

/**
 * Routes one browser request through the SSRF guard. Playwright only intercepts the first
 * URL of a redirect chain, so the browser is never handed a redirect to follow: every
 * request is fetched with `maxRedirects: 0` and each hop is validated before it is issued.
 *
 * Main-frame redirects are aborted and reported via `nav`, so `auditUrl` re-navigates and
 * the document keeps its real URL/origin. Sub-request redirects are followed here.
 */
async function guardRoute(
  route: RouteLike,
  timeout: number,
  auditHost: string,
  nav: NavigationState,
): Promise<void> {
  const request = route.request();
  const reqUrl = request.url();
  if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:") || reqUrl === "about:blank") {
    await route.continue();
    return;
  }
  if (!validateAuditUrl(reqUrl).ok) {
    await route.abort("blockedbyclient");
    return;
  }

  const isMainNavigation = request.isNavigationRequest() && request.frame().parentFrame() === null;
  const initial = new URL(reqUrl);
  // Sub-request responses are fulfilled under the original URL, so a cross-origin hop to a
  // local host would let the page read it past the same-origin policy.
  const allowLocal = (target: URL): boolean =>
    isMainNavigation ? target.hostname === auditHost : target.origin === initial.origin;

  let current = initial;
  let headers: Record<string, string> | undefined;
  for (let hop = 0; ; hop++) {
    let response: ApiResponseLike;
    try {
      response = await route.fetch({
        ...(headers ? { url: current.href, headers } : {}),
        maxRedirects: 0,
        timeout,
      });
    } catch (err) {
      if (isMainNavigation) nav.error = firstLine(err);
      await route.abort("failed");
      return;
    }

    const location = response.headers()["location"];
    if (!REDIRECT_STATUSES.has(response.status()) || location === undefined) {
      await route.fulfill({ response });
      return;
    }

    const next = resolveRedirect(location, current, allowLocal);
    if (!next.ok) {
      if (isMainNavigation) nav.blocked = next.reason;
      await route.abort("blockedbyclient");
      return;
    }
    // Replaying a request body to another URL is out of scope for a read-only audit.
    if (!/^(?:GET|HEAD)$/i.test(request.method())) {
      if (isMainNavigation) nav.error = `refusing to follow a redirected ${request.method()} request`;
      await route.abort("blockedbyclient");
      return;
    }
    if (isMainNavigation) {
      nav.redirect = next.url.href;
      // "aborted" (unlike other codes) commits no error page that could race the next goto.
      await route.abort("aborted");
      return;
    }
    if (hop >= MAX_REDIRECT_HOPS) {
      await route.abort("blockedbyclient");
      return;
    }

    // Cookies are re-derived per URL from the context jar; credentials never cross origins.
    const crossOrigin = next.url.origin !== current.origin;
    headers = Object.fromEntries(
      Object.entries(headers ?? request.headers()).filter(([name]) => {
        const key = name.toLowerCase();
        return key !== "cookie" && key !== "host" && !(crossOrigin && key === "authorization");
      }),
    );
    current = next.url;
  }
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
  const pkgName = "playwright";
  try {
    const req = createRequire(pathToFileURL(join(process.cwd(), "_")));
    const resolved = req.resolve(pkgName);
    return normalizePlaywright(await import(pathToFileURL(resolved).href));
  } catch {
    return normalizePlaywright(await import(pkgName));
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
  if (vw <= 0 || vh <= 0) return [];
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
  page: PageLike,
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
    if (before.hits.length > 0 || before.smooth.length > 0) {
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
        for (const tag of after.smooth) {
          collapsed = false;
          reducedMotionFindings.push(
            finding(tag, "scroll-behavior: smooth remains active under prefers-reduced-motion: reduce"),
          );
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

  // 10. llms.txt via APIRequestContext (bypasses page CSP). Checks origin root first,
  // then falls back to subpath `<dir>/llms.txt` for subpath-hosted docs (e.g. GitHub Pages).
  let llmsStatus: AuditRuleStatus = "fail";
  const llmsFindings: AuditFinding[] = [];
  try {
    const rawBase = page.url() || url;
    const baseCheck = validateAuditUrl(rawBase);
    if (!baseCheck.ok) {
      llmsFindings.push(finding(rawBase, baseCheck.reason ?? "blocked or invalid page URL"));
    } else {
      const baseParsed = new URL(baseCheck.normalized!);
      const candidates = [new URL("/llms.txt", baseParsed).href];
      if (baseParsed.pathname.endsWith("/") && baseParsed.pathname !== "/") {
        candidates.push(new URL("llms.txt", baseParsed).href);
      }
      let lastDetail = "";
      let lastUrl = candidates[0]!;
      for (const candidateUrl of candidates) {
        lastUrl = candidateUrl;
        const res = await page.request.get(candidateUrl, {
          timeout: Math.min(5000, timeout),
          maxRedirects: 0,
        });
        const type = res.headers()["content-type"] ?? "";
        const body = res.status() === 200 ? (await res.text()).trim() : "";
        if (res.status() === 200 && body !== "" && /text\/(plain|markdown)/i.test(type)) {
          llmsStatus = "pass";
          break;
        }
        lastDetail = `HTTP ${res.status()}, content-type "${type}", ${body.length} bytes`;
      }
      if (llmsStatus !== "pass") {
        llmsFindings.push(finding(lastUrl, lastDetail));
      }
    }
  } catch (err) {
    llmsFindings.push(probeError(url, err));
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
  const urlCheck = validateAuditUrl(url);
  if (!urlCheck.ok) {
    return failure(url, urlCheck.error ?? "invalid_url", urlCheck.reason ?? "Invalid URL");
  }
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const waitUntil = options.waitUntil ?? DEFAULT_WAIT_UNTIL;
  const viewport = options.viewport ?? { ...DEFAULT_VIEWPORT };
  if (
    !Number.isSafeInteger(viewport.width) ||
    !Number.isSafeInteger(viewport.height) ||
    viewport.width < 1 ||
    viewport.height < 1
  ) {
    return failure(url, "invalid_url", "Invalid viewport dimensions (must be positive integers)");
  }
  const load = options.loadPlaywright ?? loadPlaywright;

  let pw: PlaywrightLike;
  try {
    pw = await load();
  } catch {
    return failure(url, "playwright_not_installed", PLAYWRIGHT_NOT_INSTALLED_HINT);
  }

  let browser: BrowserLike | undefined;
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

    let page: PageLike;
    let nav: NavigationState = {};
    const auditHost = new URL(url).hostname;
    const pageErrors: string[] = [];
    try {
      const context = await browser.newContext({ viewport });
      page = await context.newPage();
      page.setDefaultNavigationTimeout(timeout);
      page.setDefaultTimeout(Math.min(1500, Math.floor(timeout / 5)));
      await page.addInitScript(LAYOUT_SHIFT_INIT_SCRIPT);
      if (typeof page.route === "function") {
        await page.route("**/*", async (route) => {
          try {
            await guardRoute(route, timeout, auditHost, nav);
          } catch {
            // Fail closed. Also rejects harmlessly if the page closed while in flight.
            await route.abort("failed").catch(() => undefined);
          }
        });
      }
      page.on("pageerror", (err) => {
        pageErrors.push(firstLine(err).slice(0, 160));
      });
    } catch (err) {
      return failure(url, "browser_context_failed", `Failed to create browser context: ${firstLine(err)}`);
    }

    // Manual redirect loop: guardRoute stops each main-frame redirect and reports the
    // validated target, which is then navigated to explicitly (and guarded again).
    let response: ResponseLike | null = null;
    let navUrl = url;
    const deadline = Date.now() + timeout;
    for (let hop = 0; ; hop++) {
      nav = {};
      let gotoError: string | null = null;
      try {
        response = await page.goto(navUrl, {
          waitUntil,
          timeout: hop === 0 ? timeout : Math.max(1, deadline - Date.now()),
        });
      } catch (err) {
        gotoError = firstLine(err);
      }
      if (nav.blocked !== undefined) {
        return failure(url, "blocked_url", `Redirect to blocked destination rejected: ${nav.blocked}`);
      }
      if (nav.redirect !== undefined) {
        if (hop >= MAX_REDIRECT_HOPS) {
          return failure(
            url,
            "navigation_failed",
            `Navigation to ${url} failed: too many redirects (max ${MAX_REDIRECT_HOPS})`,
          );
        }
        navUrl = nav.redirect;
        continue;
      }
      if (gotoError !== null) {
        return failure(url, "navigation_failed", `Navigation to ${url} failed: ${nav.error ?? gotoError}`);
      }
      break;
    }
    const postUrl = typeof page.url === "function" ? page.url() : url;
    if (postUrl && postUrl !== "about:blank") {
      const redirectCheck = validateAuditUrl(postUrl);
      if (!redirectCheck.ok) {
        return failure(
          url,
          "blocked_url",
          `Redirect to blocked destination rejected: ${redirectCheck.reason ?? postUrl}`,
        );
      }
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
