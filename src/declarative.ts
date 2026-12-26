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

  /** Clicks `el` past the confirm guard; the token never outlives the click, even if it is ignored. */
  const clickApproved = (el: HTMLElement) => {
    bypass.add(el);
    try {
      el.click();
    } finally {
      bypass.delete(el);
    }
  };

  /** Whether `a` was registered from an element here, rather than by the app itself. */
  const ours = (a?: AgentAction) => [...bound.values()].some(([b]) => b === a);

  /** Unlike `isConnected`, false inside shadow roots, which the observer cannot see into. */
  const observed = (el: HTMLElement) => document.body?.contains(el);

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
    if (!id || !observed(el)) return;
    const title = labelOf(el, id);
    // Presence alone marks it destructive, and some DOMs' `dataset` reports "" as undefined.
    const msg = el.getAttribute("data-agent-confirm");
    const destructive = msg !== null;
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
        if (destructive) clickApproved(el);
        else el.click();
        return { triggered: id };
      },
    };
    const cur = opts.registry.getAction(id);
    // Never overwrite an action the app registered itself.
    bound.set(el, [action, cur && !ours(cur) ? () => {} : opts.registry.registerAction(action)]);
  };

  const scan = (root: HTMLElement) => {
    bind(root);
    root.querySelectorAll<HTMLElement>("[data-agent-action]").forEach(bind);
  };

  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes" && m.target instanceof HTMLElement) bind(m.target);
      else m.addedNodes.forEach((n) => n instanceof HTMLElement && scan(n));
    }
    bound.forEach((_, el) => observed(el) || release(el));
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

  const offClick = on(document, "click", (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.("[data-agent-confirm]");
    if (!(el instanceof HTMLElement) || bypass.delete(el)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const title = labelOf(el, "Confirm Action");
    void opts.confirmGate
      .requestConfirmation({ title, message: el.dataset.agentConfirm || `Confirm "${title}"?` })
      .then((ok) => ok && clickApproved(el));
  });

  return {
    claim: (el) => {
      const mine = bound.get(el)?.[0];
      const cur = mine && opts.registry.getAction(mine.id);
      // Only take the id from another element, never from an action the app registered itself.
      if (cur !== mine && ours(cur)) bind(el);
    },
    destroy: () => {
      observer.disconnect();
      offClick();
      bound.forEach((_, el) => release(el));
    },
  };
}
