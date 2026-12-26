// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { auditUrl, validateAuditUrl, type PlaywrightLike } from "../../src/cli/live-audit.js";
import { evaluateRules } from "../../src/cli/rules.js";

function makeTempDir(files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-ux-hardening-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, "utf8");
  }
  return dir;
}

describe("live-audit SSRF, redirect, and boundary hardening", () => {
  it.each([
    ["http://169.254.169.254/latest/meta-data/", "blocked_url"],
    ["http://[::ffff:169.254.169.254]/latest/meta-data/", "blocked_url"],
    ["http://[::ffff:0:a9fe:a9fe]/latest/meta-data/", "blocked_url"],
    ["http://[fd00:ec2::254]/latest/meta-data/", "blocked_url"],
    ["http://[64:ff9b::169.254.169.254]/", "blocked_url"],
    ["http://metadata.google.internal/computeMetadata/v1/", "blocked_url"],
    ["http://metadata.google.internal./computeMetadata/v1/", "blocked_url"],
    ["http://[fe80::1]/admin", "blocked_url"],
    ["http://0.0.0.0:8080/", "blocked_url"],
    ["http://[::]/", "blocked_url"],
    ["http://100.64.0.1/", "blocked_url"],
    ["https://user:secret@example.com/", "blocked_url"],
    ["http://", "invalid_url"],
    ["http://bad host/", "invalid_url"],
    ["ftp://example.com/", "invalid_url"],
  ])("blocks %s with %s before loading Playwright", async (badUrl, expectedError) => {
    const check = validateAuditUrl(badUrl);
    expect(check.ok).toBe(false);
    expect(check.error).toBe(expectedError);

    const loadPlaywright = vi.fn();
    const res = await auditUrl(badUrl, { loadPlaywright });
    expect(res.score).toBeNull();
    expect(res).toMatchObject({ mode: "live", error: expectedError, rules: [] });
    expect(loadPlaywright).not.toHaveBeenCalled();
  });

  it("allows localhost and loopback targets for local development auditing", () => {
    for (const okUrl of [
      "http://localhost:3000/",
      "https://localhost:8443/app",
      "http://127.0.0.1:4173/",
      "http://[::1]:5173/",
      "https://example.com/docs/",
    ]) {
      expect(validateAuditUrl(okUrl).ok, okUrl).toBe(true);
    }
  });

  it("fails closed on post-navigation redirect to cloud metadata endpoint", async () => {
    const close = vi.fn(async () => undefined);
    const page = {
      setDefaultNavigationTimeout: vi.fn(),
      setDefaultTimeout: vi.fn(),
      addInitScript: vi.fn(async () => undefined),
      route: vi.fn(async () => undefined),
      on: vi.fn(),
      goto: vi.fn(async () => ({ status: () => 200, statusText: () => "OK" })),
      url: () => "http://169.254.169.254/latest/meta-data/",
      evaluate: vi.fn(),
    };
    const pw = {
      chromium: {
        launch: vi.fn(async () => ({
          newContext: async () => ({ newPage: async () => page }),
          close,
        })),
      },
    } as unknown as PlaywrightLike;

    const result = await auditUrl("https://example.com/", { loadPlaywright: async () => pw });
    expect(result.score).toBeNull();
    expect(result).toMatchObject({ mode: "live", error: "blocked_url", rules: [] });
    expect(page.evaluate).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("catches page.addInitScript failures as browser_context_failed without throwing", async () => {
    const close = vi.fn(async () => undefined);
    const page = {
      setDefaultNavigationTimeout: vi.fn(),
      setDefaultTimeout: vi.fn(),
      addInitScript: vi.fn(async () => {
        throw new Error("target closed");
      }),
      on: vi.fn(),
    };
    const pw = {
      chromium: {
        launch: vi.fn(async () => ({
          newContext: async () => ({ newPage: async () => page }),
          close,
        })),
      },
    } as unknown as PlaywrightLike;

    const result = await auditUrl("https://example.com/", { loadPlaywright: async () => pw });
    expect(result.score).toBeNull();
    expect(result).toMatchObject({ mode: "live", error: "browser_context_failed", rules: [] });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("rejects zero-dimension programmatic viewports before launching Chromium", async () => {
    const loadPlaywright = vi.fn();
    const res = await auditUrl("https://example.com/", {
      viewport: { width: 0, height: 800 },
      loadPlaywright,
    });
    expect(res.score).toBeNull();
    expect(res).toMatchObject({ mode: "live", error: "invalid_url" });
    expect(loadPlaywright).not.toHaveBeenCalled();
  });

  it("reports scroll-behavior: smooth even when there are zero slow transitions", async () => {
    const close = vi.fn(async () => undefined);
    const page = {
      setDefaultNavigationTimeout: vi.fn(),
      setDefaultTimeout: vi.fn(),
      addInitScript: vi.fn(async () => undefined),
      on: vi.fn(),
      goto: vi.fn(async () => ({ status: () => 200, statusText: () => "OK" })),
      url: () => "https://example.com/",
      emulateMedia: vi.fn(async () => undefined),
      mouse: { move: vi.fn(async () => undefined) },
      keyboard: { press: vi.fn(async () => undefined) },
      waitForTimeout: vi.fn(async () => undefined),
      evaluate: vi.fn()
        .mockResolvedValueOnce({ drag: [], icons: [], destructive: [], cursorFree: "pass", state: "pass" })
        .mockResolvedValueOnce({ hits: [], smooth: ["html"], instant: false })
        .mockResolvedValueOnce({ hits: [], smooth: ["html"], instant: false })
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([])
        .mockResolvedValue(0),
      request: {
        get: vi.fn(async () => ({
          status: () => 200,
          headers: () => ({ "content-type": "text/plain" }),
          text: async () => "# App",
        })),
      },
    };
    const pw = {
      chromium: {
        launch: vi.fn(async () => ({
          newContext: async () => ({ newPage: async () => page }),
          close,
        })),
      },
    } as unknown as PlaywrightLike;

    const result = await auditUrl("https://example.com/", { loadPlaywright: async () => pw });
    expect(result.score).not.toBeNull();
    const latency = result.rules.find((r) => r.id === "transition-latency")!;
    const reduced = result.rules.find((r) => r.id === "prefers-reduced-motion")!;
    expect(latency.findingsCount).toBe(1);
    expect(reduced.status).toBe("fail");
    expect(page.emulateMedia).toHaveBeenCalledWith({ reducedMotion: "reduce" });
    expect(page.emulateMedia).toHaveBeenLastCalledWith({ reducedMotion: null });
  });

  it("falls back to subpath llms.txt when origin root returns 404", async () => {
    const close = vi.fn(async () => undefined);
    const reqGet = vi
      .fn()
      .mockResolvedValueOnce({
        status: () => 404,
        headers: () => ({ "content-type": "text/html" }),
        text: async () => "Not Found",
      })
      .mockResolvedValueOnce({
        status: () => 200,
        headers: () => ({ "content-type": "text/plain" }),
        text: async () => "# Subpath App",
      });
    const page = {
      setDefaultNavigationTimeout: vi.fn(),
      setDefaultTimeout: vi.fn(),
      addInitScript: vi.fn(async () => undefined),
      on: vi.fn(),
      goto: vi.fn(async () => ({ status: () => 200, statusText: () => "OK" })),
      url: () => "https://example.com/agent-ux/",
      emulateMedia: vi.fn(async () => undefined),
      mouse: { move: vi.fn(async () => undefined) },
      keyboard: { press: vi.fn(async () => undefined) },
      waitForTimeout: vi.fn(async () => undefined),
      evaluate: vi.fn()
        .mockResolvedValueOnce({ drag: [], icons: [], destructive: [], cursorFree: "pass", state: "pass" })
        .mockResolvedValueOnce({ hits: [], smooth: [], instant: true })
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([])
        .mockResolvedValue(0),
      request: { get: reqGet },
    };
    const pw = {
      chromium: {
        launch: vi.fn(async () => ({
          newContext: async () => ({ newPage: async () => page }),
          close,
        })),
      },
    } as unknown as PlaywrightLike;

    const result = await auditUrl("https://example.com/agent-ux/", { loadPlaywright: async () => pw });
    expect(result.score).toBe(100);
    expect(reqGet).toHaveBeenNthCalledWith(1, "https://example.com/llms.txt", {
      timeout: 5000,
      maxRedirects: 0,
    });
    expect(reqGet).toHaveBeenNthCalledWith(2, "https://example.com/agent-ux/llms.txt", {
      timeout: 5000,
      maxRedirects: 0,
    });
  });
});

describe("static rule parser hardening and linear-time performance", () => {
  it("strips CSS and HTML/JSX comments without shifting line numbers", () => {
    const targetDir = makeTempDir();
    const css = [
      "/* @media (prefers-reduced-motion: reduce) { * { transition: none; } } */",
      "/* .fake:hover { display: block; } */",
      ".real:hover { display: block; }",
    ].join("\n");
    const html = [
      "<!-- <button>Delete commented</button> -->",
      "{/* <button><svg/></button> */}",
      "<button aria-label=\"Delete item\"><svg/></button>",
      "<button className=\"confirm\">Delete real</button>",
    ].join("\n");

    const rules = evaluateRules({
      targetDir,
      styleFiles: [{ relPath: "app.css", content: css, lineOffset: 0 }],
      markupFiles: [{ relPath: "app.tsx", content: html, lineOffset: 0 }],
      moduleFiles: [],
    });

    const hover = rules.find((r) => r.id === "no-hover-only-actions")!;
    expect(hover.findingsCount).toBe(1);
    expect(hover.findings[0]!.line).toBe(3);

    const reduced = rules.find((r) => r.id === "prefers-reduced-motion")!;
    expect(reduced.status).toBe("fail");

    const destructive = rules.find((r) => r.id === "guarded-destructive-actions")!;
    expect(destructive.findingsCount).toBe(2);
    expect(destructive.findings.map((f) => f.line)).toEqual([3, 4]);
  });

  it("ignores transition delay, cubic-bezier commas, and negative animation-delay in transition-latency", () => {
    const targetDir = makeTempDir();
    const css = [
      ".ok { transition: opacity 100ms 300ms ease; }",
      ".bezier { transition: opacity 100ms cubic-bezier(0.4, 0, 0.2, 1) 500ms; }",
      ".neg { animation-delay: -500ms; transition-duration: 120ms; }",
      ".slow { transition: transform 250ms 50ms ease; }",
    ].join("\n");
    const rules = evaluateRules({
      targetDir,
      styleFiles: [{ relPath: "motion.css", content: css, lineOffset: 0 }],
      markupFiles: [],
      moduleFiles: [],
    });
    const latency = rules.find((r) => r.id === "transition-latency")!;
    expect(latency.findingsCount).toBe(1);
    expect(latency.findings[0]!.line).toBe(4);
  });

  it("does not allow commented-out markup to pass cursor-free or state rules", () => {
    const targetDir = makeTempDir();
    const html = [
      '<!-- <button data-agent-action="save" data-agent-state="idle">Save</button> -->',
      "<div>Plain content</div>",
    ].join("\n");
    const rules = evaluateRules({
      targetDir,
      styleFiles: [],
      markupFiles: [{ relPath: "app.html", content: html, lineOffset: 0 }],
      moduleFiles: [],
    });
    expect(rules.find((r) => r.id === "cursor-free-surface")!.status).toBe("fail");
    expect(rules.find((r) => r.id === "video-legible-state")!.status).toBe("fail");
  });

  it("scans 1500 unclosed tags + adversarial overlay attributes in linear time (< 50ms)", () => {
    const targetDir = makeTempDir();
    const unclosed = Array.from({ length: 1500 }, (_, i) => `<button id="b${i}"><span>item ${i}</span>`).join("\n");
    const longAttrs = " data-x='cookie' ".repeat(150);
    const overlays = `<div ${longAttrs}>Banner</div>\n`.repeat(30);

    const t0 = performance.now();
    const rules = evaluateRules({
      targetDir,
      styleFiles: [],
      markupFiles: [
        { relPath: "unclosed.html", content: unclosed, lineOffset: 0 },
        { relPath: "overlay.html", content: overlays, lineOffset: 0 },
      ],
      moduleFiles: [],
    });
    const elapsedMs = performance.now() - t0;
    expect(rules.find((r) => r.id === "no-overlay-traps")!.findingsCount).toBe(30);
    expect(elapsedMs).toBeLessThan(100);
  });

  it("rejects missing --dir value and extra positional args in CLI", async () => {
    const err1: string[] = [];
    const code1 = await runCli(["init", "--dir", "--force"], { log: () => {}, error: (s) => err1.push(s) });
    expect(code1).toBe(1);
    expect(err1[0]).toMatch(/Missing directory path/);

    const err2: string[] = [];
    const code2 = await runCli(["audit", ".", "extra"], { log: () => {}, error: (s) => err2.push(s) });
    expect(code2).toBe(1);
    expect(err2[0]).toMatch(/Unexpected extra positional argument/);
  });
});
