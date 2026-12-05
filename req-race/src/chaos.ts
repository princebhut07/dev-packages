import { createSeededRandom } from "./prng.js";
import {
  AlreadyEnabledError,
  ChaosCallbackError,
  TimeoutError,
  UnknownModeError,
  type ChaosMode,
  type ChaosRule,
  type Clock,
  type RaceChaosController,
  type RaceChaosOptions,
  type RaceLogEntry,
  type RaceStats,
} from "./types.js";

export const VERSION = "1.1.0";

export const MODES: ChaosMode[] = [
  "reverse-order",
  "jitter",
  "throttle-mutations",
  "timeout",
  "slow",
  "flaky",
  "error-status",
  "rate-limit",
  "offline",
  "hang",
  "abort-mid-body",
  "shuffle",
  "custom",
];

export const DEFAULT_OPTIONS = {
  mode: "reverse-order" as ChaosMode,
  delayMs: 1000,
  timeoutMs: 1500,
  minDelayMs: 100,
  maxDelayMs: 900,
  doubleSubmitWindowMs: 500,
  errorRate: 0.3,
  status: 503,
  statusText: "Service Unavailable",
  body: "",
  headers: {} as Record<string, string>,
  rateLimitAfter: 3,
  rateLimitWindowMs: 1000,
  retryAfterSeconds: 1,
  partialBytes: 16,
  shuffleWindowMs: 300,
  maxLogs: 1000,
};

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const ACTIVE_TARGETS = new WeakSet<object>();

const DEFAULT_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

function sleepWithClock(ms: number, clock: Clock, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = clock.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clock.clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function hangUntilAbort(signal?: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    signal?.addEventListener(
      "abort",
      () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
      { once: true }
    );
  });
}

export function defaultNormalizeKey(url: string, method: string): string {
  try {
    const parsed = new URL(url, "http://localhost");
    return `${method}:${parsed.pathname}`;
  } catch {
    return `${method}:${String(url).split("#")[0]?.split("?")[0] ?? ""}`;
  }
}

function extractUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input.url === "string") return input.url;
  return String(input);
}

function matchesUrl(
  url: string,
  pattern?: RegExp | string | ((u: string) => boolean) | null
): boolean {
  if (!pattern) return true;
  if (typeof pattern === "function") return pattern(url);
  if (pattern instanceof RegExp) return pattern.test(url);
  return url.includes(String(pattern));
}

function validateModes(modeInput: ChaosMode | ChaosMode[]): ChaosMode[] {
  const list = Array.isArray(modeInput) ? modeInput : [modeInput];
  for (const m of list) {
    if (!MODES.includes(m)) {
      throw new UnknownModeError(String(m));
    }
  }
  return list;
}

function makePartialBodyResponse(original: Response, partialBytes: number): Response {
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const text = await original.text();
        const encoded = new TextEncoder().encode(text);
        controller.enqueue(encoded.slice(0, Math.max(0, partialBytes)));
        controller.error(new TypeError("network error mid-body"));
      } catch (err) {
        controller.error(err);
      }
    },
  });
  return new Response(stream, {
    status: original.status,
    statusText: original.statusText,
    headers: original.headers,
  });
}

export function enableFetchRaceChaos(options: RaceChaosOptions = {}): RaceChaosController {
  const target = (options.target ??
    (typeof globalThis !== "undefined" ? globalThis : null)) as
    | ({ fetch: typeof fetch; navigator?: Navigator; XMLHttpRequest?: typeof XMLHttpRequest } & object)
    | null;

  if (!target || typeof target.fetch !== "function") {
    throw new Error("enableFetchRaceChaos requires a target with a fetch() function.");
  }

  if (ACTIVE_TARGETS.has(target)) {
    throw new AlreadyEnabledError();
  }

  let activeModes = validateModes(options.mode ?? DEFAULT_OPTIONS.mode);
  let offlineForced = false;
  let enabled = true;

  const seed = options.seed ?? Math.floor(Math.random() * 1e9);
  const rand = createSeededRandom(seed);
  const clock = options.clock ?? DEFAULT_CLOCK;

  const delayMs = options.delayMs ?? DEFAULT_OPTIONS.delayMs;
  const timeoutMs = options.timeoutMs ?? DEFAULT_OPTIONS.timeoutMs;
  const minDelayMs = options.minDelayMs ?? DEFAULT_OPTIONS.minDelayMs;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_OPTIONS.maxDelayMs;
  const doubleSubmitWindowMs =
    options.doubleSubmitWindowMs ?? DEFAULT_OPTIONS.doubleSubmitWindowMs;
  const errorRate = options.errorRate ?? DEFAULT_OPTIONS.errorRate;
  const maxLogs = options.maxLogs ?? DEFAULT_OPTIONS.maxLogs;
  const normalizeKey = options.normalizeKey ?? defaultNormalizeKey;

  const rawOriginalFetch = target.fetch;
  const originalFetch = rawOriginalFetch.bind(target);
  const inFlightByKey = new Map<string, Array<{ id: number; signal?: AbortSignal | undefined; staleRisk: boolean }>>();
  const recentMutations = new Map<string, number>();
  const rateLimitWindows = new Map<string, number[]>();
  const logs: RaceLogEntry[] = [];

  const stats: RaceStats = {
    totalRequests: 0,
    reorderedResponses: 0,
    abortedCount: 0,
    unabortedStaleCount: 0,
    duplicateMutations: 0,
    timeouts: 0,
    failedRequests: 0,
    injectedErrors: 0,
    rateLimited: 0,
    hungRequests: 0,
    partialBodies: 0,
    retriedCount: 0,
    deduplicatedCount: 0,
    maxConcurrentPerKey: {},
    byKey: {},
    seed,
  };

  let seq = 0;
  ACTIVE_TARGETS.add(target);

  const pushLog = (entry: RaceLogEntry) => {
    logs.push(entry);
    if (logs.length > maxLogs) {
      logs.shift();
    }
  };

  // Optional sendBeacon patch
  const nav = target.navigator as (Navigator & { sendBeacon?: (url: string, data?: BodyInit | null) => boolean }) | undefined;
  const rawSendBeacon = nav?.sendBeacon;
  if (options.patchBeacon && nav && typeof rawSendBeacon === "function") {
    nav.sendBeacon = function patchedSendBeacon(url: string, data?: BodyInit | null): boolean {
      const key = normalizeKey(url, "BEACON");
      const now = clock.now();
      stats.totalRequests++;
      const prev = recentMutations.get(key);
      if (prev && now - prev <= doubleSubmitWindowMs) {
        stats.duplicateMutations++;
      }
      recentMutations.set(key, now);
      return rawSendBeacon.call(nav, url, data);
    };
  }

  target.fetch = async function reqRaceFetch(
    input: RequestInfo | URL,
    init: RequestInit = {}
  ): Promise<Response> {
    const url = extractUrl(input);
    const method = (
      init?.method ||
      (typeof input === "object" && "method" in input ? input.method : undefined) ||
      "GET"
    ).toUpperCase();

    if (!matchesUrl(url, options.urlPattern)) {
      return originalFetch(input, init);
    }
    if (options.methods && !options.methods.map((m) => m.toUpperCase()).includes(method)) {
      return originalFetch(input, init);
    }

    const matchedRule: ChaosRule | undefined = options.rules?.find(
      (r) =>
        matchesUrl(url, r.urlPattern) &&
        (!r.methods || r.methods.map((m) => m.toUpperCase()).includes(method))
    );
    const modesToRun = matchedRule ? validateModes(matchedRule.mode) : activeModes;
    const effDelay = matchedRule?.delayMs ?? delayMs;
    const effTimeout = matchedRule?.timeoutMs ?? timeoutMs;
    const effMinDelay = matchedRule?.minDelayMs ?? minDelayMs;
    const effMaxDelay = matchedRule?.maxDelayMs ?? maxDelayMs;
    const effErrorRate = matchedRule?.errorRate ?? errorRate;

    const id = ++seq;
    const key = normalizeKey(url, method);
    const startedAt = clock.now();
    const signal = init?.signal || (typeof input === "object" && "signal" in input ? input.signal : undefined);

    stats.totalRequests++;
    const keyStat = (stats.byKey[key] ??= { requests: 0, reordered: 0, unabortedStale: 0 });
    keyStat.requests++;

    if (MUTATION_METHODS.has(method)) {
      const prevTs = recentMutations.get(key);
      if (prevTs !== undefined && startedAt - prevTs <= doubleSubmitWindowMs) {
        stats.duplicateMutations++;
        options.onRaceDetected?.({
          type: "duplicate-mutation",
          method,
          key,
          url,
          requestId: id,
          detail: `Duplicate ${method} within ${startedAt - prevTs}ms`,
        });
      }
      recentMutations.set(key, startedAt);
    }

    const entry: RaceLogEntry = {
      id,
      key,
      method,
      url,
      startedAt,
      endedAt: null,
      delayApplied: 0,
      action: "pass",
      status: null,
      aborted: false,
      reordered: false,
      staleRisk: false,
      mode: modesToRun.join("+"),
    };
    pushLog(entry);
    options.onRequest?.(entry);

    const activeList = inFlightByKey.get(key) ?? [];
    for (const prev of activeList) {
      if (!prev.signal?.aborted && !MUTATION_METHODS.has(method)) {
        prev.staleRisk = true;
        stats.unabortedStaleCount++;
        keyStat.unabortedStale++;
        options.onRaceDetected?.({
          type: "unaborted-stale",
          method,
          key,
          url,
          requestId: prev.id,
          supersededBy: id,
          detail: `Request #${prev.id} not aborted when #${id} started`,
        });
      }
    }

    const tracker = { id, signal, staleRisk: false };
    activeList.push(tracker);
    inFlightByKey.set(key, activeList);
    stats.maxConcurrentPerKey[key] = Math.max(
      stats.maxConcurrentPerKey[key] ?? 0,
      activeList.length
    );

    try {
      if (offlineForced || modesToRun.includes("offline")) {
        stats.injectedErrors++;
        stats.failedRequests++;
        entry.action = "offline-error";
        throw new TypeError("Failed to fetch (offline)");
      }

      if (modesToRun.includes("hang")) {
        stats.hungRequests++;
        entry.action = "hang";
        options.onRaceDetected?.({
          type: "hang",
          key,
          method,
          url,
          requestId: id,
          detail: "Request hung indefinitely",
        });
        await hangUntilAbort(signal);
      }

      if (modesToRun.includes("custom") && options.chaos) {
        let decision;
        try {
          decision = await options.chaos(
            {
              method,
              url,
              key,
              headers: {},
              attempt: 1,
              index: id,
              indexForKey: keyStat.requests,
              ...(signal ? { signal } : {}),
            },
            { random: rand, now: clock.now }
          );
        } catch (cbErr) {
          throw new ChaosCallbackError("Chaos callback threw an error.", { cause: cbErr });
        }

        if (decision && "hang" in decision && decision.hang) {
          stats.hungRequests++;
          entry.action = "custom-hang";
          await hangUntilAbort(signal);
        } else if (decision && "fail" in decision) {
          stats.injectedErrors++;
          stats.failedRequests++;
          if (decision.fail === "timeout") {
            stats.timeouts++;
            throw new TimeoutError();
          }
          if (decision.fail === "abort") {
            throw new DOMException("Aborted by chaos", "AbortError");
          }
          throw new TypeError("Failed to fetch (custom chaos)");
        } else if (decision && "respond" in decision) {
          stats.injectedErrors++;
          entry.status = decision.respond.status;
          entry.action = "custom-respond";
          return new Response(decision.respond.body ?? "", {
            status: decision.respond.status,
            ...(decision.respond.headers ? { headers: decision.respond.headers } : {}),
          });
        } else if (decision && "delayMs" in decision) {
          entry.delayApplied += decision.delayMs;
          await sleepWithClock(decision.delayMs, clock, signal);
        }
      }

      for (const m of modesToRun) {
        if (m === "timeout") {
          await sleepWithClock(effTimeout, clock, signal);
          stats.timeouts++;
          stats.failedRequests++;
          entry.action = "timeout";
          options.onRaceDetected?.({
            type: "timeout",
            key,
            method,
            url,
            requestId: id,
            detail: `Timed out after ${effTimeout}ms`,
          });
          throw new TimeoutError(`Request timed out after ${effTimeout}ms`);
        }

        if (m === "rate-limit") {
          const limit = options.rateLimitAfter ?? DEFAULT_OPTIONS.rateLimitAfter;
          const winMs = options.rateLimitWindowMs ?? DEFAULT_OPTIONS.rateLimitWindowMs;
          const now = clock.now();
          const recent = (rateLimitWindows.get(key) ?? []).filter((t) => now - t <= winMs);
          recent.push(now);
          rateLimitWindows.set(key, recent);
          if (recent.length > limit) {
            stats.rateLimited++;
            stats.injectedErrors++;
            entry.status = 429;
            entry.action = "rate-limited";
            options.onRaceDetected?.({
              type: "rate-limited",
              key,
              method,
              url,
              requestId: id,
              detail: "429 Too Many Requests",
            });
            return new Response("Too Many Requests", {
              status: 429,
              headers: {
                "Retry-After": String(options.retryAfterSeconds ?? DEFAULT_OPTIONS.retryAfterSeconds),
              },
            });
          }
        }

        if (m === "flaky" && rand() < effErrorRate) {
          stats.injectedErrors++;
          stats.failedRequests++;
          entry.action = "flaky-error";
          throw new TypeError("Failed to fetch (flaky)");
        }

        if (m === "error-status" && rand() < effErrorRate) {
          const status = matchedRule?.status ?? options.status ?? DEFAULT_OPTIONS.status;
          stats.injectedErrors++;
          entry.status = status;
          entry.action = "error-status";
          return new Response(matchedRule?.body ?? options.body ?? "", {
            status,
            statusText: matchedRule?.statusText ?? options.statusText ?? DEFAULT_OPTIONS.statusText,
            headers: matchedRule?.headers ?? options.headers ?? {},
          });
        }

        if (m === "slow") {
          entry.delayApplied += effDelay;
          await sleepWithClock(effDelay, clock, signal);
        }

        if (m === "jitter") {
          const span = Math.max(0, effMaxDelay - effMinDelay);
          const d = Math.floor(effMinDelay + rand() * span);
          entry.delayApplied += d;
          await sleepWithClock(d, clock, signal);
        }

        if (m === "shuffle") {
          const d = Math.floor(rand() * (options.shuffleWindowMs ?? DEFAULT_OPTIONS.shuffleWindowMs));
          entry.delayApplied += d;
          await sleepWithClock(d, clock, signal);
        }

        if (m === "throttle-mutations" && MUTATION_METHODS.has(method)) {
          entry.delayApplied += effDelay;
          await sleepWithClock(effDelay, clock, signal);
        }
      }

      let response = await originalFetch(input, init);

      if (modesToRun.includes("reverse-order")) {
        const listNow = inFlightByKey.get(key) ?? [];
        const hasNewer = listNow.some((item) => item.id > id);
        if (hasNewer && !signal?.aborted) {
          entry.delayApplied += effDelay;
          entry.reordered = true;
          entry.action = "reordered";
          stats.reorderedResponses++;
          keyStat.reordered++;
          await sleepWithClock(effDelay, clock, signal);
        }
      }

      if (modesToRun.includes("abort-mid-body")) {
        stats.partialBodies++;
        entry.action = "abort-mid-body";
        response = makePartialBodyResponse(
          response,
          options.partialBytes ?? DEFAULT_OPTIONS.partialBytes
        );
      }

      entry.status = response.status ?? 200;
      entry.endedAt = clock.now();
      entry.staleRisk = tracker.staleRisk;
      options.onResponse?.(entry);
      return response;
    } catch (err) {
      if ((err as Error)?.name === "AbortError" || signal?.aborted) {
        entry.aborted = true;
        stats.abortedCount++;
      } else if (entry.action === "pass") {
        stats.failedRequests++;
        entry.error = (err as Error)?.message ?? String(err);
      }
      entry.endedAt = clock.now();
      entry.staleRisk = tracker.staleRisk;
      throw err;
    } finally {
      const remaining = (inFlightByKey.get(key) ?? []).filter((item) => item.id !== id);
      if (remaining.length > 0) {
        inFlightByKey.set(key, remaining);
      } else {
        inFlightByKey.delete(key);
      }
    }
  };

  return {
    disable() {
      if (!enabled) return;
      enabled = false;
      target.fetch = rawOriginalFetch;
      if (options.patchBeacon && nav && rawSendBeacon) {
        nav.sendBeacon = rawSendBeacon;
      }
      ACTIVE_TARGETS.delete(target);
    },
    getStats() {
      return {
        ...stats,
        maxConcurrentPerKey: { ...stats.maxConcurrentPerKey },
        byKey: { ...stats.byKey },
      };
    },
    getLogs() {
      return logs.map((l) => ({ ...l }));
    },
    resetStats() {
      stats.totalRequests = 0;
      stats.reorderedResponses = 0;
      stats.abortedCount = 0;
      stats.unabortedStaleCount = 0;
      stats.duplicateMutations = 0;
      stats.timeouts = 0;
      stats.failedRequests = 0;
      stats.injectedErrors = 0;
      stats.rateLimited = 0;
      stats.hungRequests = 0;
      stats.partialBodies = 0;
      stats.retriedCount = 0;
      stats.deduplicatedCount = 0;
      stats.maxConcurrentPerKey = {};
      stats.byKey = {};
      logs.length = 0;
      recentMutations.clear();
      rateLimitWindows.clear();
    },
    setOffline(offline: boolean) {
      offlineForced = offline;
    },
    setMode(mode: ChaosMode | ChaosMode[]) {
      activeModes = validateModes(mode);
    },
    getSeed() {
      return seed;
    },
    isEnabled() {
      return enabled;
    },
  };
}

export function enableXhrRaceChaos(options: RaceChaosOptions = {}): RaceChaosController {
  return enableFetchRaceChaos({ ...options, patchXhr: true });
}
