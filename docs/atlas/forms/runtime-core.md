---
form: runtime-core
owner: Alexander D. Barclay
status: active
globs: ["src/index.ts", "src/types.ts", "src/controller.ts", "src/actions.ts", "src/declarative.ts", "src/command-bar.ts", "src/confirm-gate.ts", "src/key-hints.ts", "src/instant-mode.ts", "src/state-badge.ts", "src/dom.ts", "src/shortcut.ts", "src/react/index.tsx"]
level: E1
last-drill: never
---

## Purpose
Zero-dependency browser runtime (`< 7168 B` gzip9), WebMCP bridge, ConfirmGate, Key Hints, Instant Mode, and React hooks.

## Interface
See map module `runtime-core`; primary entry points `createAgentUX()` and `AgentUXProvider`.

## Invariants
I1: Built `dist/index.js` stays strictly under `7168 B` gzip level 9 and `package.json` declares zero runtime `dependencies`.
I2: Destructive actions (`destructive: true` or `data-agent-confirm`) require confirmation through `ConfirmGate` and never execute unconfirmed.
I3: `showHints()` terminates for any `charset` (including length 0 or 1), `destroy()` leaves zero DOM/style/global leaks, and replacing a React action ID does not let the old disposer unregister the replacement.

## Hidden decisions
- <!-- UNVERIFIED --> Core runtime avoids external dependencies and shares Shadow DOM CSS helpers in `src/dom.ts` to protect the `< 7168 B` gzip budget.
- <!-- UNVERIFIED --> `codesFor()` deduplicates `charset` and falls back to `"asdfghjkl"` whenever fewer than 2 unique characters exist, preventing an infinite `c.length ** len < n` loop.

## Hazards
- <!-- UNVERIFIED --> Adding verbose error strings or heavy helpers to `src/` can breach the 7168 B gzip bundle gate.
- <!-- UNVERIFIED --> Unconditionally calling `live.unregisterAction(action.id)` in `src/react/index.tsx` disposers clobbers a newer action registered under the same ID.

## Gates
| ID | Guards | Mode |
|----|--------|------|
| runtime-core.G1 | I1, I2, I3 | shadow |

## Unenforced
None.

## Decisions
- [0003-runtime-core](../decisions/0003-runtime-core.md)
