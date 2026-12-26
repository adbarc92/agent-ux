# `agent-ux` Status

As of `7490700` + pre-launch hardening (2026-12-24, PRs #1–#16 merged). Plan: [`ROADMAP.md`](./ROADMAP.md). Security model: [`SECURITY.md`](./SECURITY.md). Graph: [`work-graph.json`](./work-graph.json).

## State summary

v0.1 and the optional v0.2 live-URL Playwright auditor are **implemented, hardened, tested, and packaged under `@adbarc92/agent-ux`**. Cross-platform CI (Ubuntu/Windows x Node 20/22/24), gated GitHub Pages workflow, spec reconciliation, playground redesign, owner visual smoke (`P-demo-smoke`), Wave 4 CLI audit/validation fixes (PR #10), MIT license alignment (PR #14/#15), scoped npm package rename (`@adbarc92/agent-ux`), SSRF/parser/perf hardening, and Atlas v2 shadow Forms are complete. Only owner Tier-2 approval and publish (`G-v01-launch`, `P-v01-publish`: `npm publish --access public`, tag `v0.1.0`, `PAGES_ENABLED=true`) remain.

## What is built

- **Runtime** (`src/`): `createAgentUX()` controller; action registry with the WebMCP bridge (`document.modelContext`, falling back to `navigator.modelContext`, no polyfill); declarative `data-agent-*` bindings with confirm interception; Cmd/Ctrl+K Command Bar; Alt+/ Key Hints; Instant Mode with burst detection and auto-relax; video-legible state badge; ConfirmGate plus bounded Undo. Zero runtime `dependencies`; SSR-safe Shadow DOM rendering.
- **React** (`@adbarc92/agent-ux/react`): `AgentUXProvider`, `useAgentUX`, `useAgentAction`, `useInstantMode`, `useAgentState`.
- **CLI** (`dist/cli.js`):
  - `audit [dir]`: 10 static rules and a 0-100 score with grades A-F (`--json`, `--min-score`).
  - `audit <url>` (`V2-auditor`, PR #6; hardened in PR #10): optional live-URL Playwright auditor (`--timeout`, `--wait-until`, `--viewport`) loaded via dynamic import. Playwright is an optional peer dependency, never bundled (zero impact on `dist/index.js` or runtime `dependencies`).
  - `init`: installs the skill for supported coding agents or `AGENTS.md`.
- **Docs & Playground**: README Q&A, `llms.txt` / `llms-full.txt` (mirrored in `docs/`), and `docs/index.html` redesigned as a technical monograph with Before/After Playground (PR #7).
- **CI & Pages** (PR #3): `.github/workflows/ci.yml` (`npm ci`, `npm run check`, `npm pack --dry-run` across Ubuntu/Windows x Node 20/22/24) and `.github/workflows/pages.yml` (gated behind `vars.PAGES_ENABLED == 'true'`).

## Verification

- Verified 2026-12-21 on `feat/scoped-npm-and-launch-prep`: `npm run check` (typecheck + `tsup` build + `vitest run`) passed 10/10 test files (`133 passed | 4 skipped (137)`), including `tests/cli/audit-regressions.test.ts`, the `< 7168 B` gzip bundle gate (`dist/index.js`), and zero runtime `dependencies` check; `npm pack --dry-run` produced a clean `adbarc92-agent-ux-0.1.0.tgz` (11 files, 32.8 kB packed / 105.9 kB unpacked).
- `P-demo-smoke`: completed 2026-12-17 and marked `done` in `docs/work-graph.json` (PR #8).

## Next actions

| Who | Node | Notes |
|---|---|---|
| Owner | `G-v01-launch` | Ready in Owner queue. Scoped package `@adbarc92/agent-ux` prepared to resolve the unscoped `agent-ux` npm collision. Confirm `@adbarc92/agent-ux` and approve Tier-2 publish. |
| Owner | `P-v01-publish` | Blocked on `G-v01-launch`; `undo: hard` (`npm publish --access public`, tag `v0.1.0`, `gh variable set PAGES_ENABLED --body true`). |

## Constraints

- **K1**: Public MIT repo. Zero private repo references, private planning weights, personal targets, or absolute local filesystem paths.
- **K2**: Zero runtime dependencies, and `npm run check` must pass, including the bundle gate (`< 7168 B` gzip).
- **K3**: No `npm publish` and no live Pages until `G-v01-launch` is approved.

## Session log

### 2026-12-21 — Scoped npm prep (`@adbarc92/agent-ux`) & `alex-voice` README polish (license reverted to MIT in PR #14)
- Resolved the unscoped `agent-ux` npm collision by scoping to `@adbarc92/agent-ux` across `package.json`, `package-lock.json`, CLI hints/rules, `README.md`, `llms.txt` / `llms-full.txt` (+ `docs/` mirrors), `docs/index.html`, `skills/agent-ux/SKILL.md`, and tests (`133 passed | 4 skipped`, `adbarc92-agent-ux-0.1.0.tgz` clean).
- Cleaned `alex-voice` prose; license docs aligned to `MIT` after PR #14.

### 2026-12-19 — STATUS sync (`#9`), Wave 4 CLI fixes (`#10`) & launch-readiness docs
- Merged PR #9 (`27f66a6`): synced `docs/STATUS.md` through PR #8.
- Merged PR #10 (`e87c041`): resolved 6 Codex Wave 4 CLI audit and validation bugs; added `tests/cli/audit-regressions.test.ts`.
- Docs polish: documented `audit <url>` flags and the optional Playwright peer in `llms.txt` / `docs/llms.txt`; marked the v0.2 spec `Implemented`; recorded the npm name blocker on `G-v01-launch` / `P-v01-publish`.

### 2026-12-18 — Work-graph sync (`#8`) & STATUS refresh
- Merged PR #8 (`c84bd48`): marked `P-demo-smoke` `done` in `docs/work-graph.json` and re-rendered `docs/work-graph.md` (`G-v01-launch` now `ready` in Owner queue); verified `npm run check` (89 passed, 4 skipped) and `npm pack --dry-run`.
- Reconciled `docs/STATUS.md` from `c2c813f` to `c84bd48` across PRs #1–#8.

### 2026-12-16 — v0.2 live-URL Playwright auditor (`#4`, `#6`) & monograph playground (`#7`)
- Merged v0.2 design spec (`#4`), optional Playwright live-URL auditor (`#6`), and `docs/index.html` technical monograph redesign (`#7`).
