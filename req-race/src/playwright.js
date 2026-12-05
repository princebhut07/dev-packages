/**
 * Playwright helpers for req-race:
 * - assertNoStaleRace: reverses response order of Request #1 behind Request #2
 * - assertNoDoubleSubmit: rapid double-click mutation guard assertion
 */

/**
 * Assert that rapid overlapping requests do not allow a delayed earlier response
 * to overwrite the newer UI state.
 * @param {import('playwright').Page} page
 * @param {object} options
 */
export async function assertNoStaleRace(page, options) {
  const { url, trigger, selector, expectedText, delayMs = 800 } = options;

  let count = 0;
  const handler = async (route) => {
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
    const actual = await page.locator(selector).textContent();
    if (!actual || !actual.includes(expectedText)) {
      throw new Error(
        `Stale fetch race detected! Expected "${selector}" to include "${expectedText}", but got "${actual}".`
      );
    }
  } finally {
    await page.unroute(url, handler);
  }
}

function globToRegex(pattern) {
  if (pattern instanceof RegExp) return pattern;
  const escaped = String(pattern)
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(escaped);
}

/**
 * Rapidly double-click a button and assert that at most `maxRequests` mutation
 * requests are fired.
 * @param {import('playwright').Page} page
 * @param {object} options
 */
export async function assertNoDoubleSubmit(page, options) {
  const { button, url, maxRequests = 1, windowMs = 600 } = options;
  const urlRegex = globToRegex(url);

  let mutationCount = 0;
  const onRequest = (req) => {
    const method = req.method().toUpperCase();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      if (urlRegex.test(req.url())) mutationCount++;
    }
  };

  page.on("request", onRequest);
  try {
    const locator = page.locator(button).first();
    await locator.click();
    await locator.click({ force: true }).catch(() => {});
    await page.waitForTimeout(windowMs);

    if (mutationCount > maxRequests) {
      throw new Error(
        `Double-submit bug detected! Clicking "${button}" twice fired ${mutationCount} mutation requests (max allowed: ${maxRequests}).`
      );
    }
    return { mutationCount };
  } finally {
    page.off("request", onRequest);
  }
}

/**
 * Abort or stall matching requests and assert the UI does not remain stuck
 * in a loading state after `timeoutMs`.
 * @param {import('playwright').Page} page
 * @param {object} options
 */
export async function assertNoLoadingHang(page, options) {
  const { url, trigger, loadingSelector, timeoutMs = 1500 } = options;
  const handler = async (route) => {
    await route.abort("timedout");
  };

  await page.route(url, handler);
  try {
    await trigger();
    await page.waitForTimeout(timeoutMs);
    const stillVisible = await page.locator(loadingSelector).first().isVisible().catch(() => false);
    if (stillVisible) {
      throw new Error(
        `Infinite loading hang detected! "${loadingSelector}" is still visible ${timeoutMs}ms after request failure.`
      );
    }
  } finally {
    await page.unroute(url, handler);
  }
}
