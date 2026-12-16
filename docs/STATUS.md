# `agent-ux` Status

As of `c2c813f` (2026-12-15). Plan: [`ROADMAP.md`](./ROADMAP.md). Graph: [`work-graph.json`](./work-graph.json).

## Summary

v0.1 is **feature-complete and unpublished**. The runtime, React subpath, audit CLI, skill installer, AEO docs, and playground are all implemented, with tests. Before launch, the repo still needs CI, a docs reconcile, an owner browser check of the playground, and owner approval to publish.

## What is built (v0.1)

- **Runtime** (`src/`): `createAgentUX()` controller; action registry with the WebMCP bridge (`document.modelContext`, falling back to `navigator.modelContext`, no polyfill); declarative `data-agent-*` bindings with confirm interception; Cmd/Ctrl+K Command Bar; Alt+/ Key Hints; Instant Mode with burst detection and auto-relax; video-legible state badge; ConfirmGate plus bounded Undo. Everything is SSR-safe and rendered in Shadow DOM.
- **React** (`agent-ux/react`): `AgentUXProvider`, `useAgentUX`, `useAgentAction`, `useInstantMode`, `useAgentState`.
- **CLI** (`dist/cli.js`):
  - `audit [dir]`: 10 static rules and a 0-100 score with grades A-F; supports `--json` and `--min-score`; exits with code 2 when no UI files are found.
  - `init`: installs the skill for Claude Code, Antigravity, Codex, Cursor, or `AGENTS.md`.
- **Skill**: `skills/agent-ux/SKILL.md`.
- **AEO**: README Q&A, `llms.txt` / `llms-full.txt` (mirrored in `docs/`), `docs/index.html` with JSON-LD and the Before/After Playground.
- **Tests**: 8 vitest files covering runtime, overlays, React, CLI audit/init, the bundle gate, and AEO. The audit of `docs/` must score >= 90 (grade A).

## Verification

- `npm run check` runs typecheck, then the tsup build, then `vitest run`.
- **I did not re-run it while writing these docs.** Run `npm run check` locally to confirm. `P-ci-pages` will make this check automatic.
- The bundle gate enforces `dist/index.js` < 7168 B gzip. The README reports ~6.5 KB.
- A test enforces zero runtime `dependencies`. React is an optional peer dependency.
- The playground has **not** been visually checked in a real browser by the owner.

## Gaps and drift

1. **No CI.** `.github/` does not exist, so cross-platform checks and `npm pack --dry-run` are not automated. Fix: `P-ci-pages`.
2. **The spec is stale.** Its status still says *Draft*. The spec and plan say `< 5 KB`, but the test enforces `< 7 KB`. Fix: `P-docs-reconcile`.
3. **K1 issue: local paths in public docs.** The spec and plan contain absolute local filesystem paths. Pages would publish all of `docs/`, including `docs/superpowers/`. Fix: scrub them in `P-docs-reconcile` before `G-v01-launch`.
4. **Not launched.** The package is not on npm and Pages is not enabled. Path: `G-v01-launch`, then `P-v01-publish`.
5. **v0.2 live-URL auditor not started.** It was deferred by the spec. Path: `V2-spec`, then `V2-auditor`.

## Next actions

| Who | Node | Notes |
|---|---|---|
| Agent | `P-ci-pages` | Autonomous, size S, no dependencies |
| Agent | `P-docs-reconcile` | Autonomous, size S, no dependencies. Do before the gate (K1). |
| Agent | `V2-spec` | Autonomous, size S, no dependencies |
| Owner | `P-demo-smoke` | Browser check; soft input to the gate |
| Owner | `G-v01-launch` | Option A: publish 0.1.0 and enable Pages. Option B: hold. |
| Owner | `P-v01-publish` | After the gate; cannot be undone |
| Agent | `V2-auditor` | After `V2-spec`; keep off `main` until 0.1.0 ships |

The first three can run in parallel because their writes don't overlap.

## Constraints

- **K1**: Public MIT repo. No private repo references, personal targets, or local paths.
- **K2**: Zero runtime dependencies, and `npm run check` must pass, including the bundle gate.
- **K3**: No `npm publish` and no live Pages until `G-v01-launch` is approved.

## Decisions log

- No owner decisions recorded yet for `P-demo-smoke` or `G-v01-launch`.
