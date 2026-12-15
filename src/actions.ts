import type {
  AgentAction,
  ConfirmRequest,
  DispatchOptions,
  ModelContextHost,
} from "./types.js";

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

const getHost = (): ModelContextHost | undefined =>
  (typeof document !== "undefined" && (document as unknown as { modelContext?: ModelContextHost }).modelContext) ||
  (typeof navigator !== "undefined" && (navigator as unknown as { modelContext?: ModelContextHost }).modelContext) ||
  undefined;

export function createActionRegistry(opts: ActionRegistryOptions): ActionRegistry {
  const map = new Map<string, AgentAction>();
  const mcp = new Set<string>();
  const subs = new Set<(list: AgentAction[]) => void>();
  const undos: Array<() => void | Promise<void>> = [];

  const list = () => [...map.values()];
  const emit = () => {
    const snap = list();
    subs.forEach((cb) => cb(snap));
  };

  const unMcp = (id: string) => {
    if (!mcp.delete(id)) return;
    try {
      void getHost()?.unregisterTool?.(id);
    } catch {}
  };

  const dispatchCore = async (
    id: string,
    input: Record<string, unknown> = {},
    options: DispatchOptions = {},
  ): Promise<{ cancelled: boolean; value: unknown }> => {
    const a = map.get(id);
    if (!a) throw new Error(`Action "${id}" not found`);
    const signal = options.signal ?? new AbortController().signal;
    if (signal.aborted) return { cancelled: true, value: undefined };
    if (
      a.destructive &&
      !options.skipConfirm &&
      (!(await opts.confirm({ title: a.title, message: a.confirmMessage || `Confirm "${a.title}"?`, signal })) ||
        signal.aborted)
    ) {
      return { cancelled: true, value: undefined };
    }
    const value = await a.execute(input, { signal });
    if (a.undo) {
      undos.push(a.undo);
      if (undos.length > 20) undos.shift();
    }
    return { cancelled: false, value };
  };

  const dispatchAction = async (
    id: string,
    input: Record<string, unknown> = {},
    options: DispatchOptions = {},
  ): Promise<unknown> => (await dispatchCore(id, input, options)).value;

  const unregisterAction = (id: string) => {
    if (map.delete(id)) {
      unMcp(id);
      emit();
    }
  };

  return {
    registerAction: (a) => {
      if (map.has(a.id)) unMcp(a.id);
      map.set(a.id, a);
      const host = opts.webMcp ? getHost() : undefined;
      if (typeof host?.registerTool === "function") {
        try {
          void host.registerTool({
            name: a.id,
            description: a.description,
            inputSchema: a.inputSchema,
            outputSchema: a.outputSchema,
            execute: async (args, ctx) => {
              const r = await dispatchCore(a.id, args ?? {}, { signal: ctx?.signal });
              const payload = r.cancelled
                ? { ok: false, cancelled: true }
                : r.value === undefined
                  ? { ok: true }
                  : r.value;
              return { content: [{ type: "text", text: JSON.stringify(payload) }] };
            },
          });
          mcp.add(a.id);
        } catch {}
      }
      emit();
      return () => {
        if (map.get(a.id) === a) unregisterAction(a.id);
      };
    },
    unregisterAction,
    dispatchAction,
    listActions: list,
    getAction: (id) => map.get(id),
    onActionsChange: (cb) => (subs.add(cb), () => subs.delete(cb)),
    undoLast: async () => {
      const fn = undos.pop();
      if (!fn) return false;
      await fn();
      return true;
    },
    undoCount: () => undos.length,
    destroy: () => {
      [...mcp].forEach(unMcp);
      map.clear();
      subs.clear();
      undos.length = 0;
    },
  };
}
