import { afterEach, describe, expect, it, vi } from "vitest";
import { createActionRegistry } from "../../src/actions.js";
import type { ModelContextTool } from "../../src/types.js";

function clearModelContexts() {
  delete (document as unknown as Record<string, unknown>).modelContext;
  delete (navigator as unknown as Record<string, unknown>).modelContext;
}

describe("ActionRegistry & WebMCP bridge", () => {
  afterEach(() => {
    clearModelContexts();
  });

  it("registers, lists, dispatches with AbortSignal, and unregisters actions", async () => {
    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => true,
    });

    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;

    const dispose = registry.registerAction({
      id: "task.create",
      title: "Create Task",
      description: "Creates a new task",
      execute: (input, ctx) => {
        seenSignal = ctx.signal;
        return { created: input.title };
      },
    });

    expect(registry.listActions().map((a) => a.id)).toEqual(["task.create"]);
    const res = await registry.dispatchAction(
      "task.create",
      { title: "Ship v0.1" },
      { signal: controller.signal },
    );
    expect(res).toEqual({ created: "Ship v0.1" });
    expect(seenSignal).toBe(controller.signal);

    dispose();
    expect(registry.listActions()).toEqual([]);
    await expect(registry.dispatchAction("task.create")).rejects.toThrow(
      /not found/i,
    );
  });

  it("bridges into document.modelContext when present and formats MCP text content", async () => {
    const registered = new Map<string, ModelContextTool>();
    const unregisterTool = vi.fn((name: string) => {
      registered.delete(name);
    });
    const registerTool = vi.fn((tool: ModelContextTool) => {
      registered.set(tool.name, tool);
    });
    (document as unknown as Record<string, unknown>).modelContext = {
      registerTool,
      unregisterTool,
    };

    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => true,
    });

    registry.registerAction({
      id: "search.items",
      title: "Search Items",
      description: "Filter items by query",
      inputSchema: {
        type: "object",
        properties: { q: { type: "string" } },
      },
      execute: ({ q }) => ({ matches: [q] }),
    });

    expect(registerTool).toHaveBeenCalledTimes(1);
    const tool = registered.get("search.items");
    expect(tool?.description).toBe("Filter items by query");
    const mcpResult = await tool!.execute({ q: "skydive" });
    expect(mcpResult).toEqual({
      content: [{ type: "text", text: JSON.stringify({ matches: ["skydive"] }) }],
    });

    registry.unregisterAction("search.items");
    expect(unregisterTool).toHaveBeenCalledWith("search.items");
    expect(registered.size).toBe(0);
  });

  it("falls back to navigator.modelContext when document.modelContext is absent", async () => {
    const registerTool = vi.fn();
    const unregisterTool = vi.fn();
    (navigator as unknown as Record<string, unknown>).modelContext = {
      registerTool,
      unregisterTool,
    };

    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => true,
    });

    registry.registerAction({
      id: "nav.go",
      title: "Navigate",
      description: "Go to route",
      execute: () => ({ ok: true }),
    });

    expect(registerTool).toHaveBeenCalledTimes(1);
    registry.destroy();
    expect(unregisterTool).toHaveBeenCalledWith("nav.go");
  });

  it("never mutates or polyfills document.modelContext or navigator.modelContext when absent", () => {
    clearModelContexts();
    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => true,
    });

    registry.registerAction({
      id: "noop.test",
      title: "Noop",
      description: "Does nothing",
      execute: () => undefined,
    });

    expect("modelContext" in document).toBe(false);
    expect("modelContext" in navigator).toBe(false);
    registry.destroy();
  });

  it("gates destructive actions through confirm() unless skipConfirm is true", async () => {
    const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const execute = vi.fn(() => "deleted");

    const registry = createActionRegistry({ webMcp: false, confirm });
    registry.registerAction({
      id: "item.delete",
      title: "Delete Item",
      description: "Deletes an item permanently",
      destructive: true,
      confirmMessage: "Permanently delete?",
      execute,
    });

    const cancelled = await registry.dispatchAction("item.delete");
    expect(cancelled).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Delete Item",
        message: "Permanently delete?",
      }),
    );

    const confirmed = await registry.dispatchAction("item.delete");
    expect(confirmed).toBe("deleted");
    expect(execute).toHaveBeenCalledTimes(1);

    const bypassed = await registry.dispatchAction("item.delete", {}, { skipConfirm: true });
    expect(bypassed).toBe("deleted");
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("Finding #4: WebMCP tool returns { ok: false, cancelled: true } when destructive confirmation is denied or aborted", async () => {
    const registered = new Map<string, ModelContextTool>();
    (document as unknown as Record<string, unknown>).modelContext = {
      registerTool: (t: ModelContextTool) => registered.set(t.name, t),
      unregisterTool: (name: string) => registered.delete(name),
    };

    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => false,
    });
    registry.registerAction({
      id: "db.drop",
      title: "Drop DB",
      description: "Drops database",
      destructive: true,
      execute: () => ({ dropped: true }),
    });

    const tool = registered.get("db.drop")!;
    const denied = await tool.execute({});
    expect(JSON.parse(denied.content[0]!.text)).toEqual({ ok: false, cancelled: true });

    const ac = new AbortController();
    ac.abort();
    const aborted = await tool.execute({}, { signal: ac.signal });
    expect(JSON.parse(aborted.content[0]!.text)).toEqual({ ok: false, cancelled: true });
    registry.destroy();
  });

  it("records undo callbacks up to max 20 entries and runs LIFO on undoLast()", async () => {
    const undone: number[] = [];
    const registry = createActionRegistry({
      webMcp: false,
      confirm: async () => true,
    });

    for (let i = 1; i <= 25; i++) {
      registry.registerAction({
        id: `op.${i}`,
        title: `Op ${i}`,
        description: `Op ${i}`,
        undo: () => {
          undone.push(i);
        },
        execute: () => i,
      });
      await registry.dispatchAction(`op.${i}`);
    }

    expect(registry.undoCount()).toBe(20);
    expect(await registry.undoLast()).toBe(true);
    expect(undone).toEqual([25]);

    for (let i = 0; i < 19; i++) {
      expect(await registry.undoLast()).toBe(true);
    }
    expect(undone[undone.length - 1]).toBe(6);
    expect(await registry.undoLast()).toBe(false);
  });

  it("notifies onActionsChange listeners and unregisters WebMCP tools on replace/destroy", () => {
    const unregisterTool = vi.fn();
    const registerTool = vi.fn();
    (document as unknown as Record<string, unknown>).modelContext = {
      registerTool,
      unregisterTool,
    };

    const registry = createActionRegistry({
      webMcp: true,
      confirm: async () => true,
    });

    const snapshots: string[][] = [];
    const unsub = registry.onActionsChange((list) => {
      snapshots.push(list.map((a) => a.id));
    });

    registry.registerAction({
      id: "a",
      title: "A1",
      description: "First",
      execute: () => 1,
    });
    registry.registerAction({
      id: "a",
      title: "A2",
      description: "Replacement",
      execute: () => 2,
    });

    expect(unregisterTool).toHaveBeenCalledWith("a");
    expect(registerTool).toHaveBeenCalledTimes(2);
    expect(snapshots).toEqual([["a"], ["a"]]);

    unsub();
    registry.destroy();
    expect(registry.listActions()).toEqual([]);
  });
});
