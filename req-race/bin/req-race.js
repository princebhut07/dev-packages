#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MODES,
  VERSION,
  formatRaceReport,
  loadConfig,
  toJUnit,
  toJson,
  toMarkdown,
  toSarif,
} from "../dist/esm/index.js";

const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  console.log(VERSION);
  process.exit(0);
}

if (args.includes("--list-modes")) {
  console.log(MODES.join("\n"));
  process.exit(0);
}

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`
req-race v${VERSION} — Automated stale-fetch race condition & double-submit tester

Usage:
  npx req-race <url> [options]

Options:
  --mode <m>           Comma-separated modes (${MODES.join(" | ")})
  --delay <ms>         Delay ms for reordered/slow/throttled requests (default: 1000)
  --timeout <ms>       Timeout ms for timeout mode (default: 1500)
  --wait <ms>          Wait ms after load to collect telemetry (default: 1500)
  --seed <n>           Deterministic PRNG seed
  --format <f>         text | json | sarif | junit | markdown (default: text)
  --json               Alias for --format json
  --output <file>      Write report to file
  --fail-on <metrics>  Comma list: unaborted-stale,duplicate-mutation,timeout,failed
  --list-modes         List all 13 chaos modes
  --no-color           Disable ANSI colors
  -v, --version        Show version
  -h, --help           Show help
`);
  process.exit(0);
}

const getArgValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
};

const url = args.find((a) => !a.startsWith("-"));
if (!url || !/^(https?|file):\/\//i.test(url)) {
  console.error("Error: Please provide a valid http://, https://, or file:// URL.");
  process.exit(2);
}

const cfg = await loadConfig(process.cwd(), getArgValue("--config") ?? undefined);
const modeRaw = getArgValue("--mode") ?? cfg.mode ?? "reverse-order";
const mode = Array.isArray(modeRaw)
  ? modeRaw
  : String(modeRaw)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

for (const m of mode) {
  if (!MODES.includes(m)) {
    console.error(`Error: Unknown mode "${m}". Run --list-modes to see valid modes.`);
    process.exit(2);
  }
}

const delayMs = Number(getArgValue("--delay") ?? cfg.delay ?? 1000);
const timeoutMs = Number(getArgValue("--timeout") ?? cfg.timeout ?? 1500);
const waitMs = Number(getArgValue("--wait") ?? cfg.wait ?? 1500);
const seed = getArgValue("--seed") ?? cfg.seed;
const format = args.includes("--json") ? "json" : (getArgValue("--format") ?? cfg.format ?? "text");
const outputFile = getArgValue("--output");
const noColor = args.includes("--no-color") || Boolean(process.env.NO_COLOR) || !process.stdout.isTTY;

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is required for CLI URL testing.\nInstall it with: npm i -D playwright && npx playwright install chromium"
  );
  process.exit(3);
}

const dir = dirname(fileURLToPath(import.meta.url));
const browserBundle = readFileSync(resolve(dir, "../dist/browser/req-race.global.js"), "utf8");

const browser = await playwright.chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.addInitScript(
    ({ bundle, opts }) => {
      const fn = new Function(bundle);
      fn();
      window.__reqRace = window.ReqRace.enable(opts);
    },
    { bundle: browserBundle, opts: { mode, delayMs, timeoutMs, ...(seed ? { seed } : {}) } }
  );

  await page.goto(url, { waitUntil: "networkidle" });
  if (waitMs > 0) await page.waitForTimeout(waitMs);

  const stats = await page.evaluate(() => window.__reqRace?.getStats() ?? null);
  const logs = await page.evaluate(() => window.__reqRace?.getLogs() ?? []);

  let output = "";
  if (format === "json") {
    output = JSON.stringify(toJson(stats, logs), null, 2);
  } else if (format === "sarif") {
    output = JSON.stringify(toSarif(stats, logs), null, 2);
  } else if (format === "junit") {
    output = toJUnit(stats, logs);
  } else if (format === "markdown") {
    output = toMarkdown(stats, logs);
  } else {
    output = formatRaceReport(stats, { color: !noColor, logs });
  }

  if (outputFile) {
    writeFileSync(resolve(process.cwd(), outputFile), output, "utf8");
  } else {
    console.log(output);
  }

  const hasIssues = stats && (stats.unabortedStaleCount > 0 || stats.duplicateMutations > 0);
  process.exit(hasIssues ? 1 : 0);
} finally {
  await browser.close();
}
