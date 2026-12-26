import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { createAgentUX } from "../index.js";
import type {
  AgentAction,
  AgentStateStatus,
  AgentUXInstance,
  AgentUXOptions,
  StateSnapshot,
} from "../types.js";

const IDLE_SNAPSHOT: StateSnapshot = { status: "idle", message: "" };

interface ProviderBridge {
  api: AgentUXInstance;
  mount: () => void;
  unmount: () => void;
}

function createProviderBridge(getOptions: () => AgentUXOptions | undefined): ProviderBridge {
  let live: AgentUXInstance | null = null;
  const instantSubs = new Set<(v: boolean) => void>();
  const stateSubs = new Set<(s: StateSnapshot) => void>();
  const actionSubs = new Set<(a: AgentAction[]) => void>();
  const registeredActions = new Map<string, AgentAction>();
  let unsubs: Array<() => void> = [];
  let unmounted = false;

  /**
   * Runs `fn` against the live runtime. After an unmount it waits one microtask: a StrictMode
   * remount has called mount() by then, while a real unmount must not resurrect the runtime
   * (nothing would ever destroy it), so the call is dropped.
   */
  const fire = (fn: (ux: AgentUXInstance) => void): void => {
    if (!unmounted) return fn(ensureLive());
    void whenRemounted(fn, () => undefined);
  };
  const whenRemounted = async <T,>(
    fn: (ux: AgentUXInstance) => T | Promise<T>,
    orElse: () => T,
  ): Promise<T> => {
    await Promise.resolve();
    return unmounted ? orElse() : fn(ensureLive());
  };

  const ensureLive = (): AgentUXInstance => {
    if (live) return live;
    const inst = createAgentUX(getOptions());
    live = inst;
    for (const action of registeredActions.values()) {
      inst.registerAction(action);
    }
    unsubs = [
      inst.onInstantModeChange((v) => instantSubs.forEach((cb) => cb(v))),
      inst.onStateChange((s) => stateSubs.forEach((cb) => cb(s))),
      inst.onActionsChange((a) => actionSubs.forEach((cb) => cb(a))),
    ];
    instantSubs.forEach((cb) => cb(inst.isInstantMode()));
    stateSubs.forEach((cb) => cb(inst.getState()));
    return inst;
  };

  const api: AgentUXInstance = {
    registerAction: (action) => {
      registeredActions.set(action.id, action);
      if (live) live.registerAction(action);
      return () => {
        if (registeredActions.get(action.id) === action) {
          registeredActions.delete(action.id);
          live?.unregisterAction(action.id);
        }
      };
    },
    unregisterAction: (id) => {
      registeredActions.delete(id);
      live?.unregisterAction(id);
    },
    dispatchAction: (id, input, opts) =>
      unmounted
        ? whenRemounted<unknown>(
            (ux) => ux.dispatchAction(id, input, opts),
            () => {
              throw new Error(`Action "${id}" not found: <AgentUXProvider> is unmounted`);
            },
          )
        : ensureLive().dispatchAction(id, input, opts),
    listActions: () => (live ? live.listActions() : Array.from(registeredActions.values())),
    onActionsChange: (cb) => {
      actionSubs.add(cb);
      return () => actionSubs.delete(cb);
    },
    undoLast: () => (live ? live.undoLast() : Promise.resolve(false)),
    undoCount: () => (live ? live.undoCount() : 0),
    isInstantMode: () => (live ? live.isInstantMode() : false),
    setInstantMode: (mode) => fire((ux) => ux.setInstantMode(mode)),
    onInstantModeChange: (cb) => {
      instantSubs.add(cb);
      return () => instantSubs.delete(cb);
    },
    openCommandBar: () => fire((ux) => ux.openCommandBar()),
    closeCommandBar: () => live?.closeCommandBar(),
    showHints: () => fire((ux) => ux.showHints()),
    hideHints: () => live?.hideHints(),
    setState: (status, message, scope) => fire((ux) => ux.setState(status, message, scope)),
    getState: () => (live ? live.getState() : IDLE_SNAPSHOT),
    onStateChange: (cb) => {
      stateSubs.add(cb);
      return () => stateSubs.delete(cb);
    },
    requestConfirmation: (req) =>
      unmounted
        ? whenRemounted<boolean>((ux) => ux.requestConfirmation(req), () => false)
        : ensureLive().requestConfirmation(req),
    destroy: () => {
      unsubs.forEach((u) => u());
      unsubs = [];
      live?.destroy();
      live = null;
    },
  };

  return {
    api,
    mount: () => {
      unmounted = false;
      ensureLive();
    },
    unmount: () => {
      unmounted = true;
      api.destroy();
    },
  };
}

const AgentUXContext = createContext<AgentUXInstance | null>(null);

export interface AgentUXProviderProps {
  options?: AgentUXOptions;
  children: React.ReactNode;
}

export function AgentUXProvider({
  options,
  children,
}: AgentUXProviderProps): React.ReactElement {
  const optsRef = useRef(options);
  optsRef.current = options;

  const bridge = useMemo(() => createProviderBridge(() => optsRef.current), []);

  useEffect(() => {
    bridge.mount();
    return () => {
      bridge.unmount();
    };
  }, [bridge]);

  return React.createElement(
    AgentUXContext.Provider,
    { value: bridge.api },
    children,
  );
}

export function useAgentUX(): AgentUXInstance {
  const ctx = useContext(AgentUXContext);
  if (!ctx) {
    throw new Error("useAgentUX must be used inside <AgentUXProvider>");
  }
  return ctx;
}

export function useAgentAction(
  action: AgentAction,
  deps: React.DependencyList = [],
): void {
  const ux = useAgentUX();
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    const a = actionRef.current;
    return ux.registerAction({
      ...a,
      execute: (input, ctx) => actionRef.current.execute(input, ctx),
      undo: a.undo ? () => actionRef.current.undo?.() : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ux, action.id, ...deps]);
}

export function useInstantMode(): boolean {
  const ux = useAgentUX();
  return useSyncExternalStore(
    (cb) => ux.onInstantModeChange(cb),
    () => ux.isInstantMode(),
    () => false,
  );
}

export function useAgentState(): StateSnapshot & {
  setState: (
    status: AgentStateStatus,
    message?: string,
    scope?: HTMLElement,
  ) => void;
} {
  const ux = useAgentUX();
  const snapshot = useSyncExternalStore(
    (cb) => ux.onStateChange(cb),
    () => ux.getState(),
    () => IDLE_SNAPSHOT,
  );
  return {
    ...snapshot,
    setState: ux.setState,
  };
}
