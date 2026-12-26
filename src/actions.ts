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
  // Re-read per subscriber: one may register an action and re-enter emit() mid-loop.
  const emit = () => subs.forEach((cb) => cb(list()));

  /** WebMCP hosts may throw or reject; neither may break (or leak out of) the registry. */
  const quiet = async (fn: () => void | Promise<void>) => {
    try {
      await fn();
    } catch {}
  };

  const unMcp = (id: string) => {
    if (mcp.delete(id)) void quiet(() => getHost()?.unregisterTool?.(id));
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
    input?: Record<string, unknown>,
    options?: DispatchOptions,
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
        void quiet(() => {
          const done = host!.registerTool!({
            name: a.id,
            description: a.description,
            inputSchema: a.inputSchema,
            outputSchema: a.outputSchema,
            execute: async (args, ctx) => {
              const r = await dispatchCore(a.id, args ?? {}, { signal: ctx?.signal });
              let text: string | undefined;
              // The action already ran: an unserializable result must not look like a failure.
              try {
                text = JSON.stringify(r.cancelled ? { ok: false, cancelled: true } : r.value);
              } catch {}
              return { content: [{ type: "text", text: text ?? '{"ok":true}' }] };
            },
          });
          mcp.add(a.id);
          return done;
        });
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
