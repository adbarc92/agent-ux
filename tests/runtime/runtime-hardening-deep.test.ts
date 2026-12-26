import { act, createElement, StrictMode, useEffect, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActionRegistry } from "../../src/actions.js";
import { createCommandBar, type CommandBarOptions } from "../../src/command-bar.js";
import { createConfirmGate } from "../../src/confirm-gate.js";
import { createDeclarativeBinder } from "../../src/declarative.js";
import { dismiss, ensureShadowStyle, isEditableNode, isTextControl, mk, on } from "../../src/dom.js";
import { createAgentUX } from "../../src/index.js";
import { createInstantMode } from "../../src/instant-mode.js";
import { createKeyHints, type KeyHintsOptions } from "../../src/key-hints.js";
import {
  AgentUXProvider,
  useAgentAction,
  useAgentState,
  useAgentUX,
  useInstantMode,
} from "../../src/react/index.js";
import { matchesShortcut } from "../../src/shortcut.js";
import type {
  AgentAction,
  AgentUXInstance,
  AgentUXOptions,
  ModelContextTool,
} from "../../src/types.js";

const cleanups: Array<() => void> = [];
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * happy-dom 16 holds each MutationObserver callback only through a WeakRef, so a GC mid-test
 * silently stops a live observer. Browsers keep it alive; pin every target until cleanup.
 */
const NativeWeakRef = WeakRef;
const pinned: object[] = [];
beforeEach(() => {
  vi.stubGlobal(
    "WeakRef",
    class<T extends object> extends NativeWeakRef<T> {
      constructor(target: T) {
        super(target);
        pinned.push(target);
      }
    },
  );
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  pinned.length = 0;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  delete document.documentElement.dataset.agentMode;
  delete document.documentElement.dataset.agentState;
  document.documentElement.removeAttribute("aria-busy");
  delete (document as unknown as Record<string, unknown>).modelContext;
});

function key(k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key: k,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
}

function press(target: EventTarget, k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = key(k, init);
  target.dispatchEvent(e);
  return e;
}

function click(target: EventTarget = document.body): void {
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function makeShadow(): ShadowRoot {
  const host = document.createElement("div");
  document.body.appendChild(host);
  return host.attachShadow({ mode: "open" });
}

function add<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text = "",
): HTMLElementTagNameMap[K] {
  const el = mk(tag, "", text, attrs);
  document.body.appendChild(el);
  return el;
}

/** happy-dom has no layout, so every hintable element needs an explicit rect. */
function place<T extends HTMLElement>(el: T, top = 10, left = 10, width = 80, height = 20): T {
  el.getBoundingClientRect = () =>
    ({
      top,
      left,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
  return el;
}

function action(id: string, extra: Partial<AgentAction> = {}): AgentAction {
  return { id, title: id, description: id, execute: () => id, ...extra };
}

function abortedSignal(): AbortSignal {
  const ac = new AbortController();
  ac.abort();
  return ac.signal;
}

function setHost(host: unknown): void {
  (document as unknown as Record<string, unknown>).modelContext = host;
}

function start(options?: AgentUXOptions): AgentUXInstance {
  const ux = createAgentUX(options);
  cleanups.push(() => ux.destroy());
  return ux;
}

function uxShadow(): ShadowRoot {
  return document.querySelector("[data-agent-ux-host]")!.shadowRoot!;
}

const hostCount = () => document.querySelectorAll("[data-agent-ux-host]").length;

describe("shortcut: matchesShortcut", () => {
  type Keys = Partial<
    Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  >;
  const match = (e: Keys, shortcut: string) =>
    matchesShortcut(
      { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...e } as KeyboardEvent,
      shortcut,
    );

  it.each<[string, string, Keys]>([
    ["Ctrl satisfies Mod", "Mod+K", { key: "k", ctrlKey: true }],
    ["Meta satisfies Mod", "Mod+K", { key: "k", metaKey: true }],
    ["Caps Lock casing", "Mod+K", { key: "K", ctrlKey: true }],
    ["surrounding whitespace", "  mod + k ", { key: "k", ctrlKey: true }],
    ["Control alias", "Control+K", { key: "k", ctrlKey: true }],
    ["Cmd alias", "Cmd+K", { key: "k", metaKey: true }],
    ["Meta alias", "Meta+K", { key: "k", metaKey: true }],
    ["Option alias", "Option+K", { key: "k", altKey: true }],
    ["declared Shift", "Mod+Shift+Z", { key: "Z", ctrlKey: true, shiftKey: true }],
    ["named key with Shift", "Shift+Tab", { key: "Tab", shiftKey: true }],
    ["literal plus key", "Mod++", { key: "+", ctrlKey: true }],
    ["literal plus key typed with Shift", "Mod++", { key: "+", ctrlKey: true, shiftKey: true }],
    ["bare plus", "+", { key: "+" }],
    ["Plus by name", "Ctrl+Plus", { key: "+", ctrlKey: true }],
    ["Space by name", "Ctrl+Space", { key: " ", ctrlKey: true }],
    ["symbol that needs Shift on this layout", "?", { key: "?", shiftKey: true }],
    ["symbol that needs no Shift on this layout", "?", { key: "?" }],
    ["macOS Option+/ glyph", "Alt+/", { key: "÷", code: "Slash", altKey: true }],
    ["macOS Option+letter glyph", "Alt+K", { key: "˚", code: "KeyK", altKey: true }],
    ["macOS Option+digit glyph", "Alt+1", { key: "¡", code: "Digit1", altKey: true }],
  ])("matches: %s", (_name, shortcut, e) => {
    expect(match(e, shortcut)).toBe(true);
  });

  it.each<[string, string, Keys]>([
    ["missing modifier", "Mod+K", { key: "k" }],
    ["undeclared Shift on a letter", "Mod+K", { key: "K", ctrlKey: true, shiftKey: true }],
    ["undeclared Shift on a named key", "Tab", { key: "Tab", shiftKey: true }],
    ["undeclared Shift on Space", "Space", { key: " ", shiftKey: true }],
    ["undeclared Alt", "Mod+K", { key: "k", ctrlKey: true, altKey: true }],
    ["Meta when Ctrl is declared", "Ctrl+K", { key: "k", metaKey: true }],
    ["Ctrl when Cmd is declared", "Cmd+K", { key: "k", ctrlKey: true }],
    ["extra Meta alongside Ctrl", "Ctrl+K", { key: "k", ctrlKey: true, metaKey: true }],
    ["declared Shift not held", "Shift+?", { key: "?" }],
    ["glyph without Alt", "/", { key: "÷", code: "Slash" }],
    ["ASCII key at another physical position", "Alt+Y", { key: "z", code: "KeyY", altKey: true }],
    ["glyph from another physical key", "Alt+K", { key: "¬", code: "KeyL", altKey: true }],
    ["glyph without a code", "Alt+K", { key: "˚", altKey: true }],
    ["autofill event without a key", "Mod+K", { ctrlKey: true }],
    ["empty shortcut", "", { key: "k" }],
    ["blank shortcut", "   ", { key: " " }],
  ])("rejects: %s", (_name, shortcut, e) => {
    expect(match(e, shortcut)).toBe(false);
  });
});

describe("dom helpers", () => {
  it("mk assigns text as text, never as markup, and sets every attribute", () => {
    const el = mk("div", "a b", "<b>x</b>", { role: "note", "data-x": "" });
    expect(el.className).toBe("a b");
    expect(el.children.length).toBe(0);
    expect(el.textContent).toBe("<b>x</b>");
    expect(el.getAttribute("role")).toBe("note");
    expect(el.hasAttribute("data-x")).toBe(true);
  });

  it.each([true, false])("on() disposer removes the listener it added (capture=%s)", (capture) => {
    const el = add("div");
    const fn = vi.fn();
    const off = on(el, "ping", fn, capture);
    el.dispatchEvent(new Event("ping"));
    off();
    off();
    el.dispatchEvent(new Event("ping"));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("ensureShadowStyle is idempotent and keeps the stylesheet first", () => {
    const shadow = makeShadow();
    shadow.appendChild(mk("div"));
    ensureShadowStyle(shadow);
    ensureShadowStyle(shadow);
    expect(shadow.querySelectorAll("style").length).toBe(1);
    expect(shadow.firstElementChild!.tagName).toBe("STYLE");
  });

  it("dismiss returns focus only when the overlay still holds it", () => {
    const shadow = makeShadow();
    const prev = add("button");
    const other = add("button");
    const open = () => {
      const wrap = mk("div");
      const inner = mk("button");
      wrap.appendChild(inner);
      shadow.appendChild(wrap);
      inner.focus();
      return wrap;
    };

    dismiss(shadow, open(), prev);
    expect(document.activeElement).toBe(prev);

    const wrap = open();
    other.focus();
    dismiss(shadow, wrap, prev);
    expect(document.activeElement).toBe(other);
    expect(wrap.isConnected).toBe(false);
  });

  it("dismiss tolerates a missing overlay and a missing previous element", () => {
    const shadow = makeShadow();
    expect(() => dismiss(shadow, null, null)).not.toThrow();
  });

  it("isEditableNode recognizes form fields and contenteditable, not other event-path entries", () => {
    for (const tag of ["input", "textarea", "select"] as const) {
      expect(isEditableNode(mk(tag)), tag).toBe(true);
    }
    expect(isEditableNode(mk("div", "", "", { contenteditable: "true" }))).toBe(true);
    expect(isEditableNode(mk("div", "", "", { contenteditable: "" }))).toBe(true);
    expect(isEditableNode(mk("div", "", "", { contenteditable: "false" }))).toBe(false);
    expect(isEditableNode({ tagName: "SPAN", isContentEditable: true })).toBe(true);
    for (const node of [mk("button"), document, null, undefined, "INPUT", {}]) {
      expect(isEditableNode(node)).toBe(false);
    }
  });

  it("isTextControl separates focusable fields from click-activated inputs", () => {
    expect(isTextControl(mk("textarea"))).toBe(true);
    expect(isTextControl(mk("select"))).toBe(true);
    expect(isTextControl(mk("button"))).toBe(false);
    for (const type of ["text", "email", "number", "search"]) {
      expect(isTextControl(mk("input", "", undefined, { type })), type).toBe(true);
    }
    for (const type of ["button", "submit", "reset", "checkbox", "radio"]) {
      expect(isTextControl(mk("input", "", undefined, { type })), type).toBe(false);
    }
  });
});

describe("ActionRegistry hardening", () => {
  function registry(opts: Partial<Parameters<typeof createActionRegistry>[0]> = {}) {
    const reg = createActionRegistry({ webMcp: false, confirm: async () => true, ...opts });
    cleanups.push(reg.destroy);
    return reg;
  }

  function mcpHost() {
    const tools = new Map<string, ModelContextTool>();
    const calls: string[] = [];
    setHost({
      registerTool: (t: ModelContextTool) => {
        calls.push(`+${t.name}`);
        tools.set(t.name, t);
      },
      unregisterTool: (name: string) => {
        calls.push(`-${name}`);
        tools.delete(name);
      },
    });
    return { tools, calls };
  }

  async function rejectionsDuring(fn: () => void): Promise<unknown[]> {
    const seen: unknown[] = [];
    const record = (e: unknown) => {
      seen.push(e);
    };
    process.on("unhandledRejection", record);
    try {
      fn();
      await tick();
      await tick();
    } finally {
      process.off("unhandledRejection", record);
    }
    return seen;
  }

  it("a stale disposer never removes the action that replaced its own", () => {
    const reg = registry();
    const second = action("x", { title: "second" });
    const disposeFirst = reg.registerAction(action("x"));
    const disposeSecond = reg.registerAction(second);
    disposeFirst();
    expect(reg.getAction("x")).toBe(second);
    disposeSecond();
    expect(reg.getAction("x")).toBeUndefined();
  });

  it("disposing twice or unregistering an unknown id emits nothing further", () => {
    const reg = registry();
    const cb = vi.fn();
    const dispose = reg.registerAction(action("x"));
    reg.onActionsChange(cb);
    dispose();
    dispose();
    reg.unregisterAction("never-existed");
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("a subscriber that registers mid-emit never leaves later subscribers with a stale list", () => {
    const reg = registry();
    const seen: string[][] = [];
    reg.onActionsChange(() => {
      if (!reg.getAction("b")) reg.registerAction(action("b"));
    });
    reg.onActionsChange((list) => seen.push(list.map((a) => a.id)));
    reg.registerAction(action("a"));
    expect(seen.length).toBeGreaterThan(0);
    for (const ids of seen) expect(ids).toEqual(["a", "b"]);
  });

  it("survives a host whose registerTool throws, and never unregisters what was not registered", async () => {
    const unregisterTool = vi.fn();
    setHost({
      registerTool: () => {
        throw new Error("host down");
      },
      unregisterTool,
    });
    const reg = registry({ webMcp: true });
    const dispose = reg.registerAction(action("x"));
    await expect(reg.dispatchAction("x")).resolves.toBe("x");
    dispose();
    expect(unregisterTool).not.toHaveBeenCalled();
  });

  it("contains async host rejections from both registerTool and unregisterTool", async () => {
    // Plain functions: a spy would attach its own handlers to the rejected promises.
    const calls: string[] = [];
    const rejecting = (name: string) => () => {
      calls.push(name);
      return Promise.reject(new Error(name));
    };
    setHost({ registerTool: rejecting("register"), unregisterTool: rejecting("unregister") });
    const reg = registry({ webMcp: true });
    const leaked = await rejectionsDuring(() => reg.registerAction(action("x"))());
    expect(calls).toEqual(["register", "unregister"]);
    expect(leaked).toEqual([]);
  });

  it("contains a synchronous throw from unregisterTool", () => {
    setHost({
      registerTool: () => {},
      unregisterTool: () => {
        throw new Error("nope");
      },
    });
    const reg = registry({ webMcp: true });
    const dispose = reg.registerAction(action("x"));
    expect(dispose).not.toThrow();
    expect(reg.listActions()).toEqual([]);
  });

  it("ignores a host with a non-function registerTool and never touches it when webMcp is off", () => {
    setHost({ registerTool: "yes" });
    expect(() => registry({ webMcp: true }).registerAction(action("x"))).not.toThrow();
    const { calls } = mcpHost();
    registry({ webMcp: false }).registerAction(action("x"))();
    expect(calls).toEqual([]);
  });

  it("unregisters the old tool before registering its replacement and cleans every tool on destroy", () => {
    const { tools, calls } = mcpHost();
    const reg = registry({ webMcp: true });
    reg.registerAction(action("a"));
    reg.registerAction(action("a"));
    reg.registerAction(action("b"));
    expect(calls).toEqual(["+a", "-a", "+a", "+b"]);
    reg.destroy();
    reg.destroy();
    expect(calls.slice(4).sort()).toEqual(["-a", "-b"]);
    expect(tools.size).toBe(0);
  });

  it.each<[string, () => unknown]>([
    ["undefined", () => undefined],
    ["a function", () => () => 1],
    ["a BigInt", () => 10n],
    [
      "a circular object",
      () => {
        const o: Record<string, unknown> = {};
        o.self = o;
        return o;
      },
    ],
  ])("reports success over WebMCP when the result is %s", async (_name, execute) => {
    const { tools } = mcpHost();
    registry({ webMcp: true }).registerAction(action("x", { execute }));
    await expect(tools.get("x")!.execute({})).resolves.toEqual({
      content: [{ type: "text", text: '{"ok":true}' }],
    });
  });

  it("still surfaces a genuine execute() failure to the WebMCP caller", async () => {
    const { tools } = mcpHost();
    registry({ webMcp: true }).registerAction(
      action("x", {
        execute: () => {
          throw new Error("boom");
        },
      }),
    );
    await expect(tools.get("x")!.execute({})).rejects.toThrow("boom");
  });

  it("gives execute() an object and a live signal when the host passes neither", async () => {
    const { tools } = mcpHost();
    const execute = vi.fn((_input: Record<string, unknown>, ctx: { signal: AbortSignal }) => ctx.signal.aborted);
    registry({ webMcp: true }).registerAction(action("x", { execute }));
    await tools.get("x")!.execute(undefined as unknown as Record<string, unknown>);
    expect(execute.mock.calls[0]![0]).toEqual({});
    expect(execute).toHaveReturnedWith(false);
  });

  it("neither prompts nor executes for an already aborted signal", async () => {
    const confirm = vi.fn(async () => true);
    const execute = vi.fn();
    const reg = registry({ confirm });
    reg.registerAction(action("x", { destructive: true, execute }));
    await expect(reg.dispatchAction("x", {}, { signal: abortedSignal() })).resolves.toBeUndefined();
    expect(confirm).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not execute when the signal aborts while approval is pending, even if approved", async () => {
    let approve!: (ok: boolean) => void;
    const execute = vi.fn();
    const reg = registry({ confirm: () => new Promise((r) => (approve = r)) });
    reg.registerAction(action("x", { destructive: true, execute, undo: () => {} }));
    const ac = new AbortController();
    const pending = reg.dispatchAction("x", {}, { signal: ac.signal });
    ac.abort();
    approve(true);
    await expect(pending).resolves.toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(reg.undoCount()).toBe(0);
  });

  it("supplies a default confirmation message and forwards the caller's signal", async () => {
    const confirm = vi.fn(async (_req: unknown) => false);
    const reg = registry({ confirm });
    reg.registerAction(action("x", { title: "Drop table", destructive: true }));
    const { signal } = new AbortController();
    await reg.dispatchAction("x", {}, { signal });
    expect(confirm).toHaveBeenCalledWith({
      title: "Drop table",
      message: 'Confirm "Drop table"?',
      signal,
    });
  });

  it("records no undo entry when execute() fails", async () => {
    const reg = registry();
    reg.registerAction(action("x", { undo: () => {}, execute: () => Promise.reject(new Error("boom")) }));
    await expect(reg.dispatchAction("x")).rejects.toThrow("boom");
    expect(reg.undoCount()).toBe(0);
    await expect(reg.undoLast()).resolves.toBe(false);
  });

  it("destroy() drops actions, subscribers, and undo history", async () => {
    const reg = registry();
    const cb = vi.fn();
    reg.registerAction(action("x", { undo: () => {} }));
    await reg.dispatchAction("x");
    expect(reg.undoCount()).toBe(1);
    reg.onActionsChange(cb);
    reg.destroy();
    expect(reg.listActions()).toEqual([]);
    expect(reg.undoCount()).toBe(0);
    reg.registerAction(action("y"));
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("ConfirmGate hardening", () => {
  function gateIn(onOpen?: () => void) {
    const shadow = makeShadow();
    const gate = createConfirmGate(shadow, onOpen);
    cleanups.push(gate.destroy);
    const text = () => shadow.querySelector('[role="alertdialog"]')?.textContent ?? null;
    return { shadow, gate, text };
  }

  it("focuses the confirm button, then returns focus to the page", async () => {
    const { shadow, gate } = gateIn();
    const opener = add("button");
    opener.focus();
    const p = gate.requestConfirmation({ title: "T", message: "M" });
    expect(shadow.activeElement).toBe(shadow.querySelector("[data-confirm-ok]"));
    press(window, "Escape");
    await expect(p).resolves.toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("does not steal focus back when it already left the dialog", async () => {
    const { gate } = gateIn();
    const opener = add("button");
    const elsewhere = add("input");
    opener.focus();
    const ac = new AbortController();
    const p = gate.requestConfirmation({ title: "T", message: "M", signal: ac.signal });
    elsewhere.focus();
    ac.abort();
    await expect(p).resolves.toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });

  it("renders caller text inertly and honors custom button labels", () => {
    const { shadow, gate, text } = gateIn();
    void gate.requestConfirmation({
      title: "<img src=x>",
      message: "<script>1</script>",
      confirmLabel: "Erase",
      cancelLabel: "Keep",
    });
    expect(shadow.querySelector("img, script")).toBeNull();
    expect(text()).toContain("<img src=x>");
    expect(text()).toContain("<script>1</script>");
    expect(shadow.querySelector("[data-confirm-ok]")!.textContent).toBe("Erase");
    expect(shadow.querySelector("[data-confirm-cancel]")!.textContent).toBe("Keep");
  });

  it("cancels on a backdrop click but not on a click inside the dialog", async () => {
    const { shadow, gate } = gateIn();
    const p = gate.requestConfirmation({ title: "T", message: "M" });
    shadow.querySelector<HTMLElement>('[role="alertdialog"]')!.click();
    expect(gate.isOpen()).toBe(true);
    shadow.querySelector<HTMLElement>(".ov")!.click();
    await expect(p).resolves.toBe(false);
  });

  it("consumes Enter and Escape only, and swallows key repeat without answering", async () => {
    const { gate } = gateIn();
    const p = gate.requestConfirmation({ title: "T", message: "M" });

    const other = key("a");
    const stopOther = vi.spyOn(other, "stopImmediatePropagation");
    window.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    expect(stopOther).not.toHaveBeenCalled();

    for (const k of ["Enter", "Escape"]) {
      const held = key(k, { repeat: true });
      const stop = vi.spyOn(held, "stopImmediatePropagation");
      window.dispatchEvent(held);
      expect(held.defaultPrevented, k).toBe(true);
      expect(stop, k).toHaveBeenCalledTimes(1);
      expect(gate.isOpen(), k).toBe(true);
    }

    press(window, "Enter");
    await expect(p).resolves.toBe(true);
    expect(press(window, "Enter").defaultPrevented).toBe(false);
  });

  it("skips requests whose signal aborted while they were queued", async () => {
    const onOpen = vi.fn();
    const { gate, text } = gateIn(onOpen);
    const ac = new AbortController();
    const p1 = gate.requestConfirmation({ title: "One", message: "" });
    const p2 = gate.requestConfirmation({ title: "Two", message: "", signal: ac.signal });
    const p3 = gate.requestConfirmation({ title: "Three", message: "" });
    ac.abort();
    press(window, "Enter");
    await expect(p1).resolves.toBe(true);
    await expect(p2).resolves.toBe(false);
    expect(text()).toContain("Three");
    press(window, "Enter");
    await expect(p3).resolves.toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("an answered request's late abort cannot cancel the next dialog", async () => {
    const { gate, text } = gateIn();
    const ac = new AbortController();
    const p1 = gate.requestConfirmation({ title: "One", message: "", signal: ac.signal });
    const p2 = gate.requestConfirmation({ title: "Two", message: "" });
    press(window, "Enter");
    await expect(p1).resolves.toBe(true);
    ac.abort();
    expect(text()).toContain("Two");
    press(window, "Enter");
    await expect(p2).resolves.toBe(true);
  });

  it("never opens for a pre-aborted signal", async () => {
    const { gate, text } = gateIn();
    const p = gate.requestConfirmation({ title: "T", message: "M", signal: abortedSignal() });
    expect(text()).toBeNull();
    await expect(p).resolves.toBe(false);
  });

  it("destroy() denies active, queued, and future requests without showing another dialog", async () => {
    const onOpen = vi.fn();
    const { gate, text } = gateIn(onOpen);
    const active = gate.requestConfirmation({ title: "One", message: "" });
    const queued = gate.requestConfirmation({ title: "Two", message: "" });
    gate.destroy();
    const late = gate.requestConfirmation({ title: "Three", message: "" });
    expect(press(window, "Enter").defaultPrevented).toBe(false);
    await expect(Promise.all([active, queued, late])).resolves.toEqual([false, false, false]);
    expect(gate.isOpen()).toBe(false);
    expect(text()).toBeNull();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("CommandBar hardening", () => {
  function setup(actions: AgentAction[], extra: Partial<CommandBarOptions> = {}) {
    const shadow = makeShadow();
    const reg = createActionRegistry({ webMcp: false, confirm: async () => true });
    actions.forEach((a) => reg.registerAction(a));
    const dispatch = vi.fn(async (_id: string, _input?: Record<string, unknown>): Promise<unknown> => undefined);
    const bar = createCommandBar({
      shadowRoot: shadow,
      shortcut: "Mod+K",
      listActions: reg.listActions,
      dispatchAction: dispatch,
      onActionsChange: reg.onActionsChange,
      ...extra,
    });
    cleanups.push(bar.destroy, reg.destroy);
    const input = () => shadow.querySelector<HTMLInputElement>("[data-cmd-input]")!;
    return {
      shadow,
      reg,
      dispatch,
      bar,
      input,
      type: (text: string) => {
        input().value = text;
        input().dispatchEvent(new Event("input", { bubbles: true }));
      },
      ids: () =>
        [...shadow.querySelectorAll<HTMLElement>("[data-cmd-item]")].map((b) => b.dataset.cmdItem),
      selected: () => shadow.querySelector<HTMLElement>("[data-cmd-item].s")?.dataset.cmdItem,
      form: () => shadow.querySelector<HTMLFormElement>("[data-cmd-form]"),
      field: <T extends HTMLElement = HTMLInputElement>(name: string) =>
        shadow.querySelector<T>(`[name="${name}"]`)!,
      submit: () =>
        shadow
          .querySelector("[data-cmd-form]")!
          .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    };
  }

  it("wraps arrow selection at both ends and runs the highlighted action", () => {
    const t = setup([action("a"), action("b"), action("c")]);
    t.bar.open();
    expect(t.selected()).toBe("a");
    press(t.input(), "ArrowUp");
    expect(t.selected()).toBe("c");
    press(t.input(), "ArrowDown");
    expect(t.selected()).toBe("a");
    press(t.input(), "ArrowDown");
    press(t.input(), "Enter");
    expect(t.dispatch).toHaveBeenCalledExactlyOnceWith("b", {});
    expect(t.bar.isOpen()).toBe(false);
  });

  it("filters by title, id, category, and description, ignoring case and padding", () => {
    const t = setup([
      action("one", { title: "Alpha" }),
      action("two", { category: "Billing" }),
      action("three", { description: "Exports data" }),
    ]);
    t.bar.open();
    for (const [query, id] of [
      ["ALPHA", "one"],
      ["  two ", "two"],
      ["billing", "two"],
      ["exports", "three"],
    ] as const) {
      t.type(query);
      expect(t.ids(), query).toEqual([id]);
    }
  });

  it("stays open and dispatches nothing when no action matches", () => {
    const t = setup([action("a")]);
    t.bar.open();
    t.type("zzz");
    expect(t.shadow.textContent).toContain("No matching actions");
    for (const k of ["ArrowDown", "ArrowUp", "Enter"]) press(t.input(), k);
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(t.bar.isOpen()).toBe(true);
  });

  it("starts every opening with a blank query and the first item selected", () => {
    const t = setup([action("a"), action("b")]);
    t.bar.open();
    t.type("b");
    t.bar.close();
    t.bar.open();
    expect(t.input().value).toBe("");
    expect(t.ids()).toEqual(["a", "b"]);
    expect(t.selected()).toBe("a");
  });

  it("does not treat the Enter that commits an IME composition as a command", () => {
    const t = setup([action("a")]);
    t.bar.open();
    press(t.input(), "Enter", { isComposing: true });
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(t.bar.isOpen()).toBe(true);
    press(t.input(), "Enter");
    expect(t.dispatch).toHaveBeenCalledTimes(1);
  });

  const formAction = action("cfg", {
    title: "Configure",
    inputSchema: {
      type: "object",
      required: ["name", "ratio", "flag"],
      properties: {
        name: { type: "string", description: "Display name" },
        ratio: { type: "number" },
        count: { type: "integer" },
        level: { type: "integer", enum: [1, 2, 3], default: 2 },
        mixed: { enum: [1, "two"] },
        flag: { type: "boolean", default: true },
      },
    },
  });

  it("builds schema fields with the right step, required, default, and label", () => {
    const t = setup([formAction]);
    t.bar.open();
    press(t.input(), "Enter");
    expect(t.field("ratio").getAttribute("step")).toBe("any");
    expect(t.field("count").getAttribute("step")).toBe("1");
    expect(t.field("name").required).toBe(true);
    expect(t.field("count").required).toBe(false);
    // `required` on a checkbox would force it to be ticked.
    expect(t.field("flag").required).toBe(false);
    expect(t.field("flag").checked).toBe(true);
    expect(t.field<HTMLSelectElement>("level").value).toBe("2");
    expect(t.form()!.textContent).toContain("name — Display name");
    expect(t.shadow.activeElement).toBe(t.field("name"));
  });

  it("keeps enum member types, accepts decimals, and omits blank numbers", () => {
    const t = setup([formAction]);
    t.bar.open();
    press(t.input(), "Enter");
    t.field("name").value = "N";
    t.field("ratio").value = "1.5";
    t.field("count").value = "";
    t.field<HTMLSelectElement>("level").value = "3";
    t.field<HTMLSelectElement>("mixed").value = "1";
    t.field("flag").checked = false;
    t.submit();
    expect(t.dispatch).toHaveBeenCalledExactlyOnceWith("cfg", {
      name: "N",
      ratio: 1.5,
      level: 3,
      mixed: 1,
      flag: false,
    });
    expect(t.bar.isOpen()).toBe(false);
  });

  it.each<[string, number | undefined, string | number | undefined, string | number]>([
    ["index 0", 0, undefined, 1],
    ["index 1", 1, undefined, "1"],
    ["a numeric default", undefined, 1, 1],
    ["a string default", undefined, "1", "1"],
  ])("keeps enum members 1 and \"1\" distinct when chosen by %s", (_name, index, def, expected) => {
    const t = setup([
      action("pick", {
        inputSchema: { type: "object", properties: { v: { enum: [1, "1"], default: def } } },
      }),
    ]);
    t.bar.open();
    press(t.input(), "Enter");
    if (index !== undefined) t.field<HTMLSelectElement>("v").selectedIndex = index;
    t.submit();
    expect(t.dispatch).toHaveBeenCalledExactlyOnceWith("pick", { v: expected });
  });

  it("neither list keys nor registry changes can wipe or bypass an open argument form", () => {
    const t = setup([formAction, action("other")]);
    t.bar.open();
    press(t.input(), "Enter");
    const form = t.form();
    t.field("name").value = "half-typed";
    for (const k of ["ArrowDown", "ArrowUp", "Enter"]) press(t.input(), k);
    t.reg.registerAction(action("late"));
    expect(t.form()).toBe(form);
    expect(t.field("name").value).toBe("half-typed");
    expect(t.dispatch).not.toHaveBeenCalled();
  });

  it("runs an action with an empty properties object without showing a form", () => {
    const t = setup([action("a", { inputSchema: { type: "object", properties: {} } })]);
    t.bar.open();
    press(t.input(), "Enter");
    expect(t.dispatch).toHaveBeenCalledExactlyOnceWith("a", {});
  });

  it("refreshes the open list and clamps the selection when actions disappear", () => {
    const t = setup([action("a"), action("b")]);
    t.bar.open();
    press(t.input(), "ArrowDown");
    expect(t.selected()).toBe("b");
    t.reg.unregisterAction("b");
    expect(t.ids()).toEqual(["a"]);
    expect(t.selected()).toBe("a");
  });

  it("consumes Escape only while open", () => {
    const t = setup([action("a")]);
    const idle = key("Escape");
    const stopIdle = vi.spyOn(idle, "stopPropagation");
    document.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    expect(stopIdle).not.toHaveBeenCalled();

    t.bar.open();
    const closing = key("Escape");
    const stopClosing = vi.spyOn(closing, "stopPropagation");
    document.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    expect(stopClosing).toHaveBeenCalled();
    expect(t.bar.isOpen()).toBe(false);
  });

  it("isBlocked vetoes both open() and the shortcut; onOpen fires once per real opening", () => {
    let blocked = true;
    const onOpen = vi.fn();
    const t = setup([action("a")], { isBlocked: () => blocked, onOpen });
    t.bar.open();
    const e = press(document, "k", { ctrlKey: true });
    expect(t.bar.isOpen()).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
    blocked = false;
    t.bar.open();
    t.bar.open();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(t.shadow.querySelectorAll('[role="dialog"]').length).toBe(1);
  });

  it("closes on a backdrop click, not a panel click, and restores focus", () => {
    const t = setup([action("a")]);
    const opener = add("button");
    opener.focus();
    t.bar.open();
    expect(t.shadow.activeElement).toBe(t.input());
    t.shadow.querySelector<HTMLElement>('[role="dialog"]')!.click();
    expect(t.bar.isOpen()).toBe(true);
    t.shadow.querySelector<HTMLElement>(".ov")!.click();
    expect(t.bar.isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("destroy() closes the bar and detaches the shortcut", () => {
    const t = setup([action("a")]);
    t.bar.open();
    t.bar.destroy();
    expect(t.shadow.querySelector('[role="dialog"]')).toBeNull();
    press(document, "k", { ctrlKey: true });
    expect(t.bar.isOpen()).toBe(false);
  });
});

describe("KeyHints hardening", () => {
  function setup(extra: Partial<KeyHintsOptions> = {}) {
    const shadow = makeShadow();
    const dispatch = vi.fn(async (_id: string, _el: HTMLElement): Promise<unknown> => undefined);
    const hints = createKeyHints({
      shadowRoot: shadow,
      shortcut: "Alt+/",
      charset: "ab",
      dispatchAction: dispatch,
      ...extra,
    });
    cleanups.push(hints.destroy);
    const badges = () => [...shadow.querySelectorAll<HTMLElement>("[data-hint-code]")];
    return { shadow, dispatch, hints, badges, codes: () => badges().map((b) => b.dataset.hintCode) };
  }

  function buttons(n: number) {
    return Array.from({ length: n }, (_, i) => {
      const onClick = vi.fn();
      const el = place(add("button", {}, `B${i}`), 10 + i * 30);
      el.addEventListener("click", onClick);
      return { el, onClick };
    });
  }

  it.each([
    ["", ["a", "s", "d"]],
    ["z", ["a", "s", "d"]],
    ["zzZZ", ["a", "s", "d"]],
    ["ABab", ["aa", "ab", "ba"]],
    ["xyz", ["x", "y", "z"]],
  ])("charset %j terminates and yields unique prefix-free codes", (charset, expected) => {
    buttons(3);
    const t = setup({ charset });
    t.hints.show();
    expect(t.codes()).toEqual(expected);
  });

  it("builds only as many equal-length codes as there are targets, even for a large charset", () => {
    const charset = Array.from({ length: 200 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join("");
    for (let i = 0; i < 201; i++) place(add("button"));
    const t = setup({ charset });
    // The former generator expanded whole levels: 200 * 200 codes for 201 targets.
    const flatMap = vi.spyOn(Array.prototype, "flatMap");
    let largest: number;
    try {
      t.hints.show();
      largest = Math.max(0, ...flatMap.mock.results.map((r) => (r.value as unknown[]).length));
    } finally {
      flatMap.mockRestore();
    }
    expect(largest).toBeLessThanOrEqual(201);
    const codes = t.codes();
    expect(codes.length).toBe(201);
    expect(new Set(codes).size).toBe(201);
    expect(codes.every((c) => c?.length === 2)).toBe(true);
  });

  it("narrows badges as a multi-key code is typed, then clicks only the exact target", () => {
    const els = buttons(3);
    const t = setup();
    t.hints.show();
    press(document, "B");
    expect(t.badges().map((b) => b.style.display)).toEqual(["none", "none", ""]);
    press(document, "a");
    expect(els.map((b) => b.onClick.mock.calls.length)).toEqual([0, 0, 1]);
    expect(t.hints.isVisible()).toBe(false);
  });

  it("dismisses without activating anything when the typed code matches no badge", () => {
    const els = buttons(3);
    const t = setup();
    t.hints.show();
    press(document, "b");
    press(document, "b");
    expect(t.hints.isVisible()).toBe(false);
    for (const b of els) expect(b.onClick).not.toHaveBeenCalled();
    // The abandoned prefix must not carry over into the next session.
    t.hints.show();
    press(document, "a");
    press(document, "a");
    expect(els[0]!.onClick).toHaveBeenCalledTimes(1);
  });

  it("leaves keys outside the charset and modified keys to the page", () => {
    buttons(1);
    const t = setup();
    t.hints.show();
    for (const e of [
      press(document, "z"),
      press(document, "Tab"),
      press(document, "a", { ctrlKey: true }),
      press(document, "a", { metaKey: true }),
    ]) {
      expect(e.defaultPrevented).toBe(false);
    }
    expect(t.hints.isVisible()).toBe(true);
  });

  it("skips hidden, disabled, zero-size, off-viewport, and visibility:hidden targets", () => {
    const visible = place(add("button"));
    place(add("button", { disabled: "" }));
    place(add("input", { type: "hidden" }));
    place(add("button"), 10, 10, 0, 0);
    place(add("button"), 5000);
    place(add("button"), 10, -500);
    const invisible = place(add("button"));
    const t = setup();
    const original = window.getComputedStyle;
    window.getComputedStyle = ((el: Element) => ({
      visibility: el === invisible ? "hidden" : "visible",
    })) as unknown as typeof window.getComputedStyle;
    try {
      t.hints.show();
    } finally {
      window.getComputedStyle = original;
    }
    expect(t.codes()).toEqual(["a"]);
    const onClick = vi.fn();
    visible.addEventListener("click", onClick);
    press(document, "a");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("clamps badges of partly scrolled-off targets into the viewport", () => {
    place(add("button"), -5, -7, 80, 40);
    const t = setup();
    t.hints.show();
    expect(t.badges()[0]!.style.top).toBe("0px");
    expect(t.badges()[0]!.style.left).toBe("0px");
  });

  it("stays invisible, and consumes nothing, when there is no target", () => {
    const t = setup();
    t.hints.show();
    expect(t.hints.isVisible()).toBe(false);
    expect(press(document, "a").defaultPrevented).toBe(false);
  });

  it("dispatches a trimmed action id together with the hinted element", () => {
    const el = place(add("button", { "data-agent-action": "  row.open " }));
    const t = setup();
    t.hints.show();
    press(document, "a");
    expect(t.dispatch).toHaveBeenCalledExactlyOnceWith("row.open", el);
  });

  it("falls back to a native click when data-agent-action is blank", () => {
    const el = place(add("button", { "data-agent-action": "  " }));
    const onClick = vi.fn();
    el.addEventListener("click", onClick);
    const t = setup();
    t.hints.show();
    press(document, "a");
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("clicks checkboxes instead of merely focusing them", () => {
    const box = place(add("input", { type: "checkbox" }));
    const onClick = vi.fn();
    box.addEventListener("click", onClick);
    const t = setup();
    t.hints.show();
    press(document, "a");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("measures mouse travel afresh for each session", () => {
    buttons(1);
    const t = setup();
    const move = (x: number, y: number) =>
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
    t.hints.show();
    move(0, 0);
    t.hints.hide();
    t.hints.show();
    move(500, 500);
    expect(t.hints.isVisible()).toBe(true);
    move(516, 500);
    expect(t.hints.isVisible()).toBe(true);
    move(517, 500);
    expect(t.hints.isVisible()).toBe(false);
  });

  it("re-showing replaces the layer, isBlocked vetoes it, and destroy() detaches the shortcut", () => {
    buttons(2);
    let blocked = false;
    const t = setup({ isBlocked: () => blocked });
    t.hints.show();
    t.hints.show();
    expect(t.shadow.querySelectorAll(".hl").length).toBe(1);
    press(document, "/", { altKey: true });
    expect(t.hints.isVisible()).toBe(false);
    blocked = true;
    t.hints.show();
    press(document, "/", { altKey: true });
    expect(t.hints.isVisible()).toBe(false);
    blocked = false;
    t.hints.destroy();
    press(document, "/", { altKey: true });
    expect(t.hints.isVisible()).toBe(false);
  });
});

describe("InstantMode hardening", () => {
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  // Runs before the file-level cleanup, so fixtures are torn down explicitly in here.
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
  });

  function setup(mode: "auto" | "on" | "off" = "auto", count = 4) {
    const im = createInstantMode({ mode, burstThreshold: { count, windowMs: 1000, relaxMs: 5000 } });
    cleanups.push(im.destroy);
    const changes: boolean[] = [];
    im.onChange((v) => changes.push(v));
    return { im, changes };
  }

  function fakeMedia(matches: boolean) {
    const subs = new Set<(e: MediaQueryListEvent) => void>();
    window.matchMedia = (() => ({
      matches,
      addEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => subs.add(fn),
      removeEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => subs.delete(fn),
    })) as unknown as typeof window.matchMedia;
    return {
      subs,
      change: (next: boolean) => subs.forEach((fn) => fn({ matches: next } as MediaQueryListEvent)),
    };
  }

  it("follows live prefers-reduced-motion changes and unsubscribes on destroy", () => {
    const media = fakeMedia(false);
    const { im, changes } = setup();
    media.change(true);
    expect(im.isInstantMode()).toBe(true);
    media.change(false);
    expect(im.isInstantMode()).toBe(false);
    expect(changes).toEqual([true, false]);
    im.destroy();
    expect(media.subs.size).toBe(0);
  });

  it("an explicit 'off' beats reduced motion, and 'auto' restores it", () => {
    fakeMedia(true);
    const { im } = setup("off");
    expect(im.isInstantMode()).toBe(false);
    im.setMode("auto");
    expect(im.isInstantMode()).toBe(true);
  });

  it("stays instant under reduced motion after a click burst relaxes", () => {
    fakeMedia(true);
    const { im, changes } = setup("auto", 2);
    click();
    click();
    vi.advanceTimersByTime(6000);
    expect(im.isInstantMode()).toBe(true);
    expect(changes).toEqual([]);
  });

  it("works where matchMedia does not exist", () => {
    (window as unknown as Record<string, unknown>).matchMedia = undefined;
    expect(setup("auto").im.isInstantMode()).toBe(false);
  });

  it("does not trigger on clicks paced outside the window", () => {
    const { im } = setup();
    for (let i = 0; i < 10; i++) {
      click();
      vi.advanceTimersByTime(400);
    }
    expect(im.isInstantMode()).toBe(false);
  });

  it("a continuing burst postpones relaxation instead of flickering", () => {
    const { im, changes } = setup("auto", 2);
    click();
    click();
    vi.advanceTimersByTime(4000);
    click();
    click();
    vi.advanceTimersByTime(4999);
    expect(im.isInstantMode()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(im.isInstantMode()).toBe(false);
    expect(changes).toEqual([true, false]);
  });

  it("switching modes discards the burst, its history, and its pending timer", () => {
    const { im, changes } = setup();
    for (let i = 0; i < 4; i++) click();
    im.setMode("off");
    for (let i = 0; i < 4; i++) click();
    im.setMode("auto");
    for (let i = 0; i < 3; i++) click();
    expect(im.isInstantMode()).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(changes).toEqual([true, false]);
  });

  it("ignores navigation keys typed into fields, including fields inside a page shadow root", () => {
    const { im } = setup();
    const light = add("input");
    const shadowInput = mk("input");
    makeShadow().appendChild(shadowInput);
    for (let i = 0; i < 4; i++) {
      press(light, "Tab");
      press(shadowInput, "Tab");
      press(document.body, "x");
    }
    expect(im.isInstantMode()).toBe(false);
  });

  it("counts modifier chords even inside a field, but not when auto-repeated", () => {
    const { im } = setup();
    const input = add("input");
    for (let i = 0; i < 8; i++) press(input, "z", { ctrlKey: true, repeat: true });
    expect(im.isInstantMode()).toBe(false);
    for (let i = 0; i < 4; i++) press(input, "z", { ctrlKey: true });
    expect(im.isInstantMode()).toBe(true);
  });

  it("destroy() mid-burst clears the page and never notifies again", () => {
    const { im, changes } = setup("auto", 2);
    click();
    click();
    im.destroy();
    expect(document.documentElement.dataset.agentMode).toBeUndefined();
    expect(document.querySelector("style[data-agent-ux-instant]")).toBeNull();
    vi.advanceTimersByTime(10_000);
    click();
    click();
    expect(changes).toEqual([true]);
  });
});

describe("DeclarativeBinder hardening", () => {
  function setup() {
    const shadow = makeShadow();
    const confirmGate = createConfirmGate(shadow);
    const registry = createActionRegistry({ webMcp: false, confirm: confirmGate.requestConfirmation });
    const binder = createDeclarativeBinder({ registry, confirmGate });
    cleanups.push(confirmGate.destroy, registry.destroy, binder.destroy);
    return { shadow, registry, binder };
  }

  const ids = (r: { listActions: () => AgentAction[] }) => r.listActions().map((a) => a.id);

  function spyClicks(el: HTMLElement) {
    const fn = vi.fn();
    el.addEventListener("click", fn);
    return fn;
  }

  it("collapses markup whitespace and falls through blank labels", () => {
    add("button", { "data-agent-action": "text" }, "\n   Save\n     changes  ");
    add("button", { "data-agent-action": "aria", "data-agent-label": "  ", "aria-label": "Close" }, "x");
    add("button", { "data-agent-action": "label", "data-agent-label": "Best", "aria-label": "Close" });
    add("button", { "data-agent-action": "bare" });
    const { registry } = setup();
    const title = (id: string) => registry.getAction(id)?.title;
    expect(title("text")).toBe("Save changes");
    expect(title("aria")).toBe("Close");
    expect(title("label")).toBe("Best");
    expect(title("bare")).toBe("bare");
  });

  it("trims ids and ignores blank ones", () => {
    add("button", { "data-agent-action": "  row.save " });
    add("button", { "data-agent-action": "   " });
    expect(ids(setup().registry)).toEqual(["row.save"]);
  });

  it("rebinds when an id or label attribute changes, and unbinds when the id is removed", async () => {
    const el = add("button", { "data-agent-action": "old", "data-agent-label": "Before" });
    const { registry } = setup();
    el.setAttribute("data-agent-label", "After");
    await vi.waitFor(() => expect(registry.getAction("old")?.title).toBe("After"));
    el.setAttribute("data-agent-action", "new");
    await vi.waitFor(() => expect(ids(registry)).toEqual(["new"]));
    el.removeAttribute("data-agent-action");
    await vi.waitFor(() => expect(ids(registry)).toEqual([]));
  });

  it("binds actions nested inside an added subtree", async () => {
    const { registry } = setup();
    const outer = mk("section");
    outer.appendChild(mk("div")).appendChild(mk("button", "", "Go", { "data-agent-action": "deep" }));
    document.body.appendChild(outer);
    await vi.waitFor(() => expect(ids(registry)).toEqual(["deep"]));
  });

  it("hands a duplicated id to a surviving element when its current owner is removed", async () => {
    const first = add("button", { "data-agent-action": "dup" });
    const last = add("button", { "data-agent-action": "dup" });
    const firstClicks = spyClicks(first);
    const lastClicks = spyClicks(last);
    const { registry } = setup();
    const before = registry.getAction("dup");
    await registry.dispatchAction("dup");
    expect([firstClicks.mock.calls.length, lastClicks.mock.calls.length]).toEqual([0, 1]);

    last.remove();
    await vi.waitFor(() => {
      expect(registry.getAction("dup")).toBeDefined();
      expect(registry.getAction("dup")).not.toBe(before);
    });
    await registry.dispatchAction("dup");
    expect(firstClicks).toHaveBeenCalledTimes(1);
    expect(lastClicks).toHaveBeenCalledTimes(1);
  });

  it("claim() retargets a duplicated id but never takes it from an app-registered action", async () => {
    const first = add("button", { "data-agent-action": "dup" });
    const last = add("button", { "data-agent-action": "dup" });
    const firstClicks = spyClicks(first);
    const lastClicks = spyClicks(last);
    const { registry, binder } = setup();
    binder.claim(first);
    await registry.dispatchAction("dup");
    expect([firstClicks.mock.calls.length, lastClicks.mock.calls.length]).toEqual([1, 0]);

    const owned = action("dup", { execute: () => "app" });
    registry.registerAction(owned);
    binder.claim(first);
    expect(registry.getAction("dup")).toBe(owned);
  });

  it("a metadata change never overwrites an action the app registered over the same id", async () => {
    const button = add("button", { "data-agent-action": "save" }, "Save");
    const other = add("button", { "data-agent-action": "other" }, "Other");
    const { registry } = setup();
    const owned = action("save", { execute: () => "app" });
    registry.registerAction(owned);
    button.setAttribute("aria-label", "Save now");
    // Mutated last, so seeing its new title proves the change above was processed too.
    other.setAttribute("aria-label", "Other now");
    await vi.waitFor(() => expect(registry.getAction("other")?.title).toBe("Other now"));
    expect(registry.getAction("save")).toBe(owned);
    await expect(registry.dispatchAction("save")).resolves.toBe("app");

    button.remove();
    other.remove();
    await vi.waitFor(() => expect(registry.getAction("other")).toBeUndefined());
    expect(registry.getAction("save")).toBe(owned);
  });

  it("releases an action whose element moves into a shadow root the observer cannot see", async () => {
    const button = add("button", { "data-agent-action": "moved" });
    const { registry, shadow } = setup();
    expect(ids(registry)).toEqual(["moved"]);
    shadow.appendChild(button);
    expect(button.isConnected).toBe(true);
    await vi.waitFor(() => expect(ids(registry)).toEqual([]));
  });

  it("focuses text controls and clicks everything else", async () => {
    const field = add("input", { "data-agent-action": "field" });
    const button = add("input", { "data-agent-action": "submit", type: "submit" });
    const fieldClicks = spyClicks(field);
    const buttonClicks = spyClicks(button);
    const { registry } = setup();
    await expect(registry.dispatchAction("field")).resolves.toEqual({ focused: "field" });
    expect(document.activeElement).toBe(field);
    expect(fieldClicks).not.toHaveBeenCalled();
    await expect(registry.dispatchAction("submit")).resolves.toEqual({ triggered: "submit" });
    expect(buttonClicks).toHaveBeenCalledTimes(1);
  });

  it("guards a click on a child of a confirm button and derives a default message", async () => {
    const button = add("button", { "data-agent-confirm": "" });
    const child = button.appendChild(mk("span", "", "  Delete\n row "));
    const clicks = spyClicks(button);
    const { shadow } = setup();
    child.click();
    expect(clicks).not.toHaveBeenCalled();
    expect(shadow.querySelector(".msg")!.textContent).toBe('Confirm "Delete row"?');
    press(window, "Enter");
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("treats an empty data-agent-confirm as destructive for programmatic dispatch", async () => {
    const button = add("button", { "data-agent-action": "wipe", "data-agent-confirm": "" }, "Wipe");
    const clicks = spyClicks(button);
    const { registry } = setup();
    expect(registry.getAction("wipe")).toMatchObject({ destructive: true, confirmMessage: undefined });
    const pending = registry.dispatchAction("wipe");
    press(window, "Escape");
    await expect(pending).resolves.toBeUndefined();
    expect(clicks).not.toHaveBeenCalled();
  });

  it("destroy() releases its actions and stops intercepting clicks and mutations", async () => {
    const button = add("button", { "data-agent-action": "x", "data-agent-confirm": "Sure?" });
    const clicks = spyClicks(button);
    const { registry, binder, shadow } = setup();
    binder.destroy();
    expect(ids(registry)).toEqual([]);
    button.click();
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(shadow.querySelector('[role="alertdialog"]')).toBeNull();
    add("button", { "data-agent-action": "later" });
    await tick();
    await tick();
    expect(ids(registry)).toEqual([]);
  });
});

describe("createAgentUX controller hardening", () => {
  it("returns an awaitable, inert instance when there is no DOM", async () => {
    vi.stubGlobal("document", undefined);
    try {
      // A callable `then` on the no-op proxy would make this await hang.
      const ux = await createAgentUX();
      expect(ux.listActions()).toEqual([]);
      expect(ux.undoCount()).toBe(0);
      expect(ux.isInstantMode()).toBe(false);
      expect(ux.getState()).toEqual({ status: "idle", message: "" });
      expect(() => {
        ux.registerAction(action("x"))();
        ux.onStateChange(() => {})();
        ux.setState("busy");
        ux.openCommandBar();
        ux.destroy();
      }).not.toThrow();
      // The no-DOM gate must deny rather than approve.
      await expect(ux.requestConfirmation({ title: "T", message: "M" })).resolves.toBe(false);
      await expect(ux.undoLast()).resolves.toBe(false);
      await expect(ux.dispatchAction("x")).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fills burst defaults around partial and explicitly undefined settings", () => {
    const ux = start({ burstThreshold: { count: 2, windowMs: undefined, relaxMs: undefined } });
    click();
    expect(ux.isInstantMode()).toBe(false);
    click();
    expect(ux.isInstantMode()).toBe(true);
  });

  it("does not run a shortcut the page already consumed", () => {
    let consume = true;
    cleanups.push(on(document, "keydown", (e: KeyboardEvent) => consume && e.preventDefault(), true));
    const execute = vi.fn();
    start().registerAction(action("x", { shortcut: "x", execute }));
    press(document, "x");
    expect(execute).not.toHaveBeenCalled();
    consume = false;
    expect(press(document, "x").defaultPrevented).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("one Escape closes one layer before reaching an Escape-bound action", () => {
    const execute = vi.fn();
    const ux = start();
    ux.registerAction(action("esc", { shortcut: "Escape", execute }));
    ux.openCommandBar();
    press(document, "Escape");
    expect(uxShadow().querySelector('[role="dialog"]')).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    press(document, "Escape");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("inside a field, runs chorded shortcuts but never bare ones", () => {
    const bare = vi.fn();
    const chord = vi.fn();
    const ux = start();
    ux.registerAction(action("bare", { shortcut: "s", execute: bare }));
    ux.registerAction(action("chord", { shortcut: "Mod+S", execute: chord }));
    const input = add("input");
    press(input, "s");
    press(input, "s", { ctrlKey: true });
    expect(bare).not.toHaveBeenCalled();
    expect(chord).toHaveBeenCalledTimes(1);
  });

  it("Mod+Shift+Z undoes the most recent action", async () => {
    let value = 0;
    const ux = start();
    ux.registerAction(action("inc", { execute: () => ++value, undo: () => void value-- }));
    await ux.dispatchAction("inc");
    press(document, "Z", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(value).toBe(0));
    expect(ux.undoCount()).toBe(0);
  });

  it("a confirmation dialog displaces the command bar and key hints", async () => {
    place(add("button"));
    const ux = start();
    ux.showHints();
    expect(uxShadow().querySelector("[data-hint-code]")).not.toBeNull();
    const first = ux.requestConfirmation({ title: "T", message: "M" });
    expect(uxShadow().querySelector("[data-hint-code]")).toBeNull();
    press(window, "Escape");
    await first;

    ux.openCommandBar();
    const second = ux.requestConfirmation({ title: "T", message: "M" });
    expect(uxShadow().querySelector("[data-cmd-input]")).toBeNull();
    ux.openCommandBar();
    ux.showHints();
    expect(uxShadow().querySelector("[data-cmd-input], [data-hint-code]")).toBeNull();
    press(window, "Escape");
    await expect(second).resolves.toBe(false);
  });

  it("a key hint activates the hinted element when several share one action id", () => {
    const clicks = [vi.fn(), vi.fn()];
    clicks.forEach((fn, i) => {
      place(add("button", { "data-agent-action": "row.open" }), 10 + i * 30).addEventListener("click", fn);
    });
    const ux = start({ keyHints: { charset: "ab" } });
    ux.showHints();
    press(document, "a");
    expect(clicks.map((fn) => fn.mock.calls.length)).toEqual([1, 0]);
    ux.showHints();
    press(document, "b");
    expect(clicks.map((fn) => fn.mock.calls.length)).toEqual([1, 1]);
  });

  it("honors disabled modules and custom shortcuts", () => {
    place(add("button", { "data-agent-action": "ignored" }));
    const off = start({ commandBar: false, keyHints: false, declarative: false });
    off.openCommandBar();
    off.showHints();
    press(document, "k", { ctrlKey: true });
    expect(uxShadow().querySelector("[data-cmd-input], [data-hint-code]")).toBeNull();
    expect(off.listActions().map((a) => a.id)).toEqual(["agent-ux.undo"]);
    off.destroy();

    start({ commandBar: { shortcut: "Mod+P" } });
    press(document, "k", { ctrlKey: true });
    expect(uxShadow().querySelector("[data-cmd-input]")).toBeNull();
    press(document, "p", { ctrlKey: true });
    expect(uxShadow().querySelector("[data-cmd-input]")).not.toBeNull();
  });

  it("late calls after destroy() cannot touch the page or approve anything", async () => {
    const execute = vi.fn();
    const ux = start();
    ux.registerAction(action("x", { shortcut: "x", execute }));
    ux.destroy();
    ux.destroy();
    ux.setState("busy", "late");
    ux.setInstantMode("on");
    const dispose = ux.registerAction(action("late"));
    expect(dispose).not.toThrow();
    press(document, "x");
    expect(execute).not.toHaveBeenCalled();
    expect(ux.listActions()).toEqual([]);
    expect(document.documentElement.dataset.agentState).toBeUndefined();
    expect(document.documentElement.dataset.agentMode).toBeUndefined();
    expect(document.documentElement.hasAttribute("aria-busy")).toBe(false);
    expect(hostCount()).toBe(0);
    await expect(ux.requestConfirmation({ title: "T", message: "M" })).resolves.toBe(false);
  });

  it("destroy() while a guarded click awaits approval never performs the click", async () => {
    const button = add("button", { "data-agent-confirm": "Sure?" });
    const clicks = vi.fn();
    button.addEventListener("click", clicks);
    const ux = start();
    button.click();
    expect(uxShadow().querySelector('[role="alertdialog"]')).not.toBeNull();
    ux.destroy();
    await tick();
    expect(clicks).not.toHaveBeenCalled();
  });

  it("destroying an older instance leaves the newer global handle in place", () => {
    const win = window as unknown as { __agentUX?: AgentUXInstance };
    const older = start();
    const newer = start();
    older.destroy();
    expect(win.__agentUX === newer).toBe(true);
    newer.destroy();
    expect("__agentUX" in window).toBe(false);
  });
});

describe("React bindings hardening", () => {
  beforeEach(() => {
    (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  });

  // Unmount inside act() here; the shared cleanup is synchronous.
  const roots: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (roots.length) await roots.pop()!();
  });

  async function mount(element: ReactElement) {
    const container = add("div");
    const root = createRoot(container);
    let mounted = true;
    const unmount = async () => {
      if (!mounted) return;
      mounted = false;
      await act(async () => root.unmount());
    };
    roots.push(unmount);
    const render = (el: ReactElement) => act(async () => root.render(el));
    await render(element);
    return { container, render, unmount };
  }

  const provider = (children: ReactElement | null, options?: AgentUXOptions) =>
    createElement(AgentUXProvider, { options, children });

  function grabber() {
    const ref = { ux: null as unknown as AgentUXInstance };
    const Grab = () => {
      ref.ux = useAgentUX();
      return null;
    };
    return { ref, element: createElement(Grab) };
  }

  it("useAgentUX explains itself when used outside a provider", async () => {
    let message = "";
    const Probe = () => {
      try {
        useAgentUX();
      } catch (e) {
        message = (e as Error).message;
      }
      return null;
    };
    await mount(createElement(Probe));
    expect(message).toMatch(/inside <AgentUXProvider>/);
  });

  it("a stale disposer never unregisters the action that replaced its own", async () => {
    const { ref, element } = grabber();
    await mount(provider(element));
    const disposeFirst = ref.ux.registerAction(action("x", { execute: () => "first" }));
    const disposeSecond = ref.ux.registerAction(action("x", { execute: () => "second" }));
    disposeFirst();
    await expect(ref.ux.dispatchAction("x")).resolves.toBe("second");
    disposeSecond();
    expect(ref.ux.listActions().map((a) => a.id)).not.toContain("x");
  });

  it("supports calls from child effects, which run before the provider's own effect", async () => {
    const Child = () => {
      const { status, message, setState } = useAgentState();
      useEffect(() => setState("busy", "Loading"), [setState]);
      return createElement("p", null, `${status}|${message}`);
    };
    const { container } = await mount(provider(createElement(Child)));
    expect(hostCount()).toBe(1);
    expect(container.textContent).toBe("busy|Loading");
  });

  it("runs the latest closure without re-registering, and re-registers when deps change", async () => {
    const { ref, element } = grabber();
    const Child = ({ n, title }: { n: number; title: string }) => {
      useAgentAction(action("latest", { title, execute: () => n }), [title]);
      return element;
    };
    const view = (n: number, title: string) => provider(createElement(Child, { n, title }));
    const find = () => ref.ux.listActions().find((a) => a.id === "latest");

    const { render } = await mount(view(1, "A"));
    const registered = find();
    expect(registered).toBeDefined();
    await render(view(2, "A"));
    expect(find()).toBe(registered);
    await expect(ref.ux.dispatchAction("latest")).resolves.toBe(2);
    await render(view(2, "B"));
    expect(find()?.title).toBe("B");
  });

  it("records undo only for actions that declare it, and calls the latest undo closure", async () => {
    const { ref, element } = grabber();
    const undone: number[] = [];
    const Child = ({ n }: { n: number }) => {
      useAgentAction(action("plain"));
      useAgentAction(action("undoable", { undo: () => void undone.push(n) }));
      return element;
    };
    const { render } = await mount(provider(createElement(Child, { n: 1 })));
    await ref.ux.dispatchAction("plain");
    expect(ref.ux.undoCount()).toBe(0);
    await ref.ux.dispatchAction("undoable");
    expect(ref.ux.undoCount()).toBe(1);
    await render(provider(createElement(Child, { n: 2 })));
    await expect(ref.ux.undoLast()).resolves.toBe(true);
    expect(undone).toEqual([2]);
  });

  it("unregisters an action when only its component unmounts", async () => {
    const { ref, element } = grabber();
    const Child = () => {
      useAgentAction(action("child"));
      return null;
    };
    const view = (show: boolean) =>
      provider(createElement("div", null, element, show ? createElement(Child) : null));
    const { render } = await mount(view(true));
    expect(ref.ux.listActions().map((a) => a.id)).toContain("child");
    await render(view(false));
    expect(ref.ux.listActions().map((a) => a.id)).not.toContain("child");
    expect(hostCount()).toBe(1);
  });

  it("useInstantMode re-renders on mode changes", async () => {
    const { ref, element } = grabber();
    const Child = () => createElement("p", null, useInstantMode() ? "instant" : "normal", element);
    const { container } = await mount(provider(createElement(Child)));
    expect(container.textContent).toBe("normal");
    await act(async () => ref.ux.setInstantMode("on"));
    expect(container.textContent).toBe("instant");
    await act(async () => ref.ux.setInstantMode("off"));
    expect(container.textContent).toBe("normal");
  });

  it("calls after a real unmount are dropped or denied and never resurrect the runtime", async () => {
    const { ref, element } = grabber();
    const { unmount } = await mount(provider(element));
    const execute = vi.fn();
    ref.ux.registerAction(action("x", { execute }));
    await unmount();
    expect(hostCount()).toBe(0);

    ref.ux.setState("busy", "late");
    ref.ux.setInstantMode("on");
    ref.ux.openCommandBar();
    ref.ux.showHints();
    await expect(ref.ux.dispatchAction("x")).rejects.toThrow(/unmounted/);
    await expect(ref.ux.requestConfirmation({ title: "T", message: "M" })).resolves.toBe(false);
    await expect(ref.ux.undoLast()).resolves.toBe(false);
    await tick();
    expect(execute).not.toHaveBeenCalled();
    expect(hostCount()).toBe(0);
    expect(document.documentElement.dataset.agentState).toBeUndefined();
    expect("__agentUX" in window).toBe(false);
  });

  it("StrictMode plus calls made from effect cleanup leaves one runtime mounted and none after unmount", async () => {
    const Child = () => {
      const ux = useAgentUX();
      useAgentAction(action("strict"));
      useEffect(() => {
        ux.setState("busy", "working");
        return () => ux.setState("idle");
      }, [ux]);
      return null;
    };
    const { unmount } = await mount(createElement(StrictMode, null, provider(createElement(Child))));
    await tick();
    expect(hostCount()).toBe(1);
    expect(document.querySelectorAll("style[data-agent-ux-instant]").length).toBe(1);
    const live = (window as unknown as { __agentUX: AgentUXInstance }).__agentUX;
    expect(live.listActions().filter((a) => a.id === "strict").length).toBe(1);

    await unmount();
    await tick();
    expect(hostCount()).toBe(0);
    expect(document.querySelectorAll("style[data-agent-ux-instant]").length).toBe(0);
  });
});
