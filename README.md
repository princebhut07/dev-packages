# dev-packages

Zero-dependency frontend reliability packages for catching hard-to-spot browser bugs in development, E2E tests, and CI.

---

## Packages

| Package | What It Solves | npm | Docs |
| --- | --- | --- | --- |
| **[`z-trap`](./z-trap)** | Finds CSS `z-index` stacking-context traps, `overflow: hidden` clipping, broken `position: sticky`, hijacked `position: fixed`, and invisible click blockers. | [npmjs.com/package/z-trap](https://www.npmjs.com/package/z-trap) | [z-trap/README.md](./z-trap/README.md) |
| **[`req-race`](./req-race)** | Catches and prevents stale-`fetch` race conditions, out-of-order responses, and double-submit mutations. | [npmjs.com/package/req-race](https://www.npmjs.com/package/req-race) | [req-race/README.md](./req-race/README.md) |

---

## Quick Examples

### `z-trap` — Catch CSS `z-index` & Overflow Traps

```bash
npm install z-trap
npx z-trap http://localhost:5173
```

```js
import { scanZTraps, formatTrapReport } from "z-trap";

const report = scanZTraps(document.body);
if (report.summary.error > 0) {
  console.warn(formatTrapReport(report));
}
```

### `req-race` — Prevent & Test Async Race Conditions

```bash
npm install req-race
npx req-race http://localhost:5173 --mode reverse-order
```

```js
import { createRaceSafeFetch } from "req-race";

const safeFetch = createRaceSafeFetch();
// Automatically aborts older in-flight GET/HEAD requests to the same endpoint
const res = await safeFetch(`/api/search?q=${encodeURIComponent(query)}`);
```

---

## Integrations

Both packages ship with:
- **Zero runtime dependencies** for the core library (ESM, CJS, TypeScript types, and browser `<script>` bundle)
- **Playwright, Puppeteer, and Cypress** adapters (`*/playwright`, `*/puppeteer`, `*/cypress`, plus `z-trap/vitest`)
- **CI-ready reporters**: `text`, `json`, `sarif` (2.1.0), `junit`, and `markdown`

---

## Development

```bash
# In either ./z-trap or ./req-race
npm install
npm run build
npm run typecheck
npm test
```

## License

MIT
