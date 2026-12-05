#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  RULES,
  VERSION,
  applyBaseline,
  createBaseline,
  formatTrapReport,
  loadConfig,
  toGitHubAnnotations,
  toJUnit,
  toMarkdown,
  toSarif,
} from "../dist/esm/index.js";
import {
  getPageStackingTree,
  scanPageForZTraps,
  shouldFailReport,
} from "../dist/esm/playwright.js";

const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  console.log(VERSION);
  process.exit(0);
}

if (args.includes("--list-rules")) {
  for (const r of Object.values(RULES)) {
    console.log(`${r.id.padEnd(28)} [${r.defaultSeverity}]  ${r.description}`);
  }
  process.exit(0);
}

const explainIdx = args.indexOf("--explain");
if (explainIdx !== -1) {
  const id = args[explainIdx + 1];
  const rule = id ? RULES[id] : null;
  if (!rule) {
    console.error(`Unknown rule "${id ?? ""}". Run --list-rules to see all rules.`);
    process.exit(2);
  }
  console.log(`${rule.id} (${rule.defaultSeverity})\n${rule.description}\nDocs: ${rule.docsAnchor}`);
  process.exit(0);
}

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`
z-trap v${VERSION} — Automated CSS stacking-context & overflow-trap detector

Usage:
  npx z-trap <url...> [options]

Options:
  --format <f>         text | json | sarif | junit | markdown | github (default: text)
  --json               Alias for --format json
  --output <file>      Write report to file instead of stdout
  --tree               Also print all detected CSS stacking contexts
  --threshold <num>    Z-index arms-race threshold (default: 999)
  --scale <nums>       Allowed z-index values, e.g. 0,10,20,30,40,50
  --wait <ms>          Wait ms after load before scanning (default: 300)
  --wait-for <sel>     Wait until selector is visible before scanning
  --ignore <sel>       Comma-separated CSS selectors to ignore
  --root <sel>         Scan only inside this subtree
  --viewport <WxH>     Viewport size, e.g. 1440x900 or 375x812
  --viewports <list>   Comma-separated viewports (e.g. 375x812,1440x900)
  --browser <b>        chromium | firefox | webkit (default: chromium)
  --timeout <ms>       Navigation timeout in ms (default: 30000)
  --rules <list>       Enable only these rule ids
  --disable-rules <l>  Disable these rule ids
  --fail-on <level>    off | info | warning | error (default: error)
  --fail-on-warning    Alias for --fail-on warning
  --baseline <file>    Ignore issues present in baseline JSON
  --update-baseline    Write current issues to --baseline file and exit 0
  --config <file>      Explicit config file path
  --list-rules         Print all 13 rules
  --explain <rule>     Print rule details
  --quiet / --verbose  Adjust output verbosity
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

const urls = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith("-")) {
    if (
      [
        "--format",
        "--output",
        "--threshold",
        "--scale",
        "--wait",
        "--wait-for",
        "--ignore",
        "--root",
        "--viewport",
        "--viewports",
        "--browser",
        "--timeout",
        "--rules",
        "--disable-rules",
        "--fail-on",
        "--baseline",
        "--config",
      ].includes(a)
    ) {
      i++;
    }
    continue;
  }
  urls.push(a);
}

if (urls.length === 0) {
  console.error("Error: Please provide at least one target URL.");
  process.exit(2);
}

for (const u of urls) {
  if (!/^(https?|file):\/\//i.test(u)) {
    console.error(`Error: Invalid URL "${u}". Expected http://, https://, or file:// URL.`);
    process.exit(2);
  }
}

let cfg = {};
try {
  cfg = await loadConfig(process.cwd(), getArgValue("--config") ?? undefined);
} catch (err) {
  console.error(err.message);
  process.exit(2);
}

const format = args.includes("--json") ? "json" : (getArgValue("--format") ?? cfg.format ?? "text");
const outputFile = getArgValue("--output");
const showTree = args.includes("--tree");
const failOn = args.includes("--fail-on-warning")
  ? "warning"
  : (getArgValue("--fail-on") ?? cfg.failOn ?? "error");
const armsRaceThreshold = Number(getArgValue("--threshold") ?? cfg.threshold ?? 999);
const scaleRaw = getArgValue("--scale");
const allowedZIndices = scaleRaw
  ? scaleRaw.split(",").map((n) => Number(n.trim())).filter((n) => !Number.isNaN(n))
  : (cfg.scale ?? null);
const waitMs = Number(getArgValue("--wait") ?? cfg.wait ?? 300);
const waitForSel = getArgValue("--wait-for");
const ignoreRaw = getArgValue("--ignore");
const ignoreSelectors = ignoreRaw
  ? ignoreRaw.split(",").map((s) => s.trim()).filter(Boolean)
  : (cfg.ignore ?? []);
const browserName = getArgValue("--browser") ?? "chromium";
const timeoutMs = Number(getArgValue("--timeout") ?? cfg.timeout ?? 30000);
const noColor = args.includes("--no-color") || Boolean(process.env.NO_COLOR) || !process.stdout.isTTY;
const verbose = args.includes("--verbose");
const quiet = args.includes("--quiet");
const baselinePath = getArgValue("--baseline");
const updateBaseline = args.includes("--update-baseline");

const rulesOverride = { ...(cfg.rules ?? {}) };
const disableRules = getArgValue("--disable-rules");
if (disableRules) {
  for (const r of disableRules.split(",").map((s) => s.trim())) {
    if (r) rulesOverride[r] = "off";
  }
}

const viewportsRaw = getArgValue("--viewports") ?? getArgValue("--viewport");
const viewports = viewportsRaw
  ? viewportsRaw.split(",").map((v) => v.trim()).filter(Boolean)
  : (cfg.viewports ?? [null]);

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is required for CLI URL scanning.\nInstall it with: npm i -D playwright && npx playwright install chromium"
  );
  process.exit(3);
}

const launcher = playwright[browserName];
if (!launcher) {
  console.error(`Unsupported browser "${browserName}". Use chromium, firefox, or webkit.`);
  process.exit(2);
}

let browser;
try {
  browser = await launcher.launch({ headless: true });
} catch (err) {
  console.error(`Failed to launch ${browserName}: ${err.message}`);
  process.exit(3);
}

try {
  const allReports = [];
  for (const url of urls) {
    for (const vp of viewports) {
      const page = await browser.newPage();
      if (vp && /^\d+x\d+$/i.test(vp)) {
        const [width, height] = vp.toLowerCase().split("x").map(Number);
        await page.setViewportSize({ width, height });
      }
      try {
        await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
      } catch (err) {
        console.error(`Navigation failed for ${url}: ${err.message}`);
        process.exit(err.name === "TimeoutError" ? 4 : 3);
      }
      if (waitForSel) {
        await page.waitForSelector(waitForSel, { state: "visible", timeout: timeoutMs });
      }
      if (waitMs > 0) await page.waitForTimeout(waitMs);

      const opts = { armsRaceThreshold, allowedZIndices, ignoreSelectors, rules: rulesOverride };
      let report = await scanPageForZTraps(page, opts);
      if (vp) {
        report = { ...report, traps: report.traps.map((t) => ({ ...t, viewport: vp })) };
      }
      if (baselinePath && !updateBaseline) {
        const base = JSON.parse(readFileSync(resolve(process.cwd(), baselinePath), "utf8"));
        report = applyBaseline(report, base);
      }
      allReports.push({ url, report, tree: showTree ? await getPageStackingTree(page, opts) : null });
      await page.close();
    }
  }

  const primary = allReports[0];
  if (updateBaseline && baselinePath) {
    writeFileSync(resolve(process.cwd(), baselinePath), JSON.stringify(createBaseline(primary.report), null, 2));
    process.exit(0);
  }

  let output = "";
  if (format === "json") {
    output = JSON.stringify(allReports.length === 1 ? primary.report : allReports.map((r) => r.report), null, 2);
  } else if (format === "sarif") {
    output = JSON.stringify(toSarif(primary.report, { url: primary.url }), null, 2);
  } else if (format === "junit") {
    output = toJUnit(primary.report, { url: primary.url });
  } else if (format === "markdown") {
    output = toMarkdown(primary.report, { url: primary.url });
  } else if (format === "github") {
    output = toGitHubAnnotations(primary.report);
  } else {
    output = allReports
      .map((r) => formatTrapReport(r.report, { color: !noColor, verbose }))
      .join("\n");
  }

  if (outputFile) {
    writeFileSync(resolve(process.cwd(), outputFile), output, "utf8");
  } else if (!quiet) {
    console.log(output);
  }

  const failed = allReports.some((r) => shouldFailReport(r.report, failOn));
  process.exit(failed ? 1 : 0);
} finally {
  await browser.close();
}
