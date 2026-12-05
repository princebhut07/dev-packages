export {
  scanPageForZTraps,
  getPageStackingTree,
  explainPageElement,
  assertNoZTraps,
  expectNoZTraps,
  assertNoZTrapsInStates,
  shouldFailReport,
} from "./playwright.js";
export type { PlaywrightPageLike as PuppeteerPageLike, PlaywrightScanOptions } from "./playwright.js";
