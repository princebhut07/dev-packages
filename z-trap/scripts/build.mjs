import { build } from "esbuild";
import { execSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/esm", { recursive: true });
mkdirSync("dist/cjs", { recursive: true });
mkdirSync("dist/types", { recursive: true });
mkdirSync("dist/browser", { recursive: true });

const entries = [
  "src/index.ts",
  "src/playwright.ts",
  "src/puppeteer.ts",
  "src/cypress.ts",
  "src/vitest.ts",
  "src/browser.ts",
];

await build({
  entryPoints: entries,
  outdir: "dist/esm",
  format: "esm",
  platform: "node",
  target: "node18",
  bundle: true,
  splitting: false,
  external: ["playwright", "puppeteer", "cypress", "vitest"],
});

await build({
  entryPoints: entries,
  outdir: "dist/cjs",
  format: "cjs",
  platform: "node",
  target: "node18",
  bundle: true,
  outExtension: { ".js": ".cjs" },
  define: { "import.meta.url": '""' },
  external: ["playwright", "puppeteer", "cypress", "vitest"],
});

writeFileSync("dist/cjs/package.json", JSON.stringify({ type: "commonjs" }, null, 2));

await build({
  entryPoints: ["src/browser.ts"],
  outfile: "dist/browser/z-trap.global.js",
  format: "iife",
  platform: "browser",
  target: "es2020",
  bundle: true,
  minify: true,
});

execSync("npx tsc --project tsconfig.json", { stdio: "inherit" });

for (const file of readdirSync("dist/types")) {
  if (file.endsWith(".d.ts")) {
    const content = readFileSync(join("dist/types", file), "utf8").replace(/\.js"/g, '.cjs"');
    writeFileSync(join("dist/types", file.replace(/\.d\.ts$/, ".d.cts")), content);
  }
}
