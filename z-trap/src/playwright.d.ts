import type { Page } from "playwright";
import type { ScanOptions, StackingContextNode, ZTrapReport } from "./index.js";

export interface PlaywrightScanOptions extends Omit<ScanOptions, "getStyle"> {
  failOnWarning?: boolean;
}

export function scanPageForZTraps(
  page: Page,
  options?: Omit<ScanOptions, "getStyle">
): Promise<ZTrapReport>;

export function getPageStackingTree(
  page: Page,
  options?: Omit<ScanOptions, "getStyle">
): Promise<StackingContextNode[]>;

export function assertNoZTraps(
  page: Page,
  options?: PlaywrightScanOptions
): Promise<ZTrapReport>;
