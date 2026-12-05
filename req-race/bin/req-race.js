#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { formatRaceReport } from "../src/index.js";

const args = process.argv.slice(2);

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`
req-race — Automated stale-fetch race condition & double-submit tester

Usage:
  npx req-race <url> [options]

Options:
  --mode <mode>        reverse-order | jitter | throttle-mutations | timeout (default: reverse-order)
  --delay <ms>         Delay ms for reordered requests (default: 1000)
  --timeout <ms>       Timeout ms when using --mode timeout (default: 1500)
  --wait <ms>          Wait ms after load to collect requests (default: 1500)
  --json               Output machine-readable JSON
  -h, --help           Show this help message
`);
  process.exit(0);
}

const getArgValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
};

const url = args.find((a) => !a.startsWith("-"));
const mode = getArgValue("--mode") || "reverse-order";
const delayMs = Number(getArgValue("--delay") ?? 1000);
const timeoutMs = Number(getArgValue("--timeout") ?? 1500);
const waitMs = Number(getArgValue("--wait") ?? 1500);
const jsonOutput = args.includes("--json");

const VALID_MODES = new Set(["reverse-order", "jitter", "throttle-mutations", "timeout"]);

if (!url) {
  console.error("Error: Please provide a target URL, e.g. npx req-race http://localhost:5173");
  process.exit(1);
}

if (!/^(https?|file):\/\//i.test(url)) {
  console.error(`Error: Invalid URL "${url}". Expected http://, https://, or file:// URL.`);
  process.exit(1);
}

if (!VALID_MODES.has(mode)) {
  console.error(
    `Error: Invalid --mode "${mode}". Expected one of: ${Array.from(VALID_MODES).join(", ")}.`
  );
  process.exit(1);
}

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is required for CLI URL testing.\nInstall it with: npm i -D playwright && npx playwright install chromium"
  );
  process.exit(1);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(resolve(__dirname, "../src/index.js"), "utf8").replace(
  /\bexport\s+(?=function\b)/g,
  ""
);

const browser = await playwright.chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.addInitScript(
    ({ source, opts }) => {
      const factory = new Function(`${source}\nreturn enableFetchRaceChaos;`);
      const enable = factory();
      window.__reqRace = enable(opts);
    },
    { source: coreSource, opts: { mode, delayMs, timeoutMs } }
  );

  await page.goto(url, { waitUntil: "networkidle" });
  if (waitMs > 0) await page.waitForTimeout(waitMs);

  const stats = await page.evaluate(() => window.__reqRace?.getStats() ?? null);
  const logs = await page.evaluate(() => window.__reqRace?.getLogs() ?? []);

  if (jsonOutput) {
    console.log(JSON.stringify({ stats, logs }, null, 2));
  } else {
    console.log(formatRaceReport(stats));
  }

  const hasIssues = stats && (stats.unabortedStaleCount > 0 || stats.duplicateMutations > 0);
  process.exit(hasIssues ? 1 : 0);
} finally {
  await browser.close();
}
