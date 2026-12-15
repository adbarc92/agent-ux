import type { BurstThreshold, InstantModeSetting } from "./types.js";

export interface InstantModeController {
  isInstantMode: () => boolean;
  setMode: (mode: InstantModeSetting) => void;
  onChange: (cb: (instant: boolean) => void) => () => void;
  destroy: () => void;
}

const NAV_KEYS = new Set([
  "Tab",
  "Enter",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

function isEditableEvent(event: Event): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  const targets = path.length > 0 ? path : [event.target];
  for (const node of targets) {
    if (!node || typeof node !== "object") continue;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (
      el.isContentEditable ||
      (typeof el.getAttribute === "function" &&
        el.getAttribute("contenteditable") !== null &&
        el.getAttribute("contenteditable") !== "false")
    ) {
      return true;
    }
  }
  return false;
}

export function createInstantMode(opts: {
  mode: InstantModeSetting;
  burstThreshold: BurstThreshold;
}): InstantModeController {
  let setting: InstantModeSetting = opts.mode;
  let burstActive = false;
  let reducedMotion = false;
  let active = false;
  let relaxTimer: ReturnType<typeof setTimeout> | undefined;
  const timestamps: number[] = [];
  const listeners = new Set<(instant: boolean) => void>();

  const styleEl = document.createElement("style");
  styleEl.setAttribute("data-agent-ux-instant", "");
  styleEl.textContent =
    ':root[data-agent-mode="instant"],:root[data-agent-mode="instant"] *{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}';
  document.head.appendChild(styleEl);

  const apply = () => {
    const next =
      setting === "on" ||
      (setting === "auto" && (reducedMotion || burstActive));
    if (next) {
      document.documentElement.dataset.agentMode = "instant";
    } else {
      delete document.documentElement.dataset.agentMode;
    }
    if (next !== active) {
      active = next;
      for (const cb of listeners) cb(active);
    }
  };

  let mq: MediaQueryList | undefined;
  const onMqChange = (e: MediaQueryListEvent) => {
    reducedMotion = e.matches;
    apply();
  };
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = Boolean(mq?.matches);
    mq?.addEventListener?.("change", onMqChange);
  }

  const recordBurst = () => {
    if (setting !== "auto") return;
    const now = Date.now();
    timestamps.push(now);
    const cutoff = now - opts.burstThreshold.windowMs;
    while (timestamps.length > 0 && timestamps[0]! < cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= opts.burstThreshold.count) {
      burstActive = true;
      apply();
      if (relaxTimer !== undefined) clearTimeout(relaxTimer);
      relaxTimer = setTimeout(() => {
        burstActive = false;
        timestamps.length = 0;
        apply();
      }, opts.burstThreshold.relaxMs);
    }
  };

  const onClick = () => recordBurst();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    if (hasModifier || (NAV_KEYS.has(e.key) && !isEditableEvent(e))) {
      recordBurst();
    }
  };

  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  apply();

  return {
    isInstantMode: () => active,
    setMode: (mode: InstantModeSetting) => {
      setting = mode;
      if (mode !== "auto") {
        burstActive = false;
        if (relaxTimer !== undefined) {
          clearTimeout(relaxTimer);
          relaxTimer = undefined;
        }
      }
      apply();
    },
    onChange: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    destroy: () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      mq?.removeEventListener?.("change", onMqChange);
      if (relaxTimer !== undefined) clearTimeout(relaxTimer);
      styleEl.remove();
      delete document.documentElement.dataset.agentMode;
      listeners.clear();
    },
  };
}
