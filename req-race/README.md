# req-race

**Catch and fix async race conditions, stale `fetch` responses, and double-submit bugs** in browsers, Playwright, Puppeteer, Cypress, and CI.

Zero runtime dependencies for the core library. Optional `playwright` peer dependency for E2E test helpers and the CLI.

---

## Table of Contents

- [What Problem Does `req-race` Solve?](#what-problem-does-req-race-solve)
- [Installation](#installation)
- [Simple 30-Second Example](#simple-30-second-example)
- [1. Fix Race Conditions in Your App](#1-fix-race-conditions-in-your-app)
  - [`createRaceSafeFetch` (Auto-abort stale `fetch` calls)](#createracesafefetch-auto-abort-stale-fetch-calls)
  - [`createLatestGuard` & `createLatestOnly` (Any async function)](#createlatestguard--createlatestonly-any-async-function)
  - [`createMutationLock` (Prevent double-submit)](#createmutationlock-prevent-double-submit)
- [2. Simulate Network Chaos Locally](#2-simulate-network-chaos-locally)
  - [All 13 Chaos Modes](#all-13-chaos-modes)
- [3. Test in Playwright, Puppeteer & Cypress](#3-test-in-playwright-puppeteer--cypress)
- [4. Browser `<script>` Tag (`req-race/browser`)](#4-browser-script-tag-req-racebrowser)
- [5. CLI Usage & Options](#5-cli-usage--options)
- [6. Reporters & Configuration](#6-reporters--configuration)
- [License](#license)

---

## What Problem Does `req-race` Solve?

On `localhost`, APIs respond in ~5 ms, so two common production bugs stay hidden:

1. **Stale-Fetch Race Conditions**
   - A user types `"a"`, then `"ab"` in a search box.
   - Request 1 (`"a"`) is slow (800 ms). Request 2 (`"ab"`) is fast (100 ms).
   - Request 2 updates the UI with `"ab"`, and then Request 1 arrives later and overwrites the screen with stale `"a"` results.
2. **Double-Submit Mutations**
   - A user double-clicks **Pay Now** or **Save**.
   - Two identical `POST` requests hit your backend and create duplicate orders or records.

`req-race` gives you:
- **Runtime guards** (`createRaceSafeFetch`, `createLatestGuard`, `createMutationLock`) to prevent these bugs.
- **Chaos testing** (`enableFetchRaceChaos`, `enableXhrRaceChaos`) to reproduce slow/out-of-order networks on `localhost`.
- **CI assertions** (`req-race/playwright`, `req-race/puppeteer`, `req-race/cypress`, and CLI) to fail builds when a race condition or double-submit slips in.

---

## Installation

```bash
npm install req-race
```

If you want to use the CLI (`npx req-race <url>`) or Playwright E2E helpers:

```bash
npm install -D playwright
npx playwright install chromium
```

---

## Simple 30-Second Example

Use `createRaceSafeFetch()` instead of `fetch()` for search/filter requests. Whenever a new request starts for the same endpoint, the older in-flight request is automatically aborted:

```js
import { createRaceSafeFetch, isSupersededError } from "req-race";

const safeFetch = createRaceSafeFetch();

async function search(query) {
  try {
    const res = await safeFetch(`/api/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    renderResults(data);
  } catch (err) {
    // Older requests are aborted cleanly — ignore them
    if (isSupersededError(err) || err.name === "AbortError") return;
    throw err;
  }
}
```

---

## 1. Fix Race Conditions in Your App

### `createRaceSafeFetch` (Auto-abort stale `fetch` calls)

```js
import { createRaceSafeFetch } from "req-race";

const safeFetch = createRaceSafeFetch({
  supersede: true,       // Abort older GET/HEAD requests with the same key
  dedupeWindowMs: 500,   // Deduplicate identical requests within 500ms
  retries: 2,            // Retry transient 502/503/504/429 responses
  timeoutMs: 5000,       // Per-attempt timeout
  totalTimeoutMs: 12000, // Total timeout across all retries
});

const res = await safeFetch("/api/items?q=shoes");
```

### `createLatestGuard` & `createLatestOnly` (Any async function)

Works with any `Promise` (React state, GraphQL, SDK calls, IndexedDB, etc.):

```js
import { createLatestOnly } from "req-race";

const loadUser = createLatestOnly(async (userId) => {
  const res = await fetch(`/api/users/${userId}`);
  return res.json();
});

// If called twice quickly, only the latest call resolves; older calls are ignored
const user = await loadUser("42");
```

Or use `createLatestGuard()` when you want manual token checks:

```js
import { createLatestGuard } from "req-race";

const guard = createLatestGuard();

async function refresh() {
  const token = guard.next();
  const data = await fetchDashboard();
  if (!guard.isLatest(token)) return; // Stale — discard
  setDashboard(data);
}
```

### `createMutationLock` (Prevent double-submit)

Prevent a save/checkout handler from running twice concurrently:

```js
import { createMutationLock } from "req-race";

const submitOrder = createMutationLock(async (payload) => {
  const res = await fetch("/api/orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.json();
});

// Second click while the first is still pending shares/blocks duplicate execution
button.addEventListener("click", () => submitOrder({ cartId: "123" }));
```

---

## 2. Simulate Network Chaos Locally

Enable chaos in development to intentionally delay, reorder, or fail `fetch` (or `XMLHttpRequest` via `enableXhrRaceChaos`) and verify your UI handles it:

```js
import { enableFetchRaceChaos, formatRaceReport } from "req-race";

const chaos = enableFetchRaceChaos({
  mode: "reverse-order", // or an array: ["reverse-order", "jitter"]
  delayMs: 1000,
  doubleSubmitWindowMs: 500,
  seed: 42, // deterministic randomness
  onRaceDetected: (event) => console.warn("Race detected:", event),
});

// Check stats later or print a report:
console.log(formatRaceReport(chaos.getStats()));

// Restore original window.fetch when done:
chaos.disable();
```

You can also target specific URLs with `rules`:

```js
enableFetchRaceChaos({
  mode: "slow",
  delayMs: 300,
  rules: [
    { match: /\/api\/search/, mode: "reverse-order", delayMs: 1200 },
    { match: "/api/checkout", mode: "throttle-mutations", doubleSubmitWindowMs: 800 },
  ],
});
```

### All 13 Chaos Modes

| Mode | What It Does |
| --- | --- |
| `reverse-order` | Holds the first request longer than the second so responses arrive out of order. |
| `jitter` | Adds seeded random latency to every request. |
| `throttle-mutations` | Flags duplicate `POST` / `PUT` / `PATCH` / `DELETE` requests within `doubleSubmitWindowMs`. |
| `timeout` | Rejects requests after `timeoutMs` with `TimeoutError`. |
| `slow` | Adds a fixed `delayMs` to all matching requests. |
| `flaky` | Randomly fails requests based on `errorRate` (default `0.3`). |
| `error-status` | Returns a synthetic HTTP error (e.g. `503`) without hitting the server. |
| `rate-limit` | Returns `429 Too Many Requests` with a `Retry-After` header after a burst threshold. |
| `offline` | Simulates network offline (`TypeError: Failed to fetch`). Toggle dynamically via `chaos.setOffline(true)`. |
| `hang` | Never resolves unless the request's `AbortSignal` fires (great for testing loading spinners and cleanup). |
| `abort-mid-body` | Streams `partialBytes` of the response body, then aborts mid-stream. |
| `shuffle` | Batches concurrent requests and resolves them in shuffled order. |
| `custom` | Runs your own `onRequest(info)` callback to delay, fail, or mock any response. |

---

## 3. Test in Playwright, Puppeteer & Cypress

### Playwright (`req-race/playwright`)

```js
import { test } from "@playwright/test";
import {
  assertNoStaleRace,
  assertNoDoubleSubmit,
  assertNoLoadingHang,
  assertHandlesServerError,
  assertHandlesOffline,
  withChaos,
} from "req-race/playwright";

test("search ignores stale out-of-order responses", async ({ page }) => {
  await page.goto("http://localhost:5173/search");

  await assertNoStaleRace(page, {
    url: "**/api/search*",
    trigger: async () => {
      await page.fill("input[type=search]", "react");
      await page.fill("input[type=search]", "rust");
    },
    selector: ".results-title",
    expectedText: "rust",
    delayMs: 800,
  });
});

test("checkout prevents double submit", async ({ page }) => {
  await page.goto("http://localhost:5173/checkout");

  await assertNoDoubleSubmit(page, {
    button: 'button:has-text("Pay Now")',
    url: "**/api/orders",
    maxRequests: 1,
  });
});
```

Additional Playwright helpers exported from `req-race/playwright`:
- `assertNoLoadingHang(page, options)`
- `assertHandlesServerError(page, options)`
- `assertHandlesOffline(page, options)`
- `assertNoRetryStorm(page, options)`
- `assertNoStaleAfterNavigation(page, options)`
- `assertNoUnhandledRejections(page, fn)`
- `assertNoOutOfOrderSequence(page, options)`
- `withChaos(page, options)`

### Puppeteer (`req-race/puppeteer`) & Cypress (`req-race/cypress`)

```js
// Puppeteer
import { attachChaosToPuppeteerPage } from "req-race/puppeteer";
const chaos = await attachChaosToPuppeteerPage(page, { mode: "reverse-order" });

// Cypress (in cypress/support/e2e.js)
import { registerReqRaceCommands } from "req-race/cypress";
registerReqRaceCommands();
// Then in specs: cy.enableReqRace({ mode: "reverse-order" })
```

---

## 4. Browser `<script>` Tag (`req-race/browser`)

Use the prebuilt IIFE bundle in plain HTML pages or browser DevTools:

```html
<script src="./node_modules/req-race/dist/browser/req-race.global.js"></script>
<script>
  const chaos = window.ReqRace.enableFetchRaceChaos({
    mode: "reverse-order",
    delayMs: 1000,
  });
</script>
```

---

## 5. CLI Usage & Options

Scan any running URL in Chromium with chaos enabled:

```bash
# Test for stale races with 1s out-of-order delay
npx req-race http://localhost:5173 --mode reverse-order --delay 1000

# Fail CI if any unaborted stale request or duplicate mutation is detected
npx req-race http://localhost:5173 --fail-on unaborted-stale,duplicate-mutation

# Output SARIF / JUnit / Markdown / JSON to a file
npx req-race http://localhost:5173 --format sarif --output req-race.sarif

# List all 13 modes
npx req-race --list-modes
```

### CLI Options

| Flag | Description | Default |
| --- | --- | --- |
| `--mode <m>` | Comma-separated chaos modes (see table above) | `reverse-order` |
| `--delay <ms>` | Delay in ms for reordered/slow/throttled requests | `1000` |
| `--timeout <ms>` | Timeout in ms for `timeout` mode | `1500` |
| `--wait <ms>` | Wait time in ms after page load to collect telemetry | `1500` |
| `--seed <n>` | Deterministic PRNG seed | random |
| `--format <f>` | Output format: `text` \| `json` \| `sarif` \| `junit` \| `markdown` | `text` |
| `--json` | Alias for `--format json` | `false` |
| `--output <file>` | Write report to a file | stdout |
| `--fail-on <metrics>` | Comma list: `unaborted-stale`, `duplicate-mutation`, `timeout`, `failed` | — |
| `--list-modes` | Print all 13 chaos modes | — |
| `--no-color` | Disable ANSI colors | — |
| `-v, --version` | Show package version | — |
| `-h, --help` | Show help | — |

---

## 6. Reporters & Configuration

### Reporters

```js
import { formatRaceReport, toJson, toMarkdown, toJUnit, toSarif } from "req-race";

const stats = chaos.getStats();
console.log(formatRaceReport(stats));
const sarifJson = toSarif(stats);
```

### Config File (`req-race.config.json` / `defineConfig`)

```js
import { defineConfig } from "req-race";

export default defineConfig({
  mode: ["reverse-order", "throttle-mutations"],
  delayMs: 800,
  doubleSubmitWindowMs: 500,
  seed: 123,
});
```

A JSON Schema is included at `req-race/config.schema.json`.

---

## Common Questions (FAQ)

### How do I cancel a previous `fetch` request in JavaScript or React?
Use `createRaceSafeFetch()` instead of `fetch()`. Each new `GET`/`HEAD` request to the same endpoint automatically aborts the older in-flight request via `AbortController`.

### How do I prevent double-submit on a button click?
Wrap your submit handler with `createMutationLock(fn)` for runtime protection, and use `assertNoDoubleSubmit()` in Playwright to verify your UI in CI.

### How can I reproduce stale `fetch` race conditions on `localhost`?
Call `enableFetchRaceChaos({ mode: "reverse-order", delayMs: 1000 })` in dev mode, or run `npx req-race http://localhost:5173 --mode reverse-order`.

---

## License

MIT
