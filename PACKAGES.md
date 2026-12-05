# Developer Packages Overview (`z-trap` & `req-race`)

Complete reference for both zero-dependency npm packages (`v1.0.0`) and their interactive portfolio routes.

| Package | Version | npm | GitHub | Portfolio Route | Unit Tests |
| --- | --- | --- | --- | --- | --- |
| **z-trap** | `1.0.0` | https://www.npmjs.com/package/z-trap | https://github.com/princebhut07/dev-packages/tree/main/z-trap | `/z-trap` | 14 / 14 passing |
| **req-race** | `1.0.0` | https://www.npmjs.com/package/req-race | https://github.com/princebhut07/dev-packages/tree/main/req-race | `/req-race` | 12 / 12 passing |

* **License:** `MIT`
* **Node.js:** `>= 18.0.0`
* **Runtime Dependencies:** `0` (optional `playwright >= 1.40.0` peer dependency for CLI and E2E helpers)

---

## 1. `z-trap` (`v1.0.0`)

**Automated CSS stacking-context, overflow-clip, `position: fixed` hijack, `position: sticky` break, invisible click-blocker, and `z-index` arms-race detector.**

### Installation

```bash
npm install z-trap
# Optional, for CLI & Playwright E2E assertions:
npm install -D playwright && npx playwright install chromium
```

### What It Detects (7 Issue Types)

| Type | Severity | Description |
| --- | --- | --- |
| `stacking-context` | `error` | Layered element (`z-index > 0`) trapped inside an ancestor with `transform`, `opacity < 1`, `filter`, `backdrop-filter`, `perspective`, `clip-path`, `isolation: isolate`, `mix-blend-mode`, `contain`, `will-change`, or `position + z-index`. |
| `overflow-clip` | `error` | Positioned element whose bounding box extends outside an `overflow: hidden \| clip` ancestor (including hijacked `position: fixed` elements). |
| `fixed-containing-block` | `error` | `position: fixed` element hijacked by an ancestor `transform`, `filter`, `backdrop-filter`, `perspective`, `contain`, or `will-change`. |
| `invisible-click-blocker` | `error` | Large `position: fixed` overlay (`>= 300x300`) with `opacity: 0` and `pointer-events !== "none"` silently blocking clicks. |
| `sticky-overflow-break` | `warning` | `position: sticky` element prevented from sticking by an ancestor `overflow: hidden \| clip \| auto \| scroll`. |
| `z-index-scale-violation` | `warning` | Element `z-index` not included in `allowedZIndices` (when configured). |
| `z-index-arms-race` | `warning` | Inflated `z-index >= armsRaceThreshold` (default `999`). |

### Core Exports (`import { ... } from "z-trap"`)

* `scanZTraps(root?, options?)` → returns `{ scannedCount, summary, traps }`
  * `options.armsRaceThreshold` (`number`, default `999`)
  * `options.allowedZIndices` (`number[] | null`, default `null`)
  * `options.ignoreSelectors` (`string[]`, default `[]` — skips matching elements and their descendants)
  * `options.getStyle` (`(el) => CSSStyleDeclaration`, default `window.getComputedStyle`)
* `getStackingTree(root?, options?)` → returns `Array<{ selector, zIndex, cssProperty, cssValue, depth, parentSelector }>`
* `highlightZTraps(report, root?)` / `clearZTrapHighlights(root?)` → adds/removes visual outlines in live browser DOMs
* `formatTrapReport(report)` → formatted CLI report string
* `getStackingContextTrigger(style)` / `describeElement(el)`

### Playwright Exports (`import { ... } from "z-trap/playwright"`)

* `assertNoZTraps(page, options?)` — fails the test with a formatted report if traps are found (`failOnWarning?: boolean`)
* `scanPageForZTraps(page, options?)` — returns `ZTrapReport`
* `getPageStackingTree(page, options?)` — returns `StackingContextNode[]`

### CLI (`npx z-trap <url> [options]`)

```bash
npx z-trap http://localhost:5173
npx z-trap http://localhost:5173 --viewport 375x812 --tree --scale 0,10,20,30,40,50 --fail-on-warning
```

| Flag | Description | Default |
| --- | --- | --- |
| `--json` | Output machine-readable JSON | `false` |
| `--tree` | Print all detected CSS stacking contexts | `false` |
| `--threshold <num>` | Z-index arms-race warning threshold | `999` |
| `--scale <nums>` | Comma-separated allowed `z-index` values | `null` |
| `--wait <ms>` | Wait time after `networkidle` before scanning | `300` |
| `--ignore <sel>` | Comma-separated CSS selectors to skip | `""` |
| `--viewport <WxH>` | Viewport size (e.g. `1440x900`, `375x812`) | Playwright default |
| `--fail-on-warning` | Exit with code `1` on warnings too | `false` |

---

## 2. `req-race` (`v1.0.0`)

**Automated stale-fetch race condition, out-of-order response chaos, timeout, and double-submit mutation tester.**

### Installation

```bash
npm install req-race
# Optional, for CLI & Playwright E2E assertions:
npm install -D playwright && npx playwright install chromium
```

### Chaos Modes

| Mode | Behavior |
| --- | --- |
| `reverse-order` (default) | Delays an earlier in-flight request by `delayMs` when a newer request for the same key arrives, forcing stale responses to arrive last. |
| `jitter` | Injects random latency between `minDelayMs` and `maxDelayMs`. |
| `throttle-mutations` | Delays `POST`, `PUT`, `PATCH`, and `DELETE` requests by `delayMs` to expose missing loading locks. |
| `timeout` | Rejects requests with `TimeoutError` after `timeoutMs` and increments `stats.timeouts`. |

### Core Exports (`import { ... } from "req-race"`)

* `enableFetchRaceChaos(options?)` → returns `{ disable, getStats, getLogs, resetStats }`
  * `options.target` (default `globalThis`), `mode`, `delayMs` (`1000`), `timeoutMs` (`1500`), `minDelayMs` (`100`), `maxDelayMs` (`900`), `doubleSubmitWindowMs` (`500`), `urlPattern`, `normalizeKey`, `onRaceDetected`
  * `getStats()` returns `{ totalRequests, reorderedResponses, abortedCount, unabortedStaleCount, duplicateMutations, timeouts }`
* `createRaceSafeFetch(fetchImpl?, optionsOrNormalizeKey?)`
  * Automatically aborts superseded in-flight `GET`/`HEAD` requests for the same key (preserves `Request.method`)
  * `options.dedupeMutations` (`boolean`): shares the same in-flight promise for concurrent identical mutations
  * `options.timeoutMs` (`number`): aborts hung requests with `TimeoutError`
  * `options.retries` (`number`): retries failed `GET`/`HEAD` requests with exponential backoff (skips user/superseded `AbortError`)
* `formatRaceReport(stats)` → formatted CLI report string

### Playwright Exports (`import { ... } from "req-race/playwright"`)

* `assertNoStaleRace(page, { url, trigger, selector, expectedText, delayMs? })` — reverses Request #1 behind Request #2 and asserts UI is not overwritten
* `assertNoDoubleSubmit(page, { button, url, maxRequests?, windowMs? })` — rapidly double-clicks a button and asserts mutation count `<= maxRequests`
* `assertNoLoadingHang(page, { url, trigger, loadingSelector, timeoutMs? })` — aborts requests and asserts the loading indicator does not stay stuck

### CLI (`npx req-race <url> [options]`)

```bash
npx req-race http://localhost:5173
npx req-race http://localhost:5173 --mode reverse-order --delay 1000
npx req-race http://localhost:5173 --mode timeout --timeout 1500 --json
```

| Flag | Description | Default |
| --- | --- | --- |
| `--mode <mode>` | `reverse-order \| jitter \| throttle-mutations \| timeout` | `reverse-order` |
| `--delay <ms>` | Delay ms for reordered requests | `1000` |
| `--timeout <ms>` | Timeout ms when using `--mode timeout` | `1500` |
| `--wait <ms>` | Wait ms after page load to collect telemetry | `1500` |
| `--json` | Output machine-readable JSON stats and logs | `false` |
