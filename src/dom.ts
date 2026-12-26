export const SHADOW_CSS =
  ":host{all:initial;font:14px/1.4 system-ui,sans-serif;color:#f8fafc}" +
  ".ov,.hl{position:fixed;inset:0;z-index:999999}" +
  ".ov{background:#0f172a99;display:flex;justify-content:center}" +
  ".c{align-items:center}.t{align-items:flex-start;padding-top:12vh}" +
  ".box{background:#0f172a;border:1px solid #334155;border-radius:10px;overflow:hidden}" +
  ".dlg{border:3px solid #f59e0b;width:min(400px,90vw);padding:16px}" +
  ".bdg,.ht{background:#f59e0b;color:#0f172a;font:700 11px inherit;border-radius:4px}" +
  ".bdg{display:inline-block;padding:2px 6px;margin-bottom:8px}" +
  ".ttl{font:700 15px inherit;margin-bottom:6px}.msg,.lb{color:#cbd5e1}.msg{margin-bottom:14px}" +
  ".row{display:flex;gap:8px;justify-content:flex-end}" +
  ".btn,.fd{border:1px solid #475569;background:#1e293b;color:inherit;border-radius:6px;font:600 13px inherit}" +
  ".btn{padding:7px 12px;cursor:pointer}.ok{border:0;background:#ef4444;color:#fff}.go{border:0;background:#38bdf8;color:#0f172a}" +
  ".bar{width:min(500px,92vw)}.in{width:100%;box-sizing:border-box;padding:11px;border:0;border-bottom:1px solid #1e293b;background:0 0;color:inherit;outline:0;font:inherit}" +
  ".ls{max-height:280px;overflow:auto}.it{width:100%;text-align:left;padding:8px 12px;border:0;background:0 0;color:inherit;display:flex;justify-content:space-between;cursor:pointer;font:13px inherit}" +
  ".s{background:#1e293b}.sub,.emp{color:#94a3b8;font-size:12px}.emp{padding:12px}" +
  ".fm,.lb{display:flex;flex-direction:column}.fm{gap:8px;padding:12px}.lb{gap:4px;font-size:12px}.fd{padding:6px;font-weight:400}" +
  ".hl{z-index:999997;pointer-events:none}.ht{position:fixed;background:#facc15;border:1px solid #0f172a;padding:1px 4px;font-family:monospace}" +
  ".pl{position:fixed;right:12px;bottom:12px;z-index:999998;display:none;align-items:center;gap:6px;padding:5px 10px;border-radius:99px;font:600 12px inherit;border:1px solid #fff3;pointer-events:none}" +
  ".dt{width:8px;height:8px;border-radius:50%}.sr{position:fixed;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}";

export function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
  attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export function on(
  target: EventTarget,
  type: string,
  fn: (e: never) => void,
  capture = false,
): () => void {
  const h = fn as EventListener;
  target.addEventListener(type, h, capture);
  return () => target.removeEventListener(type, h, capture);
}

export function ensureShadowStyle(root: ShadowRoot): void {
  if (!root.firstElementChild || root.firstElementChild.tagName !== "STYLE") {
    root.prepend(mk("style", "", SHADOW_CSS));
  }
}

/** Detaches an overlay and returns focus to `prev`, unless focus already left the overlay. */
export function dismiss(root: ShadowRoot, wrap: Element | null, prev: Element | null): void {
  const held = root.activeElement;
  wrap?.remove();
  if (held) (prev as HTMLElement | null)?.focus?.();
}

export function isEditableNode(node: unknown): boolean {
  const el = node as HTMLElement | null;
  if (!el || typeof el !== "object") return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return true;
  const ce = el.getAttribute?.("contenteditable");
  return ce != null && ce !== "false";
}

export function isTextControl(el: HTMLElement): boolean {
  return (
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    (el.tagName === "INPUT" && !/^(button|submit|reset|checkbox|radio)$/i.test((el as HTMLInputElement).type))
  );
}
