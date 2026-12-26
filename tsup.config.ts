import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { defineConfig, type Options } from "tsup";

const configs: Options[] = [
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    dts: true,
    minify: true,
    esbuildOptions(opts) {
      opts.minify = true;
      opts.minifySyntax = true;
      opts.minifyIdentifiers = true;
      opts.minifyWhitespace = true;
    },
    treeshake: true,
    sourcemap: false,
    clean: true,
    target: "es2022",
    platform: "browser",
    onSuccess: async () => {
      if (existsSync("dist/index.js")) {
        mkdirSync("docs", { recursive: true });
        copyFileSync("dist/index.js", "docs/agent-ux.js");
      }
    },
  },
  {
    entry: { "react/index": "src/react/index.tsx" },
    format: ["esm"],
    dts: true,
    minify: true,
    esbuildOptions(opts) {
      opts.minify = true;
      opts.minifySyntax = true;
      opts.minifyIdentifiers = true;
      opts.minifyWhitespace = true;
    },
    treeshake: true,
    external: ["react", "react-dom", "@adbarc92/agent-ux", "agent-ux", "../index.js"],
    target: "es2022",
    platform: "browser",
  },
];

if (existsSync("src/cli/index.ts")) {
  configs.push({
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    dts: false,
    minify: false,
    treeshake: true,
    // Playwright is an optional, user-installed peer loaded via dynamic import()
    // by the live-URL auditor; it must never be bundled into dist/cli.js.
    external: ["playwright"],
    target: "node20",
    platform: "node",
    banner: {
      js: "#!/usr/bin/env node",
    },
  });
}

export default defineConfig(configs);
