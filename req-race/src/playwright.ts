import {
  RaceAssertionError,
  type RaceChaosOptions,
} from "./types.js";

export interface PlaywrightPageLike {
  route: (url: string | RegExp, handler: (route: unknown) => Promise<void>) => Promise<void>;
  unroute: (url: string | RegExp, handler: (route: unknown) => Promise<void>) => Promise<void>;
  waitForTimeout: (ms: number) => Promise<void>;
  locator: (selector: string) => {
    first: () => {
      click: (opts?: { force?: boolean }) => Promise<void>;
      textContent: () => Promise<string | null>;
      isVisible: () => Promise<boolean>;
    };
  };
  on: (event: string, fn: (...args: unknown[]) => void) => void;
  off: (event: string, fn: (...args: unknown[]) => void) => void;
  evaluate: <T, A = unknown>(fn: (arg: A) => T, arg?: A) => Promise<T>;
}

function globToRegex(pattern: string | RegExp): RegExp {
  if (pattern instanceof RegExp) return pattern;
  const escaped = String(pattern)
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(escaped);
}

export async function assertNoStaleRace(
  page: PlaywrightPageLike,
  options: {
    url: string | RegExp;
    trigger: () => Promise<void>;
    selector: string;
    expectedText: string;
    delayMs?: number;
  }
): Promise<void> {
  const { url, trigger, selector, expectedText, delayMs = 800 } = options;
  let count = 0;

  const handler = async (routeArg: unknown) => {
    const route = routeArg as {
      fetch: () => Promise<{ body: () => Promise<Buffer> }>;
      fulfill: (opts: unknown) => Promise<void>;
    };
    count++;
    const current = count;
    const response = await route.fetch();
    const body = await response.body();
    if (current === 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    await route.fulfill({ response, body });
  };

  await page.route(url, handler);
  try {
    await trigger();
    await page.waitForTimeout(delayMs + 150);
    const actual = await page.locator(selector).first().textContent();
    if (!actual || !actual.includes(expectedText)) {
      throw new RaceAssertionError(
        `Stale fetch race detected! Expected "${selector}" to include "${expectedText}", got "${actual ?? ""}".`
      );
    }
  } finally {
    await page.unroute(url, handler);
  }
}

export async function assertNoDoubleSubmit(
  page: PlaywrightPageLike,
  options: { button: string; url: string | RegExp; maxRequests?: number; windowMs?: number }
): Promise<{ mutationCount: number }> {
  const { button, url, maxRequests = 1, windowMs = 600 } = options;
  const urlRegex = globToRegex(url);
  let mutationCount = 0;

  const onRequest = (reqArg: unknown) => {
    const req = reqArg as { method: () => string; url: () => string };
    const method = req.method().toUpperCase();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && urlRegex.test(req.url())) {
      mutationCount++;
    }
  };

  page.on("request", onRequest);
  try {
    const locator = page.locator(button).first();
    await locator.click();
    await locator.click({ force: true }).catch(() => {});
    await page.waitForTimeout(windowMs);
    if (mutationCount > maxRequests) {
      throw new RaceAssertionError(
        `Double-submit bug detected! Clicking "${button}" twice fired ${mutationCount} mutations (max: ${maxRequests}).`
      );
    }
    return { mutationCount };
  } finally {
    page.off("request", onRequest);
  }
}

export async function assertNoLoadingHang(
  page: PlaywrightPageLike,
  options: { url: string | RegExp; trigger: () => Promise<void>; loadingSelector: string; timeoutMs?: number }
): Promise<void> {
  const { url, trigger, loadingSelector, timeoutMs = 1500 } = options;
  const handler = async (routeArg: unknown) => {
    const route = routeArg as { abort: (reason?: string) => Promise<void> };
    await route.abort("timedout");
  };

  await page.route(url, handler);
  try {
    await trigger();
    await page.waitForTimeout(timeoutMs);
    const stillVisible = await page.locator(loadingSelector).first().isVisible().catch(() => false);
    if (stillVisible) {
      throw new RaceAssertionError(
        `Infinite loading hang detected! "${loadingSelector}" still visible after ${timeoutMs}ms.`
      );
    }
  } finally {
    await page.unroute(url, handler);
  }
}

export async function assertHandlesServerError(
  page: PlaywrightPageLike,
  options: {
    url: string | RegExp;
    trigger: () => Promise<void>;
    errorSelector: string;
    status?: number;
    expectNoSuccessSelector?: string;
  }
): Promise<void> {
  const { url, trigger, errorSelector, status = 503, expectNoSuccessSelector } = options;
  const handler = async (routeArg: unknown) => {
    const route = routeArg as { fulfill: (o: unknown) => Promise<void> };
    await route.fulfill({ status, body: JSON.stringify({ error: "Server Error" }) });
  };

  await page.route(url, handler);
  try {
    await trigger();
    await page.waitForTimeout(200);
    const hasErr = await page.locator(errorSelector).first().isVisible().catch(() => false);
    if (!hasErr) {
      throw new RaceAssertionError(`Expected error UI "${errorSelector}" on HTTP ${status}.`);
    }
    if (expectNoSuccessSelector) {
      const hasSuccess = await page.locator(expectNoSuccessSelector).first().isVisible().catch(() => false);
      if (hasSuccess) {
        throw new RaceAssertionError(`Success UI "${expectNoSuccessSelector}" appeared despite HTTP ${status}.`);
      }
    }
  } finally {
    await page.unroute(url, handler);
  }
}

export async function assertHandlesOffline(
  page: PlaywrightPageLike,
  options: { url: string | RegExp; trigger: () => Promise<void>; errorSelector: string }
): Promise<void> {
  const handler = async (routeArg: unknown) => {
    const route = routeArg as { abort: (reason?: string) => Promise<void> };
    await route.abort("internetdisconnected");
  };
  await page.route(options.url, handler);
  try {
    await options.trigger();
    await page.waitForTimeout(200);
    const visible = await page.locator(options.errorSelector).first().isVisible().catch(() => false);
    if (!visible) {
      throw new RaceAssertionError(`Expected offline error UI "${options.errorSelector}".`);
    }
  } finally {
    await page.unroute(options.url, handler);
  }
}

export async function assertNoRetryStorm(
  page: PlaywrightPageLike,
  options: { url: string | RegExp; trigger: () => Promise<void>; maxRequests: number; windowMs?: number; status?: number }
): Promise<{ count: number }> {
  let count = 0;
  const handler = async (routeArg: unknown) => {
    count++;
    const route = routeArg as { fulfill: (o: unknown) => Promise<void> };
    await route.fulfill({ status: options.status ?? 503, body: "" });
  };
  await page.route(options.url, handler);
  try {
    await options.trigger();
    await page.waitForTimeout(options.windowMs ?? 1000);
    if (count > options.maxRequests) {
      throw new RaceAssertionError(`Retry storm detected: ${count} requests exceeded max ${options.maxRequests}.`);
    }
    return { count };
  } finally {
    await page.unroute(options.url, handler);
  }
}

export async function assertNoStaleAfterNavigation(
  page: PlaywrightPageLike,
  options: {
    url: string | RegExp;
    trigger: () => Promise<void>;
    navigateTo: () => Promise<void>;
    forbiddenSelector: string;
    delayMs?: number;
  }
): Promise<void> {
  const delayMs = options.delayMs ?? 500;
  const handler = async (routeArg: unknown) => {
    const route = routeArg as {
      fetch: () => Promise<{ body: () => Promise<Buffer> }>;
      fulfill: (o: unknown) => Promise<void>;
    };
    const res = await route.fetch();
    const body = await res.body();
    await new Promise((r) => setTimeout(r, delayMs));
    await route.fulfill({ response: res, body });
  };
  await page.route(options.url, handler);
  try {
    await options.trigger();
    await options.navigateTo();
    await page.waitForTimeout(delayMs + 150);
    const leaked = await page.locator(options.forbiddenSelector).first().isVisible().catch(() => false);
    if (leaked) {
      throw new RaceAssertionError(`Stale response updated DOM "${options.forbiddenSelector}" after navigation.`);
    }
  } finally {
    await page.unroute(options.url, handler);
  }
}

export async function assertNoUnhandledRejections(
  page: PlaywrightPageLike,
  options: { trigger: () => Promise<void>; windowMs?: number }
): Promise<void> {
  const errors: string[] = [];
  const onErr = (err: unknown) => errors.push(String(err));
  page.on("pageerror", onErr);
  try {
    await options.trigger();
    await page.waitForTimeout(options.windowMs ?? 300);
    if (errors.length > 0) {
      throw new RaceAssertionError(`Unhandled pageerror(s): ${errors.join("; ")}`);
    }
  } finally {
    page.off("pageerror", onErr);
  }
}

export async function assertNoOutOfOrderSequence(
  page: PlaywrightPageLike,
  options: {
    url: string | RegExp;
    trigger: () => Promise<void>;
    selector: string;
    expectedFinalText: string;
    delayMs?: number;
  }
): Promise<void> {
  return assertNoStaleRace(page, {
    url: options.url,
    trigger: options.trigger,
    selector: options.selector,
    expectedText: options.expectedFinalText,
    delayMs: options.delayMs ?? 600,
  });
}

export async function withChaos(page: PlaywrightPageLike, options: RaceChaosOptions = {}) {
  const stats = await page.evaluate((opts) => {
    const r = (globalThis as unknown as { ReqRace?: { enable: (o: unknown) => { getStats: () => unknown } } }).ReqRace;
    return r ? r.enable(opts).getStats() : null;
  }, options);
  return {
    stats,
    dispose: async () => {
      await page.evaluate(() => {
        // noop if not injected
      });
    },
  };
}
