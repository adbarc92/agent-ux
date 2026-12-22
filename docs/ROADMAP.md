# `agent-ux` Roadmap

Built from `c2c813f` · updated 2026-12-21 · the machine-readable graph is in [`work-graph.json`](./work-graph.json) · current state is in [`STATUS.md`](./STATUS.md).

v0.1 is feature-complete per the [design spec](./superpowers/specs/2026-12-14-agent-ux-design.md) and not yet published. This roadmap covers what remains for the **v0.1 launch** and the first **v0.2** feature, a live-URL auditor that was deferred from v0.1 (spec §2, Non-Goals).

## Constraints

| ID | Rule |
|---|---|
| **K1** | Public MIT repo: no references to private repositories, private planning weights, personal targets, or absolute local filesystem paths in committed files. |
| **K2** | The core runtime has zero runtime dependencies, and every change passes `npm run check` (typecheck + build + tests, including the `< 7168` byte gzip bundle gate). |
| **K3** | No `npm publish` and no live GitHub Pages activation until `G-v01-launch` is approved. |
| **K4** | The npm package is `@adbarc92/agent-ux` (unscoped `agent-ux` is taken on npm). The installed binary stays `agent-ux`. All install, import, and `npx` snippets use the scoped name. |

## Dependency graph

```text
P-ci-pages ───────hard──▶ G-v01-launch ──hard──▶ P-v01-publish
P-npm-scope ──────hard──▶ G-v01-launch
P-demo-smoke ·····soft··▶ G-v01-launch
P-docs-reconcile          (independent; land before the gate because of K1)

V2-spec ──hard──▶ V2-auditor
```

Can start now, in parallel, with no overlapping writes: `P-ci-pages`, `P-docs-reconcile`, `V2-spec`.
Owner-only: `P-demo-smoke` (browser) and `G-v01-launch` (approval).

---

## v0.1 launch

### P-ci-pages

**Add CI and GitHub Pages workflows** · autonomous · S · undo: cheap

- `.github/workflows/ci.yml` runs `npm ci`, `npm run check`, and `npm pack --dry-run` on push and PR. The matrix is `ubuntu-latest` and `windows-latest` × Node 20 / 22 / 24, matching `engines.node >= 20` and the spec's cross-platform requirement.
- `.github/workflows/pages.yml` triggers on push to `main` and on `workflow_dispatch`. It runs `npm ci && npm run build` so that `docs/agent-ux.js` (copied by the tsup `onSuccess` hook) matches the source, then deploys `docs/` through `actions/upload-pages-artifact` and `actions/deploy-pages`.
- The deploy job is gated on a repository variable (for example `vars.PAGES_ENABLED == 'true'`), so merging to `main` cannot make the site live before `G-v01-launch` (K3).
- Verify: `npm run check && npm pack --dry-run`.

### P-docs-reconcile

**Bring the spec in line with what shipped** · autonomous · S · undo: cheap

- Change the spec `Status:` line from *Draft* to *Implemented (v0.1)*.
- Reconcile the size target. The spec and plan say `< 5 KB` (5120 B), but `tests/runtime/bundle-size.test.ts` enforces `< 7 KB` (7168 B) and the README reports ~6.5 KB. Record 7 KB as the enforced budget and keep 5 KB as an explicit stretch goal.
- Remove the absolute local filesystem paths from both the spec and the plan (K1). This must land before Pages goes live, because `pages.yml` publishes everything under `docs/`, including `docs/superpowers/`.
- Verify: `npm run check`.

### P-demo-smoke

**Owner visual check of the Before/After Playground** · decision · computer-only · gates: `web-ui`, `human-taste`

In a real browser (after `npm run build`), open `docs/index.html` and confirm:

- The page renders with no console errors, and the Legacy ↔ Skydive-First toggle reads clearly.
- `Cmd/Ctrl+K` Command Bar, `Alt+/` Key Hints, and the Instant Mode toggle work.
- ConfirmGate responds to `Enter`, `Escape`, and clicks, and Undo (`Mod+Shift+Z`) restores the deleted task.

Decision: **A** (default) proceeds to the gate. **B** files fix tasks first. This is a soft input to `G-v01-launch`.

### P-npm-scope

**Scope the npm package and align the license docs** · autonomous · S · undo: cheap · **done 2026-12-21**

- Unscoped `agent-ux` is already taken on npm, so `package.json` / `package-lock.json` now use `@adbarc92/agent-ux`. `bin` stays `{ "agent-ux": "./dist/cli.js" }`, `version` stays `0.1.0`, and `dependencies` stays empty.
- README, `llms.txt` / `llms-full.txt` (plus `docs/` mirrors), `docs/index.html`, the bundled skill, and CLI help/install hints use `@adbarc92/agent-ux`. The `prefers-reduced-motion` rule accepts both `@adbarc92/agent-ux` and legacy `agent-ux` imports.
- License references read `MIT`, matching `LICENSE` and `package.json` (reverted from MITNC-1.0 in PR #14 per ADR 0036).
- Verify: `npm run check && npm pack --dry-run` (tarball `adbarc92-agent-ux-0.1.0.tgz`).

### G-v01-launch

**Owner authorizes the public launch** · gate · remote-decision · blast radius: prod-deploy

- **A (default):** publish `@adbarc92/agent-ux@0.1.0` to npm and enable GitHub Pages.
- **B:** hold until the `< 5 KB` trim or v0.2.

Hard dependencies: `P-ci-pages`, `P-npm-scope`. Soft dependency: `P-demo-smoke`. `P-docs-reconcile` has landed (K1) and the name collision is resolved (K4), so only the owner's Tier-2 confirmation of the three `P-v01-publish` steps remains.

### P-v01-publish

**Ship it** · computer-only · S · undo: **hard** (npm versions can never be reused) · requires gate `prod-deploy`

- `npm publish --access public` for `@adbarc92/agent-ux@0.1.0` (scoped packages default to restricted access), then tag and push `v0.1.0`.
- Enable Pages (set the repo variable `PAGES_ENABLED=true` and the Pages source to GitHub Actions), then confirm `https://adbarc92.github.io/agent-ux/llms.txt` returns 200.
- Verify: `npm view @adbarc92/agent-ux version` → `0.1.0`.

---

## v0.2 live-URL auditor

v0.1 audits source files statically. v0.2 adds an **optional** live-browser mode (`npx @adbarc92/agent-ux audit <url>`) that measures computed transition durations, hover-only DOM diffs, overlay occlusion, and burst stability on a running page. Playwright stays optional and user-installed, so the core runtime and `dependencies` stay empty (K2).

### V2-spec

**Write the design spec** · autonomous · S · undo: cheap → `docs/superpowers/specs/v0.2-live-url-auditor-design.md`

The spec must define:

- The CLI surface: URL vs directory detection, and `--json` / `--min-score` behaving the same as the static audit.
- How live checks map onto the existing 10-rule 0–100 score.
- How Playwright is loaded: dynamic import, with an install hint when it is missing.
- The fixture-server test strategy.

The spec must also **state whether `V2-auditor`'s declared writes are enough**. Real Playwright tests probably need `package.json` (an optional peer or dev dependency) and possibly `tsup.config.ts` (externals). If so, amend the graph before `V2-auditor` starts.

Verify: `npm run check` plus a fresh-context review.

### V2-auditor

**Implement the subcommand** · autonomous · M · undo: wide → `src/cli/live-audit.ts`, `src/cli/index.ts`, `tests/cli/live-audit.test.ts`, `README.md`

- Tests run against a local fixture server.
- Without Playwright installed, the command exits non-zero with an install hint.
- Static audit output does not change, and the `dist/index.js` gzip size does not change.
- Keep this work on a branch and do not merge it to `main` before `P-v01-publish`, so that 0.1.0 ships exactly the v0.1 scope.

Verify: `npm run check` plus a fresh-context review.

---

## Not planned / omitted

| Item | Why |
|---|---|
| `< 5 KB` core trim | Scheduled only if `G-v01-launch` picks option B. |
| Universal thin adapter for third-party apps | Separate project per spec §1. |
| Visual component kit | Spec non-goal; `agent-ux` is a behavior layer. |
| Hosted backend / telemetry | Spec non-goal; no SaaS, telemetry, or API keys. |
| CJS build | ESM-only on Node ≥ 20; add only if consumers ask. |
| macOS CI runner | `node:path` plus the Ubuntu runner cover POSIX; add only if a macOS-specific bug appears. |
| Launch announcement | Outward-facing work outside the repo; happens after publish at the owner's discretion. |
