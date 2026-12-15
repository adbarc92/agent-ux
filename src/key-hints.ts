import { matchesShortcut } from "./shortcut.js";

export interface KeyHintsOptions {
  shadowRoot: ShadowRoot;
  shortcut: string;
  charset: string;
  dispatchAction: (id: string) => Promise<unknown>;
}

export interface KeyHintsController {
  show: () => void;
  hide: () => void;
  toggle: () => void;
  isVisible: () => boolean;
  destroy: () => void;
}

const TARGET_SELECTOR =
  'button:not([disabled]),a[href],input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[role="button"],[role="menuitem"],[data-agent-action]';

function generateCodes(count: number, charset: string): string[] {
  const chars = charset.length > 0 ? charset : "asdfghjkl";
  const codes: string[] = [];
  if (count <= chars.length) {
    for (let i = 0; i < count; i++) codes.push(chars[i]!);
    return codes;
  }
  for (let i = 0; i < chars.length && codes.length < count; i++) {
    for (let j = 0; j < chars.length && codes.length < count; j++) {
      codes.push(chars[i]! + chars[j]!);
    }
  }
  return codes;
}

function isTextInput(el: HTMLElement): boolean {
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return type !== "button" && type !== "submit" && type !== "reset" && type !== "checkbox" && type !== "radio";
  }
  return false;
}

export function createKeyHints(opts: KeyHintsOptions): KeyHintsController {
  let visible = false;
  let typed = "";
  let layer: HTMLDivElement | null = null;
  let entries: Array<{ code: string; el: HTMLElement; badge: HTMLSpanElement }> = [];
  let startMouse: { x: number; y: number } | null = null;

  const hide = () => {
    if (!visible) return;
    visible = false;
    typed = "";
    startMouse = null;
    entries = [];
    layer?.remove();
    layer = null;
  };

  const show = () => {
    hide();
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(TARGET_SELECTOR),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (candidates.length === 0) return;

    const codes = generateCodes(candidates.length, opts.charset);
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483644;pointer-events:none";

    entries = candidates.map((el, i) => {
      const code = codes[i]!;
      const r = el.getBoundingClientRect();
      const badge = document.createElement("span");
      badge.dataset.hintCode = code;
      badge.textContent = code.toUpperCase();
      badge.style.cssText = `position:fixed;top:${Math.max(0, r.top)}px;left:${Math.max(0, r.left)}px;background:#facc15;color:#0f172a;border:1px solid #0f172a;border-radius:4px;padding:1px 4px;font:700 11px/1.1 ui-monospace,monospace;box-shadow:0 2px 6px rgba(0,0,0,.35)`;
      wrap.appendChild(badge);
      return { code, el, badge };
    });

    opts.shadowRoot.appendChild(wrap);
    layer = wrap;
    visible = true;
    typed = "";
    startMouse = null;
  };

  const toggle = () => {
    if (visible) hide();
    else show();
  };

  const activate = (el: HTMLElement) => {
    hide();
    const actionId = el.dataset.agentAction;
    if (actionId) {
      void opts.dispatchAction(actionId);
      return;
    }
    if (isTextInput(el)) {
      el.focus();
    } else {
      el.click();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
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
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    const ch = e.key.toLowerCase();
    if (!opts.charset.toLowerCase().includes(ch)) return;

    e.preventDefault();
    e.stopPropagation();
    typed += ch;

    const matches = entries.filter((item) => item.code.startsWith(typed));
    if (matches.length === 0) {
      hide();
      return;
    }
    const exact = matches.find((m) => m.code === typed);
    if (exact) {
      activate(exact.el);
      return;
    }
    for (const item of entries) {
      item.badge.style.display = item.code.startsWith(typed) ? "" : "none";
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!visible) return;
    if (!startMouse) {
      startMouse = { x: e.clientX, y: e.clientY };
      return;
    }
    if (Math.hypot(e.clientX - startMouse.x, e.clientY - startMouse.y) > 16) {
      hide();
    }
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("mousemove", onMouseMove, true);

  return {
    show,
    hide,
    toggle,
    isVisible: () => visible,
    destroy: () => {
      hide();
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousemove", onMouseMove, true);
    },
  };
}
