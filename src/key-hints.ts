import { ensureShadowStyle, isTextControl, mk, on } from "./dom.js";
import { matchesShortcut } from "./shortcut.js";

export interface KeyHintsOptions {
  shadowRoot: ShadowRoot;
  shortcut: string;
  charset: string;
  dispatchAction: (id: string, el: HTMLElement) => Promise<unknown>;
  isBlocked?: () => boolean;
}

export interface KeyHintsController {
  show: () => void;
  hide: () => void;
  toggle: () => void;
  isVisible: () => boolean;
  destroy: () => void;
}

const SEL =
  'button:not([disabled]),a[href],input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[role="button"],[role="menuitem"],[data-agent-action]';

function normalizeCharset(cs: string): string {
  const uniq = Array.from(new Set((cs || "").toLowerCase())).join("");
  return uniq.length >= 2 ? uniq : "asdfghjkl";
}

function codesFor(n: number, c: string): string[] {
  let len = 1;
  while (c.length ** len < n) len++;
  const out: string[] = [];
  const build = (prefix: string) => {
    if (out.length >= n) return;
    if (prefix.length === len) {
      out.push(prefix);
      return;
    }
    for (let i = 0; i < c.length && out.length < n; i++) build(prefix + c[i]!);
  };
  build("");
  return out;
}

export function createKeyHints(opts: KeyHintsOptions): KeyHintsController {
  ensureShadowStyle(opts.shadowRoot);
  const activeCharset = normalizeCharset(opts.charset);
  let visible = false;
  let typed = "";
  let layer: HTMLDivElement | null = null;
  let entries: Array<{ code: string; el: HTMLElement; badge: HTMLSpanElement }> = [];
  let start: { x: number; y: number } | null = null;

  const hide = () => {
    if (!visible) return;
    visible = false;
    typed = "";
    start = null;
    entries = [];
    layer?.remove();
    layer = null;
  };

  const show = () => {
    if (opts.isBlocked?.()) return;
    hide();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const visibleEls: Array<{ el: HTMLElement; r: DOMRect }> = [];
    for (const el of document.querySelectorAll<HTMLElement>(SEL)) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
      if (window.getComputedStyle?.(el)?.visibility === "hidden") continue;
      visibleEls.push({ el, r });
    }
    if (!visibleEls.length) return;
    const codes = codesFor(visibleEls.length, activeCharset);
    const wrap = mk("div", "hl");
    entries = visibleEls.map(({ el, r }, i) => {
      const code = codes[i]!;
      const badge = mk("span", "ht", code.toUpperCase(), { "data-hint-code": code });
      badge.style.top = `${Math.max(0, r.top)}px`;
      badge.style.left = `${Math.max(0, r.left)}px`;
      wrap.appendChild(badge);
      return { code, el, badge };
    });
    opts.shadowRoot.appendChild(wrap);
    layer = wrap;
    visible = true;
  };

  const toggle = () => (visible ? hide() : show());

  const offKey = on(
    document,
    "keydown",
    (e: KeyboardEvent) => {
      if (opts.isBlocked?.()) return;
      if (matchesShortcut(e, opts.shortcut)) {
        e.preventDefault();
        e.stopPropagation();
        toggle();
        return;
      }
      if (!visible) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      if (typeof e.key !== "string" || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const ch = e.key.toLowerCase();
      if (!activeCharset.includes(ch)) return;
      e.preventDefault();
      e.stopPropagation();
      typed += ch;
      const hits = entries.filter((x) => x.code.startsWith(typed));
      if (!hits.length) return hide();
      const exact = hits.find((x) => x.code === typed);
      if (exact) {
        hide();
        const id = exact.el.dataset.agentAction?.trim();
        if (id) void opts.dispatchAction(id, exact.el);
        else if (isTextControl(exact.el)) exact.el.focus();
        else exact.el.click();
        return;
      }
      entries.forEach((x) => (x.badge.style.display = x.code.startsWith(typed) ? "" : "none"));
    },
    true,
  );

  const offMove = on(
    document,
    "mousemove",
    (e: MouseEvent) => {
      if (!visible) return;
      if (!start) start = { x: e.clientX, y: e.clientY };
      else if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 16) hide();
    },
    true,
  );

  return {
    show,
    hide,
    toggle,
    isVisible: () => visible,
    destroy: () => {
      hide();
      offKey();
      offMove();
    },
  };
}
