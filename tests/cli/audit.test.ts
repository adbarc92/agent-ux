import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditDirectory, formatAuditTerminal } from "../../src/cli/audit.js";

const temps: string[] = [];

function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-ux-audit-"));
  temps.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

describe("Static Audit CLI (10 Skydive-UX rules)", () => {
  afterEach(() => {
    while (temps.length) {
      rmSync(temps.pop()!, { recursive: true, force: true });
    }
  });

  it("Review Focus #5: returns error no_ui_files and null score for an empty directory", async () => {
    const dir = makeFixture({ "README.md": "# Nothing here" });
    const report = await auditDirectory(dir);
    expect(report.error).toBe("no_ui_files");
    expect(report.score).toBeNull();
    expect(report.grade).toBeNull();
    expect(report.filesScanned).toBe(0);
  });

  it("scores 100 (Grade A) on a fully Skydive-first app", async () => {
    const dir = makeFixture({
      "llms.txt": "# My App\n> Skydive-first app\n",
      "src/styles.css": `
        .row:hover .actions, .row:focus-within .actions { opacity: 1; }
        .btn { transition: opacity 100ms ease; }
        @media (prefers-reduced-motion: reduce) { * { transition: none; } }
      `,
      "src/App.tsx": `
        import { createAgentUX } from "agent-ux";
        export function App() {
          return (
            <main data-agent-state="idle">
              <div role="status" aria-live="polite">Ready</div>
              <button aria-label="Close"><svg /></button>
              <button data-agent-action="task.delete" data-agent-confirm="Delete?">Delete Task</button>
              <div draggable="true" onKeyDown={() => {}} data-agent-action="task.move">Item</div>
              <div role="dialog" aria-modal="true" style={{ position: "fixed", zIndex: 2000 }}>Modal</div>
            </main>
          );
        }
      `,
    });

    const report = await auditDirectory(dir);
    expect(report.error).toBeUndefined();
    expect(report.score).toBe(100);
    expect(report.grade).toBe("A");
    expect(report.rules.every((r) => r.status === "pass")).toBe(true);

    const terminal = formatAuditTerminal(report);
    expect(terminal).toContain("100/100");
    expect(terminal).toContain("Grade A");
  });

  it("catches violations across all 10 rules and enforces 0 / 1-2 (warn) / >=3 (fail) thresholds", async () => {
    const dir = makeFixture({
      "app.css": `
        .item:hover .delete-btn { display: block; }
        .card:hover button { opacity: 1; }
        .row:hover a { visibility: visible; }
        .panel { transition: transform 400ms ease; }
        html { scroll-behavior: smooth; }
        .chat-bubble { position: fixed; z-index: 9999; bottom: 16px; right: 16px; }
      `,
      "index.html": `
        <!doctype html>
        <html>
          <body>
            <div draggable="true">Drag only 1</div>
            <button><svg><path /></svg></button>
            <button><svg><circle /></svg></button>
            <button><svg><rect /></svg></button>
            <button>Delete Account</button>
            <button>Remove User</button>
            <button>Purge All</button>
          </body>
        </html>
      `,
    });

    const report = await auditDirectory(dir);
    const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));

    // >=3 violations -> fail (0)
    expect(byId["no-hover-only-actions"]!.status).toBe("fail");
    expect(byId["no-hover-only-actions"]!.score).toBe(0);

    // 1 violation -> warn (5)
    expect(byId["no-drag-only-controls"]!.status).toBe("warn");
    expect(byId["no-drag-only-controls"]!.score).toBe(5);

    // 2 latency violations (400ms + scroll-behavior: smooth) -> warn (5)
    expect(byId["transition-latency"]!.status).toBe("warn");
    expect(byId["transition-latency"]!.score).toBe(5);

    // Missing prefers-reduced-motion -> fail (0)
    expect(byId["prefers-reduced-motion"]!.status).toBe("fail");

    // 3 unlabelled icon buttons -> fail (0)
    expect(byId["labeled-icon-controls"]!.status).toBe("fail");

    // Missing cursor-free surface -> fail (0)
    expect(byId["cursor-free-surface"]!.status).toBe("fail");

    // 3 unguarded destructive buttons -> fail (0)
    expect(byId["guarded-destructive-actions"]!.status).toBe("fail");

    // Missing video-legible state -> fail (0)
    expect(byId["video-legible-state"]!.status).toBe("fail");

    // 1 overlay trap -> warn (5)
    expect(byId["no-overlay-traps"]!.status).toBe("warn");

    // Missing llms.txt -> fail (0)
    expect(byId["aeo-llms-txt"]!.status).toBe("fail");

    expect(report.score).toBe(15);
    expect(report.grade).toBe("F");
  });

  it("supports partial-credit warn states on presence rules (cursor-free-surface and video-legible-state) and recognizes navigator.modelContext", async () => {
    const dir1 = makeFixture({
      "index.html": `
        <div aria-live="polite">Loading</div>
        <script>/* Cmd+K shortcut via cmdk */</script>
      `,
    });
    const r1 = await auditDirectory(dir1);
    const m1 = Object.fromEntries(r1.rules.map((r) => [r.id, r]));
    expect(m1["cursor-free-surface"]!.status).toBe("warn");
    expect(m1["cursor-free-surface"]!.score).toBe(5);
    expect(m1["video-legible-state"]!.status).toBe("warn");
    expect(m1["video-legible-state"]!.score).toBe(5);

    const dir2 = makeFixture({
      "src/tools.ts": `
        export function wire() {
          (navigator as any).modelContext.registerTool({ name: "go" });
        }
      `,
    });
    const r2 = await auditDirectory(dir2);
    const m2 = Object.fromEntries(r2.rules.map((r) => [r.id, r]));
    expect(m2["cursor-free-surface"]!.status).toBe("pass");
  });

  it("Review Focus #5: ignores non-UI backend delete functions in .ts, ignored directories, minified bundles, and test files", async () => {
    const dir = makeFixture({
      "src/server.ts": `
        export function deleteUser(id: string) { return removeRecord(id); }
        export function purgeCache() { return resetState(); }
      `,
      "src/actions.ts": `
        import { createAgentUX } from "agent-ux";
        export const ux = createAgentUX();
        ux.registerAction({ id: "x", title: "X", description: "X", execute: () => {} });
        ux.setState("done", "Ready");
      `,
      "node_modules/pkg/bad.css": `.x:hover button { display: block; }`,
      "dist/bundle.min.js": `draggable="true"`,
      "src/demo.test.tsx": `<button>Delete All</button><button><svg /></button>`,
      "public/llms.txt": "# App\n",
    });

    const report = await auditDirectory(dir);
    const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));
    expect(byId["guarded-destructive-actions"]!.status).toBe("pass");
    expect(byId["labeled-icon-controls"]!.status).toBe("pass");
    expect(byId["no-hover-only-actions"]!.status).toBe("pass");
    expect(byId["prefers-reduced-motion"]!.status).toBe("pass");
    expect(byId["cursor-free-surface"]!.status).toBe("pass");
    expect(byId["video-legible-state"]!.status).toBe("pass");
    expect(byId["aeo-llms-txt"]!.status).toBe("pass");
    expect(report.score).toBe(100);
  });

  it.each([
    ['import { createAgentUX } from "@adbarc92/agent-ux";'],
    ["import { AgentUXProvider } from '@adbarc92/agent-ux/react';"],
    ['const { createAgentUX } = require("@adbarc92/agent-ux");'],
    ['import { createAgentUX } from "agent-ux";'],
  ])("prefers-reduced-motion passes for a scoped or legacy runtime import: %s", async (importLine) => {
    const dir = makeFixture({ "src/App.tsx": `${importLine}\nexport const App = () => <main />;\n` });
    const report = await auditDirectory(dir);
    const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));
    expect(byId["prefers-reduced-motion"]!.status).toBe("pass");
  });

  it("prefers-reduced-motion still fails for look-alike packages that are not agent-ux", async () => {
    const dir = makeFixture({
      "src/App.tsx": `import { x } from "@someone-else/agent-ux";\nimport { y } from "agent-ux-lite";\nexport const App = () => <main />;\n`,
    });
    const report = await auditDirectory(dir);
    const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));
    expect(byId["prefers-reduced-motion"]!.status).toBe("fail");
  });

  it("Finding #2: handles JSX arrow handlers (=>) and nested object literals inside registerAction() accurately", async () => {
    const dir = makeFixture({
      "llms.txt": "# App\n",
      "src/styles.css": `@media (prefers-reduced-motion: reduce) { * { transition: none; } }`,
      "src/Panel.tsx": `
        import { createAgentUX } from "agent-ux";
        const ux = createAgentUX();
        ux.registerAction({
          id: "item.purge",
          title: "Purge Records",
          description: "Deletes records",
          execute: () => {
            const payload = { ok: true };
            return payload;
          },
          destructive: true,
        });
        export function Panel({ removeItem, resetCache, close }: any) {
          return (
            <div data-agent-state="idle">
              <button onClick={() => removeItem("1")} data-agent-confirm="Sure?">Delete</button>
              <button onClick={() => resetCache()}>Save Settings</button>
              <button onClick={() => close()}><svg><path /></svg></button>
            </div>
          );
        }
      `,
    });

    const report = await auditDirectory(dir);
    const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));

    // Both Delete (guarded after =>) and Save Settings (resetCache in handler, not label) and Purge Records (destructive: true after nested {}) must PASS
    expect(byId["guarded-destructive-actions"]!.status).toBe("pass");
    // Unlabelled icon button with onClick={() => close()} MUST be caught (1 violation -> warn)
    expect(byId["labeled-icon-controls"]!.status).toBe("warn");
    expect(byId["labeled-icon-controls"]!.findingsCount).toBe(1);
  });
});
