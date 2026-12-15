import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActionRegistry } from "../../src/actions.js";
import { createCommandBar } from "../../src/command-bar.js";
import { createConfirmGate } from "../../src/confirm-gate.js";
import { createKeyHints } from "../../src/key-hints.js";

function makeShadow(): ShadowRoot {
  const host = document.createElement("div");
  document.body.appendChild(host);
  return host.attachShadow({ mode: "open" });
}

describe("ConfirmGate", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders alertdialog in Shadow DOM; confirms on Enter or button; cancels on Escape", async () => {
    const shadow = makeShadow();
    const gate = createConfirmGate(shadow);

    const p1 = gate.requestConfirmation({
      title: "Delete Project",
      message: "This cannot be undone.",
    });
    expect(gate.isOpen()).toBe(true);
    const dlg = shadow.querySelector('[role="alertdialog"]');
    expect(dlg).not.toBeNull();
    expect(dlg?.textContent).toContain("Delete Project");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await p1).toBe(true);
    expect(gate.isOpen()).toBe(false);

    const p2 = gate.requestConfirmation({
      title: "Drop Table",
      message: "Sure?",
    });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p2).toBe(false);

    const p3 = gate.requestConfirmation({
      title: "Purge",
      message: "Sure?",
    });
    const confirmBtn = shadow.querySelector<HTMLButtonElement>("[data-confirm-ok]");
    confirmBtn?.click();
    expect(await p3).toBe(true);

    gate.destroy();
  });

  it("resolves false and closes immediately when AbortSignal aborts", async () => {
    const shadow = makeShadow();
    const gate = createConfirmGate(shadow);
    const ac = new AbortController();

    const p = gate.requestConfirmation({
      title: "Abortable",
      message: "Wait",
      signal: ac.signal,
    });
    expect(gate.isOpen()).toBe(true);
    ac.abort();
    expect(await p).toBe(false);
    expect(gate.isOpen()).toBe(false);

    gate.destroy();
  });

  it("Review Focus #2: serializes back-to-back confirmation requests without orphaning dialogs or auto-approving", async () => {
    const shadow = makeShadow();
    const gate = createConfirmGate(shadow);

    const p1 = gate.requestConfirmation({ title: "First", message: "M1" });
    const p2 = gate.requestConfirmation({ title: "Second", message: "M2" });

    expect(shadow.querySelectorAll('[role="alertdialog"]').length).toBe(1);
    expect(shadow.querySelector('[role="alertdialog"]')?.textContent).toContain("First");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p1).toBe(false);

    // Wait a microtask for queued second dialog to mount
    await Promise.resolve();
    expect(shadow.querySelectorAll('[role="alertdialog"]').length).toBe(1);
    expect(shadow.querySelector('[role="alertdialog"]')?.textContent).toContain("Second");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await p2).toBe(true);
    expect(gate.isOpen()).toBe(false);

    gate.destroy();
  });

  it("Finding #3: Enter on focused Cancel button cancels, and repeated Enter does not confirm queued dialogs", async () => {
    const shadow = makeShadow();
    const gate = createConfirmGate(shadow);

    const p1 = gate.requestConfirmation({ title: "Delete A", message: "A" });
    const p2 = gate.requestConfirmation({ title: "Delete B", message: "B" });

    const cancelBtn = shadow.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!;
    cancelBtn.focus();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await p1).toBe(false);

    await Promise.resolve();
    // Held-down Enter (repeat: true) must NOT auto-confirm p2
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }));
    expect(gate.isOpen()).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p2).toBe(false);
    gate.destroy();
  });
});

describe("CommandBar", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("toggles on Cmd+K / Ctrl+K, filters live, and executes selected action via keyboard or click", async () => {
    const shadow = makeShadow();
    const executed: string[] = [];
    const registry = createActionRegistry({ webMcp: false, confirm: async () => true });
    registry.registerAction({
      id: "alpha.run",
      title: "Alpha Run",
      description: "Run alpha",
      execute: () => {
        executed.push("alpha");
      },
    });
    registry.registerAction({
      id: "beta.export",
      title: "Beta Export",
      description: "Export beta",
      execute: () => {
        executed.push("beta");
      },
    });

    const bar = createCommandBar({
      shadowRoot: shadow,
      shortcut: "Mod+K",
      listActions: registry.listActions,
      dispatchAction: registry.dispatchAction,
      onActionsChange: registry.onActionsChange,
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
    );
    expect(bar.isOpen()).toBe(true);

    const input = shadow.querySelector<HTMLInputElement>("[data-cmd-input]")!;
    input.value = "beta";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    await Promise.resolve();
    expect(executed).toEqual(["beta"]);
    expect(bar.isOpen()).toBe(false);

    // Re-open and click item with mouse (human supplemental)
    bar.open();
    const firstItem = shadow.querySelector<HTMLButtonElement>("[data-cmd-item]");
    firstItem?.click();
    await Promise.resolve();
    expect(executed).toEqual(["beta", "alpha"]);

    bar.destroy();
    registry.destroy();
  });

  it("renders inline inputs for actions with inputSchema.properties and coerces typed values", async () => {
    const shadow = makeShadow();
    let captured: Record<string, unknown> | undefined;
    const registry = createActionRegistry({ webMcp: false, confirm: async () => true });
    registry.registerAction({
      id: "task.add",
      title: "Add Task",
      description: "Create task",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Title" },
          priority: { type: "number", default: 2 },
          urgent: { type: "boolean", default: false },
          lane: { type: "string", enum: ["todo", "doing"] },
        },
      },
      execute: (args) => {
        captured = args;
      },
    });

    const bar = createCommandBar({
      shadowRoot: shadow,
      shortcut: "Mod+K",
      listActions: registry.listActions,
      dispatchAction: registry.dispatchAction,
      onActionsChange: registry.onActionsChange,
    });

    bar.open();
    const input = shadow.querySelector<HTMLInputElement>("[data-cmd-input]")!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    // Should now show inline schema form
    const form = shadow.querySelector<HTMLFormElement>("[data-cmd-form]")!;
    expect(form).not.toBeNull();
    form.querySelector<HTMLInputElement>('[name="title"]')!.value = "Fix cursor";
    form.querySelector<HTMLInputElement>('[name="priority"]')!.value = "5";
    form.querySelector<HTMLInputElement>('[name="urgent"]')!.checked = true;
    form.querySelector<HTMLSelectElement>('[name="lane"]')!.value = "doing";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await Promise.resolve();
    expect(captured).toEqual({
      title: "Fix cursor",
      priority: 5,
      urgent: true,
      lane: "doing",
    });
    expect(bar.isOpen()).toBe(false);

    bar.destroy();
    registry.destroy();
  });
});

describe("KeyHints", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("toggles on Alt+/, generates home-row codes, routes [data-agent-action] through dispatchAction, and clicks/focuses other targets", async () => {
    const shadow = makeShadow();
    const dispatched: string[] = [];
    let clickedPlain = false;

    const btnAction = document.createElement("button");
    btnAction.textContent = "Delete";
    btnAction.dataset.agentAction = "task.delete";
    const btnPlain = document.createElement("button");
    btnPlain.textContent = "Save";
    btnPlain.addEventListener("click", () => {
      clickedPlain = true;
    });
    const textInput = document.createElement("input");

    // Give elements non-zero bounding rects in happy-dom
    for (const [idx, el] of [btnAction, btnPlain, textInput].entries()) {
      el.getBoundingClientRect = () =>
        ({
          top: 20 + idx * 40,
          left: 20,
          width: 100,
          height: 30,
          right: 120,
          bottom: 50 + idx * 40,
          x: 20,
          y: 20 + idx * 40,
          toJSON: () => {},
        }) as DOMRect;
      document.body.appendChild(el);
    }

    const hints = createKeyHints({
      shadowRoot: shadow,
      shortcut: "Alt+/",
      charset: "asdfghjkl",
      dispatchAction: async (id) => {
        dispatched.push(id);
      },
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "/", altKey: true, bubbles: true }),
    );
    expect(hints.isVisible()).toBe(true);
    const badges = shadow.querySelectorAll("[data-hint-code]");
    expect(badges.length).toBe(3);

    // First badge 'a' -> btnAction (routes through dispatchAction!)
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    await Promise.resolve();
    expect(dispatched).toEqual(["task.delete"]);
    expect(hints.isVisible()).toBe(false);

    // Second badge 's' -> btnPlain (native click)
    hints.show();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
    expect(clickedPlain).toBe(true);

    // Third badge 'd' -> textInput (focus)
    const focusSpy = vi.spyOn(textInput, "focus");
    hints.show();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true }));
    expect(focusSpy).toHaveBeenCalled();

    hints.destroy();
  });

  it("Review Focus #3: dismisses on Escape or mouse movement > 16px without blocking human takeover", () => {
    const shadow = makeShadow();
    const btn = document.createElement("button");
    btn.textContent = "Go";
    btn.getBoundingClientRect = () =>
      ({
        top: 10,
        left: 10,
        width: 80,
        height: 24,
        right: 90,
        bottom: 34,
        x: 10,
        y: 10,
        toJSON: () => {},
      }) as DOMRect;
    document.body.appendChild(btn);

    const hints = createKeyHints({
      shadowRoot: shadow,
      shortcut: "Alt+/",
      charset: "asdf",
      dispatchAction: async () => {},
    });

    hints.show();
    expect(hints.isVisible()).toBe(true);

    // Small mouse jitter <= 16px stays open
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 100, clientY: 100 }));
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 108, clientY: 105 }));
    expect(hints.isVisible()).toBe(true);

    // Deliberate human mouse move > 16px dismisses hints
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 130, clientY: 100 }));
    expect(hints.isVisible()).toBe(false);

    hints.show();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(hints.isVisible()).toBe(false);

    hints.destroy();
  });

  it("Finding #6 & #8: handles > charset.length^2 targets without crashing, skips off-viewport targets, and ignores autofill keydown with undefined key", () => {
    const shadow = makeShadow();
    for (let i = 0; i < 18; i++) {
      const b = document.createElement("button");
      b.textContent = `B${i}`;
      b.getBoundingClientRect = () =>
        ({ top: 10 + i * 20, left: 10, width: 60, height: 18, right: 70, bottom: 28 + i * 20, x: 10, y: 10 + i * 20, toJSON: () => {} }) as DOMRect;
      document.body.appendChild(b);
    }
    const offscreen = document.createElement("button");
    offscreen.textContent = "Off";
    offscreen.getBoundingClientRect = () =>
      ({ top: -200, left: 10, width: 60, height: 18, right: 70, bottom: -182, x: 10, y: -200, toJSON: () => {} }) as DOMRect;
    document.body.appendChild(offscreen);

    const hints = createKeyHints({
      shadowRoot: shadow,
      shortcut: "Alt+/",
      charset: "asdf",
      dispatchAction: async () => {},
    });

    expect(() => hints.show()).not.toThrow();
    expect(shadow.querySelectorAll("[data-hint-code]").length).toBe(18);

    // Synthetic autofill event with undefined key must not throw
    const autofillEvt = new Event("keydown", { bubbles: true });
    expect(() => document.dispatchEvent(autofillEvt)).not.toThrow();

    hints.destroy();
  });
});
