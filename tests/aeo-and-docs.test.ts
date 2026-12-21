import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { auditDirectory } from "../src/cli/audit.js";

const ROOT = resolve(import.meta.dirname, "..");

describe("AEO assets & docs self-audit", () => {
  it("llms.txt and llms-full.txt exist and match their docs/ mirrors exactly", () => {
    const rootLlms = readFileSync(resolve(ROOT, "llms.txt"), "utf8");
    const docsLlms = readFileSync(resolve(ROOT, "docs", "llms.txt"), "utf8");
    expect(rootLlms).toBe(docsLlms);
    expect(rootLlms).toContain("# agent-ux");
    expect(rootLlms).toContain("Skydive");
    expect(rootLlms).toContain("npm install @adbarc92/agent-ux");
    expect(rootLlms).toContain("npx @adbarc92/agent-ux audit");
    expect(rootLlms).toContain("MITNC-1.0");

    const rootFull = readFileSync(resolve(ROOT, "llms-full.txt"), "utf8");
    const docsFull = readFileSync(resolve(ROOT, "docs", "llms-full.txt"), "utf8");
    expect(rootFull).toBe(docsFull);
    expect(rootFull).toContain("document.modelContext");
    expect(rootFull).toContain('from "@adbarc92/agent-ux"');
    expect(rootFull).toContain("MITNC-1.0");
  });

  it("README.md exists and opens with AEO-ready Skydive-first definition and quickstart", () => {
    const readme = readFileSync(resolve(ROOT, "README.md"), "utf8");
    expect(readme).toContain("npm install @adbarc92/agent-ux");
    expect(readme).toContain("npx @adbarc92/agent-ux audit");
    expect(readme).toContain("npx @adbarc92/agent-ux init");
    expect(readme).toContain('from "@adbarc92/agent-ux"');
    expect(readme).toContain('from "@adbarc92/agent-ux/react"');
    expect(readme).toContain("Skydive");
    expect(readme).toContain("MITNC-1.0 (LicenseRef-MITNC-1.0)");
  });

  it("package.json is scoped to @adbarc92/agent-ux with the agent-ux binary and zero runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      name?: string;
      license?: string;
      bin?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    expect(pkg.name).toBe("@adbarc92/agent-ux");
    expect(pkg.license).toBe("LicenseRef-MITNC-1.0");
    expect(pkg.bin).toEqual({ "agent-ux": "./dist/cli.js" });
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0);
  });

  it("docs/index.html contains valid JSON-LD for SoftwareApplication, FAQPage, and HowTo", () => {
    const html = readFileSync(resolve(ROOT, "docs", "index.html"), "utf8");
    const matches = Array.from(
      html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi),
    );
    expect(matches.length).toBeGreaterThanOrEqual(1);
    const types = new Set<string>();
    for (const m of matches) {
      const parsed = JSON.parse(m[1]!) as {
        "@type"?: string;
        "@graph"?: Array<{ "@type"?: string }>;
      };
      if (parsed["@type"]) types.add(parsed["@type"]);
      for (const item of parsed["@graph"] ?? []) {
        if (item["@type"]) types.add(item["@type"]);
      }
    }
    expect(types.has("SoftwareApplication")).toBe(true);
    expect(types.has("FAQPage")).toBe(true);
    expect(types.has("HowTo")).toBe(true);
    expect(existsSync(resolve(ROOT, "docs", "agent-ux.js"))).toBe(true);
  });

  it("auditDirectory('docs') scores >= 90 (Grade A) on our own Skydive-First playground", async () => {
    const report = await auditDirectory(resolve(ROOT, "docs"));
    expect(report.error).toBeUndefined();
    expect(report.score).toBeGreaterThanOrEqual(90);
    expect(report.grade).toBe("A");
  });
});
