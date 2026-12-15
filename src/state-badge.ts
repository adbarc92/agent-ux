import type { AgentStateStatus, StateSnapshot } from "./types.js";

export interface StateBadgeController {
  setState: (
    status: AgentStateStatus,
    message?: string,
    scope?: HTMLElement,
  ) => void;
  getState: () => StateSnapshot;
  onChange: (cb: (state: StateSnapshot) => void) => () => void;
  destroy: () => void;
}

const COLORS: Record<AgentStateStatus, [bg: string, fg: string, dot: string]> = {
  idle: ["#1e293b", "#e2e8f0", "#94a3b8"],
  busy: ["#451a03", "#fef3c7", "#f59e0b"],
  done: ["#052e16", "#dcfce7", "#22c55e"],
  error: ["#450a0a", "#fee2e2", "#ef4444"],
};

export function createStateBadge(opts: {
  shadowRoot: ShadowRoot | null;
  showPill: boolean;
}): StateBadgeController {
  let state: StateSnapshot = { status: "idle", message: "" };
  const listeners = new Set<(s: StateSnapshot) => void>();
  const touched = new Set<HTMLElement>();

  let pill: HTMLDivElement | null = null;
  if (opts.shadowRoot) {
    pill = document.createElement("div");
    pill.setAttribute("role", "status");
    pill.setAttribute("aria-live", "polite");
    pill.setAttribute("data-agent-ux-pill", "");
    if (!opts.showPill) {
      pill.dataset.hiddenPill = "true";
      pill.style.cssText =
        "position:fixed;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";
    } else {
      pill.style.cssText =
        "position:fixed;right:12px;bottom:12px;z-index:2147483645;display:none;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;font:600 12px/1.2 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.18);pointer-events:none";
    }
    opts.shadowRoot.appendChild(pill);
  }

  const renderPill = () => {
    if (!pill) return;
    const label = state.status.toUpperCase();
    const text = state.message ? `${label}: ${state.message}` : label;
    if (!opts.showPill) {
      pill.textContent = text;
      return;
    }
    const [bg, fg, dot] = COLORS[state.status];
    pill.style.display = "inline-flex";
    pill.style.background = bg;
    pill.style.color = fg;
    pill.textContent = "";
    const dotEl = document.createElement("span");
    dotEl.style.cssText = `width:8px;height:8px;border-radius:50%;background:${dot};flex:none`;
    const txt = document.createElement("span");
    txt.textContent = text;
    pill.append(dotEl, txt);
  };

  const setState = (
    status: AgentStateStatus,
    message = "",
    scope?: HTMLElement,
  ) => {
    const target = scope ?? document.documentElement;
    target.dataset.agentState = status;
    target.setAttribute("aria-busy", String(status === "busy"));
    touched.add(target);
    state = { status, message };
    renderPill();
    for (const cb of listeners) cb(state);
  };

  return {
    setState,
    getState: () => state,
    onChange: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    destroy: () => {
      pill?.remove();
      for (const el of touched) {
        delete el.dataset.agentState;
        el.removeAttribute("aria-busy");
      }
      touched.clear();
      listeners.clear();
    },
  };
}
