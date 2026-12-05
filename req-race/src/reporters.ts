import { VERSION } from "./chaos.js";
import type { RaceLogEntry, RaceStats } from "./types.js";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatRaceReport(
  stats: RaceStats,
  options: { color?: boolean; verbose?: boolean; logs?: RaceLogEntry[] } = {}
): string {
  if (!stats) return "No req-race telemetry recorded.";

  const useColor = options.color ?? false;
  const red = (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s);
  const green = (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s);

  const hasIssues = stats.unabortedStaleCount > 0 || stats.duplicateMutations > 0;
  const lines = [
    hasIssues
      ? red(`✖ req-race v${VERSION} detected potential race conditions (seed: ${stats.seed}):`)
      : green(`✔ req-race v${VERSION} passed (${stats.totalRequests} requests, seed: ${stats.seed}):`),
    `  ├─ Total requests:        ${stats.totalRequests}`,
    `  ├─ Reordered responses:   ${stats.reorderedResponses}`,
    `  ├─ Properly aborted:      ${stats.abortedCount}`,
    `  ├─ Unaborted stale risks: ${stats.unabortedStaleCount}`,
    `  ├─ Duplicate mutations:   ${stats.duplicateMutations}`,
    `  └─ Timeouts / Failed:     ${stats.timeouts} / ${stats.failedRequests}`,
  ];

  if (options.verbose && options.logs?.length) {
    lines.push("", "Timeline:");
    for (const l of options.logs) {
      lines.push(`  #${l.id} ${l.method} ${l.url} -> ${l.action} (delay: ${l.delayApplied}ms)`);
    }
  }

  return lines.join("\n");
}

export function toJson(stats: RaceStats, logs: RaceLogEntry[] = []) {
  return { version: VERSION, seed: stats.seed, stats, logs };
}

export function toMarkdown(stats: RaceStats, logs: RaceLogEntry[] = []): string {
  const status =
    stats.unabortedStaleCount > 0 || stats.duplicateMutations > 0 ? "✖ Issues Found" : "✔ Passed";
  return [
    `## req-race Report (${status})`,
    "",
    `- **Seed:** \`${stats.seed}\``,
    `- **Total Requests:** ${stats.totalRequests}`,
    `- **Reordered Responses:** ${stats.reorderedResponses}`,
    `- **Unaborted Stale Risks:** ${stats.unabortedStaleCount}`,
    `- **Duplicate Mutations:** ${stats.duplicateMutations}`,
    `- **Logged Entries:** ${logs.length}`,
    "",
  ].join("\n");
}

export function toJUnit(stats: RaceStats, _logs: RaceLogEntry[] = []): string {
  const failures: string[] = [];
  if (stats.unabortedStaleCount > 0) {
    failures.push(
      `  <testcase name="unaborted-stale-race" classname="req-race">\n    <failure message="${escapeXml(`${stats.unabortedStaleCount} unaborted stale race(s) detected`)}" />\n  </testcase>`
    );
  }
  if (stats.duplicateMutations > 0) {
    failures.push(
      `  <testcase name="duplicate-mutation" classname="req-race">\n    <failure message="${escapeXml(`${stats.duplicateMutations} duplicate mutation(s) detected`)}" />\n  </testcase>`
    );
  }
  const cases =
    failures.length === 0
      ? `  <testcase name="req-race-chaos" classname="req-race" />`
      : failures.join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="req-race" tests="${Math.max(1, failures.length)}" failures="${failures.length}">\n${cases}\n</testsuite>\n`;
}

export function toSarif(stats: RaceStats, _logs: RaceLogEntry[] = []) {
  const results = [];
  if (stats.unabortedStaleCount > 0) {
    results.push({
      ruleId: "unaborted-stale",
      level: "error",
      message: { text: `${stats.unabortedStaleCount} unaborted overlapping GET request(s) detected.` },
    });
  }
  if (stats.duplicateMutations > 0) {
    results.push({
      ruleId: "duplicate-mutation",
      level: "error",
      message: { text: `${stats.duplicateMutations} duplicate mutation request(s) detected.` },
    });
  }
  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [{ tool: { driver: { name: "req-race", version: VERSION } }, results }],
  };
}
