---
name: verify-agent-ux
description: Verify @adbarc92/agent-ux typecheck, build, <7KB gzip bundle gate, offline vitest suite, Atlas v2 parity, and K1 public-repo hygiene before committing or opening a PR.
---

# Verify `@adbarc92/agent-ux`

Run every check offline from the repository root. Never run `npm publish` or flip `PAGES_ENABLED` without owner Tier-2 approval.

## Steps

1. **Full check (typecheck + build + offline vitest + `< 7168 B` gzip9 bundle gate):**
   ```pwsh
   npm run check
   ```
   Done when `tsc --noEmit`, `tsup`, and `vitest run` exit `0` (including `tests/runtime/bundle-size.test.ts` and `tests/cli/launch-hardening.test.ts`).
2. **Package manifest sanity (offline dry-run):**
   ```pwsh
   npm pack --dry-run
   ```
   Confirm `package.json` has zero runtime `dependencies` and tarball contents match `"files"`.
3. **Atlas v2 lint, gates & parity:**
   ```pwsh
   node .atlas/atlas.mjs lint
   node .atlas/atlas.mjs gates run --where ci --json > .atlas-outcomes.json
   node .atlas/atlas.mjs parity --outcomes .atlas-outcomes.json
   Remove-Item .atlas-outcomes.json -ErrorAction SilentlyContinue
   ```
   Done when `lint` prints no violations and `parity` exits `0`.
4. **K1 public MIT hygiene & diff check:**
   Confirm `git -c core.fsmonitor=false diff` has zero private repo references, zero internal ADR citations, zero absolute local paths, and consistent `MIT` license metadata.
5. **Cleanup:**
   Remove any temporary `.atlas-outcomes.json` or scratch files so `git -c core.fsmonitor=false status --short` is clean.
