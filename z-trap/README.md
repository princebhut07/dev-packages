# z-trap

**Find and fix CSS `z-index` traps, stacking-context bugs, `overflow: hidden` clipping, broken `position: sticky`, and hijacked `position: fixed` modals** in live DOMs, Playwright, Vitest, Puppeteer, Cypress, and CI.

Zero runtime dependencies for the core DOM scanner. Optional `playwright` peer dependency for CLI URL scanning and Playwright E2E assertions.

---

## Table of Contents

- [What Problem Does `z-trap` Solve?](#what-problem-does-z-trap-solve)
- [Installation](#installation)
- [Simple 30-Second Example](#simple-30-second-example)
- [All 13 Detection Rules](#all-13-detection-rules)
- [1. CLI Usage & Options](#1-cli-usage--options)
- [2. Playwright, Vitest, Puppeteer & Cypress](#2-playwright-vitest-puppeteer--cypress)
- [3. Browser & DevTools Usage](#3-browser--devtools-usage)
- [4. Baselines, Diffing & Configuration](#4-baselines-diffing--configuration)
- [Example Output](#example-output)
- [License](#license)

---

## What Problem Does `z-trap` Solve?

Every frontend developer has seen: *"My dropdown has `z-index: 9999`, why is it still behind the navbar or getting cut off?"*

Common CSS causes include:
- A parent element has `transform`, `opacity < 1`, `filter`, or `isolation: isolate`, creating a **new stacking context** that traps your child's `z-index`.
- A parent has `overflow: hidden`, **clipping** your `position: absolute` tooltip or **breaking** `position: sticky`.
- A parent has `transform` or `filter`, **hijacking** a `position: fixed` modal so it positions relative to that parent instead of the viewport.

Static linters cannot see computed styles across the live DOM tree. `z-trap` inspects the live rendered DOM and tells you **which element is broken, which ancestor caused it, and how to fix it**.

---

## Installation

```bash
npm install z-trap
```

If you want to run the CLI (`npx z-trap <url>`) or Playwright E2E helpers:

```bash
npm install -D playwright
npx playwright install chromium
```

---

## Simple 30-Second Example

### Option A: Scan any running URL from your terminal

```bash
npx z-trap http://localhost:5173
```

### Option B: Scan the DOM directly in JavaScript

```js
import { scanZTraps, formatTrapReport } from "z-trap";

const report = scanZTraps(document.body);

if (report.summary.error > 0) {
  console.warn(formatTrapReport(report));
}
```

---

## All 13 Detection Rules

| Rule ID | Default Severity | What It Catches |
| --- | --- | --- |
| `stacking-context` | `error` | A `z-index` element is trapped inside an ancestor stacking context and cannot rise above overlapping elements outside it. |
| `overflow-clip` | `error` | A positioned element extends outside an ancestor with `overflow: hidden` or `overflow: clip`. |
| `fixed-containing-block` | `error` | A `position: fixed` element is hijacked by an ancestor `transform`, `filter`, `backdrop-filter`, `perspective`, `contain`, or `will-change`. |
| `invisible-click-blocker` | `error` | A large visually invisible overlay (`opacity: 0` / transparent) intercepts clicks over interactive elements. |
| `sticky-overflow-break` | `warning` | A `position: sticky` element cannot stick because an ancestor has `overflow: hidden \| clip \| auto \| scroll`. |
| `z-index-scale-violation` | `warning` | An element's `z-index` is not in your configured `allowedZIndices` scale. |
| `z-index-arms-race` | `warning` | An element uses an inflated `z-index` (default `>= 999`). |
| `z-index-ineffective` | `warning` | `z-index` set on a `position: static` element (outside flex/grid) has no effect. |
| `negative-z-index-hidden` | `warning` | A negative `z-index` paints behind an opaque-background ancestor in the same stacking context. |
| `sticky-no-offset` | `warning` | A `position: sticky` element has no `top`, `right`, `bottom`, or `left` offset and will never stick. |
| `top-layer-ignores-z-index` | `info` | A top-layer element (open `<dialog>`, `popover`, fullscreen) ignores `z-index`. |
| `z-index-tie` | `info` | Overlapping siblings in the same stacking context share the same `z-index` and depend on DOM order. |
| `cross-origin-frame-skipped` | `info` | A cross-origin `<iframe>` could not be scanned. |

You can inspect any rule in the terminal:

```bash
npx z-trap --list-rules
npx z-trap --explain stacking-context
```

---

## 1. CLI Usage & Options

```bash
# Scan a local dev server
npx z-trap http://localhost:5173

# Scan mobile & desktop viewports in Firefox and fail on warnings
npx z-trap http://localhost:5173 --viewports 375x812,1440x900 --browser firefox --fail-on warning

# Print stacking context tree and output SARIF for GitHub Code Scanning
npx z-trap http://localhost:5173 --tree --format sarif --output z-trap.sarif

# Save a baseline of known issues and only fail on new ones in CI
npx z-trap http://localhost:5173 --baseline z-trap-baseline.json --update-baseline
npx z-trap http://localhost:5173 --baseline z-trap-baseline.json
```

### CLI Options

| Flag | Description | Default |
| --- | --- | --- |
| `--format <f>` | Output format: `text` \| `json` \| `sarif` \| `junit` \| `markdown` \| `github` | `text` |
| `--json` | Alias for `--format json` | `false` |
| `--output <file>` | Write report to file instead of stdout | stdout |
| `--tree` | Also print all detected CSS stacking contexts | `false` |
| `--threshold <num>` | Z-index arms-race warning threshold | `999` |
| `--scale <nums>` | Allowed `z-index` values, e.g. `0,10,20,30,40,50` | — |
| `--wait <ms>` | Wait ms after load before scanning | `300` |
| `--wait-for <sel>` | Wait until selector is visible before scanning | — |
| `--ignore <sel>` | Comma-separated CSS selectors to skip | `""` |
| `--root <sel>` | Scan only inside this subtree selector | `body` |
| `--viewport <WxH>` | Single viewport size, e.g. `1440x900` or `375x812` | Playwright default |
| `--viewports <list>` | Comma-separated viewports, e.g. `375x812,1440x900` | — |
| `--browser <b>` | Browser engine: `chromium` \| `firefox` \| `webkit` | `chromium` |
| `--timeout <ms>` | Navigation timeout in ms | `30000` |
| `--rules <list>` | Enable only these rule IDs | all |
| `--disable-rules <l>` | Disable these rule IDs | — |
| `--fail-on <level>` | Exit with code `1` at: `off` \| `info` \| `warning` \| `error` | `error` |
| `--fail-on-warning` | Alias for `--fail-on warning` | `false` |
| `--baseline <file>` | Ignore issues already recorded in baseline JSON | — |
| `--update-baseline` | Write current issues to `--baseline` file and exit `0` | — |
| `--config <file>` | Explicit config file path | auto-discovered |
| `--list-rules` | Print all 13 rules | — |
| `--explain <rule>` | Print detailed explanation for a rule | — |
| `--quiet` / `--verbose` | Adjust output verbosity | normal |
| `--no-color` | Disable ANSI colors | — |
| `-v, --version` | Show package version | — |
| `-h, --help` | Show help | — |

---

## 2. Playwright, Vitest, Puppeteer & Cypress

### Playwright (`z-trap/playwright`)

```js
import { test } from "@playwright/test";
import {
  assertNoZTraps,
  assertNoZTrapsInStates,
  scanPageForZTraps,
  explainPageElement,
  getPageStackingTree,
} from "z-trap/playwright";

test("page has no CSS z-index or overflow traps", async ({ page }) => {
  await page.goto("http://localhost:5173");

  await assertNoZTraps(page, {
    armsRaceThreshold: 999,
    ignoreSelectors: [".third-party-widget"],
  });
});

test("modal and dropdown states are trap-free", async ({ page }) => {
  await page.goto("http://localhost:5173");

  await assertNoZTrapsInStates(page, [
    { name: "default", action: async () => {} },
    { name: "modal open", action: async () => { await page.click("#open-modal"); } },
  ]);
});
```

### Vitest (`z-trap/vitest`)

```js
import { expect, test } from "vitest";
import { registerZTrapMatchers } from "z-trap/vitest";

registerZTrapMatchers(expect);

test("component has no z-index traps", () => {
  expect(document.body).toHaveNoZTraps();
});
```

### Puppeteer (`z-trap/puppeteer`) & Cypress (`z-trap/cypress`)

```js
// Puppeteer
import { assertNoZTraps } from "z-trap/puppeteer";
await assertNoZTraps(page);

// Cypress (in cypress/support/e2e.js)
import { registerZTrapCommands } from "z-trap/cypress";
registerZTrapCommands();
// Then in specs: cy.assertNoZTraps()
```

---

## 3. Browser & DevTools Usage

### Core DOM Helpers

```js
import {
  scanZTraps,
  explainElement,
  getStackingTree,
  highlightZTraps,
  clearZTrapHighlights,
  observeZTraps,
  formatTrapReport,
} from "z-trap";

// 1. Scan the page
const report = scanZTraps(document.body, {
  armsRaceThreshold: 999,
  allowedZIndices: [0, 10, 20, 30, 40, 50],
  ignoreSelectors: ["#devtools"],
});

// 2. Visually outline trapped elements on the page
highlightZTraps(report);
// clearZTrapHighlights();

// 3. Explain why a specific element is or isn't trapped
const info = explainElement(document.querySelector(".dropdown-menu"));
console.log(info);

// 4. Inspect every stacking context in the subtree
const contexts = getStackingTree(document.body);

// 5. Watch for traps dynamically in dev mode
const stop = observeZTraps(document.body, (nextReport) => {
  if (nextReport.summary.error > 0) {
    console.warn(formatTrapReport(nextReport));
  }
});
```

### `<script>` Tag (`z-trap/browser`)

```html
<script src="./node_modules/z-trap/dist/browser/z-trap.global.js"></script>
<script>
  const report = window.ZTrap.scanZTraps(document.body);
  console.log(window.ZTrap.formatTrapReport(report));
</script>
```

---

## 4. Baselines, Diffing & Configuration

### Baselines & Report Diffing

Track only **new** traps in existing apps:

```js
import { scanZTraps, createBaseline, applyBaseline, diffReports } from "z-trap";

const baseline = createBaseline(scanZTraps(document.body));
const current = scanZTraps(document.body);
const filtered = applyBaseline(current, baseline);
const diff = diffReports(current, baseline);
```

### Config File (`z-trap.config.json` / `defineConfig`)

```js
import { defineConfig } from "z-trap";

export default defineConfig({
  armsRaceThreshold: 500,
  allowedZIndices: [0, 10, 20, 30, 40, 50],
  ignoreSelectors: [".third-party-widget"],
  failOn: "warning",
});
```

A JSON Schema is included at `z-trap/config.schema.json`.

---

## Example Output

```text
z-trap scanned 12 layered element(s) and found 2 issue(s) (1 errors, 1 warnings):

✖ [STACKING-CONTEXT] <div.dropdown-menu> (z-index: 9999, position: relative)
  ├─ Trapped by: <aside.sidebar>
  ├─ Culprit CSS: transform: matrix(1, 0, 0, 1, 0, 0)
  └─ Fix: Render <div.dropdown-menu> in a Portal/top-layer or remove transform from <aside.sidebar>.

⚠ [Z-INDEX-ARMS-RACE] <div.dropdown-menu> (z-index: 9999, position: relative)
  └─ Fix: Replace arbitrary high z-index with a semantic layer token or fix the trapping parent.
```

---

## Common Questions (FAQ)

### Why is `z-index: 9999` not working?
An ancestor element likely has `transform`, `opacity < 1`, `filter`, `backdrop-filter`, or `isolation: isolate`, which creates a new CSS stacking context and traps your element's `z-index`. Run `scanZTraps(document.body)` or `npx z-trap <url>` to pinpoint the exact ancestor and CSS property.

### Why is `position: fixed` stuck inside a parent instead of the viewport?
An ancestor with `transform`, `filter`, `perspective`, `contain`, or `will-change` hijacks `position: fixed` containing blocks (`fixed-containing-block` rule).

### Why is `position: sticky` not sticking?
Either an ancestor has `overflow: hidden | clip | auto | scroll` (`sticky-overflow-break` rule), or the sticky element has no `top`/`right`/`bottom`/`left` offset (`sticky-no-offset` rule).

---

## License

MIT
