import { dismiss, ensureShadowStyle, mk, on } from "./dom.js";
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
  onOpen?: () => void,
): ConfirmGateController {
  ensureShadowStyle(shadowRoot);
  const queue: PendingConfirm[] = [];
  let active: PendingConfirm | null = null;
  let wrap: HTMLDivElement | null = null;
  let off: (() => void) | null = null;
  let prev: Element | null = null;
  let dead = false;

  const done = (ok: boolean) => {
    const cur = active;
    if (!cur) return;
    active = null;
    off?.();
    off = null;
    dismiss(shadowRoot, wrap, prev);
    wrap = null;
    cur.resolve(ok);
    pump();
  };

  const pump = () => {
    if (active || !queue.length) return;
    const next = queue.shift()!;
    if (next.req.signal?.aborted) {
      next.resolve(false);
      pump();
      return;
    }
    active = next;
    onOpen?.();
    prev = document.activeElement;

    wrap = mk("div", "ov c");
    const dlg = mk("div", "box dlg", undefined, { role: "alertdialog", "aria-modal": "true" });
    const cancel = mk("button", "btn", next.req.cancelLabel ?? "Cancel (Esc)", {
      type: "button",
      "data-confirm-cancel": "",
    });
    const ok = mk("button", "btn ok", next.req.confirmLabel ?? "Confirm (Enter)", {
      type: "button",
      "data-confirm-ok": "",
    });
    cancel.onclick = () => done(false);
    ok.onclick = () => done(true);
    const row = mk("div", "row");
    row.append(cancel, ok);
    dlg.append(
      mk("div", "bdg", "CONFIRM DESTRUCTIVE ACTION"),
      mk("div", "ttl", next.req.title),
      mk("div", "msg", next.req.message),
      row,
    );
    wrap.appendChild(dlg);
    wrap.onclick = (e) => e.target === wrap && done(false);
    shadowRoot.appendChild(wrap);
    ok.focus();

    const offKey = on(
      window,
      "keydown",
      (e: KeyboardEvent) => {
        if (e.key !== "Escape" && e.key !== "Enter") return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (e.key === "Escape") return done(false);
        const focused = shadowRoot.activeElement ?? e.composedPath?.()[0];
        done(focused !== cancel);
      },
      true,
    );
    const onAbort = () => done(false);
    next.req.signal?.addEventListener("abort", onAbort, { once: true });
    off = () => {
      offKey();
      next.req.signal?.removeEventListener("abort", onAbort);
    };
  };

  return {
    requestConfirmation: (req) =>
      // After destroy() the dialog would be invisible, yet Enter would still approve it.
      dead || req.signal?.aborted
        ? Promise.resolve(false)
        : new Promise<boolean>((resolve) => {
            queue.push({ req, resolve });
            pump();
          }),
    isOpen: () => active !== null,
    destroy: () => {
      dead = true;
      const rest = queue.splice(0);
      done(false);
      rest.forEach((p) => p.resolve(false));
    },
  };
}
