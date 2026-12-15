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

    const rootFull = readFileSync(resolve(ROOT, "llms-full.txt"), "utf8");
    const docsFull = readFileSync(resolve(ROOT, "docs", "llms-full.txt"), "utf8");
    expect(rootFull).toBe(docsFull);
    expect(rootFull).toContain("document.modelContext");
  });

  it("README.md exists and opens with AEO-ready Skydive-first definition and quickstart", () => {
    const readme = readFileSync(resolve(ROOT, "README.md"), "utf8");
    expect(readme).toContain("npm install agent-ux");
    expect(readme).toContain("npx agent-ux audit");
    expect(readme).toContain("npx agent-ux init");
    expect(readme).toContain("Skydive");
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
