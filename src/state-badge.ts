import { ensureShadowStyle, mk } from "./dom.js";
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
  shadowRoot: ShadowRoot | null;
  showPill: boolean;
}): StateBadgeController {
  let state: StateSnapshot = { status: "idle", message: "" };
  const subs = new Set<(s: StateSnapshot) => void>();
  const touched = new Set<HTMLElement>();
  let pill: HTMLDivElement | null = null;

  if (opts.shadowRoot) {
    ensureShadowStyle(opts.shadowRoot);
    pill = mk("div", opts.showPill ? "pl" : "sr", "", {
      role: "status",
      "aria-live": "polite",
      ...(opts.showPill ? {} : { "data-hidden-pill": "true" }),
    });
    opts.shadowRoot.appendChild(pill);
  }

  return {
    setState: (status, message = "", scope) => {
      const el = scope ?? document.documentElement;
      el.dataset.agentState = status;
      el.setAttribute("aria-busy", String(status === "busy"));
      touched.add(el);
      state = { status, message };
      if (pill) {
        const txt = message ? `${status.toUpperCase()}: ${message}` : status.toUpperCase();
        if (!opts.showPill) pill.textContent = txt;
        else {
          const [background, color, dot] = C[status].split(",") as [string, string, string];
          Object.assign(pill.style, { display: "inline-flex", background, color });
          const d = mk("span", "dt");
          d.style.background = dot;
          pill.replaceChildren(d, mk("span", "", txt));
        }
      }
      subs.forEach((cb) => cb(state));
    },
    getState: () => state,
    onChange: (cb) => (subs.add(cb), () => subs.delete(cb)),
    destroy: () => {
      pill?.remove();
      touched.forEach((el) => {
        delete el.dataset.agentState;
        el.removeAttribute("aria-busy");
      });
      touched.clear();
      subs.clear();
    },
  };
}
