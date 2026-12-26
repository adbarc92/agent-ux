import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type InitTarget =
  | "auto"
  | "claude"
  | "antigravity"
  | "cursor"
  | "codex"
  | "agents-md"
  | "all";

export interface InitResult {
  written: string[];
  skipped: string[];
}

const FENCE_START = "<!-- agent-ux:start -->";
const FENCE_END = "<!-- agent-ux:end -->";

const AGENTS_MD_BLOCK = `${FENCE_START}
## Skydive-First UI/UX (\`agent-ux\`)

When building or modifying web UIs in this repo, keep them **Skydive-first, human-supplemental**:
- Run \`npx @adbarc92/agent-ux audit .\` to check the 10 Skydive-UX rules (target score >= 90).
- Expose actions without requiring the mouse cursor via \`agent-ux\` (\`registerAction\` / \`data-agent-action\`, auto-bridged to \`document.modelContext\`), \`Cmd+K\` Command Bar, and \`Alt+/\` Key Hints.
- Keep pointer interactions working seamlessly for humans; guard destructive buttons with \`data-agent-confirm\` or \`destructive: true\`, emit explicit \`data-agent-state\` / \`setState()\` status signals, and support Instant Mode / \`prefers-reduced-motion\`.
${FENCE_END}`;

/**
 * Range of the first well-formed fenced block: an opener and closer with no other marker
 * between them. Stray markers (unclosed, orphaned, reversed) are never paired across another
 * marker, so the user text around them is left alone.
 */
function findFencedBlock(text: string): { start: number; end: number } | null {
  const firstStart = text.indexOf(FENCE_START);
  if (firstStart === -1) return null;
  const endIdx = text.indexOf(FENCE_END, firstStart);
  if (endIdx === -1) return null;
  return { start: text.lastIndexOf(FENCE_START, endIdx), end: endIdx + FENCE_END.length };
}

function resolveBundledSkillPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "..", "..", "skills", "agent-ux", "SKILL.md"),
    resolve(here, "..", "skills", "agent-ux", "SKILL.md"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error("Could not locate bundled skills/agent-ux/SKILL.md");
}

function toCursorMdc(skillContent: string): string {
  const body = skillContent.replace(/^---[\s\S]*?---\s*/, "");
  return `---
description: Skydive-first, human-supplemental UI/UX conventions and agent-ux integration
alwaysApply: false
---

${body}`;
}

type ConcreteTarget = "claude" | "agents" | "cursor" | "agents-md";

function resolveTargets(target: InitTarget, rootDir: string): ConcreteTarget[] {
  if (target === "all") return ["claude", "agents", "cursor", "agents-md"];
  if (target === "claude") return ["claude"];
  if (target === "antigravity" || target === "codex") return ["agents"];
  if (target === "cursor") return ["cursor"];
  if (target === "agents-md") return ["agents-md"];

  // auto detection
  const detected: ConcreteTarget[] = [];
  if (existsSync(join(rootDir, ".claude"))) detected.push("claude");
  if (existsSync(join(rootDir, ".agents")) || existsSync(join(rootDir, ".agent"))) {
    detected.push("agents");
  }
  if (existsSync(join(rootDir, ".cursor"))) detected.push("cursor");
  if (existsSync(join(rootDir, "AGENTS.md"))) detected.push("agents-md");
  return detected.length > 0 ? detected : ["agents"];
}

export async function initSkill(opts: {
  target: InitTarget;
  dir: string;
  force?: boolean;
}): Promise<InitResult> {
  const rootDir = resolve(opts.dir);
  const skillText = await readFile(resolveBundledSkillPath(), "utf8");
  const targets = Array.from(new Set(resolveTargets(opts.target, rootDir)));
  const written: string[] = [];
  const skipped: string[] = [];

  for (const t of targets) {
    if (t === "agents-md") {
      const dest = join(rootDir, "AGENTS.md");
      let next = `${AGENTS_MD_BLOCK}\n`;
      if (existsSync(dest)) {
        const current = await readFile(dest, "utf8");
        const block = findFencedBlock(current);
        if (block) {
          next = current.slice(0, block.start) + AGENTS_MD_BLOCK + current.slice(block.end);
        } else {
          const sep = current.endsWith("\n") ? "\n" : "\n\n";
          next = `${current}${sep}${AGENTS_MD_BLOCK}\n`;
        }
      }
      await writeFile(dest, next, "utf8");
      written.push(dest);
      continue;
    }

    const dest =
      t === "claude"
        ? join(rootDir, ".claude", "skills", "agent-ux", "SKILL.md")
        : t === "agents"
          ? join(rootDir, ".agents", "skills", "agent-ux", "SKILL.md")
          : join(rootDir, ".cursor", "rules", "agent-ux.mdc");

    if (existsSync(dest) && !opts.force) {
      skipped.push(dest);
      continue;
    }

    await mkdir(dirname(dest), { recursive: true });
    const content = t === "cursor" ? toCursorMdc(skillText) : skillText;
    await writeFile(dest, content, "utf8");
    written.push(dest);
  }

  return { written, skipped };
}
