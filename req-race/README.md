# req-race

**Automated stale-fetch race condition, out-of-order response chaos, and double-submit mutation tester** for browsers, Playwright, and CI.

Zero runtime dependencies for the core engine. Optional `playwright` peer dependency for E2E assertions and CLI scanning.

---

## Why `req-race`?

Local APIs respond in ~5ms, hiding two of the most common production bugs:

1. **Stale-Fetch Race Conditions:** Typing `"react"` then `"rust"` fires two requests. If `"react"` returns after `"rust"`, the UI gets overwritten with stale `"react"` results.
2. **Double-Submit Mutations:** Double-clicking a submit/payment button fires duplicate `POST` requests.

---

## Installation

```bash
npm install req-race
```

For Playwright assertions or CLI scanning:

```bash
npm install -D playwright
npx playwright install chromium
```

---

## Quick Start

### 1. Dev-Mode Chaos (`enableFetchRaceChaos`)

Drop into your app entry during development to reverse overlapping `fetch` responses and expose race conditions on `localhost`:

```js
import { enableFetchRaceChaos, formatRaceReport } from "req-race";

const chaos = enableFetchRaceChaos({
  mode: "reverse-order", // "reverse-order" | "jitter" | "throttle-mutations"
  delayMs: 1000,
  doubleSubmitWindowMs: 500,
  onRaceDetected: (event) => console.warn("Race detected:", event),
});

// Later inspect telemetry:
console.log(formatRaceReport(chaos.getStats()));
```

### 2. Race-Safe Fetch Wrapper (`createRaceSafeFetch`)

Automatically abort superseded in-flight `GET`/`HEAD` requests to the same endpoint:

```js
import { createRaceSafeFetch } from "req-race";

const safeFetch = createRaceSafeFetch();
const res = await safeFetch(`/api/search?q=${encodeURIComponent(query)}`);
```

### 3. Playwright CI Assertions (`req-race/playwright`)

```js
import { test } from "@playwright/test";
import { assertNoStaleRace, assertNoDoubleSubmit } from "req-race/playwright";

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

test("checkout button prevents double submit", async ({ page }) => {
  await page.goto("http://localhost:5173/checkout");

  await assertNoDoubleSubmit(page, {
    button: 'button:has-text("Pay Now")',
    url: "**/api/orders",
    maxRequests: 1,
  });
});
```

### 4. CLI Usage

```bash
npx req-race http://localhost:5173 --mode reverse-order --delay 1000
npx req-race http://localhost:5173 --json
```

---

## License

MIT
