import { scanZTraps } from "./core.js";
import { formatTrapReport } from "./reporters.js";
import { ZTrapError, type ScanOptions, type ZTrapReport } from "./types.js";

export function registerCypressCommands(): void {
  const cyGlobal = (globalThis as unknown as {
    Cypress?: { Commands?: { add: (name: string, fn: (...args: unknown[]) => unknown) => void } };
    cy?: { document: () => { then: (fn: (doc: Document) => unknown) => unknown } };
  });

  if (!cyGlobal.Cypress?.Commands) return;

  cyGlobal.Cypress.Commands.add("zTrap", (options?: unknown) => {
    return cyGlobal.cy!.document().then((doc) => scanZTraps(doc.body, options as ScanOptions));
  });

  cyGlobal.Cypress.Commands.add("assertNoZTraps", (options?: unknown) => {
    const opts = options as (ScanOptions & { failOnWarning?: boolean }) | undefined;
    return cyGlobal.cy!.document().then((doc): ZTrapReport => {
      const report = scanZTraps(doc.body, opts);
      const failed = opts?.failOnWarning
        ? report.summary.error + report.summary.warning > 0
        : report.summary.error > 0;
      if (failed) {
        throw new ZTrapError("Z_TRAP_FOUND", formatTrapReport(report));
      }
      return report;
    });
  });
}

registerCypressCommands();
