import { hasMod, inField, mk, on, subscribeTo } from "./dom.js";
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
    ":root[data-agent-mode=instant],:root[data-agent-mode=instant] *{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}",
    { "data-agent-ux-instant": "" },
  );
  document.head.append(styleEl);

  // Partial: older engines have matchMedia() without addEventListener on its result.
  const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)") as Partial<MediaQueryList> | undefined;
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

  const relax = () => {
    burst = false;
    times.length = 0;
    clearTimeout(timer);
    apply();
  };

  const bump = () => {
    if (setting !== "auto") return;
    const now = Date.now();
    times.push(now);
    while (times[0]! < now - opts.burstThreshold.windowMs) times.shift();
    if (times.length >= opts.burstThreshold.count) {
      burst = true;
      apply();
      clearTimeout(timer);
      timer = setTimeout(relax, opts.burstThreshold.relaxMs);
    }
  };

  const offMq =
    mq?.addEventListener &&
    on(mq as MediaQueryList, "change", (e: MediaQueryListEvent) => {
      reduced = e.matches;
      apply();
    });
  const offClick = on(document, "click", bump);
  const offKey = on(document, "keydown", (e: KeyboardEvent) => {
    if (!e.repeat && (hasMod(e) || (NAV.test(e.key) && !inField(e)))) bump();
  });
  apply();

  return {
    isInstantMode: () => active,
    setMode: (mode) => {
      setting = mode;
      if (mode === "auto") apply();
      else relax();
    },
    onChange: subscribeTo(listeners),
    destroy: () => {
      offClick();
      offKey();
      offMq?.();
      clearTimeout(timer);
      styleEl.remove();
      delete document.documentElement.dataset.agentMode;
      listeners.clear();
    },
  };
}
