import { RULES, VERSION } from "./rules.js";
import type { ZTrapReport } from "./types.js";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeGitHub(str: string): string {
  return str.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

export function formatTrapReport(
  report: ZTrapReport,
  options: { color?: boolean; verbose?: boolean } = {}
): string {
  if (!report || report.traps.length === 0) {
    return `✔ No z-index or stacking-context traps found (${report?.scannedCount ?? 0} layered elements scanned).`;
  }

  const useColor = options.color ?? false;
  const red = (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s);
  const yellow = (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s);
  const cyan = (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s);

  const lines = [
    `z-trap v${report.version || VERSION} scanned ${report.scannedCount} layered element(s): ${report.summary.total} issue(s) (${report.summary.error} error, ${report.summary.warning} warning, ${report.summary.info} info)`,
    "",
  ];

  for (const trap of report.traps) {
    const icon =
      trap.severity === "error"
        ? red("✖")
        : trap.severity === "warning"
          ? yellow("⚠")
          : cyan("ℹ");
    lines.push(`${icon} [${trap.type.toUpperCase()}] ${trap.selector}`);
    if (trap.culpritSelector) {
      lines.push(`  ├─ Culprit: ${trap.culpritSelector}`);
    }
    if (trap.cssProperty) {
      lines.push(`  ├─ CSS: ${trap.cssProperty}: ${trap.cssValue ?? ""}`);
    }
    lines.push(`  └─ Fix: ${trap.suggestion}`);
    if (options.verbose) {
      lines.push(`     Docs: ${trap.docs}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function toSarif(report: ZTrapReport, meta: { url?: string } = {}) {
  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "z-trap",
            version: report.version || VERSION,
            rules: Object.values(RULES).map((r) => ({
              id: r.id,
              shortDescription: { text: r.description },
              helpUri: r.docsAnchor,
            })),
          },
        },
        results: report.traps.map((t) => ({
          ruleId: t.type,
          level: t.severity === "info" ? "note" : t.severity,
          message: { text: `${t.message} Fix: ${t.suggestion}` },
          locations: [
            {
              logicalLocations: [
                {
                  name: t.selector,
                  kind: "element",
                  fullyQualifiedName: meta.url ? `${meta.url} :: ${t.selector}` : t.selector,
                },
              ],
            },
          ],
        })),
      },
    ],
  };
}

export function toJUnit(report: ZTrapReport, meta: { url?: string } = {}): string {
  const suiteName = escapeXml(meta.url || "z-trap");
  const failures = report.traps.filter((t) => t.severity === "error" || t.severity === "warning");
  const cases =
    failures.length === 0
      ? `  <testcase name="${suiteName}" classname="z-trap" />`
      : failures
          .map(
            (t) =>
              `  <testcase name="${escapeXml(`${t.type}: ${t.selector}`)}" classname="z-trap">\n    <failure message="${escapeXml(t.message)}" type="${escapeXml(t.type)}">${escapeXml(t.suggestion)}</failure>\n  </testcase>`
          )
          .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${suiteName}" tests="${Math.max(1, failures.length)}" failures="${failures.length}">\n${cases}\n</testsuite>\n`;
}

export function toMarkdown(report: ZTrapReport, meta: { url?: string } = {}): string {
  const header = `## z-trap Report${meta.url ? ` (${meta.url})` : ""}\n`;
  if (report.traps.length === 0) {
    return `${header}\n✔ No CSS stacking-context or overflow traps found (${report.scannedCount} layered elements scanned).\n`;
  }

  const rows = report.traps.map(
    (t) =>
      `| ${t.severity} | \`${t.type}\` | \`${t.selector}\` | \`${t.culpritSelector ?? "-"}\` | ${t.suggestion} |`
  );
  return [
    header,
    `Scanned **${report.scannedCount}** elements: **${report.summary.error}** error(s), **${report.summary.warning}** warning(s), **${report.summary.info}** info.`,
    "",
    "| Severity | Rule | Element | Culprit | Suggestion |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

export function toGitHubAnnotations(report: ZTrapReport): string {
  return report.traps
    .map((t) => {
      const cmd = t.severity === "error" ? "error" : t.severity === "warning" ? "warning" : "notice";
      return `::${cmd} title=${escapeGitHub(`${t.type} (${t.selector})`)}::${escapeGitHub(`${t.message} Fix: ${t.suggestion}`)}`;
    })
    .join("\n");
}
