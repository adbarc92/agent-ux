# Security & Threat Model — `@adbarc92/agent-ux`

Owner: Alexander D. Barclay · Updated: 2026-12-24

## Trust boundaries
1. **Browser runtime (`src/`):** Runs inside a host web app's DOM with zero runtime dependencies. Reads `data-agent-*` attributes and optional `document.modelContext` / `navigator.modelContext` without creating or polyfilling `modelContext`.
2. **Static directory auditor (`src/cli/audit.ts`, `src/cli/rules.ts`):** Reads untrusted source/HTML/CSS files locally without executing code. Comment-stripped linear scanners prevent ReDoS and quadratic unclosed-tag hangs.
3. **Live-URL auditor (`src/cli/live-audit.ts`, `src/cli/index.ts`):** Navigates untrusted `http(s)` targets in headless Chromium via optional peer `playwright`. Strictly read-only (never clicks, submits forms, or enters credentials) and validates initial URLs, sub-requests, and redirects against SSRF targets.

## Assets
- Host application destructive-action integrity (`data-agent-confirm` / `ConfirmGate` single-use bypass).
- Operator machine / CI runner network boundary when auditing untrusted URLs (cloud metadata `169.254.169.254`, link-local `fe80::/10`, credentials in URLs).
- Core bundle size budget (`dist/index.js < 7168 B` gzip9) and zero-dependency runtime supply chain.

## In-scope threats
- SSRF to cloud metadata (`169.254.169.254`, `::ffff:169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal` incl. trailing dot), link-local (`fe80::/10`), ULA (`fc00::/7`), NAT64 (`64:ff9b::/96`), CGNAT (`100.64.0.0/10`), unspecified IPs, or credentialed URLs -> `validateAuditUrl()` pre-check + `page.route()` request guard + `maxRedirects: 0` on `llms.txt` + pre-HTTP-error post-redirect check -> `tests/cli/launch-hardening.test.ts` (Atlas `live-auditor.G1`).
- Unhandled Playwright lifecycle/probe crashes leaving orphaned Chromium processes -> `try/finally browser.close()`, bounded probe timeouts, `addInitScript` inside error boundary -> `tests/cli/live-audit.test.ts`, `tests/cli/launch-hardening.test.ts`.
- ReDoS / $O(N^2)$ hangs in static HTML/CSS scanning -> linear pre-indexed `scanTags()`, linear `scanOverlayTags()`, $O(\log L)$ line-offset binary search -> `tests/cli/launch-hardening.test.ts` (Atlas `static-auditor.G1`).
- Destructive action execution without confirmation -> serialized `ConfirmGate` queue + single-use bypass token + WebMCP confirm check -> `tests/runtime/actions.test.ts`, `tests/runtime/overlays.test.ts` (Atlas `runtime-core.G1`).
- Key-hints infinite loop on 1-char `charset` -> deduplicated `charset.length >= 2` fallback -> `src/key-hints.ts`.

## Non-goals
- Blocking `localhost` / `127.0.0.1` / `::1` in `audit <url>` (auditing local dev servers is a primary documented workflow).
- Enforcing server-side authorization (client-side `ConfirmGate` prevents accidental agent/user clicks, not malicious API calls).

## Accepted risks
- Live-URL auditing of untrusted pages runs page JavaScript inside headless Chromium (Owner: Alexander D. Barclay; relies on Chromium's process sandbox plus URL/route SSRF filtering; run in ephemeral CI containers for untrusted public URLs).

## Security seams & Atlas Forms
- `docs/atlas/forms/live-auditor.md` (`src/cli/live-audit.ts`, `src/cli/index.ts`)
- `docs/atlas/forms/static-auditor.md` (`src/cli/rules.ts`, `src/cli/audit.ts`)
- `docs/atlas/forms/runtime-core.md` (`src/controller.ts`, `src/confirm-gate.ts`, `src/key-hints.ts`, `src/actions.ts`, `src/react/index.tsx`)
