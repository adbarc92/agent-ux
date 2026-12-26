# 0001 Live Auditor Form

## Status
Accepted (shadow mode, 2026-12-24).

## Context
The live-URL Playwright auditor handles untrusted URLs, redirects, and headless Chromium lifecycle. Missing SSRF guards or unhandled lifecycle rejections break fail-closed behavior or leak browser processes.

## Decision
Guard `src/cli/live-audit.ts` and `src/cli/index.ts` with Form `live-auditor` and shadow gate `live-auditor.G1`. Sabotage fixture lives in `tests/atlas-sabotage.mjs` (`sabotageLiveAuditor`), which disables cloud-metadata IP blocking in a temp copy and asserts `live-auditor.G1` exits non-zero.

## Alternatives considered
- Unscoped `npm run check` only: does not inject live-auditor invariants when editing `live-audit.ts`.

## Consequences
CI runs `live-auditor.G1` in shadow mode and verifies Atlas parity.
