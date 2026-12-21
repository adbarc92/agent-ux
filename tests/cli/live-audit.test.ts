// @vitest-environment node
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { auditDirectory, formatAuditTerminal } from "../../src/cli/audit.js";
import { classifyAuditTarget, runCli } from "../../src/cli/index.js";
import {
  BROWSER_NOT_INSTALLED_HINT,
  PLAYWRIGHT_NOT_INSTALLED_HINT,
  auditUrl,
  type LiveAuditReport,
  type PlaywrightLike,
} from "../../src/cli/live-audit.js";

function captureIO() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { log: (m: string) => out.push(m), error: (m: string) => err.push(m) },
    out,
    err,
  };
}

function missingPlaywright() {
  return vi.fn(async (): Promise<PlaywrightLike> => {
    const e = new Error("Cannot find package 'playwright'") as Error & { code?: string };
    e.code = "ERR_MODULE_NOT_FOUND";
    throw e;
  });
}

const temps: string[] = [];
function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-ux-live-"));
  temps.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("live audit: target classification (Windows-safe)", () => {
  it.each(["http://example.com", "https://example.com/app", "HTTPS://EXAMPLE.COM"])(
    "routes %s to the live auditor",
    (t) => {
      expect(classifyAuditTarget(t)).toBe("url");
    },
  );

  it.each([".", "src/app", "./web", "C:\\proj", "D:/app", "c:", "/abs/posix/path"])(
    "routes %s to the directory auditor",
    (t) => {
      expect(classifyAuditTarget(t)).toBe("dir");
    },
  );

  it.each(["file:///etc/passwd", "javascript:alert(1)", "ftp://example.com", "data:text/html,x"])(
    "rejects non-HTTP scheme %s",
    (t) => {
      expect(classifyAuditTarget(t)).toBe("unsupported-scheme");
    },
  );
});

describe("live audit: CLI dispatch and flag validation (Playwright-free)", () => {
  it.each(["file:///etc/passwd", "javascript:alert(1)", "ftp://example.com"])(
    "exits 1 on %s without loading Playwright",
    async (t) => {
      const { io, err } = captureIO();
      const loadPlaywright = vi.fn();
      const code = await runCli(["audit", t], io, { loadPlaywright });
      expect(code).toBe(1);
      expect(err.join("\n")).toMatch(/Unsupported audit target/);
      expect(loadPlaywright).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["--timeout", "5000"],
    ["--wait-until", "networkidle"],
    ["--viewport", "390x844"],
  ])("rejects live-only flag %s on a directory target with exit 1", async (flag, val) => {
    const dir = makeFixture({ "index.html": "<button>Hi</button>" });
    const { io, err, out } = captureIO();
    const loadPlaywright = missingPlaywright();
    const code = await runCli(["audit", dir, flag, val], io, { loadPlaywright });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/only apply to live URL targets/);
    expect(out).toEqual([]);
    expect(loadPlaywright).not.toHaveBeenCalled();
  });

  it.each([
    ["--timeout", "999"],
    ["--timeout", "120001"],
    ["--timeout", "abc"],
    ["--timeout", "1500.5"],
    ["--wait-until", "commit"],
    ["--viewport", "0x800"],
    ["--viewport", "1280"],
    ["--viewport", "axb"],
  ])("rejects invalid %s %s with exit 1", async (flag, val) => {
    const { io, err } = captureIO();
    const loadPlaywright = missingPlaywright();
    const code = await runCli(["audit", "https://example.com", flag, val], io, { loadPlaywright });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/Invalid/);
    expect(loadPlaywright).not.toHaveBeenCalled();
  });

  it("routes a directory target to auditDirectory (exit 2 on no UI files, no Playwright)", async () => {
    const dir = makeFixture({ "README.md": "# nothing" });
    const { io, out } = captureIO();
    const loadPlaywright = missingPlaywright();
    const code = await runCli(["audit", dir], io, { loadPlaywright });
    expect(code).toBe(2);
    expect(out.join("\n")).toMatch(/No scannable UI files/);
    expect(loadPlaywright).not.toHaveBeenCalled();
  });

  it.each(["C:\\agent-ux-missing-dir-zz9", "D:/agent-ux-missing-dir-zz9"])(
    "routes drive-letter path %s to auditDirectory (ENOENT), never to the live auditor",
    async (t) => {
      const { io } = captureIO();
      const loadPlaywright = missingPlaywright();
      await expect(runCli(["audit", t], io, { loadPlaywright })).rejects.toThrow(/ENOENT/);
      expect(loadPlaywright).not.toHaveBeenCalled();
    },
  );

  it("routes http(s) targets to auditUrl and prints the exact install hint when Playwright is missing", async () => {
    const { io, err, out } = captureIO();
    const loadPlaywright = missingPlaywright();
    const code = await runCli(["audit", "https://example.com"], io, { loadPlaywright });
    expect(code).toBe(1);
    expect(loadPlaywright).toHaveBeenCalledTimes(1);
    expect(out).toEqual([]);
    expect(err).toEqual([PLAYWRIGHT_NOT_INSTALLED_HINT]);
    expect(PLAYWRIGHT_NOT_INSTALLED_HINT).toBe(
      [
        'agent-ux audit <url> requires optional peer dependency "playwright".',
        "Install it to enable live-URL auditing:",
        "  npm install -D playwright && npx playwright install chromium",
        "Or run without installing locally:",
        "  npx -p @adbarc92/agent-ux -p playwright agent-ux audit <url>",
        "(Static directory auditing `agent-ux audit [dir]` works without Playwright.)",
      ].join("\n"),
    );
  });

  it("emits the fail-closed JSON envelope for a missing Playwright with --json", async () => {
    const { io, err, out } = captureIO();
    const code = await runCli(["audit", "http://example.com", "--json"], io, {
      loadPlaywright: missingPlaywright(),
    });
    expect(code).toBe(1);
    expect(err).toEqual([]);
    expect(JSON.parse(out.join("\n"))).toEqual({
      mode: "live",
      targetUrl: "http://example.com",
      score: null,
      grade: null,
      error: "playwright_not_installed",
      message: PLAYWRIGHT_NOT_INSTALLED_HINT,
      rules: [],
    });
  });

  it("reports browser_not_installed when chromium.launch() cannot find the executable", async () => {
    const launch = vi.fn(async () => {
      throw new Error(
        "browserType.launch: Executable doesn't exist at /home/u/.cache/ms-playwright/chromium-1/chrome",
      );
    });
    const loadPlaywright = async () => ({ chromium: { launch } }) as unknown as PlaywrightLike;

    const term = captureIO();
    expect(await runCli(["audit", "https://example.com"], term.io, { loadPlaywright })).toBe(1);
    expect(term.err).toEqual([BROWSER_NOT_INSTALLED_HINT]);
    expect(term.err[0]).toContain("npx playwright install chromium");

    const json = captureIO();
    expect(
      await runCli(["audit", "https://example.com", "--json"], json.io, { loadPlaywright }),
    ).toBe(1);
    const env = JSON.parse(json.out.join("\n"));
    expect(env.error).toBe("browser_not_installed");
    expect(env.score).toBeNull();
    expect(env.message).toBe(BROWSER_NOT_INSTALLED_HINT);
  });
});

describe("live audit: mocked Playwright adapter (options + lifecycle)", () => {
  function fakePlaywright(goto: (url: string, opts: unknown) => Promise<unknown>) {
    const close = vi.fn(async () => undefined);
    const newContext = vi.fn(async () => ({
      newPage: async () => ({
        setDefaultNavigationTimeout: vi.fn(),
        setDefaultTimeout: vi.fn(),
        addInitScript: vi.fn(async () => undefined),
        on: vi.fn(),
        goto: vi.fn(goto),
      }),
    }));
    const launch = vi.fn(async () => ({ newContext, close }));
    const pw = { chromium: { launch } } as unknown as PlaywrightLike;
    return { pw, close, newContext, launch };
  }

  it("forwards --timeout/--wait-until/--viewport and closes the browser on navigation failure", async () => {
    const goto = vi.fn(async () => {
      throw new Error("page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/");
    });
    const fake = fakePlaywright(goto);
    const { io, err } = captureIO();
    const code = await runCli(
      [
        "audit",
        "http://127.0.0.1:9/",
        "--timeout",
        "30000",
        "--wait-until",
        "networkidle",
        "--viewport",
        "390x844",
      ],
      io,
      { loadPlaywright: async () => fake.pw },
    );
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/Navigation to http:\/\/127\.0\.0\.1:9\/ failed/);
    expect(fake.newContext).toHaveBeenCalledWith({ viewport: { width: 390, height: 844 } });
    expect(goto).toHaveBeenCalledWith("http://127.0.0.1:9/", {
      waitUntil: "networkidle",
      timeout: 30000,
    });
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it("uses defaults (load, 15000ms, 1280x800) and fails closed with http_error on HTTP >= 400", async () => {
    const goto = vi.fn(async () => ({ status: () => 503, statusText: () => "Service Unavailable" }));
    const fake = fakePlaywright(goto);
    const result = await auditUrl("https://example.com/", { loadPlaywright: async () => fake.pw });
    expect(result.score).toBeNull();
    expect(result).toMatchObject({ mode: "live", error: "http_error", rules: [] });
    expect(fake.newContext).toHaveBeenCalledWith({ viewport: { width: 1280, height: 800 } });
    expect(goto).toHaveBeenCalledWith("https://example.com/", { waitUntil: "load", timeout: 15000 });
    expect(fake.close).toHaveBeenCalledTimes(1);
  });
});

describe("live audit: static non-regression", () => {
  it("static directory reports never carry a mode field", async () => {
    const dir = makeFixture({ "index.html": "<button>Hi</button>" });
    const report = await auditDirectory(dir);
    expect("mode" in report).toBe(false);
    expect(formatAuditTerminal(report)).toMatch(/\(1 files scanned\)/);
  });

  it("formats live reports with a live target line", () => {
    const report: LiveAuditReport = {
      mode: "live",
      targetDir: "https://example.com",
      targetUrl: "https://example.com",
      filesScanned: 1,
      score: 100,
      grade: "A",
      rules: [],
    };
    expect(formatAuditTerminal(report)).toContain(
      "Target: https://example.com (live browser audit)",
    );
  });
});

// ---------------------------------------------------------------------------
// Real-browser integration tests (skipped cleanly when Chromium is not installed).
// ---------------------------------------------------------------------------

async function chromiumAvailable(): Promise<boolean> {
  try {
    const { chromium } = await import("playwright");
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

const HAS_CHROMIUM = await chromiumAvailable();

const GOOD_PAGE = `<!doctype html>
<html lang="en" data-agent-mode="instant">
<head><meta charset="utf-8"><title>Good</title>
<style>button { transition: background-color 100ms; }</style></head>
<body>
  <main>
    <div data-agent-state="idle" role="status" aria-live="polite">Ready</div>
    <button data-agent-action="doc.save">Save</button>
    <button aria-label="Settings"><svg width="16" height="16"><rect width="16" height="16"></rect></svg></button>
    <button data-agent-action="account.delete" data-agent-confirm="Permanently delete your account?">Delete Account</button>
  </main>
</body>
</html>`;

const BAD_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Bad</title>
<style>
  button { transition: all 400ms ease; }
  .card { width: 300px; padding: 20px; margin: 20px; border: 1px solid #ccc; }
  .card .card-action { display: none; }
  .card:hover .card-action { display: inline-block; }
  .spacer { height: 520px; }
  .cookie-banner { position: fixed; left: 0; right: 0; bottom: 0; height: 200px; z-index: 9999; background: #222; color: #fff; }
</style></head>
<body>
  <div class="card">Project Alpha <button class="card-action">Archive</button></div>
  <button><svg width="16" height="16"><rect width="16" height="16"></rect></svg></button>
  <button>Delete Account</button>
  <div class="spacer"></div>
  <button class="cta">Get Started</button>
  <div class="cookie-banner" id="cookie-banner">We use cookies. <button>Accept</button></div>
</body>
</html>`;

function listen(handler: RequestListener): Promise<{ server: Server; origin: string }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

describe.skipIf(!HAS_CHROMIUM)("live audit: real Chromium against two local origins", () => {
  let good: { server: Server; origin: string };
  let bad: { server: Server; origin: string };

  beforeAll(async () => {
    good = await listen((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(GOOD_PAGE);
      } else if (req.url === "/llms.txt") {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end("# Good App\n> Skydive-first\n");
      } else {
        res.writeHead(404).end("not found");
      }
    });
    bad = await listen((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(BAD_PAGE);
      } else if (req.url === "/500") {
        res.writeHead(500, { "content-type": "text/plain" }).end("boom");
      } else {
        res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      }
    });
  });

  afterAll(async () => {
    await Promise.all(
      [good, bad]
        .filter(Boolean)
        .map((s) => new Promise<void>((resolve) => s.server.close(() => resolve()))),
    );
  });

  it(
    "grades a Skydive-compliant page A (>= 90) and exits 0",
    async () => {
      const { io, out } = captureIO();
      const url = `${good.origin}/`;
      const code = await runCli(["audit", url, "--json", "--min-score", "90"], io);
      const report = JSON.parse(out.join("\n")) as LiveAuditReport;
      const failing = report.rules.filter((r) => r.status !== "pass");
      expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
      expect(report.mode).toBe("live");
      expect(report.targetUrl).toBe(url);
      expect(report.targetDir).toBe(url);
      expect(report.filesScanned).toBe(1);
      expect(report.score).toBeGreaterThanOrEqual(90);
      expect(report.grade).toBe("A");
      expect(report.rules).toHaveLength(10);
      expect(code).toBe(0);
    },
    60_000,
  );

  it(
    "flags the anti-pattern page (< 50) on rules 1, 3, 4, 5, 7, 9, 10 and exits 1 with --min-score 80",
    async () => {
      const { io, out } = captureIO();
      const url = `${bad.origin}/`;
      const code = await runCli(["audit", url, "--json", "--min-score", "80"], io);
      const report = JSON.parse(out.join("\n")) as LiveAuditReport;
      expect(code).toBe(1);
      expect(report.score).toBeLessThan(50);
      const byId = Object.fromEntries(report.rules.map((r) => [r.id, r]));
      for (const id of [
        "no-hover-only-actions",
        "transition-latency",
        "prefers-reduced-motion",
        "labeled-icon-controls",
        "guarded-destructive-actions",
        "no-overlay-traps",
        "aeo-llms-txt",
      ]) {
        expect(byId[id]?.status, `${id}: ${JSON.stringify(byId[id])}`).not.toBe("pass");
      }
      expect(byId["no-hover-only-actions"]!.findings[0]!.file).toBe(url);
      expect(byId["no-hover-only-actions"]!.findings[0]!.line).toBe(0);
      expect(
        byId["no-overlay-traps"]!.findings.some((f) => /occluded/.test(f.snippet)),
      ).toBe(true);
    },
    90_000,
  );

  it(
    "prints a live terminal report",
    async () => {
      const { io, out } = captureIO();
      const url = `${good.origin}/`;
      expect(await runCli(["audit", url], io)).toBe(0);
      expect(out.join("\n")).toContain(`Target: ${url} (live browser audit)`);
    },
    60_000,
  );

  it(
    "fails closed with http_error (exit 1) on an HTTP 500 page",
    async () => {
      const { io, out } = captureIO();
      const url = `${bad.origin}/500`;
      const code = await runCli(["audit", url, "--json"], io);
      expect(code).toBe(1);
      const env = JSON.parse(out.join("\n"));
      expect(env).toMatchObject({ mode: "live", targetUrl: url, score: null, grade: null, error: "http_error", rules: [] });
    },
    60_000,
  );
});
