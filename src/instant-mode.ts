import { isEditableNode, mk, on } from "./dom.js";
import type { BurstThreshold, InstantModeSetting } from "./types.js";

export interface InstantModeController {
  isInstantMode: () => boolean;
  setMode: (mode: InstantModeSetting) => void;
  onChange: (cb: (instant: boolean) => void) => () => void;
  destroy: () => void;
}

const NAV = /^(Tab|Enter|Escape|Arrow(Up|Down|Left|Right))$/;

export function createInstantMode(opts: {
  mode: InstantModeSetting;
  burstThreshold: BurstThreshold;
}): InstantModeController {
  let setting = opts.mode;
  let burst = false;
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const times: number[] = [];
  const listeners = new Set<(instant: boolean) => void>();

  const styleEl = mk(
    "style",
    "",
    ':root[data-agent-mode="instant"],:root[data-agent-mode="instant"] *{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}',
    { "data-agent-ux-instant": "" },
  );
  document.head.appendChild(styleEl);

  const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reduced = !!mq?.matches;

  const apply = () => {
    const next = setting === "on" || (setting === "auto" && (reduced || burst));
    if (next) document.documentElement.dataset.agentMode = "instant";
    else delete document.documentElement.dataset.agentMode;
    if (next !== active) {
      active = next;
      listeners.forEach((cb) => cb(active));
    }
  };

  const bump = () => {
    if (setting !== "auto") return;
    const now = Date.now();
    times.push(now);
    while (times.length && times[0]! < now - opts.burstThreshold.windowMs) times.shift();
    if (times.length >= opts.burstThreshold.count) {
      burst = true;
      apply();
      clearTimeout(timer);
      timer = setTimeout(() => {
        burst = false;
        times.length = 0;
        apply();
      }, opts.burstThreshold.relaxMs);
    }
  };

  const onMq = (e: MediaQueryListEvent) => {
    reduced = e.matches;
    apply();
  };
  mq?.addEventListener?.("change", onMq);

  const offClick = on(document, "click", bump, true);
  const offKey = on(
    document,
    "keydown",
    (e: KeyboardEvent) => {
      if (e.repeat) return;
      const path = e.composedPath?.() ?? [e.target];
      if (e.ctrlKey || e.metaKey || e.altKey || (NAV.test(e.key) && !path.some(isEditableNode))) {
        bump();
      }
    },
    true,
  );
  apply();

  return {
    isInstantMode: () => active,
    setMode: (mode) => {
      setting = mode;
      if (mode !== "auto") {
        burst = false;
        times.length = 0;
        clearTimeout(timer);
      }
      apply();
    },
    onChange: (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    destroy: () => {
      offClick();
      offKey();
      mq?.removeEventListener?.("change", onMq);
      clearTimeout(timer);
      styleEl.remove();
      delete document.documentElement.dataset.agentMode;
      listeners.clear();
    },
  };
}
