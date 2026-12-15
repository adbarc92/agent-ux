import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    dts: true,
    minify: true,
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
    treeshake: true,
    external: ["react", "react-dom", "agent-ux", "../index.js"],
    target: "es2022",
    platform: "browser",
  },
  {
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    dts: false,
    minify: false,
    treeshake: true,
    target: "node20",
    platform: "node",
    banner: {
      js: "#!/usr/bin/env node",
    },
  },
]);
