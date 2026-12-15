export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  const key = parts[parts.length - 1]!;
  const mods = new Set(parts.slice(0, -1));
  const wantMod = mods.has("mod");
  const wantCtrl = mods.has("ctrl") || mods.has("control");
  const wantMeta = mods.has("meta") || mods.has("cmd");
  const wantAlt = mods.has("alt") || mods.has("option");
  const wantShift = mods.has("shift");

  if (wantMod) {
    if (!e.ctrlKey && !e.metaKey) return false;
  } else {
    if (e.ctrlKey !== wantCtrl || e.metaKey !== wantMeta) return false;
  }
  if (e.altKey !== wantAlt || e.shiftKey !== wantShift) return false;
  return e.key.toLowerCase() === key;
}
