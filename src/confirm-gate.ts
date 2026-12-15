import type { ConfirmRequest } from "./types.js";

export interface ConfirmGateController {
  requestConfirmation: (req: ConfirmRequest) => Promise<boolean>;
  isOpen: () => boolean;
  destroy: () => void;
}

interface PendingConfirm {
  req: ConfirmRequest;
  resolve: (ok: boolean) => void;
}

export function createConfirmGate(
  shadowRoot: ShadowRoot,
): ConfirmGateController {
  const queue: PendingConfirm[] = [];
  let active: PendingConfirm | null = null;
  let backdrop: HTMLDivElement | null = null;
  let cleanupCurrent: (() => void) | null = null;

  const finishCurrent = (ok: boolean) => {
    const item = active;
    if (!item) return;
    active = null;
    cleanupCurrent?.();
    cleanupCurrent = null;
    backdrop?.remove();
    backdrop = null;
    item.resolve(ok);
    pump();
  };

  const pump = () => {
    if (active || queue.length === 0) return;
    const next = queue.shift()!;
    if (next.req.signal?.aborted) {
      next.resolve(false);
      pump();
      return;
    }
    active = next;

    const wrap = document.createElement("div");
    wrap.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,.65);display:flex;align-items:center;justify-content:center;font:14px/1.4 system-ui,sans-serif";

    const dlg = document.createElement("div");
    dlg.setAttribute("role", "alertdialog");
    dlg.setAttribute("aria-modal", "true");
    dlg.style.cssText =
      "background:#0f172a;color:#f8fafc;border:3px solid #f59e0b;border-radius:12px;max-width:420px;width:90%;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.5)";

    const badge = document.createElement("div");
    badge.textContent = "CONFIRM DESTRUCTIVE ACTION";
    badge.style.cssText =
      "display:inline-block;background:#f59e0b;color:#0f172a;font:700 11px/1 system-ui,sans-serif;padding:4px 8px;border-radius:4px;letter-spacing:.05em;margin-bottom:10px";

    const h = document.createElement("div");
    h.textContent = next.req.title;
    h.style.cssText = "font:700 16px/1.3 system-ui,sans-serif;margin-bottom:6px";

    const p = document.createElement("div");
    p.textContent = next.req.message;
    p.style.cssText = "color:#cbd5e1;margin-bottom:16px";

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.dataset.confirmCancel = "";
    cancelBtn.textContent = next.req.cancelLabel ?? "Cancel (Esc)";
    cancelBtn.style.cssText =
      "padding:8px 14px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font:600 13px/1 system-ui,sans-serif";
    cancelBtn.addEventListener("click", () => finishCurrent(false));

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.dataset.confirmOk = "";
    okBtn.textContent = next.req.confirmLabel ?? "Confirm (Enter)";
    okBtn.style.cssText =
      "padding:8px 14px;border-radius:8px;border:0;background:#ef4444;color:#fff;cursor:pointer;font:700 13px/1 system-ui,sans-serif";
    okBtn.addEventListener("click", () => finishCurrent(true));

    row.append(cancelBtn, okBtn);
    dlg.append(badge, h, p, row);
    wrap.appendChild(dlg);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) finishCurrent(false);
    });
    shadowRoot.appendChild(wrap);
    backdrop = wrap;
    okBtn.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finishCurrent(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        finishCurrent(true);
      }
    };
    const onAbort = () => finishCurrent(false);

    window.addEventListener("keydown", onKey, true);
    next.req.signal?.addEventListener("abort", onAbort, { once: true });

    cleanupCurrent = () => {
      window.removeEventListener("keydown", onKey, true);
      next.req.signal?.removeEventListener("abort", onAbort);
    };
  };

  return {
    requestConfirmation: (req) => {
      if (req.signal?.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        queue.push({ req, resolve });
        pump();
      });
    },
    isOpen: () => active !== null,
    destroy: () => {
      const pending = queue.splice(0);
      if (active) {
        const cur = active;
        active = null;
        cleanupCurrent?.();
        cleanupCurrent = null;
        backdrop?.remove();
        backdrop = null;
        cur.resolve(false);
      }
      for (const item of pending) item.resolve(false);
    },
  };
}
