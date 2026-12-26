import { createActionRegistry } from "./actions.js";
import { createCommandBar } from "./command-bar.js";
import { createConfirmGate } from "./confirm-gate.js";
import { createDeclarativeBinder } from "./declarative.js";
import { isEditableNode, mk, on } from "./dom.js";
import { createInstantMode } from "./instant-mode.js";
import { createKeyHints } from "./key-hints.js";
import { matchesShortcut } from "./shortcut.js";
import { createStateBadge } from "./state-badge.js";
import type { AgentUXInstance, AgentUXOptions } from "./types.js";

function noopInstance(): AgentUXInstance {
  const noop = () => {};
  const sub = () => noop;
  const idle = { status: "idle" as const, message: "" };
  const map: Record<string, unknown> = {
    registerAction: sub,
    onActionsChange: sub,
    onInstantModeChange: sub,
    onStateChange: sub,
    listActions: () => [],
    dispatchAction: async () => undefined,
    undoLast: async () => false,
    requestConfirmation: async () => false,
    undoCount: () => 0,
    isInstantMode: () => false,
    getState: () => idle,
  };
  // `then` must stay undefined: a callable one makes `await createAgentUX()` hang forever.
  return new Proxy(map, { get: (t, k: string) => t[k] ?? (k === "then" ? undefined : noop) }) as unknown as AgentUXInstance;
}

export function createAgentUX(options: AgentUXOptions = {}): AgentUXInstance {
  if (typeof document === "undefined" || typeof window === "undefined") return noopInstance();

  const host = mk("div", "", undefined, { "data-agent-ux-host": "" });
  const shadowRoot = host.attachShadow({ mode: "open" });
  (document.body ?? document.documentElement).appendChild(host);

  let bar: ReturnType<typeof createCommandBar> | null = null;
  let hints: ReturnType<typeof createKeyHints> | null = null;
  const gate = createConfirmGate(shadowRoot, () => {
    hints?.hide();
    bar?.close();
  });
  const reg = createActionRegistry({ webMcp: options.webMcp ?? true, confirm: gate.requestConfirmation });
  const bt = options.burstThreshold;
  const instant = createInstantMode({
    mode: options.instantMode ?? "auto",
    burstThreshold: { count: bt?.count ?? 4, windowMs: bt?.windowMs ?? 1000, relaxMs: bt?.relaxMs ?? 5000 },
  });
  const badge = createStateBadge({ shadowRoot, showPill: options.statePill ?? true });

  const cb = options.commandBar;
  bar =
    cb === false
      ? null
      : createCommandBar({
          shadowRoot,
          shortcut: (typeof cb === "object" && cb.shortcut) || "Mod+K",
          listActions: reg.listActions,
          dispatchAction: reg.dispatchAction,
          onActionsChange: reg.onActionsChange,
          isBlocked: gate.isOpen,
          onOpen: () => hints?.hide(),
        });

  const kh = options.keyHints;
  hints =
    kh === false
      ? null
      : createKeyHints({
          shadowRoot,
          shortcut: (typeof kh === "object" && kh.shortcut) || "Alt+/",
          charset: (typeof kh === "object" && kh.charset) || "asdfghjklqwertyuiop",
          dispatchAction: (id, el) => (decl?.claim(el), reg.dispatchAction(id)),
          isBlocked: () => gate.isOpen() || Boolean(bar?.isOpen()),
        });

  const decl = options.declarative === false ? null : createDeclarativeBinder({ registry: reg, confirmGate: gate });

  reg.registerAction({
    id: "agent-ux.undo",
    title: "Undo Last Action",
    description: "Reverts the most recent undoable action",
    category: "System",
    shortcut: "Mod+Shift+Z",
    execute: async () => ({ undone: await reg.undoLast() }),
  });

  const offKey = on(
    document,
    "keydown",
    (e: KeyboardEvent) => {
      // An overlay that just closed itself on this very key has already consumed it.
      if (e.defaultPrevented || gate.isOpen() || bar?.isOpen() || hints?.isVisible()) return;
      const path = e.composedPath?.() ?? [e.target];
      if (!(e.ctrlKey || e.metaKey || e.altKey) && path.some(isEditableNode)) return;
      const hit = reg.listActions().find((a) => a.shortcut && matchesShortcut(e, a.shortcut));
      if (hit) {
        e.preventDefault();
        void reg.dispatchAction(hit.id);
      }
    },
    true,
  );

  let dead = false;
  /** Late calls (async work settling after destroy) must not touch the page again. */
  const live =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      if (!dead) fn(...args);
    };
  const { getAction: _ignored, destroy: destroyReg, ...regApi } = reg;
  const instance: AgentUXInstance = {
    ...regApi,
    registerAction: (a) => (dead ? () => {} : reg.registerAction(a)),
    isInstantMode: instant.isInstantMode,
    setInstantMode: live(instant.setMode),
    onInstantModeChange: instant.onChange,
    openCommandBar: () => bar?.open(),
    closeCommandBar: () => bar?.close(),
    showHints: () => hints?.show(),
    hideHints: () => hints?.hide(),
    setState: live(badge.setState),
    getState: badge.getState,
    onStateChange: badge.onChange,
    requestConfirmation: gate.requestConfirmation,
    destroy: () => {
      if (dead) return;
      dead = true;
      [offKey, decl?.destroy, hints?.destroy, bar?.destroy, badge.destroy, instant.destroy, destroyReg, gate.destroy].forEach(
        (fn) => fn?.(),
      );
      host.remove();
      const win = window as unknown as { __agentUX?: AgentUXInstance };
      if (win.__agentUX === instance) delete win.__agentUX;
    },
  };

  (window as unknown as { __agentUX?: AgentUXInstance }).__agentUX = instance;
  return instance;
}
