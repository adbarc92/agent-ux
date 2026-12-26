# 0002 Static Auditor Form

## Status
Accepted (shadow mode, 2026-12-24).

## Context
The static 10-rule scanner parses untrusted HTML/JSX/CSS repositories. Quadratic tag scans, ReDoS regexes, or broken comment handling silently degrade performance or invert rule outcomes.

## Decision
Guard `src/cli/rules.ts`, `src/cli/audit.ts`, and `src/cli/init.ts` with Form `static-auditor` and shadow gate `static-auditor.G1`. Sabotage fixture lives in `tests/atlas-sabotage.mjs` (`sabotageStaticAuditor`), which disables CSS comment stripping in a temp copy and asserts `static-auditor.G1` exits non-zero.

## Alternatives considered
- Relying on ad-hoc tests without Form/parity tracking.

## Consequences
Changes to static scanning invariants require a decision record and are checked in CI.
