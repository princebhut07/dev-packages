import type { Page } from "playwright";

export interface StaleRaceOptions {
  url: string | RegExp;
  trigger: () => Promise<void>;
  selector: string;
  expectedText: string;
  delayMs?: number;
}

export interface DoubleSubmitOptions {
  button: string;
  url: string | RegExp;
  maxRequests?: number;
  windowMs?: number;
}

export interface LoadingHangOptions {
  url: string | RegExp;
  trigger: () => Promise<void>;
  loadingSelector: string;
  timeoutMs?: number;
}

export function assertNoStaleRace(page: Page, options: StaleRaceOptions): Promise<void>;
export function assertNoDoubleSubmit(
  page: Page,
  options: DoubleSubmitOptions
): Promise<{ mutationCount: number }>;
export function assertNoLoadingHang(page: Page, options: LoadingHangOptions): Promise<void>;
