# Changelog

## [1.1.0] - 2026-12-05

### Added
- Dual ESM + CJS + TypeScript `.d.ts`/`.d.cts` + minified browser IIFE (`req-race/browser`) builds.
- 9 new chaos modes (`slow`, `flaky`, `error-status`, `rate-limit`, `offline`, `hang`, `abort-mid-body`, `shuffle`, `custom`) bringing total to 13 modes, plus mode arrays and per-URL `rules`.
- Deterministic PRNG (`createSeededRandom`), injectable `clock`, `patchBeacon`, `enableXhrRaceChaos`, and typed error classes (`SupersededError`, `TimeoutError`, `RaceAssertionError`, `AlreadyEnabledError`, `ChaosCallbackError`, `UnknownModeError`).
- Non-fetch ordering & lock helpers: `createLatestGuard()`, `createLatestOnly()`, and `createMutationLock()`.
- Expanded `createRaceSafeFetch()` with `dedupeWindowMs`, `idempotencyKey`, `respectRetryAfter`, `retryOn`, `totalTimeoutMs`, `response.clone()`, and Node 18 `AbortSignal` merge fallback.
- 6 new Playwright assertions (`assertHandlesServerError`, `assertHandlesOffline`, `assertNoRetryStorm`, `assertNoStaleAfterNavigation`, `assertNoUnhandledRejections`, `assertNoOutOfOrderSequence`) + `withChaos`, `req-race/puppeteer`, and `req-race/cypress`.
- Reporters (`toJson`, `toMarkdown`, `toJUnit`, `toSarif`), `defineConfig`/`loadConfig`, `config.schema.json`, and CLI flags (`--format`, `--output`, `--seed`, `--list-modes`, `--no-color`).

## [1.0.0] - 2026-12-05
- Initial stable release with `enableFetchRaceChaos`, `createRaceSafeFetch`, Playwright helpers, and CLI.
