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
  MAX_REDIRECT_HOPS,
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

describe("live audit: per-hop redirect SSRF guard", () => {
  const START = "https://example.com/";

  interface SubRequest {
    url: string;
    method?: string;
    headers?: Record<string, string>;
  }
  interface Outcome {
    aborted?: string;
    status?: number;
  }

  /**
   * Fake browser whose only network access is `route.fetch()`. `redirects` maps a URL to its
   * 302 Location; every other URL answers 200. `issued` records each request actually sent.
   */
  function redirectBrowser(redirects: Record<string, string>, subRequests: SubRequest[] = []) {
    type Handler = (route: unknown) => Promise<void>;
    let handler: Handler = async () => {
      throw new Error("route handler not installed");
    };
    let currentUrl = "about:blank";
    const issued: Array<{ url: string; headers: Record<string, string>; maxRedirects: number }> = [];
    const subOutcomes: Outcome[] = [];
    const continued = vi.fn(async () => undefined);

    const send = async (req: SubRequest, main: boolean): Promise<Outcome> => {
      let outcome: Outcome = {};
      const headers = req.headers ?? {};
      await handler({
        request: () => ({
          url: () => req.url,
          method: () => req.method ?? "GET",
          headers: () => headers,
          isNavigationRequest: () => main,
          frame: () => ({ parentFrame: () => null }),
        }),
        continue: continued,
        abort: async (code: string) => {
          outcome = { aborted: code };
        },
        fetch: async (opts: {
          url?: string;
          headers?: Record<string, string>;
          maxRedirects: number;
        }) => {
          const target = opts.url ?? req.url;
          issued.push({
            url: target,
            headers: opts.headers ?? headers,
            maxRedirects: opts.maxRedirects,
          });
          const location = redirects[target];
          return {
            status: () => (location === undefined ? 200 : 302),
            headers: () => (location === undefined ? {} : { location }),
            text: async () => "",
          };
        },
        fulfill: async ({ response }: { response: { status: () => number } }) => {
          outcome = { status: response.status() };
        },
      });
      return outcome;
    };

    const goto = vi.fn(async (url: string, _opts?: unknown) => {
      const outcome = await send({ url }, true);
      if (outcome.aborted) throw new Error(`page.goto: net::ERR_ABORTED at ${url}`);
      currentUrl = url;
      for (const sub of subRequests) subOutcomes.push(await send(sub, false));
      return { status: () => outcome.status, statusText: () => "OK" };
    });
    const close = vi.fn(async () => undefined);
    const evaluate = vi.fn(async () => {
      throw new Error("no DOM");
    });
    const page = {
      setDefaultNavigationTimeout: vi.fn(),
      setDefaultTimeout: vi.fn(),
      addInitScript: vi.fn(async () => undefined),
      on: vi.fn(),
      route: vi.fn(async (_pattern: string, h: Handler) => {
        handler = h;
      }),
      goto,
      url: () => currentUrl,
      evaluate,
      request: {
        get: vi.fn(async () => ({ status: () => 404, headers: () => ({}), text: async () => "" })),
      },
    };
    const pw = {
      chromium: {
        launch: async () => ({ newContext: async () => ({ newPage: async () => page }), close }),
      },
    } as unknown as PlaywrightLike;
    return {
      run: (url = START) => auditUrl(url, { loadPlaywright: async () => pw }),
      issuedUrls: () => issued.map((r) => r.url),
      issued,
      subOutcomes,
      continued,
      goto,
      evaluate,
      close,
    };
  }

  const BLOCKED_TARGETS = [
    "http://169.254.169.254/latest/meta-data/",
    "//169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://127.0.0.1:8080/admin",
    "http://2130706433/",
    "http://localhost:3000/",
    "http://app.localhost/",
    "http://intranet/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:10.0.0.5]/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://172.31.255.254/",
    "http://192.168.1.1/",
    "http://[fe80::1]/",
    "http://[fd00::1]/",
    "http://0.0.0.0/",
    "https://user:secret@example.com/",
    "file:///etc/passwd",
    "ftp://example.com/",
    "javascript:alert(1)",
    "http://",
  ];

  it.each(BLOCKED_TARGETS)("never requests blocked navigation redirect target %s", async (location) => {
    const fake = redirectBrowser({ [START]: location });
    const result = await fake.run();
    expect(result).toMatchObject({ mode: "live", score: null, error: "blocked_url", rules: [] });
    expect(fake.issuedUrls()).toEqual([START]);
    expect(fake.goto).toHaveBeenCalledTimes(1);
    expect(fake.evaluate).not.toHaveBeenCalled();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it.each(BLOCKED_TARGETS)("never requests blocked sub-request redirect target %s", async (location) => {
    const asset = "https://example.com/pixel.png";
    const fake = redirectBrowser({ [asset]: location }, [{ url: asset }]);
    await fake.run();
    expect(fake.issuedUrls()).toEqual([START, asset]);
    expect(fake.subOutcomes).toEqual([{ aborted: "blockedbyclient" }]);
  });

  it("validates every hop, rejecting a chain that turns internal after public hops", async () => {
    const fake = redirectBrowser({
      [START]: "/b",
      "https://example.com/b": "https://www.example.org/c",
      "https://www.example.org/c": "http://169.254.169.254/latest/meta-data/",
    });
    expect(await fake.run()).toMatchObject({ score: null, error: "blocked_url" });
    expect(fake.issuedUrls()).toEqual([
      START,
      "https://example.com/b",
      "https://www.example.org/c",
    ]);
  });

  it("follows public redirects by re-navigating, never delegating a redirect to the browser", async () => {
    const fake = redirectBrowser({
      [START]: "/app",
      "https://example.com/app": "https://www.example.org/home",
    });
    const result = await fake.run();
    expect(result.score).not.toBeNull();
    expect(fake.goto.mock.calls.map(([u]) => u)).toEqual([
      START,
      "https://example.com/app",
      "https://www.example.org/home",
    ]);
    expect(fake.issued.every((r) => r.maxRedirects === 0)).toBe(true);
    expect(fake.continued).not.toHaveBeenCalled();
  });

  it("bounds navigation redirect loops", async () => {
    const fake = redirectBrowser({ [START]: START });
    const result = await fake.run();
    expect(result).toMatchObject({
      score: null,
      error: "navigation_failed",
      message: expect.stringMatching(/too many redirects/),
    });
    expect(fake.goto).toHaveBeenCalledTimes(MAX_REDIRECT_HOPS + 1);
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it("bounds sub-request redirect loops", async () => {
    const asset = "https://example.com/loop.js";
    const fake = redirectBrowser({ [asset]: asset }, [{ url: asset }]);
    await fake.run();
    expect(fake.subOutcomes).toEqual([{ aborted: "blockedbyclient" }]);
    expect(fake.issuedUrls().filter((u) => u === asset)).toHaveLength(MAX_REDIRECT_HOPS + 1);
  });

  it("allows local redirects only on the audited local host", async () => {
    const local = "http://localhost:3000/";
    const ok = redirectBrowser({ [local]: "/login" });
    expect((await ok.run(local)).score).not.toBeNull();
    expect(ok.issuedUrls()).toEqual([local, "http://localhost:3000/login"]);

    const other = redirectBrowser({ [local]: "http://192.168.1.1/" });
    expect(await other.run(local)).toMatchObject({ score: null, error: "blocked_url" });
    expect(other.issuedUrls()).toEqual([local]);
  });

  it("follows public sub-request redirects without leaking credentials across origins", async () => {
    const asset = "https://example.com/lib.js";
    const cdn = "https://cdn.example.org/lib.js";
    const fake = redirectBrowser({ [asset]: cdn }, [
      { url: asset, headers: { accept: "*/*", cookie: "sid=1", authorization: "Bearer t" } },
    ]);
    await fake.run();
    expect(fake.subOutcomes).toEqual([{ status: 200 }]);
    expect(fake.issued.at(-1)).toEqual({ url: cdn, headers: { accept: "*/*" }, maxRedirects: 0 });
  });

  it("does not replay a redirected non-GET sub-request", async () => {
    const api = "https://example.com/api";
    const fake = redirectBrowser({ [api]: "https://example.com/other" }, [{ url: api, method: "POST" }]);
    await fake.run();
    expect(fake.issuedUrls()).toEqual([START, api]);
    expect(fake.subOutcomes).toEqual([{ aborted: "blockedbyclient" }]);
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
    const pkg = "playwright";
    const mod = (await import(pkg)) as { chromium: { executablePath: () => string } };
    return existsSync(mod.chromium.executablePath());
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
