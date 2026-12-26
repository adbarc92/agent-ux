---
form: live-auditor
owner: Alexander D. Barclay
status: active
globs: ["src/cli/live-audit.ts", "src/cli/index.ts"]
level: E1
last-drill: never
---

## Purpose
Fail-closed optional Playwright live-URL auditor, SSRF/redirect URL boundary, and CLI argument router.

## Interface
See map module `live-auditor`; primary entry points `validateAuditUrl()`, `auditUrl()`, `classifyAuditTarget()`, and `runCli()`.

## Invariants
I1: Non-`http(s)` schemes, malformed URLs, credentialed URLs, cloud metadata/link-local targets (`169.254.0.0/16`, `fe80::/10`, `::ffff:169.254.169.254`, `metadata.google.internal`), and redirects to blocked destinations fail closed (`score: null`, `LiveAuditFailure`, exit `1`) without invoking Chromium probes.
I2: `auditUrl()` catches all lifecycle failures (`loadPlaywright`, `launch`, `newContext`, `newPage`, `addInitScript`, `goto`, `llms.txt`) into a `LiveAuditFailure` envelope and closes `browser` in `finally`.
I3: Reduced-motion emulation always resets in `finally`, `scroll-behavior: smooth` is evaluated under reduced-motion even with zero slow transitions, and static directory audits never emit `mode` or import `playwright`.

## Hidden decisions
- <!-- UNVERIFIED --> `live-audit.ts` uses structural `BrowserLike`/`PageLike` interfaces so `tsc --noEmit` succeeds both with and without the optional `playwright` peer installed.
- <!-- UNVERIFIED --> Loopback (`localhost`, `127.0.0.1`, `::1`) remains allowed because auditing local dev servers is a primary documented workflow.

## Hazards
- <!-- UNVERIFIED --> Calling `page.addInitScript` or `new URL("/llms.txt", ...)` outside `try/catch` throws uncaught rejections instead of returning `LiveAuditFailure`.
- <!-- UNVERIFIED --> Skipping `emulateMedia({ reducedMotion: "reduce" })` when `before.hits.length === 0` silently drops `scroll-behavior: smooth` violations.

## Gates
| ID | Guards | Mode |
|----|--------|------|
| live-auditor.G1 | I1, I2, I3 | shadow |

## Unenforced
None.

## Decisions
- [0001-live-auditor](../decisions/0001-live-auditor.md)
