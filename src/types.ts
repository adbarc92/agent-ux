export type AgentStateStatus = "idle" | "busy" | "done" | "error";

export type InstantModeSetting = "auto" | "on" | "off";

export interface BurstThreshold {
  count: number;
  windowMs: number;
  relaxMs: number;
}

export interface JsonSchemaProperty {
  type?: "string" | "number" | "integer" | "boolean";
  description?: string;
  enum?: Array<string | number>;
  default?: string | number | boolean;
}

export interface JsonSchemaObject {
  type?: "object";
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  [key: string]: unknown;
}

export interface AgentActionContext {
  signal: AbortSignal;
}

export interface AgentAction {
  id: string;
  title: string;
  description: string;
  category?: string;
  shortcut?: string;
  inputSchema?: JsonSchemaObject;
  outputSchema?: Record<string, unknown>;
  destructive?: boolean;
  confirmMessage?: string;
  undo?: () => void | Promise<void>;
  execute: (
    input: Record<string, unknown>,
    ctx: AgentActionContext,
  ) => unknown | Promise<unknown>;
}

export interface DispatchOptions {
  signal?: AbortSignal;
  skipConfirm?: boolean;
}

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  signal?: AbortSignal;
}

export interface StateSnapshot {
  status: AgentStateStatus;
  message: string;
}

export interface ModelContextTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  execute: (
    args: Record<string, unknown>,
    ctx?: { signal?: AbortSignal },
  ) => Promise<{ content: Array<{ type: "text"; text: string }> }>;
}

export interface ModelContextHost {
  registerTool?: (tool: ModelContextTool) => void | Promise<void>;
  unregisterTool?: (name: string) => void | Promise<void>;
}

export interface AgentUXOptions {
  instantMode?: InstantModeSetting;
  burstThreshold?: Partial<BurstThreshold>;
  commandBar?: boolean | { shortcut?: string };
  keyHints?: boolean | { shortcut?: string; charset?: string };
  declarative?: boolean;
  statePill?: boolean;
  webMcp?: boolean;
}

export interface AgentUXInstance {
  registerAction: (action: AgentAction) => () => void;
  unregisterAction: (id: string) => void;
  dispatchAction: (
    id: string,
    input?: Record<string, unknown>,
    options?: DispatchOptions,
  ) => Promise<unknown>;
  listActions: () => AgentAction[];
  onActionsChange: (cb: (actions: AgentAction[]) => void) => () => void;
  undoLast: () => Promise<boolean>;
  undoCount: () => number;
  isInstantMode: () => boolean;
  setInstantMode: (mode: InstantModeSetting) => void;
  onInstantModeChange: (cb: (instant: boolean) => void) => () => void;
  openCommandBar: () => void;
  closeCommandBar: () => void;
  showHints: () => void;
  hideHints: () => void;
  setState: (
    status: AgentStateStatus,
    message?: string,
    scope?: HTMLElement,
  ) => void;
  getState: () => StateSnapshot;
  onStateChange: (cb: (state: StateSnapshot) => void) => () => void;
  requestConfirmation: (req: ConfirmRequest) => Promise<boolean>;
  destroy: () => void;
}

export interface AuditFinding {
  file: string;
  line: number;
  snippet: string;
}

export type AuditRuleStatus = "pass" | "warn" | "fail";

export interface AuditRuleResult {
  id: string;
  title: string;
  status: AuditRuleStatus;
  score: number;
  maxScore: number;
  findingsCount: number;
  findings: AuditFinding[];
  fixHint: string;
}

export interface AuditReport {
  targetDir: string;
  filesScanned: number;
  score: number | null;
  grade: "A" | "B" | "C" | "D" | "F" | null;
  error?: "no_ui_files";
  rules: AuditRuleResult[];
}
