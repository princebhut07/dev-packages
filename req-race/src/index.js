/**
 * req-race — Automated Stale-Fetch Race Condition & Double-Submit Tester.
 * Zero-dependency browser & Node-compatible core.
 */

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function defaultNormalizeKey(url, method) {
  try {
    const parsed = new URL(url, "http://localhost");
    return `${method}:${parsed.pathname}`;
  } catch {
    return `${method}:${String(url).split("?")[0]}`;
  }
}

function extractUrl(input) {
  if (typeof input === "string") return input;
  if (input && typeof input.url === "string") return input.url;
  return String(input);
}

/**
 * Enable fetch race-condition chaos and telemetry on a target (defaults to globalThis.fetch).
 * @param {object} [options]
 * @returns {{ disable: () => void, getStats: () => object, getLogs: () => Array, resetStats: () => void }}
 */
export function enableFetchRaceChaos(options = {}) {
  const {
    target = typeof globalThis !== "undefined" ? globalThis : null,
    mode = "reverse-order",
    delayMs = 1000,
    timeoutMs = 1500,
    minDelayMs = 100,
    maxDelayMs = 900,
    doubleSubmitWindowMs = 500,
    urlPattern = null,
    normalizeKey = defaultNormalizeKey,
    onRaceDetected = null,
  } = options;

  if (!target || typeof target.fetch !== "function") {
    throw new Error("enableFetchRaceChaos requires a target with a fetch() function.");
  }

  const rawOriginalFetch = target.fetch;
  const originalFetch = rawOriginalFetch.bind(target);
  const inFlightByKey = new Map();
  const recentMutations = new Map();
  const logs = [];

  const stats = {
    totalRequests: 0,
    reorderedResponses: 0,
    abortedCount: 0,
    unabortedStaleCount: 0,
    duplicateMutations: 0,
    timeouts: 0,
  };

  let seq = 0;

  const matchesPattern = (url) => {
    if (!urlPattern) return true;
    if (urlPattern instanceof RegExp) return urlPattern.test(url);
    return url.includes(String(urlPattern));
  };

  target.fetch = async function reqRaceFetch(input, init = {}) {
    const url = extractUrl(input);
    const method = (init?.method || input?.method || "GET").toUpperCase();

    if (!matchesPattern(url)) {
      return originalFetch(input, init);
    }

    const id = ++seq;
    const key = normalizeKey(url, method);
    const startedAt = Date.now();
    const signal = init?.signal || input?.signal;
    stats.totalRequests++;

    // Detect duplicate mutations within doubleSubmitWindowMs
    if (MUTATION_METHODS.has(method)) {
      const prevTs = recentMutations.get(key);
      if (prevTs && startedAt - prevTs <= doubleSubmitWindowMs) {
        stats.duplicateMutations++;
        onRaceDetected?.({
          type: "duplicate-mutation",
          method,
          key,
          url,
          deltaMs: startedAt - prevTs,
        });
      }
      recentMutations.set(key, startedAt);
    }

    const entry = {
      id,
      method,
      key,
      url,
      startedAt,
      finishedAt: null,
      aborted: false,
      delayedMs: 0,
      staleRisk: false,
      signal,
    };
    logs.push(entry);

    const activeList = inFlightByKey.get(key) || [];

    // If an earlier request for this key is still in flight, flag unaborted stale risk
    for (const prev of activeList) {
      if (!prev.signal?.aborted && !MUTATION_METHODS.has(method)) {
        prev.staleRisk = true;
        stats.unabortedStaleCount++;
        onRaceDetected?.({
          type: "unaborted-overlap",
          method,
          key,
          earlierId: prev.id,
          newerId: id,
        });
      }
    }

    activeList.push(entry);
    inFlightByKey.set(key, activeList);

    let appliedDelay = 0;
    if (mode === "jitter") {
      appliedDelay = Math.floor(minDelayMs + Math.random() * Math.max(0, maxDelayMs - minDelayMs));
    } else if (mode === "throttle-mutations" && MUTATION_METHODS.has(method)) {
      appliedDelay = delayMs;
    }

    try {
      if (mode === "timeout") {
        await sleep(timeoutMs, signal);
        stats.timeouts++;
        onRaceDetected?.({ type: "timeout", method, key, url, timeoutMs });
        throw new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError");
      }

      const response = await originalFetch(input, init);

      // In reverse-order mode, if a newer request arrived while this one was in flight,
      // hold this earlier response so the newer one resolves first!
      const listNow = inFlightByKey.get(key) || [];
      const hasNewer = listNow.some((item) => item.id > id);
      if (mode === "reverse-order" && hasNewer && !signal?.aborted) {
        appliedDelay = delayMs;
        stats.reorderedResponses++;
      }

      if (appliedDelay > 0) {
        entry.delayedMs = appliedDelay;
        await sleep(appliedDelay, signal);
      }

      entry.finishedAt = Date.now();
      return response;
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) {
        entry.aborted = true;
        stats.abortedCount++;
      }
      entry.finishedAt = Date.now();
      throw err;
    } finally {
      const remaining = (inFlightByKey.get(key) || []).filter((item) => item.id !== id);
      if (remaining.length > 0) {
        inFlightByKey.set(key, remaining);
      } else {
        inFlightByKey.delete(key);
      }
    }
  };

  return {
    disable() {
      target.fetch = rawOriginalFetch;
    },
    getStats() {
      return { ...stats };
    },
    getLogs() {
      return logs.map((l) => ({
        id: l.id,
        method: l.method,
        key: l.key,
        url: l.url,
        startedAt: l.startedAt,
        finishedAt: l.finishedAt,
        aborted: l.aborted,
        delayedMs: l.delayedMs,
        staleRisk: l.staleRisk,
      }));
    },
    resetStats() {
      stats.totalRequests = 0;
      stats.reorderedResponses = 0;
      stats.abortedCount = 0;
      stats.unabortedStaleCount = 0;
      stats.duplicateMutations = 0;
      stats.timeouts = 0;
      logs.length = 0;
      recentMutations.clear();
    },
  };
}

/**
 * Create a race-safe fetch wrapper that automatically aborts previous in-flight
 * GET/HEAD requests for the same normalized key, and optionally deduplicates
 * concurrent identical mutations (POST/PUT/PATCH/DELETE).
 * @param {typeof fetch} [fetchImpl]
 * @param {((url: string, method: string) => string) | { normalizeKey?: (url: string, method: string) => string, dedupeMutations?: boolean }} [optionsOrNormalizeKey]
 */
export function createRaceSafeFetch(
  fetchImpl = (...args) => globalThis.fetch(...args),
  optionsOrNormalizeKey = {}
) {
  const isFn = typeof optionsOrNormalizeKey === "function";
  const normalizeKey = isFn
    ? optionsOrNormalizeKey
    : optionsOrNormalizeKey.normalizeKey || defaultNormalizeKey;
  const dedupeMutations = isFn ? false : Boolean(optionsOrNormalizeKey.dedupeMutations);
  const timeoutMs = isFn ? 0 : Number(optionsOrNormalizeKey.timeoutMs || 0);
  const retries = isFn ? 0 : Number(optionsOrNormalizeKey.retries || 0);

  const controllers = new Map();
  const inFlightMutations = new Map();

  const runWithTimeout = async (input, init, externalSignal) => {
    if (!timeoutMs || timeoutMs <= 0) {
      return fetchImpl(input, init);
    }
    const timeoutController = new AbortController();
    const onExternalAbort = () => timeoutController.abort(externalSignal.reason);
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"));
    }, timeoutMs);

    try {
      return await fetchImpl(input, { ...init, signal: timeoutController.signal });
    } catch (err) {
      if (timedOut) {
        throw new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError");
      }
      throw err;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  };

  return async function raceSafeFetch(input, init = {}) {
    const url = extractUrl(input);
    const method = (
      init?.method ||
      (typeof input === "object" && input?.method) ||
      "GET"
    ).toUpperCase();
    const key = normalizeKey(url, method);

    if (method === "GET" || method === "HEAD") {
      const prev = controllers.get(key);
      if (prev) {
        prev.abort(new DOMException("Superseded by newer request", "AbortError"));
      }
      const controller = new AbortController();
      controllers.set(key, controller);

      if (init?.signal) {
        if (init.signal.aborted) {
          controller.abort(init.signal.reason);
        } else {
          init.signal.addEventListener(
            "abort",
            () => controller.abort(init.signal.reason),
            { once: true }
          );
        }
      }

      try {
        let attempt = 0;
        while (true) {
          try {
            return await runWithTimeout(
              input,
              { ...init, signal: controller.signal },
              controller.signal
            );
          } catch (err) {
            const isUserAbort = err?.name === "AbortError" || controller.signal.aborted;
            if (isUserAbort || attempt >= retries) throw err;
            attempt++;
            await sleep(50 * attempt, controller.signal);
          }
        }
      } finally {
        if (controllers.get(key) === controller) {
          controllers.delete(key);
        }
      }
    }

    if (dedupeMutations && MUTATION_METHODS.has(method)) {
      const existing = inFlightMutations.get(key);
      if (existing) return existing;

      const promise = Promise.resolve(runWithTimeout(input, init, init?.signal)).finally(() => {
        if (inFlightMutations.get(key) === promise) {
          inFlightMutations.delete(key);
        }
      });
      inFlightMutations.set(key, promise);
      return promise;
    }

    return runWithTimeout(input, init, init?.signal);
  };
}

/**
 * Format race-chaos statistics into a readable terminal report.
 * @param {object} stats
 * @returns {string}
 */
export function formatRaceReport(stats) {
  if (!stats) return "No req-race telemetry recorded.";

  const hasIssues = stats.unabortedStaleCount > 0 || stats.duplicateMutations > 0;
  const lines = [
    hasIssues
      ? `✖ req-race detected potential race conditions:`
      : `✔ req-race passed (${stats.totalRequests} requests monitored):`,
    `  ├─ Total requests:        ${stats.totalRequests}`,
    `  ├─ Reordered responses:   ${stats.reorderedResponses}`,
    `  ├─ Properly aborted:      ${stats.abortedCount}`,
    `  ├─ Unaborted stale risks: ${stats.unabortedStaleCount}`,
    `  └─ Duplicate mutations:   ${stats.duplicateMutations}`,
  ];

  return lines.join("\n");
}
