import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { formatTrapReport } from "./index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_SOURCE = readFileSync(resolve(__dirname, "./index.js"), "utf8").replace(
  /\bexport\s+(?=function\b)/g,
  ""
);

/**
 * Run scanZTraps inside a Playwright Page.
 * @param {import('playwright').Page} page
 * @param {object} [options]
 * @returns {Promise<import('./index.js').ZTrapReport>}
 */
export async function scanPageForZTraps(page, options = {}) {
  return page.evaluate(
    ({ source, opts }) => {
      const factory = new Function(`${source}\nreturn scanZTraps;`);
      const scan = factory();
      return scan(document.body, opts);
    },
    { source: CORE_SOURCE, opts: options }
  );
}

/**
 * List all stacking contexts inside a Playwright Page.
 * @param {import('playwright').Page} page
 * @param {object} [options]
 */
export async function getPageStackingTree(page, options = {}) {
  return page.evaluate(
    ({ source, opts }) => {
      const factory = new Function(`${source}\nreturn getStackingTree;`);
      const tree = factory();
      return tree(document.body, opts);
    },
    { source: CORE_SOURCE, opts: options }
  );
}

/**
 * Assert that a Playwright Page has zero z-trap errors (or warnings if failOnWarning is true).
 * Throws an Error with a formatted report if traps are detected.
 * @param {import('playwright').Page} page
 * @param {object} [options]
 */
export async function assertNoZTraps(page, options = {}) {
  const { failOnWarning = false, ...scanOpts } = options;
  const report = await scanPageForZTraps(page, scanOpts);
  const failed = failOnWarning ? report.summary.total > 0 : report.summary.errors > 0;
  if (failed) {
    throw new Error(formatTrapReport(report));
  }
  return report;
}
