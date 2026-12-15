import type {
  AgentAction,
  ConfirmRequest,
  DispatchOptions,
  ModelContextHost,
} from "./types.js";

const MAX_UNDO = 20;

export interface ActionRegistryOptions {
  webMcp: boolean;
  confirm: (req: ConfirmRequest) => Promise<boolean>;
}

export interface ActionRegistry {
  registerAction: (action: AgentAction) => () => void;
  unregisterAction: (id: string) => void;
  dispatchAction: (
    id: string,
    input?: Record<string, unknown>,
    options?: DispatchOptions,
  ) => Promise<unknown>;
  listActions: () => AgentAction[];
  getAction: (id: string) => AgentAction | undefined;
  onActionsChange: (cb: (actions: AgentAction[]) => void) => () => void;
  undoLast: () => Promise<boolean>;
  undoCount: () => number;
  destroy: () => void;
}

function resolveModelContext(): ModelContextHost | undefined {
  if (typeof document !== "undefined") {
    const docHost = (document as unknown as { modelContext?: ModelContextHost })
      .modelContext;
    if (docHost) return docHost;
  }
  if (typeof navigator !== "undefined") {
    const navHost = (navigator as unknown as { modelContext?: ModelContextHost })
      .modelContext;
    if (navHost) return navHost;
  }
  return undefined;
}

export function createActionRegistry(
  opts: ActionRegistryOptions,
): ActionRegistry {
  const actions = new Map<string, AgentAction>();
  const webMcpIds = new Set<string>();
  const listeners = new Set<(list: AgentAction[]) => void>();
  const undoStack: Array<() => void | Promise<void>> = [];

  const notify = () => {
    const snapshot = Array.from(actions.values());
    for (const cb of listeners) cb(snapshot);
  };

  const unregisterWebMcp = (id: string) => {
    if (!webMcpIds.delete(id)) return;
    const host = resolveModelContext();
    if (typeof host?.unregisterTool === "function") {
      try {
        void host.unregisterTool(id);
      } catch {
        // Ignore host teardown errors
      }
    }
  };

  const registerWebMcp = (action: AgentAction) => {
    if (!opts.webMcp) return;
    const host = resolveModelContext();
    if (typeof host?.registerTool !== "function") return;
    try {
      void host.registerTool({
        name: action.id,
        description: action.description,
        inputSchema: action.inputSchema,
        outputSchema: action.outputSchema,
        execute: async (args, ctx) => {
          const result = await dispatchAction(action.id, args ?? {}, {
            signal: ctx?.signal,
          });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(result === undefined ? { ok: true } : result),
              },
            ],
          };
        },
      });
      webMcpIds.add(action.id);
    } catch {
      // Ignore host registration errors
    }
  };

  const unregisterAction = (id: string) => {
    if (!actions.delete(id)) return;
    unregisterWebMcp(id);
    notify();
  };

  const registerAction = (action: AgentAction): (() => void) => {
    if (actions.has(action.id)) {
      unregisterWebMcp(action.id);
    }
    actions.set(action.id, action);
    registerWebMcp(action);
    notify();
    return () => {
      if (actions.get(action.id) === action) {
        unregisterAction(action.id);
      }
    };
  };

  const dispatchAction = async (
    id: string,
    input: Record<string, unknown> = {},
    options: DispatchOptions = {},
  ): Promise<unknown> => {
    const action = actions.get(id);
    if (!action) {
      throw new Error(`agent-ux: action "${id}" not found`);
    }
    const signal = options.signal ?? new AbortController().signal;
    if (signal.aborted) return undefined;

    if (action.destructive && !options.skipConfirm) {
      const ok = await opts.confirm({
        title: action.title,
        message: action.confirmMessage || `Confirm "${action.title}"?`,
        signal,
      });
      if (!ok || signal.aborted) return undefined;
    }

    const result = await action.execute(input, { signal });
    if (action.undo) {
      undoStack.push(action.undo);
      if (undoStack.length > MAX_UNDO) undoStack.shift();
    }
    return result;
  };

  const listActions = () => Array.from(actions.values());
  const getAction = (id: string) => actions.get(id);

  const onActionsChange = (cb: (list: AgentAction[]) => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };

  const undoLast = async (): Promise<boolean> => {
    const fn = undoStack.pop();
    if (!fn) return false;
    await fn();
    return true;
  };

  const undoCount = () => undoStack.length;

  const destroy = () => {
    for (const id of Array.from(webMcpIds)) {
      unregisterWebMcp(id);
    }
    actions.clear();
    listeners.clear();
    undoStack.length = 0;
  };

  return {
    registerAction,
    unregisterAction,
    dispatchAction,
    listActions,
    getAction,
    onActionsChange,
    undoLast,
    undoCount,
    destroy,
  };
}
