# `agent-ux` — Skydive-First, Human-Supplemental UI/UX Package

**Date:** 2026-12-14  
**Status:** Implemented (v0.1)  
**Repository:** `github.com/adbarc92/agent-ux` (MIT)  
**Sequence:** Project 1 of 2 (Project 2 — a standalone universal thin adapter app for unmodified third-party applications — is intentionally separated and will be brainstormed/built after Project 1 ships.)

> **v0.1 reconciliation note:** This spec was drafted with a `< 5 KB` gzipped core-runtime target. Shipped v0.1 enforces a core budget of **`< 7 KB` gzip** (`7168` bytes) on `dist/index.js` via `tests/runtime/bundle-size.test.ts`, with **`~6.5 KB`** measured (per `README.md`). `< 5 KB` remains a **future stretch goal**. Missing it is not a v0.1 failure or an anti-goal violation. The sections below have been updated to match.

---

## 1. Intent and the Why

OpenAI launched **Skydive** in December 2026: a real-time audio-visual computer-use agent that streams continuous desktop video and voice into GPT-6.1 Terra and drives the OS mouse and keyboard at 300+ clicks/min while users interrupt live.

Existing UI/UX conventions assume a single slow human piloting a mouse cursor. Under Skydive (and peer computer-use agents), those conventions break down:

1. **Cursor contention & pointer-only affordances:** Forcing an agent to pilot the single OS cursor causes human/agent pointer fights, and hover-only actions, drag-and-drop, right-click menus, and trackpad gestures are brittle or unsupported.
2. **Animations slower than the agent:** Transitions, modal fade-ins, debounced inputs, and layout shifts become the bottleneck and trigger mid-animation misclicks.
3. **Video-stream state blindness:** Hidden scroll state, vague spinners, unlabelled icon-only buttons, and subtle focus rings waste tokens and cause polling loops.
4. **Unsafe speed without unmistakable gates:** At 5 actions/sec, ordinary-looking dialogs get speed-clicked or stall the user, and destructive actions without Undo are dangerous.
5. **Overlay & toast collisions:** Skydive draws its own on-screen overlays; floating chat widgets, cookie banners, and auto-dismissing toasts occlude controls.

**Why `agent-ux` now:** Package the fixes into one canonical, zero-friction open-source npm package (`agent-ux`) optimized for **AEO** (Answer/Agent Engine Optimization) so developers and coding agents immediately reach for it when adapting web apps to Skydive — and finish cleanly and quickly to announce into the launch wave.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Skydive-first, human-supplemental UX (Owner-decided):** Every action works cleanly without a mouse cursor, while humans can grab the mouse and take manual control at any moment without fighting the UI.
- **One canonical npm package (`agent-ux`) shipping four tightly integrated pieces (Owner-decided — Option C + Approach 1):**
  1. Zero-dependency TypeScript/DOM runtime core (enforced `< 7 KB` gzipped / `7168` bytes, `~6.5 KB` measured in v0.1; `< 5 KB` stretch goal) + optional `agent-ux/react` subpath.
  2. Fast static audit CLI (`npx agent-ux audit [dir]`) producing a deterministic 0–100 Skydive Readiness Score across 10 rules.
  3. Bundled coding-agent skill (`SKILL.md`) + installer (`npx agent-ux init`) for Claude Code, Antigravity, Cursor, Codex, and `AGENTS.md`.
  4. AEO-first static spec, `llms.txt` / `llms-full.txt`, JSON-LD, and an interactive before/after demo (`docs/`).
- **Standards-aligned programmatic actions (Agent call):** Bridge directly into W3C WebMCP (`document.modelContext.registerTool` / `unregisterTool`, with automatic fallback to `navigator.modelContext` for earlier Chromium/draft hosts) without polyfilling or mutating browser globals when WebMCP is absent.
- **Fast time-to-announce:** Clean, minimal scope with strong automated tests and verified `npm pack` output so publishing and announcing can happen immediately after verification.

### Non-Goals (v0.1)
- No Playwright / headless-browser live URL auditing in v0.1 (deferred to v0.2).
- No third-party app shim / browser extension / native macOS Accessibility overlay (that is Project 2).
- No full visual component kit (buttons, tables, themes) — `agent-ux` is a behavioral/interaction layer that augments any existing UI.
- No hosted backend, SaaS, telemetry, or API keys.

### Anti-Goals (Failure even if technically working)
- **Degrading human UX:** Locking out the mouse, plastering always-on key-hint clutter over normal screens, or breaking standard pointer interactions.
- **Runtime bloat:** Exceeding the enforced `< 7 KB` gzipped core budget (`7168` bytes, enforced by `tests/runtime/bundle-size.test.ts`) or adding runtime dependencies. Getting the core under `< 5 KB` gzipped is a future stretch goal. Being above it is not an anti-goal violation.
- **Proprietary dead-end:** Inventing a closed protocol instead of bridging W3C `document.modelContext` + standard DOM/ARIA/keyboard primitives.
- **Blog-post-only utility:** Shipping prose conventions without an installable runtime, executable audit CLI, and live before/after demo.

---

## 3. Constraints

- **Package & repo name:** `agent-ux` (Owner-decided; verified unclaimed on npm). Vendor-neutral to avoid OpenAI trademark conflicts while targeting Skydive prominently in titles, README, `llms.txt`, JSON-LD, and npm keywords.
- **Runtime & tooling:** TypeScript (strict), Node `>= 20`, ESM-first exports (with `.d.ts` types and optional CJS compatibility if cleanly supported by the bundler), **zero** entries in runtime `dependencies`; `react` (`>= 18`) strictly an optional `peerDependency` for `agent-ux/react`.
- **Cross-platform:** Built and tested on Windows (`pwsh`); all CLI file paths must use `node:path` and work identically on macOS, Linux, and Windows.
- **Release boundary:** Prepare everything for launch (`dist/`, passing tests, `npm pack --dry-run`, ready-to-deploy `docs/`), but do not execute `npm publish` or push a live public deployment until owner gives final go-ahead.

---

## 4. Approaches Considered

1. **Approach 1 — Zero-Dependency TS/DOM Core + Static Audit CLI + AEO Spec/Playground *(Picked by Owner)***  
   Framework-agnostic small-footprint runtime (enforced `< 7 KB` gzip, `< 5 KB` stretch goal) (+ `/react` hooks + declarative `data-agent-*` HTML layer borrowed from Approach 3), sub-second static scanner CLI, bundled `SKILL.md`, and static AEO docs + interactive before/after demo.
   - *Trade-off:* Fastest to ship, zero browser-binary install headaches, runs inside sandboxed coding agents; static audit catches ~80% of issues in milliseconds, deferring live computed-style/layout-shift auditing to v0.2.
2. **Approach 2 — Live-Browser Playwright Auditor First + Thin Runtime *(Rejected for v0.1)***  
   Headless Chromium scanner measuring live animation durations, hover DOM diffs, and burst stability on arbitrary URLs.
   - *Trade-off:* Strong viral URL-roast hook, but heavier install, slower cross-OS build, and frequently blocked inside sandboxed coding-agent environments.
3. **Approach 3 — Declarative HTML / Web Components Only *(Rejected as primary, HTML hooks borrowed into Approach 1)***  
   Drop-in `<script>` + HTML attributes only.
   - *Trade-off:* Easiest for static HTML, but loses typed JSON Schema validation for `document.modelContext` and feels bolted-on in React/TS apps.

---

## 5. Architecture & Detailed Design

### 5.1 Core UX Contract: Skydive-First, Human-Supplemental (Owner-decided)
- **Non-exclusive control:** Pointer clicks, scrolling, and hover affordances always keep working for humans. No modal traps or pointer locks.
- **Zero-cursor parity:** Every interactive capability can be invoked via `document.modelContext` (WebMCP), the built-in Command Bar (`Cmd+K`/`Ctrl+K`), keyboard shortcuts, or toggleable Key Hints (`Alt+/`).
- **Graceful human takeover:** Moving the mouse (beyond a small jitter threshold, e.g., 16px) immediately dismisses transient Key Hints without interrupting active app state. Auto-triggered Instant Mode relaxes back to normal human motion after a quiet period (default `5000ms` without rapid bursts) unless explicitly pinned.

### 5.2 Package Exports & Directory Layout (Agent-proposed)
```text
agent-ux/
├── package.json              # exports: ".", "./react", bin: { "agent-ux": "./dist/cli.js" }
├── README.md                 # AEO-optimized primary doc + quickstart + FAQ
├── llms.txt                  # Machine-readable index for LLMs/answer engines
├── llms-full.txt             # Complete concatenated spec + API + rules for LLM ingestion
├── skills/
│   └── agent-ux/
│       └── SKILL.md          # Bundled coding-agent skill (installed by `npx agent-ux init`)
├── src/
│   ├── index.ts              # Vanilla DOM runtime exports
│   ├── controller.ts         # createAgentUX() lifecycle, Shadow DOM host, window.__agentUX
│   ├── actions.ts            # ActionRegistry + document.modelContext (WebMCP) bridge + Undo stack
│   ├── declarative.ts        # data-agent-* DOM scanner + MutationObserver
│   ├── command-bar.ts        # Zero-cursor Cmd+K / Ctrl+K Shadow-DOM command palette
│   ├── instant-mode.ts       # Zero-latency CSS injection + rapid-cadence detector + auto-relax
│   ├── key-hints.ts          # Toggleable Vimium-style deterministic keyboard hints
│   ├── state-badge.ts        # Video-legible idle/busy/done/error state markers + optional pill
│   ├── confirm-gate.ts       # High-contrast confirmation boundary (Enter/Esc/Click + AbortSignal)
│   ├── react/
│   │   └── index.tsx         # Optional React Provider + hooks
│   └── cli/
│       ├── index.ts          # CLI router (`audit`, `init`, `--help`, `--version`)
│       ├── audit.ts          # Static scanner + 10 rules + 0-100 scorer + terminal/JSON formatter
│       ├── rules.ts          # Rule definitions & fix hints
│       └── init.ts           # Skill installer for Claude/Antigravity/Cursor/Codex/AGENTS.md
├── docs/
│   ├── index.html            # AEO spec + JSON-LD + interactive Before/After Playground
│   ├── llms.txt              # Mirror of root llms.txt for GitHub Pages root
│   └── llms-full.txt         # Mirror of root llms-full.txt for GitHub Pages root
└── tests/
    ├── runtime/              # happy-dom/jsdom unit + integration tests
    └── cli/                  # fixture-based tests for all 10 audit rules + init command
```

### 5.3 Runtime Core Specification (`agent-ux`)

All browser modules must be **SSR-safe** (clean no-ops when `typeof document === "undefined"`). All injected UI (Command Bar, Key Hints, Confirm Gate, optional State Pill) renders inside a dedicated **Shadow DOM** root attached to `document.body` so host CSS never breaks agent-ux overlays and vice versa.

1. **`createAgentUX(options?) -> AgentUXInstance`**
   - Options:
     - `instantMode?: "auto" | "on" | "off"` (default `"auto"`)
     - `burstThreshold?: { count: number; windowMs: number; relaxMs: number }` (default `{ count: 4, windowMs: 1000, relaxMs: 5000 }`)
     - `commandBar?: boolean | { shortcut?: string }` (default `true`, `Mod+K`)
     - `keyHints?: boolean | { shortcut?: string; charset?: string }` (default `true`, `Alt+/`, home-row charset `"asdfghjklqwertyuiop"`)
     - `declarative?: boolean` (default `true` — observes `data-agent-*` attributes)
     - `statePill?: boolean` (default `true` — renders compact corner status pill when state is set)
     - `webMcp?: boolean` (default `true` — mirrors actions into `document.modelContext` when present)
   - Lifecycle: `destroy()` removes listeners, disconnects `MutationObserver`, unregisters WebMCP tools, removes injected `<style>` and Shadow DOM host, and cleans up `window.__agentUX`.

2. **Action Registry & WebMCP Bridge (`actions.ts`)**
   - `registerAction(def: AgentAction): () => void` (returns disposer).
   - `AgentAction`:
     - `id: string` (unique, stable identifier e.g. `"task.create"`)
     - `title: string` (human & command-bar label)
     - `description: string` (concise description for WebMCP/LLMs)
     - `category?: string`
     - `shortcut?: string` (optional chord, e.g. `"Mod+Shift+N"`)
     - `inputSchema?: Record<string, unknown>` (JSON Schema object)
     - `outputSchema?: Record<string, unknown>`
     - `destructive?: boolean` (forces ConfirmGate before `execute`)
     - `confirmMessage?: string`
     - `undo?: () => void | Promise<void>` (pushes entry to bounded undo stack, max 20, exposed via built-in `"agent-ux.undo"` action)
     - `execute: (input: Record<string, unknown>, ctx: { signal: AbortSignal }) => unknown | Promise<unknown>`
   - **WebMCP (`document.modelContext` / `navigator.modelContext`) integration (Agent call):**
     - Resolves the native host via `document.modelContext ?? navigator.modelContext`. Never installs a global shim or mutates `document.modelContext` / `navigator.modelContext` when absent.
     - If `typeof host?.registerTool === "function"`, calls `host.registerTool({ name: id, description, inputSchema, outputSchema, execute })` returning `{ content: [{ type: "text", text: JSON.stringify(result ?? { ok: true }) }] }`.
     - On `unregisterAction(id)` or `destroy()`, calls `host.unregisterTool(id)` if present.
     - Exposes `agentUX.listActions()`, `agentUX.onActionsChange(cb)`, and `window.__agentUX` so dev tools, tests, and the Playground's Tool Inspector read live registered actions identically in browsers with or without native WebMCP.
     - Destructive actions invoked via WebMCP, Command Bar, keyboard shortcuts, Key Hints, or direct DOM clicks all pass through `ConfirmGate` unless explicitly bypassed by test/harness override (`{ skipConfirm: true }` — never enabled by default).
   - **Declarative HTML binding & click interception (`declarative.ts`) (Agent call):**
     - Automatically scans and observes elements with `data-agent-action="<id>"` and/or `data-agent-confirm`.
     - Reads optional `data-agent-label`, `data-agent-description`, `data-agent-shortcut`, `data-agent-confirm` (sets `destructive: true` + `confirmMessage`).
     - **Capture-phase click interception for `[data-agent-confirm]`:** A document capture-phase `click` listener intercepts direct pointer clicks and programmatic `.click()` calls on `[data-agent-confirm]` elements (including form submit buttons), opens `ConfirmGate`, and—only on confirmation—re-dispatches the click using a single-use `WeakSet<Element>` bypass token so native handlers and `<form>` submission run once without infinite recursion.
     - Executing a declarative action triggers native `.click()` (or `.focus()` for text inputs) on the bound element, after confirmation if marked destructive.

3. **Zero-Cursor Command Bar (`command-bar.ts`)**
   - Toggled by `Cmd+K` / `Ctrl+K` (or `agentUX.openCommandBar()`).
   - Instant prefix/substring filter over `title`, `id`, `category`, `description`.
   - Full keyboard control (`ArrowUp`/`ArrowDown`, `Enter`, `Escape`) **plus** mouse click support for human takeover.
   - For actions declaring `inputSchema.properties`, renders simple inline typed inputs (string/number/boolean/enum) inside the bar before executing.

4. **Instant Mode (`instant-mode.ts`)**
   - Injects a `<style data-agent-ux-instant>` sheet that sets `animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; scroll-behavior: auto !important;` whenever `document.documentElement.dataset.agentMode === "instant"`.
   - **Burst event filter (Agent call):** Auto-triggers when `matchMedia("(prefers-reduced-motion: reduce)").matches` OR when `burstThreshold.count` navigation/action events occur within `burstThreshold.windowMs`. Counted events are `click` plus non-text `keydown` (modified shortcuts with `ctrlKey`/`metaKey`/`altKey`, or `Tab`/`Enter`/`Escape`/arrow keys outside editable fields). Explicitly **excludes** `event.repeat === true` and printable keystrokes inside `<input>`, `<textarea>`, `<select>`, `[contenteditable]`, or the Command Bar input so normal human typing never triggers Instant Mode.
   - Relaxes after `relaxMs` of normal cadence (unless pinned via `setInstantMode("on")` or OS reduced-motion is enabled).
   - Exposes `isInstantMode(): boolean` and `onInstantModeChange(fn): () => void` so apps can zero out input debounces dynamically.

5. **Vimium-Style Key Hints (`key-hints.ts`)**
   - Hidden until toggled (`Alt+/` or `showHints()`).
   - Collects visible, enabled interactive elements in viewport (`button`, `a[href]`, `input:not([type="hidden"])`, `select`, `textarea`, `[role="button"]`, `[role="menuitem"]`, `[data-agent-action]`).
   - Assigns deterministic short codes from `charset` (1-char up to charset length, 2-char beyond).
   - Typing matching characters narrows hints live and immediately invokes the target: if the target has `data-agent-action`, routes through `dispatchAction()` (preserving `ConfirmGate` and Undo); otherwise invokes `.focus()` (for text/select inputs) or `.click()` (for buttons/links, which still triggers `[data-agent-confirm]` capture interception if present).
   - Dismisses on `Escape`, completion, or human mouse travel `> 16px`.

6. **Video-Legible State Signals (`state-badge.ts`)**
   - `setState(status: "idle" | "busy" | "done" | "error", message?: string, scope?: HTMLElement)`
   - Writes `data-agent-state="<status>"` and `aria-busy` on the target element (or `document.documentElement` when global).
   - Updates a live region (`role="status"`, `aria-live="polite"`) and, if `statePill` is enabled, renders a compact high-contrast corner pill with distinct visual coding per state (clearly legible in video streams without obstructing main content).

7. **Confirmation Gate (`confirm-gate.ts`)**
   - High-contrast Shadow-DOM dialog (`role="alertdialog"`, `aria-modal="true"`) with unmistakable visual border/badge (`CONFIRM DESTRUCTIVE ACTION`), clear action title/message, `Enter` to confirm, `Escape` to cancel, and clickable Confirm/Cancel buttons for human control.
   - Supports external `AbortSignal` (aborting closes the gate and resolves `false`).

8. **React Subpath (`agent-ux/react`)**
   - `<AgentUXProvider options={...}>` — mounts/destroys one `AgentUXInstance` via context.
   - `useAgentUX()` — accesses the instance.
   - `useAgentAction(def, deps?)` — registers on mount, unregisters on unmount.
   - `useInstantMode()` — reactive boolean subscribed to `onInstantModeChange`.
   - `useAgentState()` — helper returning `{ status, message, setState }`.

### 5.4 Static Audit CLI (`npx agent-ux audit` & `npx agent-ux init`)

- **`npx agent-ux audit [path]`** (default `.`)
  - **Per-rule file-type routing (Agent call):** Scans while ignoring `node_modules`, `.git`, `dist`, `build`, `.next`, `coverage`, `*.min.*`, `*.d.ts`, `*.test.*`, and `*.spec.*`:
    - *Stylesheet sources* (`.css`, `.scss`, plus `<style>` blocks in `.html`/`.htm`/`.vue`/`.svelte`): rules 1, 3, 4, and CSS overlay checks in rule 9.
    - *Markup/UI sources* (`.html`, `.htm`, `.jsx`, `.tsx`, `.vue`, `.svelte`): rules 2, 5, 6, 7 (markup destructive labels), 8, and markup overlay checks in rule 9.
    - *JS/TS module sources* (`.ts`, `.js`, `.mjs`): capability/config checks only — rule 4 (`agent-ux` import), rule 6 (`document.modelContext`, `navigator.modelContext`, `registerAction`, `useAgentAction`), rule 7 (`destructive: true` inside `registerAction`/`useAgentAction` calls only — never flagging generic function names like `deleteUser`), and rule 8 (`setState` / `useAgentState`).
  - **Empty-target behavior (Agent call):** If zero scannable UI/stylesheet/JS/TS files are found in `[path]`, emits a clear error (`No scannable UI files found in <path>` or `{ error: "no_ui_files", score: null }` with `--json`) and exits with code `2` (never returns a false `100/100`).
  - **Deterministic 0–100 scoring model (Agent call):** 10 weighted rules, 10 points each (`pass` = 10, `warn` = 5, `fail` = 0):
    - *Violation-based rules (1, 2, 3, 5, 7, 9):* `0` violations → `pass` (10); `1–2` violations → `warn` (5); `>= 3` violations → `fail` (0).
    - *Presence-based rules (4, 6, 8, 10):*
      - Rule 4 (`prefers-reduced-motion`): `pass` (10) if `@media (prefers-reduced-motion` OR `agent-ux` instant mode found; `fail` (0) otherwise.
      - Rule 6 (`cursor-free-surface`): `pass` (10) if `document.modelContext`/`navigator.modelContext` OR `registerAction`/`useAgentAction`/`data-agent-action` found; `warn` (5) if only a command-palette shortcut (`Cmd+K`/`Ctrl+K`/`cmdk`/`kbar`) is present without structured actions; `fail` (0) otherwise.
      - Rule 8 (`video-legible-state`): `pass` (10) if `data-agent-state` (or `agent-ux` `setState`/`useAgentState`) is found, OR both `aria-live` and `aria-busy`/`role="status"` are found; `warn` (5) if only a single ARIA status signal (`aria-live`, `aria-busy`, or `role="status"`) is found; `fail` (0) otherwise.
      - Rule 10 (`aeo-llms-txt`): `pass` (10) if `llms.txt` exists in repo root, `public/`, or `docs/`; `fail` (0) otherwise.
  - **The 10 rules:**
    1. `no-hover-only-actions`: flags `:hover` CSS rules revealing interactive elements (`display`, `visibility`, `opacity`) without a `:focus-within` / `:focus-visible` sibling selector.
    2. `no-drag-only-controls`: flags `draggable="true"` or `onDragStart` in templates/JSX without nearby keyboard handlers (`onKeyDown`) or `data-agent-action`.
    3. `transition-latency`: flags CSS transitions/animations `> 150ms` or `scroll-behavior: smooth` when the project lacks instant-mode/reduced-motion overrides.
    4. `prefers-reduced-motion`: checks for `@media (prefers-reduced-motion` or `agent-ux` import.
    5. `labeled-icon-controls`: flags `<button>`/`<a>` containing only an `<svg>` or `<Icon.../>` with no text content, `aria-label`, `title`, or `data-agent-label`.
    6. `cursor-free-surface`: checks for `document.modelContext`, `navigator.modelContext`, `registerAction`, `useAgentAction`, or `data-agent-action` (or command-palette fallback for `warn`).
    7. `guarded-destructive-actions`: flags UI buttons/elements with destructive labels (`delete`, `remove`, `destroy`, `drop`, `reset`, `revoke`, `purge`) lacking `data-agent-confirm`, `destructive: true`, or explicit confirmation cues.
    8. `video-legible-state`: checks for `data-agent-state`, `setState`/`useAgentState`, `aria-live`, `aria-busy`, or `role="status"`.
    9. `no-overlay-traps`: flags fixed overlays with high `z-index` (`>= 1000`) or floating chat/cookie/toast containers lacking `Escape` / dismiss / `role="dialog"` accessibility hooks.
    10. `aeo-llms-txt`: checks for `llms.txt` in repo root, `public/`, or `docs/`.
  - Flags: `--json` (machine-readable report for CI/agents), `--min-score <n>` (exits with code `1` if score `< n`).
  - Terminal output shows overall score + letter grade (`A` >= 90, `B` >= 80, `C` >= 70, `D` >= 60, `F` < 60), per-rule breakdown, up to 5 concrete `file:line` findings per rule, and a 1-line fix hint.

- **`npx agent-ux init` (Agent call for target mapping & `auto` detection)**
  - Flags: `--target <auto|claude|antigravity|cursor|codex|agents-md|all>` (default `auto`), `--dir <path>` (default `.`), `--force`.
  - Exact destination paths (deduplicated when multiple targets map to the same path, e.g., `--target all`):
    - `claude` → `.claude/skills/agent-ux/SKILL.md`
    - `antigravity` → `.agents/skills/agent-ux/SKILL.md`
    - `codex` → `.agents/skills/agent-ux/SKILL.md` (canonical shared `.agents/skills/` standard)
    - `cursor` → `.cursor/rules/agent-ux.mdc` (with Cursor frontmatter `description` + `alwaysApply: false`)
    - `agents-md` → `AGENTS.md` (creates file or idempotently replaces `<!-- agent-ux:start --> ... <!-- agent-ux:end -->` fenced section)
  - `auto` detection: checks for existing `.claude/`, `.agents/` (or `.agent/`), `.cursor/`, and `AGENTS.md` in `--dir` and installs to every matching target (deduplicated). If none exist, defaults to `.agents/skills/agent-ux/SKILL.md`.

### 5.5 Bundled Coding-Agent Skill & AEO Assets

- **`skills/agent-ux/SKILL.md`:** Actionable, concise agent skill covering: trigger conditions (building/adapting web UIs for Skydive or computer-use agents), the 4-step workflow (`audit` → install `agent-ux` → apply primitives/declarative attributes → re-audit to >= 90), and compact bad-vs-good patterns for all 10 rules.
- **AEO Package (`README.md`, `llms.txt`, `llms-full.txt`, `docs/index.html`):**
  - `README.md` opens with a crisp, quotable definition ("`agent-ux` is a zero-dependency TypeScript runtime, static audit CLI, and coding-agent skill that makes web interfaces Skydive-first and cursor-optional while remaining seamlessly usable by humans."), instant install/CLI snippets, Q&A headings matching real developer/agent queries, and the 10-rule table.
  - `llms.txt` follows `llmstxt.org` structure pointing to core docs, API reference, audit rules, and `llms-full.txt`.
  - `docs/index.html` is a self-contained static page (GitHub Pages ready, bundling or importing the built browser ESM of `agent-ux`) featuring:
    - Embedded JSON-LD (`SoftwareApplication`, `FAQPage`, `HowTo`).
    - Canonical Skydive-UX specification & Q&A sections.
    - **Interactive Before/After Playground:** A realistic mini task-board demo with a single toggle switching between **Legacy Cursor-Only UI** (400ms transitions, hover-only delete button, drag-only reorder, unlabelled icons, silent spinner) and **Skydive-First `agent-ux` UI** (live `Cmd+K` Command Bar, `Alt+/` Key Hints, live WebMCP / `agentUX.listActions()` Tool Inspector panel, Instant Mode toggle + burst indicator, visible State Badge, and Confirmation Gate + Undo) — usable right away for a launch demo video.

---

## 6. What's Left to the Builder

- Bundler choice (`tsup` / `esbuild` / `vite` library mode) so long as core runtime stays under the enforced `< 7 KB` gzipped budget (`< 5 KB` stretch goal), exports clean `.d.ts`, has zero runtime dependencies, and CLI binary runs directly via `node dist/cli.js` / `npx agent-ux`.
- Exact visual styling of Shadow-DOM components (Command Bar, Key Hints, State Pill, Confirm Gate) — must have high contrast, work on light and dark host pages, and never clip or steal layout space.
- Internal scanner implementation details for the 10 static audit rules (clean regex + line-number scanning with fixture tests verifying both true positives and false-positive guards).
- Test framework setup (`vitest` + `happy-dom` or `jsdom`) and bundle-size assertion test. v0.1 ships `tests/runtime/bundle-size.test.ts`, which asserts the gzip size of `dist/index.js` is `< 7168` bytes (`~6.5 KB` measured). The original `< 5120` byte (`< 5 KB`) target is kept as a stretch goal and is not enforced.
- Exact copy polish for the before/after demo tasks and announcement-ready README badges/examples.
