import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..", "..");

describe("Bundle size & zero-dependency gate", () => {
  it("package.json has zero runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  });

  it("core dist/index.js gzipped size stays strictly under 7168 bytes (7 KB all-in-one budget)", () => {
    const distFile = resolve(ROOT, "dist", "index.js");
    expect(existsSync(distFile)).toBe(true);
    const bytes = readFileSync(distFile);
    const gz = gzipSync(bytes, { level: 9 });
    expect(gz.byteLength).toBeLessThan(7168);
  });
});
