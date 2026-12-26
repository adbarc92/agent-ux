import { hasMod, isTextControl, mk, on } from "./dom.js";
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
  isVisible: () => boolean;
  destroy: () => void;
}

interface Hint {
  code: string;
  el: HTMLElement;
  badge: HTMLElement;
}

const SEL =
  'button:not([disabled]),a[href],input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[role="button"],[role="menuitem"],[data-agent-action]';

export function createKeyHints(opts: KeyHintsOptions): KeyHintsController {
  let chars = [...new Set(opts.charset.toLowerCase())];
  // One character cannot form distinct codes of equal length.
  if (chars.length < 2) chars = [..."asdfghjkl"];
  let typed = "";
  let layer: HTMLElement | null = null;
  let entries: Hint[] = [];
  let start: [number, number] | null = null;

  const hide = () => {
    layer?.remove();
    layer = start = null;
    typed = "";
    entries = [];
  };

  const show = () => {
    if (opts.isBlocked?.()) return;
    hide();
    const found: Array<[HTMLElement, DOMRect]> = [];
    for (const el of document.querySelectorAll<HTMLElement>(SEL)) {
      const r = el.getBoundingClientRect();
      if (
        r.width > 0 &&
        r.height > 0 &&
        r.bottom > 0 &&
        r.right > 0 &&
        r.top < (window.innerHeight || 768) &&
        r.left < (window.innerWidth || 1024) &&
        window.getComputedStyle?.(el)?.visibility !== "hidden"
      ) {
        found.push([el, r]);
      }
    }
    if (!found.length) return;
    // Equal-length codes, so none is a prefix of another.
    const base = chars.length;
    let len = 1;
    while (base ** len < found.length) len++;
    const wrap = mk("div", "hl");
    entries = found.map(([el, r], i) => {
      // `i` written in base `base`, padded to `len` digits.
      let code = "";
      for (let d = len, n = i; d--; n = Math.floor(n / base)) code = chars[n % base] + code;
      const badge = mk("span", "ht", code.toUpperCase(), { "data-hint-code": code });
      badge.style.top = `${Math.max(0, r.top)}px`;
      badge.style.left = `${Math.max(0, r.left)}px`;
      wrap.append(badge);
      return { code, el, badge };
    });
    opts.shadowRoot.append(wrap);
    layer = wrap;
  };

  const offKey = on(document, "keydown", (e: KeyboardEvent) => {
    if (opts.isBlocked?.()) return;
    const toggle = matchesShortcut(e, opts.shortcut);
    const esc = e.key === "Escape";
    // Autofill dispatches keydown events that have no key.
    const ch = e.key?.toLowerCase();
    if (!toggle && !(layer && (esc || (!hasMod(e) && chars.includes(ch))))) return;
    e.preventDefault();
    e.stopPropagation();
    if (toggle && !layer) return show();
    if (toggle || esc) return hide();
    typed += ch;
    let hit: Hint | undefined;
    for (const x of entries) {
      if (x.code.startsWith(typed)) hit = x;
      else x.badge.style.display = "none";
    }
    if (hit && hit.code !== typed) return;
    hide();
    if (!hit) return;
    const { el } = hit;
    const id = el.dataset.agentAction?.trim();
    if (id) void opts.dispatchAction(id, el);
    else if (isTextControl(el)) el.focus();
    else el.click();
  });

  const offMove = on(document, "mousemove", (e: MouseEvent) => {
    if (!layer) return;
    start ??= [e.clientX, e.clientY];
    if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 16) hide();
  });

  return {
    show,
    hide,
    isVisible: () => !!layer,
    destroy: () => {
      hide();
      offKey();
      offMove();
    },
  };
}
