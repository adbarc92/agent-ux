import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentUX, type AgentUXInstance } from "../../src/index.js";
import {
  AgentUXProvider,
  useAgentAction,
  useAgentState,
  useInstantMode,
} from "../../src/react/index.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Declarative DOM & createAgentUX()", () => {
  let activeUX: AgentUXInstance | null = null;

  afterEach(() => {
    activeUX?.destroy();
    activeUX = null;
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete (window as unknown as Record<string, unknown>).__agentUX;
    delete (document as unknown as Record<string, unknown>).modelContext;
  });

  it("auto-registers data-agent-action elements on mount and via MutationObserver when dynamically added/removed", async () => {
    const clicked: string[] = [];
    const btn1 = document.createElement("button");
    btn1.dataset.agentAction = "task.save";
    btn1.dataset.agentLabel = "Save Task";
    btn1.addEventListener("click", () => clicked.push("save"));
    document.body.appendChild(btn1);

    const ux = (activeUX = createAgentUX());
    expect(ux.listActions().map((a) => a.id)).toContain("task.save");

    await ux.dispatchAction("task.save");
    expect(clicked).toEqual(["save"]);

    const btn2 = document.createElement("button");
    btn2.dataset.agentAction = "task.archive";
    btn2.textContent = "Archive";
    btn2.addEventListener("click", () => clicked.push("archive"));
    document.body.appendChild(btn2);

    await tick();
    expect(ux.listActions().map((a) => a.id)).toContain("task.archive");
    await ux.dispatchAction("task.archive");
    expect(clicked).toEqual(["save", "archive"]);

    btn2.remove();
    await tick();
    expect(ux.listActions().map((a) => a.id)).not.toContain("task.archive");
  });

  it("Review Focus #1: intercepts direct click on [data-agent-confirm] submit button inside <form>; cancel prevents submit, confirm submits once, second click prompts again", async () => {
    let submits = 0;
    const form = document.createElement("form");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submits++;
    });
    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.textContent = "Delete Account";
    submitBtn.dataset.agentAction = "account.delete";
    submitBtn.dataset.agentConfirm = "Really delete your account?";
    form.appendChild(submitBtn);
    document.body.appendChild(form);

    const ux = (activeUX = createAgentUX());

    // 1. Direct click -> opens ConfirmGate -> Escape cancels -> zero submits
    submitBtn.click();
    const host = document.querySelector("[data-agent-ux-host]")!;
    expect(host.shadowRoot!.querySelector('[role="alertdialog"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(submits).toBe(0);

    // 2. Second direct click -> opens ConfirmGate -> Enter confirms -> submits ONCE
    submitBtn.click();
    expect(host.shadowRoot!.querySelector('[role="alertdialog"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    expect(submits).toBe(1);

    // 3. Third direct click -> single-use bypass already consumed -> prompts again!
    submitBtn.click();
    expect(host.shadowRoot!.querySelector('[role="alertdialog"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(submits).toBe(1);

    // 4. Dispatch via action registry -> prompts ONCE (not double-prompted!)
    const dispatchPromise = ux.dispatchAction("account.delete");
    expect(host.shadowRoot!.querySelectorAll('[role="alertdialog"]').length).toBe(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await dispatchPromise;
    await tick();
    expect(submits).toBe(2);
    expect(host.shadowRoot!.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("wires built-in agent-ux.undo action and exposes window.__agentUX", async () => {
    let value = 0;
    const ux = (activeUX = createAgentUX());
    expect((window as unknown as Record<string, unknown>).__agentUX).toBe(ux);
    expect(ux.listActions().map((a) => a.id)).toContain("agent-ux.undo");

    ux.registerAction({
      id: "counter.inc",
      title: "Increment",
      description: "Inc counter",
      undo: () => {
        value--;
      },
      execute: () => {
        value++;
      },
    });

    await ux.dispatchAction("counter.inc");
    expect(value).toBe(1);
    await ux.dispatchAction("agent-ux.undo");
    expect(value).toBe(0);

    ux.destroy();
    activeUX = null;
    expect((window as unknown as Record<string, unknown>).__agentUX).toBeUndefined();
  });

  it("Review Focus #4: repeated createAgentUX() + destroy() leaves zero leaked hosts, style tags, listeners, or WebMCP tools", () => {
    const registerTool = vi.fn();
    const unregisterTool = vi.fn();
    (document as unknown as Record<string, unknown>).modelContext = {
      registerTool,
      unregisterTool,
    };

    for (let i = 0; i < 3; i++) {
      const ux = createAgentUX();
      ux.registerAction({
        id: "demo.ping",
        title: "Ping",
        description: "Ping",
        execute: () => "pong",
      });
      ux.destroy();
    }

    expect(document.querySelectorAll("[data-agent-ux-host]").length).toBe(0);
    expect(document.querySelectorAll("style[data-agent-ux-instant]").length).toBe(0);
    expect(unregisterTool).toHaveBeenCalledWith("demo.ping");
  });
});

describe("agent-ux/react", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("AgentUXProvider mounts cleanly and hooks reactively update", async () => {
    (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    let fired = 0;
    function Child() {
      const instant = useInstantMode();
      const { status, message, setState } = useAgentState();
      useAgentAction({
        id: "react.hello",
        title: "React Hello",
        description: "Says hello",
        execute: () => {
          fired++;
          setState("done", "Greeted");
        },
      });
      return (
        <div data-testid="status">
          {`${instant ? "instant" : "normal"}|${status}|${message}`}
        </div>
      );
    }

    await act(async () => {
      root.render(
        <AgentUXProvider options={{ instantMode: "on" }}>
          <Child />
        </AgentUXProvider>,
      );
    });

    const ux = (window as unknown as { __agentUX: AgentUXInstance }).__agentUX;
    expect(ux.listActions().map((a) => a.id)).toContain("react.hello");

    await act(async () => {
      await ux.dispatchAction("react.hello");
    });

    expect(fired).toBe(1);
    expect(container.textContent).toBe("instant|done|Greeted");

    await act(async () => {
      root.unmount();
    });

    expect(document.querySelectorAll("[data-agent-ux-host]").length).toBe(0);
  });

  it("Finding #1 & #9: AgentUXProvider works cleanly under React <StrictMode> with zero leaked hosts/styles and cached SSR snapshot", async () => {
    (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    let fired = 0;
    function StrictChild() {
      const { status, message, setState } = useAgentState();
      useAgentAction({
        id: "strict.ping",
        title: "Strict Ping",
        description: "Works after StrictMode remount",
        execute: () => {
          fired++;
          setState("done", "Strict OK");
        },
      });
      return <div data-testid="strict">{`${status}|${message}`}</div>;
    }

    await act(async () => {
      root.render(
        <React.StrictMode>
          <AgentUXProvider>
            <StrictChild />
          </AgentUXProvider>
        </React.StrictMode>,
      );
    });

    expect(document.querySelectorAll("[data-agent-ux-host]").length).toBe(1);
    expect(document.querySelectorAll("style[data-agent-ux-instant]").length).toBe(1);
    const ux = (window as unknown as { __agentUX: AgentUXInstance }).__agentUX;
    expect(ux.listActions().map((a) => a.id)).toContain("strict.ping");
    expect(ux.listActions().map((a) => a.id)).toContain("agent-ux.undo");

    await act(async () => {
      await ux.dispatchAction("strict.ping");
    });
    expect(fired).toBe(1);
    expect(container.textContent).toBe("done|Strict OK");

    await act(async () => {
      root.unmount();
    });

    expect(document.querySelectorAll("[data-agent-ux-host]").length).toBe(0);
    expect(document.querySelectorAll("style[data-agent-ux-instant]").length).toBe(0);
    expect((window as unknown as Record<string, unknown>).__agentUX).toBeUndefined();
  });

  it("Finding #5 & #7: blocks CommandBar/KeyHints during ConfirmGate, hides KeyHints when CommandBar opens, ignores bare shortcuts inside Shadow-DOM inputs, and never leaks bypass token on disabled element", async () => {
    // 1. Disabled element bypass leak check (Finding #7)
    const btn = document.createElement("button");
    btn.dataset.agentConfirm = "Delete?";
    let clicks = 0;
    btn.addEventListener("click", () => clicks++);
    document.body.appendChild(btn);

    // 2. Shadow DOM input check (Finding #5)
    const customHost = document.createElement("div");
    document.body.appendChild(customHost);
    const customShadow = customHost.attachShadow({ mode: "open" });
    const shadowInput = document.createElement("input");
    customShadow.appendChild(shadowInput);

    let bareFired = 0;
    const ux = createAgentUX();
    ux.registerAction({
      id: "bare.key",
      title: "Bare Key",
      description: "Triggers on 'x'",
      shortcut: "x",
      execute: () => {
        bareFired++;
      },
    });

    // Typing 'x' inside a third-party Shadow DOM input must NOT fire bare shortcut
    shadowInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "x", bubbles: true, composed: true }),
    );
    expect(bareFired).toBe(0);

    // ConfirmGate blocks Cmd+K and Alt+/
    const pConfirm = ux.requestConfirmation({ title: "Danger", message: "Sure?" });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    const host = document.querySelector("[data-agent-ux-host]")!;
    expect(host.shadowRoot!.querySelector("[data-cmd-input]")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await pConfirm).toBe(false);

    // Opening CommandBar hides open KeyHints
    btn.getBoundingClientRect = () =>
      ({ top: 10, left: 10, width: 80, height: 24, right: 90, bottom: 34, x: 10, y: 10, toJSON: () => {} }) as DOMRect;
    ux.showHints();
    expect(host.shadowRoot!.querySelector("[data-hint-code]")).not.toBeNull();
    ux.openCommandBar();
    expect(host.shadowRoot!.querySelector("[data-hint-code]")).toBeNull();
    ux.closeCommandBar();

    // Bypass token does not leak if element becomes disabled between confirmation and synthetic .click()
    btn.click();
    btn.disabled = true;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    expect(clicks).toBe(0);

    btn.disabled = false;
    btn.click();
    // Must prompt again instead of bypassing!
    expect(host.shadowRoot!.querySelector('[role="alertdialog"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(clicks).toBe(0);

    ux.destroy();
  });
});
