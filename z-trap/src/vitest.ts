import { scanZTraps } from "./core.js";
import { formatTrapReport } from "./reporters.js";
import type { RuleSeverity, ScanOptions } from "./types.js";

export interface MatcherResult {
  pass: boolean;
  message: () => string;
}

export function toHaveNoZTraps(
  received: Element | Document,
  options: ScanOptions & { failOn?: RuleSeverity } = {}
): MatcherResult {
  const { failOn = "error", ...scanOpts } = options;
  const report = scanZTraps(received, scanOpts);
  const failed =
    failOn === "off"
      ? false
      : failOn === "info"
        ? report.summary.total > 0
        : failOn === "warning"
          ? report.summary.error + report.summary.warning > 0
          : report.summary.error > 0;

  return {
    pass: !failed,
    message: () =>
      failed
        ? formatTrapReport(report)
        : `Expected element to have z-trap issues, but none were found.`,
  };
}

const expectGlobal = (globalThis as unknown as {
  expect?: { extend?: (matchers: Record<string, unknown>) => void };
}).expect;

if (typeof expectGlobal?.extend === "function") {
  expectGlobal.extend({ toHaveNoZTraps });
}
