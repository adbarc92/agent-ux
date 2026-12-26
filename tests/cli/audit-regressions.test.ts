// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { auditDirectory, formatAuditTerminal, gradeFor } from "../../src/cli/audit.js";
import { classifyAuditTarget, runCli, type CliDeps } from "../../src/cli/index.js";
import {
  BROWSER_NOT_INSTALLED_HINT,
  PLAYWRIGHT_NOT_INSTALLED_HINT,
  type PlaywrightLike,
} from "../../src/cli/live-audit.js";
import { evaluateRules, RULE_META, scorePresence } from "../../src/cli/rules.js";

const url = "https://example.invalid/path?q=1&lang=日本語";
const special = "<script>\"x\" & 'y' | `z` \\ 雪🚀</script>";
const ruleIds = [
  "no-hover-only-actions",
  "no-drag-only-controls",
  "transition-latency",
  "prefers-reduced-motion",
  "labeled-icon-controls",
  "cursor-free-surface",
  "guarded-destructive-actions",
  "video-legible-state",
  "no-overlay-traps",
  "aeo-llms-txt",
];

function fixture(files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-ux-regression-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

async function cli(args: string[], loader?: CliDeps["loadPlaywright"]) {
  const out: string[] = [];
  const err: string[] = [];
  const loadPlaywright = vi.fn(loader ?? (async () => {
    throw new Error("offline");
  }));
  const code = await runCli(
    ["audit", ...args],
    { log: (s) => out.push(s), error: (s) => err.push(s) },
    { loadPlaywright },
  );
  return { code, out, err, loadPlaywright };
}

function passingRules() {
  return ruleIds.map((id) => ({
    id,
    title: expect.any(String),
    fixHint: expect.any(String),
    status: "pass",
    score: 10,
    maxScore: 10,
    findingsCount: 0,
    findings: [],
  }));
}

describe("scoring and finding order", () => {
  it("grades every integer score, including both ends of each band", () => {
    const bands = "F".repeat(60) + "D".repeat(10) + "C".repeat(10) + "B".repeat(10) + "A".repeat(11);
    for (let score = 0; score <= 100; score++) expect(gradeFor(score), String(score)).toBe(bands[score]);
  });

  it("keeps presence scores independent of the number of displayed findings", () => {
    const findings = Array.from({ length: 8 }, (_, i) => ({ file: "x", line: 8 - i, snippet: "x" }));
    for (const status of ["pass", "warn", "fail"] as const) {
      for (let n = 0; n <= findings.length; n++) {
        expect(scorePresence(RULE_META.state, status, findings.slice(0, n))).toStrictEqual({
          ...RULE_META.state, status, score: { pass: 10, warn: 5, fail: 0 }[status], maxScore: 10,
          findingsCount: n, findings: findings.slice(0, Math.min(n, 5)),
        });
      }
    }
  });

  it("scores all 64 label combinations independently even with duplicate IDs", () => {
    const targetDir = fixture();
    for (let mask = 0; mask < 64; mask++) {
      const lines = Array.from({ length: 6 }, (_, i) => {
        const label = mask & (1 << i) ? ' aria-label="Save"' : "";
        return `<button id="dup"${label}><svg></svg></button>`;
      });
      const missing = lines.flatMap((snippet, i) =>
        mask & (1 << i) ? [] : [{ file: "x.html", line: i + 1, snippet }],
      );
      const rules = evaluateRules({
        targetDir, styleFiles: [], moduleFiles: [],
        markupFiles: [{ relPath: "x.html", content: lines.join("\r\n"), lineOffset: 0 }],
      });
      const n = missing.length;
      expect(rules.find((r) => r.id === "labeled-icon-controls"), `mask=${mask}`).toStrictEqual({
        ...RULE_META.iconLabels, maxScore: 10, findingsCount: n, findings: missing.slice(0, 5),
        status: n === 0 ? "pass" : n < 3 ? "warn" : "fail",
        score: [10, 5, 5][n] ?? 0,
      });
    }
  });

  it("keeps scan order across files and numeric line order before capping the display", () => {
    const paths = ["a.html", "b.html", "c.html"];
    const snippet = "<button>Delete</button>";
    const content = "\n" + snippet + "\n".repeat(8) + snippet;
    const rules = evaluateRules({
      targetDir: fixture(),
      styleFiles: [],
      moduleFiles: [],
      markupFiles: paths.map((relPath) => ({ relPath, content, lineOffset: 0 })),
    });
    const rule = rules.find((r) => r.id === "guarded-destructive-actions")!;
    expect(rule.findingsCount).toBe(6);
    expect(rule.findings.map((f) => `${f.file}:${f.line}`)).toEqual([
      "a.html:2", "a.html:10", "b.html:2", "b.html:10", "c.html:2",
    ]);
  });

  it.each(["", "<!doctype html><html><body></body></html>", '<button title="unfinished>'])(
    "gives a finite baseline to scannable markup %j",
    async (html) => {
      const report = await auditDirectory(fixture({ "index.html": html }));
      expect(report).toMatchObject({ score: 60, grade: "D", filesScanned: 1 });
      expect(report.rules.map((r) => r.id)).toEqual(ruleIds);
      expect(report.rules.map((r) => r.score)).toEqual([10, 10, 10, 0, 10, 0, 10, 0, 10, 0]);
      expect(report.rules.every((r) => r.findingsCount === 0 && !r.findings.length)).toBe(true);
    },
  );

  it("recovers after broken markup and preserves the position of a deeply nested control", async () => {
    const snippet = "<a><svg></svg></a>";
    const html = '<button title="broken>\n' + "<div>\n".repeat(2048) + snippet + "\n</div>".repeat(2048);
    const report = await auditDirectory(fixture({ "deep.html": html }));
    expect(report.rules.find((r) => r.id === "labeled-icon-controls")?.findings).toEqual([
      { file: "deep.html", line: 2050, snippet },
    ]);
  });

  it("applies the strict 150ms cutoff to both units and preserves inline style offsets", async () => {
    const css = ["150ms", ".151s", ".15s", "151ms"].map((t) => `a { transition: all ${t}; }`);
    const html = ["<head>", "<style>", ...css, "</style>", "</head>"].join("\r\n");
    const report = await auditDirectory(fixture({ "x.htm": html }));
    expect(report.rules.find((r) => r.id === "transition-latency")?.findings).toEqual([
      { file: "x.htm", line: 4, snippet: css[1] },
      { file: "x.htm", line: 6, snippet: css[3] },
    ]);
  });

  // rules.ts:275,442 count whitespace before each selector as its start.
  it("BUG_FOUND: CSS findings point to the selector after leading blank lines", async () => {
    const html = [
      "<style>", "", ".a:hover { display: block; }", ".b { position: fixed; z-index: 1000; }", "</style>",
    ].join("\n");
    const { rules } = await auditDirectory(fixture({ "x.html": html }));
    expect(rules.flatMap((r) => r.findings.map((f) => f.line))).toEqual([3, 4]);
  });

  // rules.ts:343 checks attribute presence without reading the literal value.
  it("BUG_FOUND: a blank aria-label leaves an icon-only control unlabeled", async () => {
    const html = '<button aria-label="  "><svg/></button>';
    const { rules } = await auditDirectory(fixture({ "x.html": html }));
    expect(rules.find((r) => r.id === "labeled-icon-controls")?.findingsCount).toBe(1);
  });
});

describe("static CLI reports", () => {
  it("distinguishes no rules from zero points, even with a zero threshold", async () => {
    const targetDir = fixture({ "ignored.test.ts": "<button>Delete</button>" });
    // JSON.stringify also emits null for NaN and Infinity. Check the raw result first.
    expect((await auditDirectory(targetDir)).score).toBeNull();
    const result = await cli(["--min-score", "0", targetDir, "--json"]);
    expect(result.code).toBe(2);
    expect(result.err).toEqual([]);
    expect(JSON.parse(result.out[0]!)).toStrictEqual({
      targetDir, filesScanned: 0, score: null, grade: null, error: "no_ui_files", rules: [],
    });
    expect((await cli([targetDir])).out).toEqual([
      `agent-ux audit: No scannable UI files found in ${targetDir}`,
    ]);
  });

  it("reports zero when every rule fails and applies the minimum inclusively", async () => {
    const dir = fixture({
      "index.html": '<div draggable="true"></div><button><svg/></button><a>Delete</a>\n'.repeat(3),
      "style.css": ".x:hover {display:block;transition:all 1s;position:fixed;z-index:1000}\n".repeat(3),
    });
    const report = await auditDirectory(dir);
    expect(report).toMatchObject({ score: 0, grade: "F", filesScanned: 2 });
    expect(report.rules.map((r) => r.id)).toEqual(ruleIds);
    for (const r of report.rules) expect(r).toMatchObject({ status: "fail", score: 0 });
    expect((await cli([dir, "--min-score", "0"])).code).toBe(0);
    expect((await cli(["--min-score", "1", dir])).code).toBe(1);
  });

  it("emits the exact all-pass JSON shape and omits fixes from the terminal", async () => {
    const targetDir = fixture({
      "llms.txt": "# App",
      "app.html": '<button data-agent-action="save" data-agent-state="idle">Save</button>',
      "app.css": "@media (prefers-reduced-motion: reduce) {}",
    });
    const result = await cli(["--json", targetDir, "--min-score", "100"]);
    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    expect(JSON.parse(result.out[0]!)).toStrictEqual({
      targetDir, filesScanned: 2, score: 100, grade: "A", rules: passingRules(),
    });
    const [terminal] = (await cli([targetDir])).out;
    expect(terminal).toContain("100/100 (Grade A)");
    expect(terminal?.match(/^\[PASS\]/gm)).toHaveLength(10);
    expect(terminal).not.toMatch(/Fix:|\.\.\. and \d+ more/);
  });

  it("round-trips markup and Markdown punctuation in the first five findings", async () => {
    const lines = Array.from({ length: 7 }, (_, i) => `<button>Delete ${7 - i} ${special}</button>`);
    const dir = fixture({ "foo.html": lines.join("\r\n") });
    const { out } = await cli([dir, "--json"]);
    expect(out).toHaveLength(1);
    expect((await cli(["--json", dir])).out).toEqual(out);
    const findings = lines.slice(0, 5).map((snippet, i) => ({ file: "foo.html", line: i + 1, snippet }));
    const report = JSON.parse(out[0]!);
    expect(report.rules[6]).toStrictEqual({
      ...RULE_META.destructive, status: "fail", score: 0, maxScore: 10, findingsCount: 7, findings,
    });
    const terminal = formatAuditTerminal(report);
    const rows = findings.map((f) => `       - foo.html:${f.line}  ${f.snippet}`);
    expect(terminal).toContain(rows.join("\n"));
    expect(terminal).toContain("... and 2 more");
    expect(terminal).not.toContain(lines[5]);
  });

  // rules.ts:30 clips at UTF-16 unit 120, which can split a surrogate pair.
  it("BUG_FOUND: clipping a long snippet never leaves half an emoji", async () => {
    const line = "<button>Delete ".padEnd(119, "x") + "🚀</button>";
    const { out } = await cli([fixture({ "x.html": line }), "--json"]);
    const snippet = JSON.parse(out[0]!).rules[6].findings[0].snippet;
    expect(snippet).not.toMatch(/[\uD800-\uDFFF]/u);
  });
});

describe("audit argument boundaries", () => {
  it("keeps all Windows drive letters local and recognizes mixed-case HTTP(S)", () => {
    for (const c of "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      expect(classifyAuditTarget(`${c}:\\site`)).toBe("dir");
      expect(classifyAuditTarget(`${c}:/site`)).toBe("dir");
    }
    for (const scheme of ["Http", "hTTpS"]) {
      expect(classifyAuditTarget(`${scheme}://[::1]:8443/a?b#c`)).toBe("url");
    }
  });

  it.each(["git+ssh://host", "a.b:local", "h2:abc", "http:/missing-slash", "https:"])(
    "rejects %s before loading Playwright", async (target) => {
      const result = await cli([target, "--json"]);
      expect(result.code).toBe(1);
      expect(result.err[0]).toMatch(/Unsupported audit target/);
      expect(result.out).toEqual([]);
      expect(result.loadPlaywright).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["--min-score", ["NaN", "Infinity", "-1", "101", "5oops"]],
    ["--timeout", ["999", "120001", "1e3", "1000.0", " 1500"]],
    ["--viewport", ["1x0", "-1x2", "1.5x2", "3x4x5", "1X2"]],
    ["--wait-until", ["LOAD", "commit", "idle"]],
  ] as const)("rejects missing and invalid %s values before dispatch", async (flag, values) => {
    for (const args of [[], ...values.map((value) => [value])]) {
      const result = await cli([url, flag, ...args]);
      expect(result.code).toBe(1);
      expect(result.err[0], args.join(" ")).toContain(`Invalid ${flag}`);
      expect(result.loadPlaywright).not.toHaveBeenCalled();
    }
  });

  // index.ts:91 converts whitespace to zero before validating the threshold.
  it("BUG_FOUND: a blank CI threshold is invalid", async () => {
    const dir = fixture({ "x.html": "" });
    const result = await cli([dir, "--min-score", "  "]);
    expect(result.code).toBe(1);
  });

  // index.ts:116 checks the lower bound only, so Infinity reaches Playwright.
  it("BUG_FOUND: a viewport dimension that overflows to Infinity is invalid", async () => {
    const result = await cli([url, "--viewport", "9".repeat(310) + "x1"]);
    expect(result.loadPlaywright).not.toHaveBeenCalled();
  });
});

// Supply probe results directly. No browser, server, navigation or timer delay is needed.
function fakeBrowser() {
  const page = {
    setDefaultNavigationTimeout: vi.fn(),
    setDefaultTimeout: vi.fn(),
    addInitScript: vi.fn(),
    on: vi.fn(),
    goto: vi.fn().mockResolvedValue({ status: () => 200 }),
    url: () => url,
    mouse: { move: vi.fn() },
    keyboard: { press: vi.fn() },
    waitForTimeout: vi.fn(),
    evaluate: vi.fn()
      .mockResolvedValueOnce({ drag: [], icons: [special], destructive: [], cursorFree: "pass", state: "pass" })
      .mockResolvedValueOnce({ hits: [], smooth: [], instant: false })
      .mockResolvedValueOnce([]) // hover candidates
      .mockResolvedValueOnce(undefined) // blur
      .mockResolvedValueOnce([]) // overlays
      .mockResolvedValue(0), // layout shift before and after Tab
    request: {
      get: vi.fn().mockResolvedValue({
        status: () => 200, headers: () => ({ "content-type": "text/markdown; charset=utf-8" }),
        text: async () => "# App",
      }),
    },
  };
  const newContext = vi.fn(async () => ({ newPage: async () => page }));
  const close = vi.fn(async () => undefined);
  const launch = vi.fn(async () => ({ newContext, close }));
  const load = async () => ({ chromium: { launch } }) as unknown as PlaywrightLike;
  return { page, newContext, close, launch, load };
}

describe("offline live-audit adapter", () => {
  it.each([
    { args: [], timeout: 15000, probe: 1500, request: 5000, waitUntil: "load" },
    { args: ["--timeout", "1000", "--wait-until", "networkidle"], timeout: 1000, probe: 200,
      request: 1000, waitUntil: "networkidle" },
    { args: ["--timeout", "7499"], timeout: 7499, probe: 1499, request: 5000, waitUntil: "load" },
    { args: ["--timeout", "120000", "--wait-until", "domcontentloaded"], timeout: 120000,
      probe: 1500, request: 5000, waitUntil: "domcontentloaded" },
  ])("bounds probes and llms.txt independently for a $timeout ms navigation", async ({
    args, timeout, probe, request, waitUntil,
  }) => {
    const { page, launch, newContext, close, load } = fakeBrowser();
    const result = await cli([...args, url, "--json", "--min-score", "95"], load);
    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    expect(launch).toHaveBeenCalledWith({ headless: true });
    expect(newContext).toHaveBeenCalledWith({ viewport: { width: 1280, height: 800 } });
    expect(page.setDefaultNavigationTimeout).toHaveBeenCalledWith(timeout);
    expect(page.setDefaultTimeout).toHaveBeenCalledWith(probe);
    expect(page.goto).toHaveBeenCalledWith(url, { timeout, waitUntil });
    expect(page.request.get).toHaveBeenCalledWith("https://example.invalid/llms.txt", {
      timeout: request,
      maxRedirects: 0,
    });
    expect(close).toHaveBeenCalledTimes(1);
    const rules = passingRules().map((r) => r.id === "labeled-icon-controls" ? {
      ...r, status: "warn", score: 5, findingsCount: 1,
      findings: [{ file: url, line: 0, snippet: special }],
    } : r);
    expect(JSON.parse(result.out[0]!)).toStrictEqual({
      mode: "live", targetUrl: url, targetDir: url, filesScanned: 1, score: 95, grade: "A", rules,
    });
  });

  it("accepts a 1x1 viewport and prints a complete report on a missed threshold", async () => {
    const fake = fakeBrowser();
    const result = await cli([url, "--viewport", "1x1", "--min-score", "96"], fake.load);
    expect(fake.newContext).toHaveBeenCalledWith({ viewport: { width: 1, height: 1 } });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([]);
    expect(result.out[0]).toContain(`Target: ${url} (live browser audit)`);
    expect(result.out[0]).toContain(`- ${url}:0  ${special}`);
  });

  it.each([
    ["playwright_not_installed", PLAYWRIGHT_NOT_INSTALLED_HINT],
    ["browser_not_installed", BROWSER_NOT_INSTALLED_HINT],
    ["navigation_failed", `Navigation to ${url} failed: timeout`],
    ["http_error", `HTTP 400 Bad Request from ${url}`],
  ])("maps %s to exit 1 with separate JSON and terminal channels", async (error, message) => {
    for (const json of [true, false]) {
      const fake = fakeBrowser();
      if (error === "browser_not_installed") fake.launch.mockRejectedValue(new Error("ENOENT"));
      if (error === "navigation_failed") fake.page.goto.mockRejectedValue(new Error("timeout\nstack"));
      if (error === "http_error") {
        fake.page.goto.mockResolvedValue({ status: () => 400, statusText: () => "Bad Request" });
      }
      const loader = error === "playwright_not_installed" ? undefined : fake.load;
      const result = await cli(json ? [url, "--json"] : [url], loader);
      expect(result.code).toBe(1);
      expect(result.err).toEqual(json ? [] : [message]);
      if (json) {
        expect(result.out).toHaveLength(1);
        expect(JSON.parse(result.out[0]!)).toStrictEqual({
          mode: "live", targetUrl: url, error, message, score: null, grade: null, rules: [],
        });
      } else {
        expect(result.out).toEqual([]);
      }
      expect(fake.page.evaluate).not.toHaveBeenCalled();
      expect(fake.close).toHaveBeenCalledTimes(error === "http_error" || error === "navigation_failed" ? 1 : 0);
    }
  });

  // live-audit.ts:714 creates the context outside the navigation error handler.
  it("BUG_FOUND: browser context failures produce a structured CLI error", async () => {
    const fake = fakeBrowser();
    fake.newContext.mockRejectedValue(new Error("browser disconnected"));
    const run = cli([url, "--json"], fake.load);
    await expect(run).resolves.toMatchObject({ code: 1, err: [] });
    expect(JSON.parse((await run).out[0]!)).toMatchObject({
      mode: "live", targetUrl: url, score: null, grade: null, rules: [], error: expect.any(String),
    });
  });
});
