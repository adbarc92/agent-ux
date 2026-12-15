import { matchesShortcut } from "./shortcut.js";
import type { AgentAction, DispatchOptions } from "./types.js";

export interface CommandBarOptions {
  shadowRoot: ShadowRoot;
  shortcut: string;
  listActions: () => AgentAction[];
  dispatchAction: (
    id: string,
    input?: Record<string, unknown>,
    options?: DispatchOptions,
  ) => Promise<unknown>;
  onActionsChange: (cb: (actions: AgentAction[]) => void) => () => void;
}

export interface CommandBarController {
  open: () => void;
  close: () => void;
  toggle: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

export function createCommandBar(opts: CommandBarOptions): CommandBarController {
  let openState = false;
  let selectedIdx = 0;
  let query = "";
  let filtered: AgentAction[] = [];
  let formAction: AgentAction | null = null;
  let backdrop: HTMLDivElement | null = null;

  const filterActions = () => {
    const q = query.trim().toLowerCase();
    const all = opts.listActions();
    filtered = q
      ? all.filter((a) =>
          `${a.title} ${a.id} ${a.category ?? ""} ${a.description}`
            .toLowerCase()
            .includes(q),
        )
      : all;
    if (selectedIdx >= filtered.length) selectedIdx = Math.max(0, filtered.length - 1);
  };

  const runAction = (action: AgentAction) => {
    const props = action.inputSchema?.properties;
    if (props && Object.keys(props).length > 0 && formAction !== action) {
      formAction = action;
      renderBody();
      return;
    }
    close();
    void opts.dispatchAction(action.id, {});
  };

  const renderBody = () => {
    if (!backdrop) return;
    const body = backdrop.querySelector<HTMLDivElement>("[data-cmd-body]");
    if (!body) return;
    body.textContent = "";

    if (formAction && formAction.inputSchema?.properties) {
      const action = formAction;
      const form = document.createElement("form");
      form.dataset.cmdForm = "";
      form.style.cssText = "display:flex;flex-direction:column;gap:10px;padding:12px";

      const title = document.createElement("div");
      title.textContent = action.title;
      title.style.cssText = "font:700 14px/1.2 system-ui,sans-serif;color:#f8fafc";
      form.appendChild(title);

      const props = action.inputSchema!.properties!;
      for (const [key, schema] of Object.entries(props)) {
        const label = document.createElement("label");
        label.style.cssText = "display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1";
        label.textContent = schema.description ? `${key} — ${schema.description}` : key;

        let field: HTMLInputElement | HTMLSelectElement;
        if (schema.enum && schema.enum.length > 0) {
          const sel = document.createElement("select");
          sel.name = key;
          for (const v of schema.enum) {
            const o = document.createElement("option");
            o.value = String(v);
            o.textContent = String(v);
            sel.appendChild(o);
          }
          if (schema.default !== undefined) sel.value = String(schema.default);
          field = sel;
        } else {
          const inp = document.createElement("input");
          inp.name = key;
          if (schema.type === "boolean") {
            inp.type = "checkbox";
            inp.checked = Boolean(schema.default);
          } else {
            inp.type = schema.type === "number" || schema.type === "integer" ? "number" : "text";
            if (schema.default !== undefined) inp.value = String(schema.default);
          }
          field = inp;
        }
        field.style.cssText =
          "padding:6px 8px;border-radius:6px;border:1px solid #334155;background:#1e293b;color:#f8fafc;font:13px system-ui,sans-serif";
        label.appendChild(field);
        form.appendChild(label);
      }

      const submit = document.createElement("button");
      submit.type = "submit";
      submit.textContent = `Run ${action.title}`;
      submit.style.cssText =
        "padding:8px 12px;border-radius:8px;border:0;background:#38bdf8;color:#0f172a;font:700 13px system-ui,sans-serif;cursor:pointer";
      form.appendChild(submit);

      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const args: Record<string, unknown> = {};
        for (const [key, schema] of Object.entries(props)) {
          const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(
            `[name="${key}"]`,
          );
          if (!el) continue;
          if (schema.type === "boolean") {
            args[key] = (el as HTMLInputElement).checked;
          } else if (schema.type === "number" || schema.type === "integer") {
            args[key] = Number(el.value);
          } else {
            args[key] = el.value;
          }
        }
        close();
        void opts.dispatchAction(action.id, args);
      });

      body.appendChild(form);
      form.querySelector<HTMLElement>("input,select")?.focus();
      return;
    }

    filterActions();
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = "No matching actions";
      empty.style.cssText = "padding:14px;color:#94a3b8;font-size:13px";
      body.appendChild(empty);
      return;
    }

    filtered.forEach((action, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.cmdItem = action.id;
      const selected = idx === selectedIdx;
      btn.style.cssText = `width:100%;text-align:left;padding:9px 12px;border:0;background:${selected ? "#1e293b" : "transparent"};color:#f8fafc;display:flex;justify-content:space-between;align-items:center;cursor:pointer;font:13px/1.3 system-ui,sans-serif`;

      const left = document.createElement("span");
      left.textContent = action.title;
      const right = document.createElement("span");
      right.textContent = action.shortcut ?? action.id;
      right.style.cssText = "color:#94a3b8;font-size:11px";
      btn.append(left, right);
      btn.addEventListener("click", () => runAction(action));
      body.appendChild(btn);
    });
  };

  const open = () => {
    if (openState) return;
    openState = true;
    query = "";
    selectedIdx = 0;
    formAction = null;

    const wrap = document.createElement("div");
    wrap.style.cssText =
      "position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;padding-top:12vh;font:14px/1.4 system-ui,sans-serif";

    const panel = document.createElement("div");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Agent UX Command Bar");
    panel.style.cssText =
      "background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:12px;width:min(520px,92vw);overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.5)";

    const input = document.createElement("input");
    input.type = "text";
    input.dataset.cmdInput = "";
    input.placeholder = "Type a command or action...";
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:12px 14px;border:0;border-bottom:1px solid #1e293b;background:#0f172a;color:#f8fafc;outline:none;font:14px system-ui,sans-serif";

    input.addEventListener("input", () => {
      query = input.value;
      formAction = null;
      selectedIdx = 0;
      renderBody();
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIdx = (selectedIdx + 1) % filtered.length;
          renderBody();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
          renderBody();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = filtered[selectedIdx];
        if (target) runAction(target);
      }
    });

    const body = document.createElement("div");
    body.dataset.cmdBody = "";
    body.style.cssText = "max-height:300px;overflow:auto";

    panel.append(input, body);
    wrap.appendChild(panel);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) close();
    });
    opts.shadowRoot.appendChild(wrap);
    backdrop = wrap;
    renderBody();
    input.focus();
  };

  const close = () => {
    if (!openState) return;
    openState = false;
    formAction = null;
    backdrop?.remove();
    backdrop = null;
  };

  const toggle = () => {
    if (openState) close();
    else open();
  };

  const onDocKey = (e: KeyboardEvent) => {
    if (matchesShortcut(e, opts.shortcut)) {
      e.preventDefault();
      toggle();
    } else if (openState && e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  document.addEventListener("keydown", onDocKey, true);
  const unsub = opts.onActionsChange(() => {
    if (openState && !formAction) renderBody();
  });

  return {
    open,
    close,
    toggle,
    isOpen: () => openState,
    destroy: () => {
      close();
      unsub();
      document.removeEventListener("keydown", onDocKey, true);
    },
  };
}
