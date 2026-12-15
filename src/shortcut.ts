export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (typeof e.key !== "string") return false;
  const parts = shortcut.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) return false;
  const m = new Set(parts);
  const mod = m.has("mod");
  return (
    (mod ? e.ctrlKey || e.metaKey : e.ctrlKey === (m.has("ctrl") || m.has("control")) && e.metaKey === (m.has("meta") || m.has("cmd"))) &&
    e.altKey === (m.has("alt") || m.has("option")) &&
    e.shiftKey === m.has("shift") &&
    e.key.toLowerCase() === key
  );
}
