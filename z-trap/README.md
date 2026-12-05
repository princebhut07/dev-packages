# z-trap

**Automated CSS stacking-context, overflow-clip, `position: fixed` hijack, `position: sticky` break, and `z-index` arms-race detector** for live DOMs, Playwright, and CI.

Zero runtime dependencies for the core DOM scanner. Optional `playwright` peer dependency for CLI and E2E test assertions.

---

## Why `z-trap`?

Every frontend developer has hit the *"why is my `z-[9999]` dropdown behind the navbar or getting cut off?"* bug.

* **Static linters (ESLint / Tailwind plugins) can't catch it** because stacking contexts and overflow clips depend on computed styles across the live DOM tree.
* **Browser DevTools extensions are manual** — you have to inspect elements one by one.
* **`z-trap` automates it** in a 1-line browser call, a Playwright test assertion, or a CI CLI command.

---

## Installation

```bash
npm install z-trap
```

For CLI URL scanning (`npx z-trap <url>`), ensure Playwright is installed:

```bash
npm install -D playwright
npx playwright install chromium
```

---

## What `z-trap` Detects

| Trap Type | Severity | What It Catches |
| --- | --- | --- |
| `stacking-context` | `error` | A `z-index > 0` element trapped inside an ancestor with `transform`, `opacity < 1`, `filter`, `backdrop-filter`, `isolation: isolate`, `perspective`, `clip-path`, `mix-blend-mode`, `contain`, `will-change`, or `position + z-index`. |
| `overflow-clip` | `error` | A positioned (`absolute` / `sticky`) element whose bounding box extends outside an ancestor with `overflow: hidden` or `overflow: clip`. |
| `fixed-containing-block` | `error` | A `position: fixed` modal/drawer hijacked by an ancestor with `transform`, `filter`, `backdrop-filter`, `perspective`, `contain`, or `will-change` (so it no longer positions relative to the viewport). |
| `sticky-overflow-break` | `warning` | A `position: sticky` element blocked from sticking by an ancestor with `overflow: hidden \| clip \| auto \| scroll`. |
| `z-index-arms-race` | `warning` | Inflated `z-index` values (default `>= 999`) used to fight a trapped stacking context. |

---

## CLI Usage

```bash
# Scan a local dev server
npx z-trap http://localhost:5173

# Mobile viewport + print all stacking contexts + strict warnings
npx z-trap http://localhost:5173 --viewport 375x812 --tree --fail-on-warning

# Output JSON for CI pipelines
npx z-trap http://localhost:5173 --json --threshold 500
```

### CLI Options

| Flag | Description | Default |
| --- | --- | --- |
| `--json` | Output machine-readable JSON | `false` |
| `--tree` | Also print all detected CSS stacking contexts | `false` |
| `--threshold <num>` | Z-index arms-race warning threshold | `999` |
| `--wait <ms>` | Wait time after `networkidle` before scanning | `300` |
| `--ignore <sel>` | Comma-separated CSS selectors to skip | `""` |
| `--viewport <WxH>` | Viewport dimensions (e.g., `1440x900`, `375x812`) | Playwright default |
| `--fail-on-warning` | Exit with code `1` on warnings as well as errors | `false` |

---

## Playwright Integration (`z-trap/playwright`)

Fail your E2E tests automatically whenever a PR introduces a stacking or overflow trap:

```js
import { test } from "@playwright/test";
import { assertNoZTraps } from "z-trap/playwright";

test("page has no CSS z-index or overflow traps", async ({ page }) => {
  await page.goto("http://localhost:5173");

  await assertNoZTraps(page, {
    armsRaceThreshold: 999,
    ignoreSelectors: [".third-party-widget"],
  });
});
```

You can also inspect the raw report or stacking context list:

```js
import { scanPageForZTraps, getPageStackingTree } from "z-trap/playwright";

const report = await scanPageForZTraps(page);
const contexts = await getPageStackingTree(page);
```

---

## Browser / React Usage

Run `scanZTraps()` directly in your app, Storybook decorator, or browser console:

```js
import { scanZTraps, getStackingTree, formatTrapReport } from "z-trap";

const report = scanZTraps(document.body, {
  armsRaceThreshold: 999,
  ignoreSelectors: ["#devtools"],
});

if (report.summary.errors > 0) {
  console.warn(formatTrapReport(report));
}

// Optional: inspect every stacking context in the subtree
const contexts = getStackingTree(document.body);
```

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

## License

MIT
