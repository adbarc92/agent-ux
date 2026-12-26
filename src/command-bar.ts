import { mk, on, overlay } from "./dom.js";
import { matchesShortcut } from "./shortcut.js";
import type { AgentAction, DispatchOptions } from "./types.js";

export interface CommandBarOptions {
  shadowRoot: ShadowRoot;
  shortcut: string;
  listActions: () => AgentAction[];
  dispatchAction: (id: string, input?: Record<string, unknown>, options?: DispatchOptions) => Promise<unknown>;
  onActionsChange: (cb: (actions: AgentAction[]) => void) => () => void;
  isBlocked?: () => boolean;
  onOpen?: () => void;
}

export interface CommandBarController {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

export function createCommandBar(opts: CommandBarOptions): CommandBarController {
  let idx = 0;
  let filtered: AgentAction[] = [];
  let inForm = false;
  let input: HTMLInputElement;
  let body: HTMLDivElement;
  /** Set exactly while the bar is open. */
  let dismissBar: (() => void) | null = null;

  const close = () => {
    const fn = dismissBar;
    dismissBar = null;
    fn?.();
  };

  const run = (a: AgentAction) => {
    const props = Object.entries(a.inputSchema?.properties ?? {});
    if (!props.length) {
      close();
      void opts.dispatchAction(a.id, {});
      return;
    }
    inForm = true;
    const form = mk("form", "fm", "", { "data-cmd-form": "" });
    form.append(mk("div", "ttl", a.title));
    const reads: Array<(args: Record<string, unknown>) => void> = [];
    for (const [k, s] of props) {
      const bool = s.type === "boolean";
      const int = s.type === "integer";
      const num = int || s.type === "number";
      const f: HTMLInputElement | HTMLSelectElement = s.enum?.length
        ? mk("select", "fd", "", { name: k })
        : mk("input", "fd", "", {
            name: k,
            type: bool ? "checkbox" : num ? "number" : "text",
            // Number inputs default to step=1, which makes browsers refuse to submit 1.5.
            step: int ? "1" : "any",
          });
      s.enum?.forEach((v) => f.append(mk("option", "", String(v), { value: String(v) })));
      if (bool) (f as HTMLInputElement).checked = !!s.default;
      else {
        const i = s.enum?.indexOf(s.default as string) ?? -1;
        if (i >= 0) (f as HTMLSelectElement).selectedIndex = i;
        else if (s.default !== undefined) f.value = String(s.default);
        f.required = !!a.inputSchema?.required?.includes(k);
      }
      reads.push((args) => {
        // Enum members resolve by position, so 1 and "1" stay distinct; a blank number is
        // omitted, not sent as 0.
        const v = s.enum?.[(f as HTMLSelectElement).selectedIndex] ?? f.value;
        if (bool) args[k] = (f as HTMLInputElement).checked;
        else if (!num) args[k] = v;
        else if (v !== "") args[k] = Number(v);
      });
      const lb = mk("label", "lb", s.description ? `${k} — ${s.description}` : k);
      lb.append(f);
      form.append(lb);
    }
    form.append(mk("button", "btn go", `Run ${a.title}`, { type: "submit" }));
    form.onsubmit = (e) => {
      e.preventDefault();
      const args: Record<string, unknown> = {};
      reads.forEach((read) => read(args));
      close();
      void opts.dispatchAction(a.id, args);
    };
    body.replaceChildren(form);
    form.querySelector<HTMLElement>("input,select")?.focus();
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    filtered = opts
      .listActions()
      .filter((a) => `${a.title} ${a.id} ${a.category ?? ""} ${a.description}`.toLowerCase().includes(q));
    idx = Math.max(0, Math.min(idx, filtered.length - 1));
    body.replaceChildren(
      ...filtered.map((a, i) => {
        const b = mk("button", i === idx ? "it s" : "it", "", { type: "button", "data-cmd-item": a.id });
        b.append(mk("span", "", a.title), mk("span", "sub", a.shortcut ?? a.id));
        b.onclick = () => run(a);
        return b;
      }),
    );
    if (!filtered.length) body.append(mk("div", "emp", "No matching actions"));
  };

  const reset = () => {
    inForm = false;
    idx = 0;
    render();
  };

  const open = () => {
    if (dismissBar || opts.isBlocked?.()) return;
    opts.onOpen?.();
    const panel = mk("div", "box bar", "", { role: "dialog", "aria-modal": "true", "aria-label": "Command Bar" });
    input = mk("input", "in", "", { type: "text", "data-cmd-input": "", placeholder: "Type a command..." });
    input.oninput = reset;
    input.onkeydown = (e) => {
      const esc = e.key === "Escape";
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      // List keys must not wipe or bypass an open argument form, nor steal the Enter that
      // commits an IME composition.
      if (!esc && (inForm || e.isComposing || (!step && e.key !== "Enter"))) return;
      e.preventDefault();
      const n = filtered.length;
      if (esc) close();
      else if (n && step) {
        idx = (idx + step + n) % n;
        render();
      } else if (n) run(filtered[idx]!);
    };
    body = mk("div", "ls", "", { "data-cmd-body": "" });
    panel.append(input, body);
    dismissBar = overlay(opts.shadowRoot, "ov t", panel, close);
    reset();
    input.focus();
  };

  const offKey = on(document, "keydown", (e: KeyboardEvent) => {
    if (opts.isBlocked?.()) return;
    if (matchesShortcut(e, opts.shortcut) || (dismissBar && e.key === "Escape")) {
      e.preventDefault();
      if (!dismissBar) return open();
      // One Escape closes one layer: keep it from the page's own dialogs.
      e.stopPropagation();
      close();
    }
  });
  const unsub = opts.onActionsChange(() => dismissBar && !inForm && render());

  return {
    open,
    close,
    isOpen: () => !!dismissBar,
    destroy: () => {
      close();
      unsub();
      offKey();
    },
  };
}
