# 0003 Runtime Core Form

## Status
Accepted (shadow mode, 2026-12-24).

## Context
The browser runtime has a strict `< 7168 B` gzip9 budget, zero runtime dependencies, ConfirmGate destructive-action enforcement, and React lifecycle integration.

## Decision
Guard `src/` runtime modules with Form `runtime-core` and shadow gate `runtime-core.G1`. Sabotage fixture lives in `tests/atlas-sabotage.mjs` (`sabotageRuntimeCore`), which weakens the `dist/index.js` gzip budget or ConfirmGate check in a temp copy and asserts `runtime-core.G1` exits non-zero.

## Alternatives considered
- Enforcing bundle size only in full CI: lacks Form injection before runtime edits.

## Consequences
Runtime changes are checked against the bundle and safety gate in shadow mode with parity enforced.
