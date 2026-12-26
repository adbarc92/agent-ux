import { mk, on, overlay } from "./dom.js";
import type { ConfirmRequest } from "./types.js";

export interface ConfirmGateController {
  requestConfirmation: (req: ConfirmRequest) => Promise<boolean>;
  isOpen: () => boolean;
  destroy: () => void;
}

type Resolve = (ok: boolean) => void;

export function createConfirmGate(
  shadowRoot: ShadowRoot,
  onOpen?: () => void,
): ConfirmGateController {
  const queue: Array<[ConfirmRequest, Resolve]> = [];
  let active: Resolve | null = null;
  let off: (() => void) | undefined;
  let dead = false;

  const done = (ok: boolean) => {
    const resolve = active;
    if (!resolve) return;
    active = null;
    off?.();
    resolve(ok);
    pump();
  };

  const pump = (): void => {
    if (active || !queue.length) return;
    const [req, resolve] = queue.shift()!;
    if (req.signal?.aborted) {
      resolve(false);
      return pump();
    }
    active = resolve;
    onOpen?.();

    const dlg = mk("div", "box dlg", "", { role: "alertdialog", "aria-modal": "true" });
    const cancel = mk("button", "btn", req.cancelLabel ?? "Cancel (Esc)", {
      type: "button",
      "data-confirm-cancel": "",
    });
    const ok = mk("button", "btn ok", req.confirmLabel ?? "Confirm (Enter)", {
      type: "button",
      "data-confirm-ok": "",
    });
    const deny = () => done(false);
    cancel.onclick = deny;
    ok.onclick = () => done(true);
    const row = mk("div", "row");
    row.append(cancel, ok);
    dlg.append(
      mk("div", "bdg", "CONFIRM DESTRUCTIVE ACTION"),
      mk("div", "ttl", req.title),
      mk("div", "msg", req.message),
      row,
    );
    const dismissDlg = overlay(shadowRoot, "ov", dlg, deny);
    ok.focus();

    const offKey = on(window, "keydown", (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === "Escape") return done(false);
      done((shadowRoot.activeElement ?? e.composedPath?.()[0]) !== cancel);
    });
    const offAbort = req.signal && on(req.signal, "abort", deny);
    off = () => {
      offKey();
      offAbort?.();
      dismissDlg();
    };
  };

  return {
    requestConfirmation: (req) =>
      new Promise((resolve) => {
        // After destroy() the dialog would be invisible, yet Enter would still approve it.
        if (dead || req.signal?.aborted) return resolve(false);
        queue.push([req, resolve]);
        pump();
      }),
    isOpen: () => !!active,
    destroy: () => {
      dead = true;
      const rest = queue.splice(0);
      done(false);
      rest.forEach(([, resolve]) => resolve(false));
    },
  };
}
