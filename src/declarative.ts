import type { ActionRegistry } from "./actions.js";
import type { ConfirmGateController } from "./confirm-gate.js";
import { isTextControl, on } from "./dom.js";

export interface DeclarativeController {
  destroy: () => void;
}

const ATTRS = [
  "data-agent-action",
  "data-agent-label",
  "data-agent-description",
  "data-agent-shortcut",
  "data-agent-confirm",
];

const labelOf = (el: HTMLElement, fallback: string) =>
  el.dataset.agentLabel || el.getAttribute("aria-label") || el.textContent?.trim() || fallback;

export function createDeclarativeBinder(opts: {
  registry: ActionRegistry;
  confirmGate: ConfirmGateController;
}): DeclarativeController {
  const disposers = new Map<HTMLElement, () => void>();
  const bypass = new WeakSet<Element>();

  const bind = (el: HTMLElement) => {
    disposers.get(el)?.();
    disposers.delete(el);
    const id = el.dataset.agentAction?.trim();
    if (!id) return;
    const title = labelOf(el, id);
    const msg = el.dataset.agentConfirm;
    const destructive = msg !== undefined;
    disposers.set(
      el,
      opts.registry.registerAction({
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
      }),
    );
  };

  const scan = (root: ParentNode) => {
    if (root instanceof HTMLElement && root.hasAttribute("data-agent-action")) bind(root);
    root.querySelectorAll<HTMLElement>("[data-agent-action]").forEach(bind);
  };

  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes" && m.target instanceof HTMLElement) bind(m.target);
      else if (m.type === "childList") {
        m.removedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          for (const [el, d] of Array.from(disposers)) {
            if (n === el || n.contains(el)) {
              d();
              disposers.delete(el);
            }
          }
        });
        m.addedNodes.forEach((n) => n instanceof HTMLElement && scan(n));
      }
    }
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
    destroy: () => {
      observer.disconnect();
      offClick();
      disposers.forEach((d) => d());
      disposers.clear();
    },
  };
}
