import type { ActionRegistry } from "./actions.js";
import type { ConfirmGateController } from "./confirm-gate.js";
import { isTextControl, on } from "./dom.js";
import type { AgentAction } from "./types.js";

export interface DeclarativeController {
  /** Makes `el` the target of its action id when several elements declare the same id. */
  claim: (el: HTMLElement) => void;
  destroy: () => void;
}

const ATTRS = [
  "data-agent-action",
  "data-agent-label",
  "data-agent-description",
  "data-agent-shortcut",
  "data-agent-confirm",
  "aria-label",
];

/** First non-blank label, on one line: markup indentation must not leak into titles or search. */
const labelOf = (el: HTMLElement, fallback: string) =>
  [el.dataset.agentLabel, el.getAttribute("aria-label"), el.textContent]
    .map((s) => s?.replace(/\s+/g, " ").trim())
    .find(Boolean) ?? fallback;

export function createDeclarativeBinder(opts: {
  registry: ActionRegistry;
  confirmGate: ConfirmGateController;
}): DeclarativeController {
  const bound = new Map<HTMLElement, [AgentAction, () => void]>();
  const freed = new Set<string>();
  const bypass = new WeakSet<Element>();

  const release = (el: HTMLElement) => {
    const b = bound.get(el);
    if (!b) return;
    bound.delete(el);
    freed.add(b[0].id);
    b[1]();
  };

  const bind = (el: HTMLElement) => {
    release(el);
    const id = el.dataset.agentAction?.trim();
    if (!id || !el.isConnected) return;
    const title = labelOf(el, id);
    const msg = el.dataset.agentConfirm;
    const destructive = msg !== undefined;
    const action: AgentAction = {
      id,
      title,
      description: el.dataset.agentDescription || title,
      shortcut: el.dataset.agentShortcut || undefined,
      destructive,
      confirmMessage: msg || undefined,
      execute: () => {
        if (isTextControl(el)) {
          el.focus();
          return { focused: id };
        }
        if (destructive) bypass.add(el);
        try {
          el.click();
        } finally {
          bypass.delete(el);
        }
        return { triggered: id };
      },
    };
    bound.set(el, [action, opts.registry.registerAction(action)]);
  };

  const scan = (root: ParentNode) => {
    if (root instanceof HTMLElement && root.hasAttribute("data-agent-action")) bind(root);
    root.querySelectorAll<HTMLElement>("[data-agent-action]").forEach(bind);
  };

  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes" && m.target instanceof HTMLElement) bind(m.target);
      else m.addedNodes.forEach((n) => n instanceof HTMLElement && scan(n));
    }
    bound.forEach((_, el) => el.isConnected || release(el));
    // An id is still live while any other element declares it: hand it to a survivor.
    freed.forEach((id) =>
      bound.forEach(([a], el) => a.id === id && !opts.registry.getAction(id) && bind(el)),
    );
    freed.clear();
  });

  if (document.body) {
    scan(document.body);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
  }

  const offClick = on(
    document,
    "click",
    (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest("[data-agent-confirm]") : null;
      if (!(el instanceof HTMLElement)) return;
      if (bypass.delete(el)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const title = labelOf(el, "Confirm Action");
      void opts.confirmGate
        .requestConfirmation({ title, message: el.dataset.agentConfirm || `Confirm "${title}"?` })
        .then((ok) => {
          if (ok) {
            bypass.add(el);
            try {
              el.click();
            } finally {
              bypass.delete(el);
            }
          }
        });
    },
    true,
  );

  return {
    claim: (el) => {
      const mine = bound.get(el)?.[0];
      const cur = mine && opts.registry.getAction(mine.id);
      // Only take the id from another element, never from an action the app registered itself.
      if (cur !== mine && [...bound.values()].some(([a]) => a === cur)) bind(el);
    },
    destroy: () => {
      observer.disconnect();
      offClick();
      bound.forEach((_, el) => release(el));
    },
  };
}
