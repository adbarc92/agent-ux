---
name: agent-ux
description: >-
  Make web applications Skydive-first and cursor-optional while preserving seamless human mouse control.
  Use when adapting or building any web UI for OpenAI Skydive, browser/computer-use agents, WebMCP
  (document.modelContext), or Answer Engine Optimization (AEO).
---

# `agent-ux` — Skydive-First, Human-Supplemental UI/UX

Use this skill whenever you build or adapt a web interface so real-time audio-visual computer-use agents like **OpenAI Skydive** (300+ clicks/min, continuous video + voice) and WebMCP agents can drive it without fighting the OS cursor—while humans can take over with the mouse at any instant.

## 4-Step Workflow

1. **Baseline audit:** Run `npx @adbarc92/agent-ux audit .` to get the 0–100 Skydive Readiness Score and exact `file:line` violations.
2. **Install runtime:** Run `npm install @adbarc92/agent-ux` and initialize once at app startup:
   - Vanilla / Framework-agnostic: `const ux = createAgentUX();`
   - React: wrap root in `<AgentUXProvider>` and register actions via `useAgentAction(...)`.
3. **Fix all flagged rules** using the patterns below (every action must work without the cursor, without breaking mouse interaction).
4. **Re-audit to Grade A:** Run `npx @adbarc92/agent-ux audit . --min-score 90` and verify exit code `0`.

## The 10 Skydive-UX Rules (Bad vs. Good)

| # | Rule | Bad (Cursor-Only) | Good (Skydive-First, Human-Supplemental) |
|---|---|---|---|
| 1 | `no-hover-only-actions` | `.row:hover .actions { opacity: 1; }` | `.row:hover .actions, .row:focus-within .actions { opacity: 1; }` |
| 2 | `no-drag-only-controls` | `<li draggable="true">Task</li>` | Add `onKeyDown` reorder + `data-agent-action="task.move"` |
| 3 | `transition-latency` | `transition: all 400ms;` with no override | Keep `<= 150ms` or mount `createAgentUX()` Instant Mode |
| 4 | `prefers-reduced-motion` | No reduced-motion media query | Add `@media (prefers-reduced-motion: reduce)` or import `@adbarc92/agent-ux` |
| 5 | `labeled-icon-controls` | `<button><svg /></button>` | `<button aria-label="Archive task"><svg /></button>` |
| 6 | `cursor-free-surface` | Click handlers only | `ux.registerAction(...)` (auto-bridges `document.modelContext`) or `data-agent-action="..."` |
| 7 | `guarded-destructive-actions` | `<button>Delete Account</button>` | `<button data-agent-confirm="Permanently delete?">Delete Account</button>` or `destructive: true` |
| 8 | `video-legible-state` | Silent spinner with no completion cue | `ux.setState("busy", "Saving")` → `ux.setState("done", "Saved")` (`data-agent-state` + `aria-live`) |
| 9 | `no-overlay-traps` | Fixed `z-index: 9999` floating widget | Mark dialogs `role="dialog" aria-modal="true"` with `Escape` dismiss |
| 10 | `aeo-llms-txt` | No machine-readable site map | Add `llms.txt` at root, `public/llms.txt`, or `docs/llms.txt` |

## Runtime Cheat Sheet

```ts
import { createAgentUX } from "@adbarc92/agent-ux";

const ux = createAgentUX(); // Cmd+K Command Bar, Alt+/ Key Hints, Instant Mode, WebMCP bridge

ux.registerAction({
  id: "task.delete",
  title: "Delete Task",
  description: "Deletes a task by id with confirmation and undo",
  destructive: true,
  confirmMessage: "Delete this task?",
  inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  undo: () => restoreTask(),
  execute: ({ id }) => deleteTask(String(id)),
});
```

## Non-Negotiable Human-Supplemental Invariants

- Never disable or trap the mouse cursor; human clicks and hovers must continue working normally.
- Keep Key Hints (`Alt+/`) hidden until invoked, and let mouse movement (`> 16px`) dismiss them automatically.
- Keep Instant Mode auto-relaxing when human pacing resumes, and never trigger it from normal typing inside form inputs.
