// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { auditDirectory, formatAuditTerminal } from "../../src/cli/audit.js";
import { initSkill } from "../../src/cli/init.js";
import { evaluateRules, RULE_META, scoreViolation } from "../../src/cli/rules.js";
import type { AuditReport, AuditRuleResult } from "../../src/types.js";

type RuleKey = keyof typeof RULE_META;

const RULE_IDS = Object.values(RULE_META).map((m) => m.id);

function fixture(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-ux-rules-deep-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

interface Sources {
  css?: string;
  markup?: string;
  module?: string;
  lineOffset?: number;
}

function evaluate({ css, markup, module, lineOffset = 0 }: Sources): AuditRuleResult[] {
  const file = (relPath: string, content: string | undefined) =>
    content === undefined ? [] : [{ relPath, content, lineOffset }];
  return evaluateRules({
    targetDir: join(tmpdir(), "agent-ux-this-directory-does-not-exist"),
    styleFiles: file("app.css", css),
    markupFiles: file("app.tsx", markup),
    moduleFiles: file("app.ts", module),
  });
}

function check(key: RuleKey, sources: Sources): AuditRuleResult {
  return evaluate(sources).find((r) => r.id === RULE_META[key].id)!;
}

const lines = (r: AuditRuleResult) => r.findings.map((f) => f.line);

describe("scoring and report shape", () => {
  it.each([
    [0, "pass", 10],
    [1, "warn", 5],
    [2, "warn", 5],
    [3, "fail", 0],
    [9, "fail", 0],
  ] as const)("scoreViolation: %i findings is %s (%i)", (n, status, score) => {
    const findings = Array.from({ length: n }, (_, i) => ({ file: "f", line: i + 1, snippet: "s" }));
    const result = scoreViolation(RULE_META.hoverOnly, findings);
    expect(result).toMatchObject({ status, score, maxScore: 10, findingsCount: n });
    expect(result.findings).toEqual(findings.slice(0, 5));
  });

  it.each<[string, Sources]>([
    ["no files", {}],
    ["empty files", { css: "", markup: "", module: "" }],
    ["unbalanced CSS", { css: "}}}{{{ .a:hover { display: block" }],
    ["unterminated CSS string", { css: '.a { content: "oops } .b { color: red }' }],
    ["unterminated CSS comment", { css: ".a { color: red } /* never closed" }],
    ["unterminated HTML comment", { markup: "<p>ok</p><!-- never closed" }],
    ["unterminated tag", { markup: "<button class=" }],
    ["stray closers", { markup: "</button></a></style>}}>>" }],
    ["unterminated action object", { module: 'registerAction({ title: "Delete"' }],
  ])("returns all ten rules in canonical order for %s", (_name, sources) => {
    expect(evaluate(sources).map((r) => r.id)).toEqual(RULE_IDS);
  });

  it("adds lineOffset to findings and trims CRLF from snippets", () => {
    const result = check("destructive", {
      markup: "<p>ok</p>\r\n  <button>Delete</button>\r\n",
      lineOffset: 40,
    });
    expect(result.findings).toEqual([
      { file: "app.tsx", line: 42, snippet: "<button>Delete</button>" },
    ]);
  });

  it("caps snippets at 120 characters", () => {
    const result = check("destructive", { markup: `<button>Delete ${"x".repeat(500)}</button>` });
    expect(result.findings[0]!.snippet).toHaveLength(120);
  });
});

describe("CSS rules", () => {
  it.each([
    [".a:hover { display: flex }", 1],
    [".a:hover { display: grid }", 1],
    [".a:hover { visibility: visible }", 1],
    [".a:hover { opacity: 1.0 }", 1],
    [".a:hover, .a:focus-within { opacity: 1 }", 0],
    [".a:hover, .a:focus-visible { opacity: 1 }", 0],
    [".a:hover, .a:focus { opacity: 1 }", 0],
    [".a:hover { color: red }", 0],
    [".a:hover { opacity: 0.5 }", 0],
    [".a:hover { display: none }", 0],
    [".a { display: block }", 0],
  ])("no-hover-only-actions: %s -> %i", (css, count) => {
    expect(check("hoverOnly", { css }).findingsCount).toBe(count);
  });

  it("reports hover rules nested in @media at the selector line with a one-line snippet", () => {
    const css = "@media (min-width: 1px) {\n\n  .a:hover\n  .b { display: block; }\n}";
    expect(check("hoverOnly", { css }).findings).toEqual([
      { file: "app.css", line: 3, snippet: ".a:hover .b { ... }" },
    ]);
  });

  it("does not mistake a comment opener inside a CSS string for a comment", () => {
    const css = '.a::before { content: "/*"; }\n.b:hover { display: block; }\n/* end */';
    expect(lines(check("hoverOnly", { css }))).toEqual([2]);
  });

  it("ignores everything after an unterminated CSS comment, as browsers do", () => {
    const css = ".a { color: red }\n/* .b:hover { display: block; }";
    expect(check("hoverOnly", { css }).findingsCount).toBe(0);
  });

  it("keeps line numbers exact after a multi-line comment containing braces", () => {
    const css = "/* {\n }\n { */\n.a:hover { display: block; }";
    expect(lines(check("hoverOnly", { css }))).toEqual([4]);
  });

  it.each([
    ["transition: opacity 0.15s", 0],
    ["transition: none", 0],
    ["transition: a 100ms, b 100ms 400ms", 0],
    ["transition-delay: 2s", 0],
    ["animation-delay: 2s", 0],
    ["transition: opacity var(--d-300ms)", 0],
    ["transition: a 100ms, b 400ms", 1],
    ["transition: color 300MS", 1],
    ["transition: opacity var(--t, 300ms)", 1],
    ["transition-duration: 100ms, 151ms", 1],
    ["animation-duration: 100ms, 1s", 1],
    ["animation: spin 1s linear infinite", 1],
    ["scroll-behavior: smooth", 1],
    ["scroll-behavior: auto", 0],
  ])("transition-latency: %s -> %i", (declaration, count) => {
    expect(check("transitionLatency", { css: `.a { ${declaration}; }` }).findingsCount).toBe(count);
  });

  it("an Instant Mode override excuses latency but does not count as reduced-motion support", () => {
    const css = '.a { transition: all 1s; }\n:root[data-agent-mode="instant"] * { transition: none; }';
    expect(check("transitionLatency", { css }).status).toBe("pass");
    expect(check("reducedMotion", { css }).status).toBe("fail");
  });

  it("a commented-out Instant Mode override excuses nothing", () => {
    const css = '.a { transition: all 1s; }\n/* [data-agent-mode="instant"] {} */';
    expect(check("transitionLatency", { css }).findingsCount).toBe(1);
  });

  it.each([
    ["@media (prefers-reduced-motion: reduce) { * { transition: none; } }", "pass"],
    ["@media screen and (prefers-reduced-motion: reduce) { * { transition: none; } }", "pass"],
    ["@media all and (prefers-reduced-motion) { * { transition: none; } }", "pass"],
    ["@media (min-width: 1px) and (prefers-reduced-motion: reduce) { * { color: red; } }", "pass"],
    ["@media print,\n  (prefers-reduced-motion: reduce) { * { transition: none; } }", "pass"],
    ["@media screen { .a { color: red; } }", "fail"],
    ["@media screen { .prefers-reduced-motion { color: red; } }", "fail"],
    ["/* @media screen and (prefers-reduced-motion: reduce) {} */", "fail"],
  ])("prefers-reduced-motion: %s -> %s", (css, status) => {
    expect(check("reducedMotion", { css }).status).toBe(status);
  });
});

describe("overlay rule", () => {
  const fixed = (z: string) => `.x { position: fixed; z-index: ${z}; }`;

  it.each([
    [fixed("1000"), 1],
    [fixed("999"), 0],
    [fixed("-1000"), 0],
    [fixed("auto"), 0],
    [".x { position: absolute; z-index: 9999; }", 0],
  ])("CSS: %s -> %i", (css, count) => {
    expect(check("overlays", { css }).findingsCount).toBe(count);
  });

  it.each([
    ['<div role="dialog"></div>', 0],
    ["<div role='alertdialog'></div>", 0],
    ['<div aria-modal="true"></div>', 0],
    ['<div aria-modal="false"></div>', 1],
    ['<!-- <div role="dialog"></div> -->', 1],
    ['{/* <div role="dialog"></div> */}', 1],
  ])("a high fixed layer alongside %s -> %i", (markup, count) => {
    expect(check("overlays", { css: fixed("5000"), markup }).findingsCount).toBe(count);
  });

  it.each([
    ['<div class="cookie-banner"></div>', 1],
    ['<div id="intercom"></div>', 1],
    ['<div className="chat-widget"></div>', 1],
    ['<div onClick={() => a > b} className="floating-toast"></div>', 1],
    ['<div class="cookie-banner" role="dialog"></div>', 0],
    ['<div class="cookies"></div>', 0],
    ["<p>cookie policy</p>", 0],
  ])("markup: %s -> %i", (markup, count) => {
    expect(check("overlays", { markup }).findingsCount).toBe(count);
  });
});

describe("control rules", () => {
  it.each([
    ['<li draggable="true">x</li>', 1],
    ["<li draggable='true'>x</li>", 1],
    ["<li draggable=true>x</li>", 1],
    ["<li onDragStart={go}>x</li>", 1],
    ["<li draggable={true}>x</li>", 1],
    ["<li draggable={ true }>x</li>", 1],
    ['<li draggable="false">x</li>', 0],
    ["<li draggable={false}>x</li>", 0],
    ["<li draggable={ false }>x</li>", 0],
    ["<li draggable={true} onKeyDown={go}>x</li>", 0],
    ["{/* <li draggable={true}>x</li> */}", 0],
    ['<li draggable="true" onKeyDown={go}>x</li>', 0],
    ['<li draggable="true" data-agent-action="move">x</li>', 0],
    ['<!-- <li draggable="true">x</li> -->', 0],
  ])("no-drag-only-controls: %s -> %i", (markup, count) => {
    expect(check("dragOnly", { markup }).findingsCount).toBe(count);
  });

  it.each([
    ["<div draggable>x</div>", 1],
    ["<div draggable/>", 1],
    ['<div\n  className="a > b"\n  onClick={() => go({ a: 1 })}\n  draggable\n/>', 1],
    ["<List render={() => <li draggable>x</li>} />", 1],
    ["<div draggable onKeyDown={go}>x</div>", 0],
    ['<div draggable data-agent-action="move">x</div>', 0],
    ["<div draggable = {false}>x</div>", 0],
    ["<div draggable={isOn}>x</div>", 0],
    ["<div data-draggable>x</div>", 0],
    ['<div className="is draggable now">x</div>', 0],
    ["<p>this is draggable text</p>", 0],
    ["const { a, draggable } = props;", 0],
    ["{/* <div draggable>x</div> */}", 0],
  ])("no-drag-only-controls, bare JSX attribute: %s -> %i", (markup, count) => {
    expect(check("dragOnly", { markup }).findingsCount).toBe(count);
  });

  it.each([
    ["app.jsx", 1],
    ["app.tsx", 1],
    ["index.html", 0],
    ["app.vue", 0],
  ])("a bare draggable attribute in %s -> %i", (relPath, count) => {
    const results = evaluateRules({
      targetDir: join(tmpdir(), "agent-ux-this-directory-does-not-exist"),
      styleFiles: [],
      markupFiles: [{ relPath, content: "<div draggable>x</div>", lineOffset: 0 }],
      moduleFiles: [],
    });
    expect(results.find((r) => r.id === RULE_META.dragOnly.id)!.findingsCount).toBe(count);
  });

  it("a keyboard handler far from the draggable element does not excuse it", () => {
    const markup = `<li draggable="true">x</li>${" ".repeat(400)}<b onKeyDown={go}></b>`;
    expect(check("dragOnly", { markup }).findingsCount).toBe(1);
  });

  it.each([
    ["<button><svg/></button>", 1],
    ["<button><CloseIcon /></button>", 1],
    ['<a href="/x"><i class="fa icon-x"></i></a>', 1],
    ['<button aria-label=""><svg/></button>', 1],
    ["<button title='  '><svg/></button>", 1],
    ["<button aria-label=Close><svg/></button>", 0],
    ['<button aria-label={t("close")}><svg/></button>', 0],
    ['<button aria-labelledby="id"><svg/></button>', 0],
    ['<button data-agent-label="Close"><svg/></button>', 0],
    ['<button aria-label="" title="Close"><svg/></button>', 0],
    ["<button><svg><path/></svg> Save</button>", 0],
    ['<button data-x="a > b" title="Close"><svg/></button>', 0],
    ["<div><svg/></div>", 0],
  ])("labeled-icon-controls: %s -> %i", (markup, count) => {
    expect(check("iconLabels", { markup }).findingsCount).toBe(count);
  });

  it.each([
    ["<BUTTON>DELETE</BUTTON>", 1],
    ['<a href="#">Reset password</a>', 1],
    ["<button title='Purge cache'><svg/></button>", 1],
    ['<button aria-label="Delete" />', 1],
    ['<button class="confirm-delete">Delete</button>', 1],
    ["<button>Deleted items</button>", 0],
    ["<button onClick={() => remove(id)}>Save</button>", 0],
    ["<button onConfirm={go}>Delete</button>", 0],
    ['<button data-agent-confirm="a > b">Delete</button>', 0],
    [`<button onclick="return confirm('Sure?')">Delete</button>`, 0],
    ['<button onClick={() => window.confirm("Sure?") && go()}>Delete</button>', 0],
    ["<button-group>Delete</button-group>", 0],
    ["<div>Delete</div>", 0],
  ])("guarded-destructive-actions: %s -> %i", (markup, count) => {
    expect(check("destructive", { markup }).findingsCount).toBe(count);
  });

  it("attributes text to the right control when a closing tag is missing", () => {
    const markup = "<button>Save\n<button>Delete</button>";
    expect(lines(check("destructive", { markup }))).toEqual([2]);
  });

  it("abandons a header longer than 8 KB and still audits later controls", () => {
    const markup = `<button ${"x ".repeat(5000)}\n<button>Delete</button>`;
    expect(lines(check("destructive", { markup }))).toEqual([2]);
  });

  it.each([
    ['registerAction({ title: "Delete all" })', 1],
    ["useAgentAction({ title: `Remove row` })", 1],
    ['registerAction({ title: "Delete all", destructive: false })', 1],
    ['registerAction({ title: "Delete all", destructive: true })', 0],
    [
      'registerAction({ title: "Delete", description: "a } brace", execute() { return { a: 1 }; }, destructive: true })',
      0,
    ],
    ['registerAction({ title: "Save" })', 0],
    ['registerAction({ title: "Delete"', 0],
    ['somethingElse({ title: "Delete" })', 0],
  ])("action objects: %s -> %i", (module, count) => {
    expect(check("destructive", { module }).findingsCount).toBe(count);
  });
});

describe("markup comment stripping", () => {
  it.each<[string, string, number[]]>([
    ["several comments in one JSX container", "{/* a */ /* <button>Delete</button> */}", []],
    ["code after a JSX comment", "{/* note */\n ok && <button>Delete</button>}", [2]],
    ["a multi-line HTML comment", "<!--\n<button>Delete</button>\n-->\n<button>Purge</button>", [4]],
    ["an unterminated HTML comment", "<!--\n<button>Delete</button>", []],
    ["an unterminated JSX comment", "{/* open\n<button>Delete</button>", [2]],
    [
      "image/* and video/* attribute values",
      '<input accept="image/*">\n<button>Delete</button>\n<input accept="video/*"> */',
      [2],
    ],
    [
      "a comment inside a style body",
      "<style>.a{/* } <button>Delete</button> */color:red}</style>\n<button>Purge</button>",
      [2],
    ],
  ])("%s", (_name, markup, expected) => {
    expect(lines(check("destructive", { markup }))).toEqual(expected);
  });
});

describe("presence rules", () => {
  it.each<[string, Sources, string]>([
    ["document.modelContext", { module: "document.modelContext.registerTool(t)" }, "pass"],
    ["registerAction", { module: "ux.registerAction(a)" }, "pass"],
    ["useAgentAction", { markup: "useAgentAction(a)" }, "pass"],
    ["data-agent-action", { markup: '<b data-agent-action="x"></b>' }, "pass"],
    ["kbar only", { module: 'import "kbar"' }, "warn"],
    ["Ctrl+K text only", { markup: "<kbd>Ctrl+K</kbd>" }, "warn"],
    ["nothing", { markup: "<p></p>" }, "fail"],
  ])("cursor-free-surface: %s", (_name, sources, status) => {
    expect(check("cursorFree", sources).status).toBe(status);
  });

  it.each<[string, Sources, string]>([
    ["data-agent-state", { markup: '<b data-agent-state="idle"></b>' }, "pass"],
    ["useAgentState()", { module: "useAgentState()" }, "pass"],
    ["aria-live with role=status", { markup: '<p aria-live="polite" role="status"></p>' }, "pass"],
    ["aria-live with aria-busy", { markup: '<p aria-live="polite" aria-busy="true"></p>' }, "pass"],
    ["role=status alone", { markup: '<p role="status"></p>' }, "warn"],
    ["aria-live alone", { markup: '<p aria-live="polite"></p>' }, "warn"],
    ["a commented-out signal", { markup: '{/* <p data-agent-state="idle"/> */}' }, "fail"],
  ])("video-legible-state: %s", (_name, sources, status) => {
    expect(check("state", sources).status).toBe(status);
  });
});

describe("auditDirectory", () => {
  it("scans every supported extension, case-insensitively, and nothing else", async () => {
    const names = ["a.css", "b.scss", "c.html", "d.htm", "e.jsx", "f.tsx", "g.vue", "h.svelte", "i.ts", "j.js", "k.mjs", "L.HTML"];
    const files = Object.fromEntries([...names, "README.md", "data.json", "x.py"].map((n) => [n, ""]));
    await expect(auditDirectory(fixture(files))).resolves.toMatchObject({ filesScanned: names.length });
  });

  it("skips generated directories at any depth plus minified, declaration, and test files", async () => {
    const bad = "<button>Delete</button>";
    const dirs = ["node_modules", ".git", "dist", "build", ".next", "coverage", ".superpowers"];
    const skipped = [
      ...dirs.map((d) => `${d}/x.html`),
      "packages/app/node_modules/x.html",
      "app.min.js",
      "app.min.css",
      "types.d.ts",
      "a.test.tsx",
      "a.spec.jsx",
    ];
    const dir = fixture({ ...Object.fromEntries(skipped.map((f) => [f, bad])), "index.html": "<p></p>" });
    const report = await auditDirectory(dir);
    expect(report.filesScanned).toBe(1);
    expect(report.rules.flatMap((r) => r.findings)).toEqual([]);
  });

  it("reports nested files with POSIX relative paths", async () => {
    const report = await auditDirectory(fixture({ "src/deep/page.html": "<button>Delete</button>" }));
    expect(report.rules.flatMap((r) => r.findings.map((f) => f.file))).toEqual(["src/deep/page.html"]);
  });

  it("maps findings in several inline <style> blocks to their lines in the page", async () => {
    const html = [
      "<style>",
      ".a:hover { display: block }",
      "</style>",
      '<style media="print">',
      ".b:hover { display: block }",
      "</style>",
    ].join("\n");
    const report = await auditDirectory(fixture({ "index.html": html }));
    expect(lines(report.rules.find((r) => r.id === RULE_META.hoverOnly.id)!)).toEqual([2, 5]);
  });

  it.each([
    ["llms.txt", "pass"],
    ["public/llms.txt", "pass"],
    ["docs/llms.txt", "pass"],
    ["src/llms.txt", "fail"],
  ])("aeo-llms-txt: %s -> %s", async (path, status) => {
    const report = await auditDirectory(fixture({ "index.html": "", [path]: "# App" }));
    expect(report.rules.find((r) => r.id === RULE_META.llmsTxt.id)!.status).toBe(status);
  });

  it.each([
    ["an HTML comment", "index.html", "<!-- <style>.a:hover { display: block }</style> -->"],
    ["a JSX comment", "app.tsx", "{/* <style>.a:hover { display: block }</style> */}"],
  ])("a <style> block inside %s raises no findings", async (_name, file, content) => {
    const report = await auditDirectory(fixture({ [file]: content }));
    expect(report.rules.find((r) => r.id === RULE_META.hoverOnly.id)!.findingsCount).toBe(0);
  });

  it("keeps lines and snippets exact for a live <style> after a commented-out one", async () => {
    const html = [
      "<!--",
      "<style>.a:hover { display: block }</style>",
      "-->",
      "<style",
      '  media="screen">',
      ".b { transition: all 1s; /* slow */ }",
      "</style>",
    ].join("\n");
    const report = await auditDirectory(fixture({ "index.html": html }));
    expect(report.rules.find((r) => r.id === RULE_META.transitionLatency.id)!.findings).toEqual([
      { file: "index.html", line: 6, snippet: ".b { transition: all 1s; /* slow */ }" },
    ]);
  });
});

describe("formatAuditTerminal", () => {
  it("aligns scores, hides detail for passing rules, and counts undisplayed findings", () => {
    const findings = Array.from({ length: 7 }, (_, i) => ({ file: "a.css", line: i + 1, snippet: `s${i}` }));
    const report: AuditReport = {
      targetDir: "/app",
      filesScanned: 3,
      score: 15,
      grade: "F",
      rules: [
        scoreViolation(RULE_META.hoverOnly, []),
        scoreViolation(RULE_META.dragOnly, findings.slice(0, 1)),
        scoreViolation(RULE_META.overlays, findings),
      ],
    };
    expect(formatAuditTerminal(report).split("\n")).toEqual([
      "agent-ux Skydive Readiness Audit — 15/100 (Grade F)",
      "Target: /app (3 files scanned)",
      "",
      `[PASS] 10/10  ${RULE_META.hoverOnly.id} — ${RULE_META.hoverOnly.title}`,
      `[WARN]  5/10  ${RULE_META.dragOnly.id} — ${RULE_META.dragOnly.title}`,
      "       - a.css:1  s0",
      `       Fix: ${RULE_META.dragOnly.fixHint}`,
      `[FAIL]  0/10  ${RULE_META.overlays.id} — ${RULE_META.overlays.title}`,
      ...findings.slice(0, 5).map((f) => `       - a.css:${f.line}  ${f.snippet}`),
      "       ... and 2 more",
      `       Fix: ${RULE_META.overlays.fixHint}`,
    ]);
  });
});

describe("initSkill", () => {
  const START = "<!-- agent-ux:start -->";
  const END = "<!-- agent-ux:end -->";
  const bundled = readFileSync(
    fileURLToPath(new URL("../../skills/agent-ux/SKILL.md", import.meta.url)),
    "utf8",
  );
  const agentsMd = (dir: string) => readFileSync(join(dir, "AGENTS.md"), "utf8");

  it("copies the bundled skill verbatim", async () => {
    const dir = fixture();
    const { written } = await initSkill({ target: "claude", dir });
    expect(readFileSync(written[0]!, "utf8")).toBe(bundled);
  });

  it("gives Cursor its own frontmatter in place of the skill's", async () => {
    const dir = fixture();
    const { written } = await initSkill({ target: "cursor", dir });
    const mdc = readFileSync(written[0]!, "utf8");
    expect(mdc.startsWith("---\ndescription: ")).toBe(true);
    expect(mdc).not.toContain("name: agent-ux");
    expect(mdc.endsWith(bundled.slice(bundled.indexOf("# `agent-ux`")))).toBe(true);
  });

  it("replaces only the fenced block, byte for byte, and is idempotent", async () => {
    const dir = fixture({ "AGENTS.md": `before\n${START}\nstale\n${END}\nafter, no newline` });
    await initSkill({ target: "agents-md", dir });
    const first = agentsMd(dir);
    expect(first.startsWith(`before\n${START}\n`)).toBe(true);
    expect(first.endsWith(`${END}\nafter, no newline`)).toBe(true);
    expect(first).not.toContain("stale");
    await initSkill({ target: "agents-md", dir });
    expect(agentsMd(dir)).toBe(first);
  });

  it.each([
    ["with a trailing newline", "# Rules\n", "# Rules\n\n"],
    ["without a trailing newline", "# Rules", "# Rules\n\n"],
  ])("appends after one blank line to a file %s, then stays stable", async (_name, original, prefix) => {
    const dir = fixture({ "AGENTS.md": original });
    await initSkill({ target: "agents-md", dir });
    const first = agentsMd(dir);
    expect(first.startsWith(prefix + START)).toBe(true);
    expect(first.endsWith(`${END}\n`)).toBe(true);
    await initSkill({ target: "agents-md", dir });
    expect(agentsMd(dir)).toBe(first);
  });

  it.each([
    ["an unclosed fence", `${START}\nmy notes\n`],
    ["a lone closing fence", `${END}\nmy notes\n`],
    ["reversed fences", `${END}\nmy notes\n${START}\n`],
  ])("appends rather than overwriting around %s", async (_name, original) => {
    const dir = fixture({ "AGENTS.md": original });
    await initSkill({ target: "agents-md", dir });
    expect(agentsMd(dir).startsWith(original)).toBe(true);
    expect(agentsMd(dir).endsWith(`${END}\n`)).toBe(true);
  });

  it.each([
    ["an unclosed fence", `${START}\nmy notes\n`],
    ["a lone closing fence", `${END}\nmy notes\n`],
    ["reversed fences", `${END}\nmy notes\n${START}\nmore notes\n`],
  ])("repeat runs preserve notes and add no duplicate block around %s", async (_name, original) => {
    const dir = fixture({ "AGENTS.md": original });
    await initSkill({ target: "agents-md", dir });
    const first = agentsMd(dir);
    expect(first.startsWith(`${original}\n${START}\n`)).toBe(true);
    await initSkill({ target: "agents-md", dir });
    await initSkill({ target: "agents-md", dir });
    expect(agentsMd(dir)).toBe(first);
  });

  it("updates a stale block in place when stray fences surround it", async () => {
    const before = `${END}\nnotes a\n${START}\nnotes b\n`;
    const after = `\nnotes c\n${END}\nnotes d\n${START}\n`;
    const dir = fixture({ "AGENTS.md": `${before}${START}\nstale\n${END}${after}` });
    await initSkill({ target: "agents-md", dir });
    const result = agentsMd(dir);
    expect(result.startsWith(`${before}${START}\n`)).toBe(true);
    expect(result.endsWith(`${END}${after}`)).toBe(true);
    expect(result).not.toContain("stale");
  });

  it("auto-detects the legacy .agent directory and an existing AGENTS.md", async () => {
    const dir = fixture({ ".agent/keep": "", "AGENTS.md": "# Rules\n" });
    const { written, skipped } = await initSkill({ target: "auto", dir });
    expect(written).toEqual([
      join(dir, ".agents", "skills", "agent-ux", "SKILL.md"),
      join(dir, "AGENTS.md"),
    ]);
    expect(skipped).toEqual([]);
    expect(existsSync(join(dir, ".claude"))).toBe(false);
    expect(existsSync(join(dir, ".cursor"))).toBe(false);
  });

  it("skips only the files that already exist and leaves them untouched", async () => {
    const dir = fixture({ ".claude/skills/agent-ux/SKILL.md": "mine" });
    const { written, skipped } = await initSkill({ target: "all", dir });
    const mine = join(dir, ".claude", "skills", "agent-ux", "SKILL.md");
    expect(skipped).toEqual([mine]);
    expect(written).toHaveLength(3);
    expect(readFileSync(mine, "utf8")).toBe("mine");
  });
});
