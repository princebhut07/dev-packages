import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatTrapReport } from "./reporters.js";
import {
  ZTrapError,
  type ElementExplanation,
  type RuleSeverity,
  type ScanOptions,
  type StackingContextNode,
  type ZTrapReport,
} from "./types.js";

export interface PlaywrightPageLike {
  evaluate: <T, A = unknown>(fn: (arg: A) => T, arg?: A) => Promise<T>;
}

export interface PlaywrightScanOptions extends Omit<ScanOptions, "getStyle" | "getRect"> {
  failOnWarning?: boolean;
  failOn?: RuleSeverity;
}

function loadBrowserBundle(): string {
  const dir =
    typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(dir, "../browser/z-trap.global.js"),
    resolve(dir, "../../dist/browser/z-trap.global.js"),
    resolve(dir, "../dist/browser/z-trap.global.js"),
  ];
  for (const p of candidates) {
    try {
      return readFileSync(p, "utf8");
    } catch {
      // try next
    }
  }
  throw new ZTrapError("MISSING_BUNDLE", "z-trap browser bundle not found. Run npm run build.");
}

async function ensureInjected(page: PlaywrightPageLike): Promise<void> {
  const bundle = loadBrowserBundle();
  await page.evaluate((code) => {
    if (!(globalThis as unknown as { ZTrap?: unknown }).ZTrap) {
      const fn = new Function(code);
      fn();
    }
  }, bundle);
}

export async function scanPageForZTraps(
  page: PlaywrightPageLike,
  options: Omit<ScanOptions, "getStyle" | "getRect"> = {}
): Promise<ZTrapReport> {
  await ensureInjected(page);
  return page.evaluate((opts) => {
    const z = (globalThis as unknown as { ZTrap: { scan: (r?: Element, o?: unknown) => ZTrapReport } }).ZTrap;
    return z.scan(document.body, opts);
  }, options);
}

export async function getPageStackingTree(
  page: PlaywrightPageLike,
  options: Omit<ScanOptions, "getStyle" | "getRect"> = {}
): Promise<StackingContextNode[]> {
  await ensureInjected(page);
  return page.evaluate((opts) => {
    const z = (globalThis as unknown as { ZTrap: { tree: (r?: Element, o?: unknown) => StackingContextNode[] } }).ZTrap;
    return z.tree(document.body, opts);
  }, options);
}

export async function explainPageElement(
  page: PlaywrightPageLike,
  selector: string,
  options: Omit<ScanOptions, "getStyle" | "getRect"> = {}
): Promise<ElementExplanation | null> {
  await ensureInjected(page);
  return page.evaluate(
    ({ sel, opts }) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const z = (globalThis as unknown as { ZTrap: { explain: (e: Element, o?: unknown) => ElementExplanation } }).ZTrap;
      return z.explain(el, opts);
    },
    { sel: selector, opts: options }
  );
}

export function shouldFailReport(report: ZTrapReport, failOn: RuleSeverity = "error"): boolean {
  if (failOn === "off") return false;
  if (failOn === "info") return report.summary.total > 0;
  if (failOn === "warning") return report.summary.error + report.summary.warning > 0;
  return report.summary.error > 0;
}

export async function assertNoZTraps(
  page: PlaywrightPageLike,
  options: PlaywrightScanOptions = {}
): Promise<ZTrapReport> {
  const { failOnWarning = false, failOn, ...scanOpts } = options;
  const effectiveFailOn: RuleSeverity = failOn ?? (failOnWarning ? "warning" : "error");
  const report = await scanPageForZTraps(page, scanOpts);
  if (shouldFailReport(report, effectiveFailOn)) {
    throw new ZTrapError("Z_TRAP_FOUND", formatTrapReport(report));
  }
  return report;
}

export const expectNoZTraps = assertNoZTraps;

export async function assertNoZTrapsInStates(
  page: PlaywrightPageLike,
  states: Array<{ name: string; action: () => Promise<void> }>,
  options: PlaywrightScanOptions = {}
): Promise<Array<{ name: string; report: ZTrapReport }>> {
  const results: Array<{ name: string; report: ZTrapReport }> = [];
  for (const state of states) {
    await state.action();
    const report = await assertNoZTraps(page, options);
    results.push({ name: state.name, report });
  }
  return results;
}
