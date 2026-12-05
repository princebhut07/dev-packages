#!/usr/bin/env node

import { formatTrapReport } from "../src/index.js";
import { getPageStackingTree, scanPageForZTraps } from "../src/playwright.js";

const args = process.argv.slice(2);

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`
z-trap — Automated CSS stacking-context & overflow-trap detector

Usage:
  npx z-trap <url> [options]

Options:
  --json               Output machine-readable JSON
  --tree               Also print all detected CSS stacking contexts
  --threshold <num>    Z-index arms-race threshold (default: 999)
  --scale <nums>       Allowed z-index values, e.g. 0,10,20,30,40,50
  --wait <ms>          Wait ms after load before scanning (default: 300)
  --ignore <sel>       Comma-separated CSS selectors to ignore
  --viewport <WxH>     Viewport size, e.g. 1440x900 or 375x812
  --fail-on-warning    Exit with code 1 on warnings too (not only errors)
  -h, --help           Show this help message
`);
  process.exit(0);
}

const getArgValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
};

const url = args.find((a) => !a.startsWith("-"));
const jsonOutput = args.includes("--json");
const showTree = args.includes("--tree");
const failOnWarning = args.includes("--fail-on-warning");
const armsRaceThreshold = Number(getArgValue("--threshold") ?? 999);
const scaleRaw = getArgValue("--scale");
const allowedZIndices = scaleRaw
  ? scaleRaw.split(",").map((n) => Number(n.trim())).filter((n) => !Number.isNaN(n))
  : null;
const waitMs = Number(getArgValue("--wait") ?? 300);
const ignoreRaw = getArgValue("--ignore");
const ignoreSelectors = ignoreRaw
  ? ignoreRaw.split(",").map((s) => s.trim()).filter(Boolean)
  : [];
const viewportRaw = getArgValue("--viewport");

if (!url) {
  console.error("Error: Please provide a target URL, e.g. npx z-trap http://localhost:5173");
  process.exit(1);
}

if (!/^(https?|file):\/\//i.test(url)) {
  console.error(`Error: Invalid URL "${url}". Expected http://, https://, or file:// URL.`);
  process.exit(1);
}

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is required for CLI URL scanning.\nInstall it with: npm i -D playwright && npx playwright install chromium"
  );
  process.exit(1);
}

const browser = await playwright.chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  if (viewportRaw && /^\d+x\d+$/i.test(viewportRaw)) {
    const [width, height] = viewportRaw.toLowerCase().split("x").map(Number);
    await page.setViewportSize({ width, height });
  }

  await page.goto(url, { waitUntil: "networkidle" });
  if (waitMs > 0) await page.waitForTimeout(waitMs);

  const opts = { armsRaceThreshold, allowedZIndices, ignoreSelectors };
  const report = await scanPageForZTraps(page, opts);
  const tree = showTree ? await getPageStackingTree(page, opts) : undefined;

  if (jsonOutput) {
    console.log(JSON.stringify(showTree ? { ...report, stackingTree: tree } : report, null, 2));
  } else {
    console.log(formatTrapReport(report));
    if (showTree && tree) {
      console.log(`\nStacking Contexts (${tree.length}):`);
      for (const node of tree) {
        console.log(`  • ${node.selector} — ${node.cssProperty}: ${node.cssValue}`);
      }
    }
  }

  const shouldFail = failOnWarning ? report.summary.total > 0 : report.summary.errors > 0;
  process.exit(shouldFail ? 1 : 0);
} finally {
  await browser.close();
}
