import { ensureShadowStyle, mk, on } from "./dom.js";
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
  toggle: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

export function createCommandBar(opts: CommandBarOptions): CommandBarController {
  ensureShadowStyle(opts.shadowRoot);
  let opened = false;
  let idx = 0;
  let query = "";
  let filtered: AgentAction[] = [];
  let formAction: AgentAction | null = null;
  let wrap: HTMLDivElement | null = null;
  let body: HTMLDivElement | null = null;

  const close = () => {
    if (!opened) return;
    opened = false;
    formAction = null;
    wrap?.remove();
    wrap = body = null;
  };

  const run = (a: AgentAction) => {
    const props = a.inputSchema?.properties;
    if (props && Object.keys(props).length && formAction !== a) {
      formAction = a;
      render();
      return;
    }
    close();
    void opts.dispatchAction(a.id, {});
  };

  const render = () => {
    if (!body) return;
    body.textContent = "";
    const props = formAction?.inputSchema?.properties;
    if (formAction && props) {
      const a = formAction;
      const form = mk("form", "fm", undefined, { "data-cmd-form": "" });
      form.appendChild(mk("div", "ttl", a.title));
      const fields: Array<[string, string | undefined, HTMLInputElement | HTMLSelectElement]> = [];
      for (const [k, s] of Object.entries(props)) {
        const lb = mk("label", "lb", s.description ? `${k} — ${s.description}` : k);
        let f: HTMLInputElement | HTMLSelectElement;
        if (s.enum?.length) {
          f = mk("select", "fd", undefined, { name: k });
          s.enum.forEach((v) => f.appendChild(mk("option", "", String(v), { value: String(v) })));
        } else {
          f = mk("input", "fd", undefined, {
            name: k,
            type: s.type === "boolean" ? "checkbox" : s.type === "number" || s.type === "integer" ? "number" : "text",
          });
        }
        if (s.type === "boolean") (f as HTMLInputElement).checked = !!s.default;
        else if (s.default !== undefined) f.value = String(s.default);
        fields.push([k, s.type, f]);
        lb.appendChild(f);
        form.appendChild(lb);
      }
      form.appendChild(mk("button", "btn go", `Run ${a.title}`, { type: "submit" }));
      form.onsubmit = (e) => {
        e.preventDefault();
        const args: Record<string, unknown> = {};
        for (const [k, t, el] of fields) {
          args[k] = t === "boolean" ? (el as HTMLInputElement).checked : t === "number" || t === "integer" ? Number(el.value) : el.value;
        }
        close();
        void opts.dispatchAction(a.id, args);
      };
      body.appendChild(form);
      fields[0]?.[2].focus();
      return;
    }

    const q = query.trim().toLowerCase();
    const all = opts.listActions();
    filtered = q ? all.filter((a) => `${a.title} ${a.id} ${a.category ?? ""} ${a.description}`.toLowerCase().includes(q)) : all;
    if (idx >= filtered.length) idx = Math.max(0, filtered.length - 1);
    if (!filtered.length) return void body.appendChild(mk("div", "emp", "No matching actions"));
    filtered.forEach((a, i) => {
      const b = mk("button", i === idx ? "it s" : "it", undefined, { type: "button", "data-cmd-item": a.id });
      b.append(mk("span", "", a.title), mk("span", "sub", a.shortcut ?? a.id));
      b.onclick = () => run(a);
      body!.appendChild(b);
    });
  };

  const open = () => {
    if (opened || opts.isBlocked?.()) return;
    opts.onOpen?.();
    opened = true;
    query = "";
    idx = 0;
    formAction = null;
    wrap = mk("div", "ov t");
    const panel = mk("div", "box bar", undefined, { role: "dialog", "aria-modal": "true", "aria-label": "Command Bar" });
    const input = mk("input", "in", undefined, { type: "text", "data-cmd-input": "", placeholder: "Type a command..." });
    input.oninput = () => {
      query = input.value;
      formAction = null;
      idx = 0;
      render();
    };
    input.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length) {
          idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length;
          render();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (filtered[idx]) run(filtered[idx]!);
      }
    };
    body = mk("div", "ls", undefined, { "data-cmd-body": "" });
    panel.append(input, body);
    wrap.appendChild(panel);
    wrap.onclick = (e) => e.target === wrap && close();
    opts.shadowRoot.appendChild(wrap);
    render();
    input.focus();
  };

  const toggle = () => (opened ? close() : open());
  const offKey = on(
    document,
    "keydown",
    (e: KeyboardEvent) => {
      if (opts.isBlocked?.()) return;
      if (matchesShortcut(e, opts.shortcut)) {
        e.preventDefault();
        toggle();
      } else if (opened && e.key === "Escape") {
        e.preventDefault();
        close();
      }
    },
    true,
  );
  const unsub = opts.onActionsChange(() => opened && !formAction && render());

  return {
    open,
    close,
    toggle,
    isOpen: () => opened,
    destroy: () => {
      close();
      unsub();
      offKey();
    },
  };
}
