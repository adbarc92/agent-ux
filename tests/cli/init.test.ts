import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { initSkill } from "../../src/cli/init.js";

const temps: string[] = [];

function makeTempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "agent-ux-init-"));
  temps.push(d);
  return d;
}

describe("npx agent-ux init", () => {
  afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
  });

  it("installs to .claude/skills/agent-ux/SKILL.md for --target claude", async () => {
    const dir = makeTempDir();
    const res = await initSkill({ target: "claude", dir });
    const dest = join(dir, ".claude", "skills", "agent-ux", "SKILL.md");
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(dest, "utf8")).toContain("name: agent-ux");
    expect(res.written).toHaveLength(1);
  });

  it("maps both antigravity and codex to .agents/skills/agent-ux/SKILL.md and deduplicates on --target all", async () => {
    const dir1 = makeTempDir();
    const rA = await initSkill({ target: "antigravity", dir: dir1 });
    expect(rA.written[0]).toMatch(/\.agents[\\/]skills[\\/]agent-ux[\\/]SKILL\.md$/);

    const dir2 = makeTempDir();
    const rC = await initSkill({ target: "codex", dir: dir2 });
    expect(rC.written[0]).toMatch(/\.agents[\\/]skills[\\/]agent-ux[\\/]SKILL\.md$/);

    const dirAll = makeTempDir();
    const rAll = await initSkill({ target: "all", dir: dirAll });
    // 4 unique destinations: .claude/..., .agents/..., .cursor/..., AGENTS.md
    expect(rAll.written).toHaveLength(4);
    expect(existsSync(join(dirAll, ".claude", "skills", "agent-ux", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dirAll, ".agents", "skills", "agent-ux", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dirAll, ".cursor", "rules", "agent-ux.mdc"))).toBe(true);
    expect(existsSync(join(dirAll, "AGENTS.md"))).toBe(true);
  });

  it("writes Cursor frontmatter .mdc file for --target cursor", async () => {
    const dir = makeTempDir();
    await initSkill({ target: "cursor", dir });
    const mdc = readFileSync(join(dir, ".cursor", "rules", "agent-ux.mdc"), "utf8");
    expect(mdc).toMatch(/^---\n/);
    expect(mdc).toContain("alwaysApply: false");
    expect(mdc).toContain("agent-ux");
  });

  it("creates and idempotently updates fenced block in AGENTS.md without clobbering existing content", async () => {
    const dir = makeTempDir();
    const agentsPath = join(dir, "AGENTS.md");
    writeFileSync(agentsPath, "# Team Rules\n\nKeep PRs small.\n", "utf8");

    await initSkill({ target: "agents-md", dir });
    const first = readFileSync(agentsPath, "utf8");
    expect(first).toContain("# Team Rules");
    expect(first).toContain("<!-- agent-ux:start -->");
    expect(first).toContain("<!-- agent-ux:end -->");
    expect(first).toContain("npx @adbarc92/agent-ux audit .");

    // Re-running should replace cleanly, not duplicate the block
    await initSkill({ target: "agents-md", dir });
    const second = readFileSync(agentsPath, "utf8");
    expect(second.match(/<!-- agent-ux:start -->/g)).toHaveLength(1);
    expect(second).toContain("Keep PRs small.");
  });

  it("auto-detects existing workspace directories and falls back to .agents/skills/agent-ux/SKILL.md when none exist", async () => {
    const empty = makeTempDir();
    const rEmpty = await initSkill({ target: "auto", dir: empty });
    expect(rEmpty.written).toHaveLength(1);
    expect(existsSync(join(empty, ".agents", "skills", "agent-ux", "SKILL.md"))).toBe(true);

    const mixed = makeTempDir();
    mkdirSync(join(mixed, ".claude"), { recursive: true });
    mkdirSync(join(mixed, ".cursor"), { recursive: true });
    const rMixed = await initSkill({ target: "auto", dir: mixed });
    expect(rMixed.written).toHaveLength(2);
    expect(existsSync(join(mixed, ".claude", "skills", "agent-ux", "SKILL.md"))).toBe(true);
    expect(existsSync(join(mixed, ".cursor", "rules", "agent-ux.mdc"))).toBe(true);
  });

  it("skips overwriting existing SKILL.md unless --force is passed", async () => {
    const dir = makeTempDir();
    const dest = join(dir, ".agents", "skills", "agent-ux", "SKILL.md");
    mkdirSync(join(dest, ".."), { recursive: true });
    writeFileSync(dest, "custom-content", "utf8");

    const rSkip = await initSkill({ target: "antigravity", dir });
    expect(rSkip.skipped).toHaveLength(1);
    expect(readFileSync(dest, "utf8")).toBe("custom-content");

    const rForce = await initSkill({ target: "antigravity", dir, force: true });
    expect(rForce.written).toHaveLength(1);
    expect(readFileSync(dest, "utf8")).toContain("name: agent-ux");
  });
});

describe("CLI entry (runCli)", () => {
  afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
  });

  it("runs audit with --json, exits 1 when below --min-score, exits 2 on empty dir", async () => {
    const empty = makeTempDir();
    const outEmpty: string[] = [];
    const codeEmpty = await runCli(["audit", empty, "--json"], {
      log: (s) => outEmpty.push(s),
      error: (s) => outEmpty.push(s),
    });
    expect(codeEmpty).toBe(2);
    expect(JSON.parse(outEmpty.join("\n")).error).toBe("no_ui_files");

    const app = makeTempDir();
    writeFileSync(join(app, "index.html"), "<button>Delete</button>", "utf8");
    const outFail: string[] = [];
    const codeFail = await runCli(["audit", app, "--json", "--min-score", "95"], {
      log: (s) => outFail.push(s),
      error: (s) => outFail.push(s),
    });
    expect(codeFail).toBe(1);
    expect(JSON.parse(outFail.join("\n")).score).toBeLessThan(95);
  });

  it("prints usage on --help and version on --version", async () => {
    const helpOut: string[] = [];
    expect(await runCli(["--help"], { log: (s) => helpOut.push(s), error: () => {} })).toBe(0);
    expect(helpOut.join("\n")).toContain("agent-ux audit");
    expect(helpOut.join("\n")).toContain("npx @adbarc92/agent-ux");

    const verOut: string[] = [];
    expect(await runCli(["--version"], { log: (s) => verOut.push(s), error: () => {} })).toBe(0);
    expect(verOut.join("\n")).toMatch(/0\.1\.0/);
  });
});
