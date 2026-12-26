import { mk, subscribeTo } from "./dom.js";
import type { AgentStateStatus, StateSnapshot } from "./types.js";

export interface StateBadgeController {
  setState: (status: AgentStateStatus, message?: string, scope?: HTMLElement) => void;
  getState: () => StateSnapshot;
  onChange: (cb: (state: StateSnapshot) => void) => () => void;
  destroy: () => void;
}

const C: Record<AgentStateStatus, string> = {
  idle: "#1e293b,#e2e8f0,#94a3b8",
  busy: "#451a03,#fef3c7,#f59e0b",
  done: "#052e16,#dcfce7,#22c55e",
  error: "#450a0a,#fee2e2,#ef4444",
};

export function createStateBadge(opts: {
  shadowRoot: ShadowRoot;
  showPill: boolean;
}): StateBadgeController {
  let state: StateSnapshot = { status: "idle", message: "" };
  const subs = new Set<(s: StateSnapshot) => void>();
  const touched = new Set<HTMLElement>();
  // CSS hides the pill while it is empty, i.e. until the first setState().
  const pill = mk("div", opts.showPill ? "pl" : "sr", "", {
    role: "status",
    "aria-live": "polite",
    ...(opts.showPill ? {} : { "data-hidden-pill": "true" }),
  });
  opts.shadowRoot.append(pill);

  return {
    setState: (status, message = "", scope) => {
      const el = scope ?? document.documentElement;
      el.dataset.agentState = status;
      el.setAttribute("aria-busy", String(status === "busy"));
      touched.add(el);
      state = { status, message };
      const txt = status.toUpperCase() + (message ? `: ${message}` : "");
      if (!opts.showPill) pill.textContent = txt;
      else {
        const [background, color, dot] = C[status].split(",") as [string, string, string];
        const d = mk("span", "dt");
        pill.style.background = background;
        pill.style.color = color;
        d.style.background = dot;
        pill.replaceChildren(d, mk("span", "", txt));
      }
      subs.forEach((cb) => cb(state));
    },
    getState: () => state,
    onChange: subscribeTo(subs),
    destroy: () => {
      pill.remove();
      touched.forEach((el) => {
        delete el.dataset.agentState;
        el.removeAttribute("aria-busy");
      });
      touched.clear();
      subs.clear();
    },
  };
}
