# `agent-ux`

[![npm version](https://img.shields.io/npm/v/@adbarc92/agent-ux.svg)](https://www.npmjs.com/package/@adbarc92/agent-ux)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/adbarc92/agent-ux/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/adbarc92/agent-ux/actions/workflows/ci.yml)

**`agent-ux` is a zero-dependency TypeScript runtime (~6.5 KB gzipped), static 10-rule audit CLI, and coding-agent skill that makes web interfaces Skydive-first and cursor-optional while staying fully usable by humans.**

Built for **OpenAI Skydive** (real-time audio-visual computer use at 300+ clicks/min), W3C **WebMCP** (`document.modelContext`), and peer browser/computer-use agents.

The npm package is **`@adbarc92/agent-ux`**. Once installed, the CLI binary is `agent-ux`.

![agent-ux Interactive Before/After Monograph Playground](docs/playground-preview.png)

---

## Quickstart (30 seconds)

### 1. Audit any existing web app for Skydive readiness

```bash
npx @adbarc92/agent-ux audit .
```

Outputs a deterministic **0 to 100 Skydive Readiness Score (Grade A to F)** across 10 rules with exact `file:line` findings and fix hints. Use `--json` or `--min-score 90` in CI.

#### Live URL audit (optional, v0.2)

```bash
npx @adbarc92/agent-ux audit https://localhost:3000 --min-score 80
```

Passing an `http://` or `https://` URL audits the rendered page in headless Chromium. It scores the same 10 rules from runtime measurements: computed transition timings, hover-vs-focus reveals, overlay occlusion, and Tab-burst layout shift. The audit is read-only and never clicks destructive controls or submits forms. Other URL schemes are rejected. Windows paths such as `C:\proj` are still audited as directories.

| Flag (live only) | Default | Values |
|---|---|---|
| `--timeout <ms>` | `15000` | `1000` to `120000` |
| `--wait-until <event>` | `load` | `load`, `domcontentloaded`, `networkidle` |
| `--viewport <WxH>` | `1280x800` | e.g. `390x844` |

Playwright is an **optional peer dependency** and is never bundled. Install it once:

```bash
npm install -D playwright && npx playwright install chromium
# or, without a local install:
npx -p @adbarc92/agent-ux -p playwright agent-ux audit <url>
```

If Playwright or Chromium is missing, the command exits with code `1` and prints an install hint. With `--json`, it prints a `{ "error": "playwright_not_installed", ... }` envelope instead.

### 2. Install the runtime

```bash
npm install @adbarc92/agent-ux
```

```ts
import { createAgentUX } from "@adbarc92/agent-ux";

const ux = createAgentUX(); // Cmd+K Command Bar, Alt+/ Key Hints, Instant Mode, WebMCP bridge

ux.registerAction({
  id: "task.delete",
  title: "Delete Task",
  description: "Permanently removes a task with confirmation and undo",
  destructive: true,
  confirmMessage: "Delete this task?",
  inputSchema: {
    type: "object",
    properties: { id: { type: "string", description: "Task ID" } },
    required: ["id"],
  },
  undo: () => restoreTask(),
  execute: ({ id }) => deleteTask(String(id)),
});
```

### 3. Or annotate plain HTML declaratively

```html
<button
  data-agent-action="account.delete"
  data-agent-label="Delete Account"
  data-agent-confirm="Permanently delete your account?"
>
  Delete Account
</button>
```

### 4. Drop the skill into your coding agent

```bash
npx @adbarc92/agent-ux init
```

Installs the bundled `SKILL.md` automatically for **Claude Code**, **Antigravity**, **Codex**, **Cursor**, or **`AGENTS.md`** (`--target auto|claude|antigravity|codex|cursor|agents-md|all`).

---

## How do I make my web app work with OpenAI Skydive?

Skydive streams continuous desktop video and voice into GPT-6.1 Terra and drives the OS cursor and keyboard at 300+ clicks/min while users interrupt live. Making a web app Skydive-first requires solving five human-only UI assumptions:

1. **Eliminate cursor-only controls:** Expose every action programmatically via W3C WebMCP (`document.modelContext`) and keyboard-first surfaces (`Cmd+K` Command Bar + `Alt+/` Key Hints) so agents do not have to pilot the mouse cursor.
2. **Eliminate animation bottlenecks:** Animations and transitions slower than 150ms cause mid-transition misclicks at 5 actions/sec. `agent-ux` injects Instant Mode (`data-agent-mode="instant"`) automatically on `prefers-reduced-motion` or rapid action bursts.
3. **Make UI state legible over video:** Replace silent spinners with explicit `data-agent-state` (`idle` / `busy` / `done` / `error`) and high-contrast status cues.
4. **Guard destructive speed with Undo:** Intercept destructive clicks and tool calls with an unmistakable high-contrast Confirmation Gate (`Enter` to confirm, `Escape` to cancel, clickable buttons for humans) and bounded Undo (`Mod+Shift+Z`).
5. **Eliminate overlay traps & expose `llms.txt`:** Avoid unguarded high-`z-index` floating widgets and ship `llms.txt` for Answer/Agent Engine Optimization (AEO).

## Why does Skydive fight the mouse cursor?

When an agent has to drive the single OS mouse cursor, moving the human mouse causes cursor contention, hover-only row actions disappear mid-flight, and drag-and-drop or trackpad gestures fail. `agent-ux` decouples **execution** from **pointer movement** while preserving full human mouse control at all times.

## Does `agent-ux` break normal human mouse usage?

No. **`agent-ux` is Skydive-first, human-supplemental**:
- Normal pointer clicks, scrolling, and hover styles keep working untouched.
- Key Hints (`Alt+/`) stay hidden until invoked and dismiss automatically when a human moves the mouse more than `16px`.
- Instant Mode never triggers from normal human typing inside `<input>`, `<textarea>`, `[contenteditable]`, or key repeats, and auto-relaxes back to normal motion after 5 seconds of human pacing.
- Confirmation Gates and the Command Bar work with both the keyboard (`Enter`/`Escape`/arrows) and mouse clicks.

## How does `agent-ux` integrate with WebMCP (`document.modelContext`)?

Every action registered via `ux.registerAction()` or `data-agent-action` is automatically mirrored into **`document.modelContext`** (falling back to **`navigator.modelContext`** on earlier Chromium/draft hosts) using `registerTool` / `unregisterTool` with JSON Schemas and `AbortSignal` support. When native WebMCP is absent, `agent-ux` never polyfills or mutates browser globals; actions remain inspectable via `ux.listActions()` and `window.__agentUX`.

---

## The 10 Audit Rules (`npx @adbarc92/agent-ux audit`)

| Rule ID | Max Pts | What It Checks |
|---|---|---|
| `no-hover-only-actions` | 10 | `:hover` CSS visibility toggles without `:focus-within` / `:focus-visible` fallback |
| `no-drag-only-controls` | 10 | `draggable="true"` / `onDragStart` without keyboard (`onKeyDown`) or `data-agent-action` |
| `transition-latency` | 10 | Transitions/animations `> 150ms` or `scroll-behavior: smooth` without instant/reduced-motion override |
| `prefers-reduced-motion` | 10 | `@media (prefers-reduced-motion: reduce)` or `@adbarc92/agent-ux` import present |
| `labeled-icon-controls` | 10 | Icon-only `<button>`/`<a>` missing `aria-label`, `title`, `data-agent-label`, or text |
| `cursor-free-surface` | 10 | `document.modelContext` / `navigator.modelContext`, `registerAction`, `useAgentAction`, or `data-agent-action` |
| `guarded-destructive-actions` | 10 | Destructive buttons/actions (`delete`, `remove`, `destroy`, `drop`, `reset`, `revoke`, `purge`) guarded by `data-agent-confirm` or `destructive: true` |
| `video-legible-state` | 10 | Explicit `data-agent-state` / `setState()` or paired `aria-live` + `role="status"` / `aria-busy` |
| `no-overlay-traps` | 10 | High `z-index` fixed overlays lacking `role="dialog"` / `aria-modal="true"` |
| `aeo-llms-txt` | 10 | Machine-readable `llms.txt` at repo root, `public/llms.txt`, or `docs/llms.txt` |

---

## React Usage (`@adbarc92/agent-ux/react`)

```tsx
import { AgentUXProvider, useAgentAction, useAgentState, useInstantMode } from "@adbarc92/agent-ux/react";

function Toolbar() {
  const instant = useInstantMode();
  const { setState } = useAgentState();

  useAgentAction({
    id: "doc.save",
    title: "Save Document",
    description: "Persists current draft",
    shortcut: "Mod+S",
    execute: async () => {
      setState("busy", "Saving...");
      await saveDraft();
      setState("done", "Saved");
    },
  });

  return <span data-instant={instant}>Ready</span>;
}

export function App() {
  return (
    <AgentUXProvider>
      <Toolbar />
    </AgentUXProvider>
  );
}
```

## License

MIT. See [LICENSE](LICENSE).
