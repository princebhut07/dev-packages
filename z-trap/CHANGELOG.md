# Changelog

## [1.1.0] - 2026-12-05

### Added
- Dual ESM + CJS + TypeScript `.d.ts`/`.d.cts` + minified browser IIFE (`z-trap/browser`) builds.
- 6 new CSS detection rules (`z-index-ineffective`, `negative-z-index-hidden`, `sticky-no-offset`, `top-layer-ignores-z-index`, `z-index-tie`, `cross-origin-frame-skipped`) bringing total to 13 rules.
- Data-driven `STACKING_CONTEXT_TRIGGERS` table (22 triggers) and `getAllStackingContextTriggers()`.
- `explainElement()`, `observeZTraps()`, `diffReports()`, `createBaseline()`, `applyBaseline()`, `highlightZTraps()`, and `clearZTrapHighlights()`.
- Shadow DOM and same-origin `<iframe>` recursion, `maxElements` cap, and `AbortSignal` support.
- Reporters: `toSarif()` (SARIF 2.1.0), `toJUnit()`, `toMarkdown()`, and `toGitHubAnnotations()`.
- Adapters: `z-trap/puppeteer`, `z-trap/cypress`, `z-trap/vitest`, plus `explainPageElement` and `assertNoZTrapsInStates` in `z-trap/playwright`.
- Config discovery (`defineConfig`, `loadConfig`, `config.schema.json`) and new CLI flags (`--format`, `--output`, `--viewports`, `--browser`, `--baseline`, `--update-baseline`, `--list-rules`, `--explain`, `--fail-on`, `--no-color`).

## [1.0.0] - 2026-12-05
- Initial stable release with core DOM scanner, Playwright helper, and CLI.
