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
});
