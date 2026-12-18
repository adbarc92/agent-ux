# `agent-ux` Status

As of `c84bd48` (2026-12-18, PRs #1–#8 merged). Plan: [`ROADMAP.md`](./ROADMAP.md). Graph: [`work-graph.json`](./work-graph.json).

## State summary

v0.1 and the optional v0.2 live-URL Playwright auditor are **implemented, tested, and ready for launch authorization**. Cross-platform CI (Ubuntu/Windows x Node 20/22/24), gated GitHub Pages workflow, spec reconciliation, playground redesign, and owner visual smoke (`P-demo-smoke`) are all complete on `main`. The only remaining open nodes are the owner launch gate (`G-v01-launch`) and public npm/Pages publish (`P-v01-publish`).

## What is built

- **Runtime** (`src/`): `createAgentUX()` controller; action registry with the WebMCP bridge (`document.modelContext`, falling back to `navigator.modelContext`, no polyfill); declarative `data-agent-*` bindings with confirm interception; Cmd/Ctrl+K Command Bar; Alt+/ Key Hints; Instant Mode with burst detection and auto-relax; video-legible state badge; ConfirmGate plus bounded Undo. Zero runtime `dependencies`; SSR-safe Shadow DOM rendering.
- **React** (`agent-ux/react`): `AgentUXProvider`, `useAgentUX`, `useAgentAction`, `useInstantMode`, `useAgentState`.
- **CLI** (`dist/cli.js`):
  - `audit [dir]`: 10 static rules and a 0-100 score with grades A-F (`--json`, `--min-score`).
  - `audit <url>` (`V2-auditor`, PR #6): optional live-URL Playwright auditor loaded via dynamic import (zero impact on `dist/index.js` or runtime `dependencies`).
  - `init`: installs the skill for supported coding agents or `AGENTS.md`.
- **Docs & Playground**: README Q&A, `llms.txt` / `llms-full.txt` (mirrored in `docs/`), and `docs/index.html` redesigned as a technical monograph with Before/After Playground (PR #7).
- **CI & Pages** (PR #3): `.github/workflows/ci.yml` (`npm ci`, `npm run check`, `npm pack --dry-run` across Ubuntu/Windows x Node 20/22/24) and `.github/workflows/pages.yml` (gated behind `vars.PAGES_ENABLED == 'true'`).

## Verification

- `npm run check` (typecheck + `tsup` build + `vitest run`): 9/9 test files passing (`89 passed | 4 skipped`), including the `< 7168 B` gzip bundle gate (`dist/index.js`) and zero runtime `dependencies` check.
- `npm pack --dry-run`: clean `agent-ux-0.1.0.tgz` (11 files, 30.6 kB).
- `P-demo-smoke`: completed 2026-12-17 and marked `done` in `docs/work-graph.json` (PR #8).

## Next actions

| Who | Node | Notes |
|---|---|---|
| Owner | `G-v01-launch` | Ready in Owner queue. Option A: publish `agent-ux@0.1.0` and enable Pages. Option B: hold. |
| Owner | `P-v01-publish` | Blocked on `G-v01-launch`; `undo: hard` (`npm publish`, tag `v0.1.0`, live Pages). |

## Constraints

- **K1**: Public MIT repo. Zero private repo references, private planning weights, personal targets, or absolute local filesystem paths.
- **K2**: Zero runtime dependencies, and `npm run check` must pass, including the bundle gate (`< 7168 B` gzip).
- **K3**: No `npm publish` and no live Pages until `G-v01-launch` is approved.

## Session log

### 2026-12-18 — Work-graph sync (`#8`) & STATUS refresh
- Merged PR #8 (`c84bd48`): marked `P-demo-smoke` `done` in `docs/work-graph.json` and re-rendered `docs/work-graph.md` (`G-v01-launch` now `ready` in Owner queue); verified `npm run check` (89 passed, 4 skipped) and `npm pack --dry-run`.
- Reconciled `docs/STATUS.md` from `c2c813f` to `c84bd48` across PRs #1–#8.

### 2026-12-16 — v0.2 live-URL Playwright auditor (`#4`, `#6`) & monograph playground (`#7`)
- Merged v0.2 design spec (`#4`), optional Playwright live-URL auditor (`#6`), and `docs/index.html` technical monograph redesign (`#7`).

### 2026-12-16 — CI/Pages workflows (`#3`) & docs reconciliation (`#2`)
- Merged cross-platform CI matrix + gated Pages workflow (`#3`, 6/6 green) and reconciled v0.1 bundle-size gate + scrubbed local paths (`#2`).
