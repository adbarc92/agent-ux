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

  const instance = useMemo(() => createAgentUX(optsRef.current), []);

  useEffect(() => {
    return () => {
      instance.destroy();
    };
  }, [instance]);

  return React.createElement(
    AgentUXContext.Provider,
    { value: instance },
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
    () => ({ status: "idle" as const, message: "" }),
  );
  return {
    ...snapshot,
    setState: ux.setState,
  };
}
