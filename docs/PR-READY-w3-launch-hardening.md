# `@adbarc92/agent-ux` Pre-Launch Hardening

Summary and verification guide for the pre-launch security, performance, and packaging changes.

## Changes

### Live-URL auditor (`src/cli/live-audit.ts`, `src/cli/index.ts`)
- `validateAuditUrl()` rejects malformed URLs, non-`http(s)` schemes, embedded credentials, cloud metadata hosts, link-local, IPv6 unique-local, NAT64, carrier-grade NAT, and unspecified addresses, including IPv4-mapped IPv6 forms. `localhost`, `127.0.0.1`, and `::1` remain valid audit targets for local development.
- Redirects are never delegated to the browser. Each hop is resolved and validated before it is requested, for both page navigations and sub-requests, with a limit of 10 hops.
- Redirect targets are held to a stricter policy than the initial URL: loopback, private, and internal hosts are also rejected. The exceptions are navigation redirects that stay on the audited host and sub-request redirects that stay on the same origin.
- `/llms.txt` probes do not follow redirects, and fall back to a subpath `llms.txt` for sites hosted under a path.
- Browser setup failures return a structured error, and the browser is always closed.
- Type checking works with or without the optional `playwright` peer dependency installed.

### Static auditor (`src/cli/rules.ts`)
- Linear-time tag and overlay scanning replaces quadratic rescans and backtracking-prone patterns.
- CSS, HTML, and JSX comments are ignored without shifting reported line numbers.
- More accurate transition-delay parsing and destructive-action guard detection.

| Benchmark | Before | After | Speedup |
| --- | --- | --- | --- |
| 122-file UI project | 677.99 ms | 47.65 ms | 14.2x |
| 1,500 unclosed `<button>` tags | 58.85 ms | 4.58 ms | 12.8x |

### Runtime and packaging
- Fixed a `key-hints` infinite loop with a one-character `charset`, and uppercase key matching.
- Fixed stale-instance cleanup in the React provider bridge.
- The core bundle stays under its 7,168-byte gzip budget.

### Documentation and gates
- Added a threat model in [`SECURITY.md`](./SECURITY.md).
- Added Atlas gates for the live auditor, static auditor, and core runtime. `tests/atlas-sabotage.mjs` checks that each gate passes on clean code and fails on a deliberate violation, working only in a temporary copy of the repository.

## Verification

| Command | Expected result |
| --- | --- |
| `npm run check` | Type check, build, and tests pass. Real-browser tests are skipped when Chromium is not installed. |
| `node .atlas/atlas.mjs lint` | Exit code 0 |
| `node .atlas/atlas.mjs gates run --where ci` | Exit code 0 |
| `node .atlas/atlas.mjs check formchange --base origin/main` | Exit code 0 |
| `node tests/atlas-sabotage.mjs` | Every gate reports a non-zero code under sabotage, the script exits 0, and `git status` is unchanged |
