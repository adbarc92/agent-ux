---
form: static-auditor
owner: Alexander D. Barclay
status: active
globs: ["src/cli/rules.ts", "src/cli/audit.ts", "src/cli/init.ts"]
level: E1
last-drill: never
---

## Purpose
Offline 10-rule Skydive-UX static directory scanner, CSS/HTML/JSX parsers, and scoring engine.

## Interface
See map module `static-auditor`; primary entry points `auditDirectory()`, `evaluateRules()`, and `RULE_META`.

## Invariants
I1: `evaluateRules()` always emits exact 10 `RULE_META` results in canonical order, capping displayed findings at 5 with valid UTF-16 snippets (no dangling surrogates).
I2: CSS (`/* ... */`), HTML (`<!-- ... -->`), and JSX (`{/* ... */}`) comments are stripped while preserving exact newline offsets so comments neither raise findings nor satisfy presence rules.
I3: Tag, overlay, and line-index scans run in linear/O(log L) time without nested-quantifier backtracking or O(N^2) unclosed-tag rescans.

## Hidden decisions
- <!-- UNVERIFIED --> `scanTags()` pre-indexes closing tag offsets once per file and runs once per markup file to feed both Rule 5 and Rule 7.
- <!-- UNVERIFIED --> `hasDialogA11y` is computed once across markup files outside the CSS rule loop to avoid O(S * M) rescans.

## Hazards
- <!-- UNVERIFIED --> Replacing newlines inside stripped comments shifts all downstream line numbers and breaks finding line parity.
- <!-- UNVERIFIED --> Matching bare `\bconfirm\b` in destructive-button attributes allows `className="confirm"` to bypass Rule 7.

## Gates
| ID | Guards | Mode |
|----|--------|------|
| static-auditor.G1 | I1, I2, I3 | shadow |

## Unenforced
None.

## Decisions
- [0002-static-auditor](../decisions/0002-static-auditor.md)
