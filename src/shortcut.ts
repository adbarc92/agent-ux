export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (typeof e.key !== "string") return false;
  // A trailing "+" is the plus key itself ("Mod++"), not a separator.
  const parts = shortcut.toLowerCase().replace(/\+\s*$/, "plus").split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) return false;
  const m = new Set(parts);
  const mod = m.has("mod");
  const typed = e.key === "+" ? "plus" : e.key === " " ? "space" : e.key.toLowerCase();
  return (
    (mod ? e.ctrlKey || e.metaKey : e.ctrlKey === (m.has("ctrl") || m.has("control")) && e.metaKey === (m.has("meta") || m.has("cmd"))) &&
    e.altKey === (m.has("alt") || m.has("option")) &&
    // Layouts differ on which symbols need Shift ("?" on US, "/" on German), so only
    // letters and named keys treat an undeclared Shift as a different shortcut.
    (e.shiftKey === m.has("shift") || (!m.has("shift") && /^[^\p{L}\s]$/u.test(e.key))) &&
    (typed === key ||
      // macOS Option composes glyphs (Option+/ reports "÷"): fall back to the physical key.
      (e.altKey && e.key > "~" && e.code?.toLowerCase().replace(/^(key|digit)/, "").replace("slash", "/") === key))
  );
}
