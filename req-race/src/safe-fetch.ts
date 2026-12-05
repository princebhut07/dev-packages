import { defaultNormalizeKey } from "./chaos.js";
import {
  SupersededError,
  TimeoutError,
  isSupersededError,
  type RaceSafeFetchOptions,
} from "./types.js";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function mergeSignals(signals: Array<AbortSignal | undefined>): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const valid = signals.filter((s): s is AbortSignal => Boolean(s));
  const controller = new AbortController();
  const listeners: Array<{ sig: AbortSignal; fn: () => void }> = [];

  for (const sig of valid) {
    if (sig.aborted) {
      controller.abort(sig.reason);
      return { signal: controller.signal, cleanup: () => {} };
    }
    const fn = () => controller.abort(sig.reason);
    sig.addEventListener("abort", fn, { once: true });
    listeners.push({ sig, fn });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      for (const { sig, fn } of listeners) {
        sig.removeEventListener("abort", fn);
      }
    },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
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
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (!Number.isNaN(secs) && secs >= 0) return secs * 1000;
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

export function createRaceSafeFetch(
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  optionsOrNormalizeKey:
    | ((url: string, method: string) => string)
    | RaceSafeFetchOptions = {}
): typeof fetch {
  const isFn = typeof optionsOrNormalizeKey === "function";
  const opts: RaceSafeFetchOptions = isFn ? { normalizeKey: optionsOrNormalizeKey } : optionsOrNormalizeKey;

  const normalizeKey = opts.keyBy ?? opts.normalizeKey ?? defaultNormalizeKey;
  const supersedeMethods = new Set(
    (opts.supersedeMethods ?? ["GET", "HEAD"]).map((m) => m.toUpperCase())
  );
  const dedupeMutations = Boolean(opts.dedupeMutations);
  const dedupeWindowMs = opts.dedupeWindowMs ?? 0;
  const timeoutMs = opts.timeoutMs ?? 0;
  const totalTimeoutMs = opts.totalTimeoutMs ?? 0;
  const retries = opts.retries ?? 0;
  const retryMethods = new Set(
    (opts.retryMethods ?? ["GET", "HEAD", "OPTIONS"]).map((m) => m.toUpperCase())
  );
  const retryDelayMs = opts.retryDelayMs ?? 200;
  const retryBackoff = opts.retryBackoff ?? 2;
  const maxRetryDelayMs = opts.maxRetryDelayMs ?? 10000;
  const retryJitter = opts.retryJitter ?? true;
  const respectRetryAfter = opts.respectRetryAfter ?? true;

  const controllers = new Map<string, AbortController>();
  const inFlightMutations = new Map<string, { promise: Promise<Response>; startedAt: number }>();

  const defaultRetryOn = (resOrErr: Response | Error): boolean => {
    if (resOrErr instanceof Error) {
      if (isSupersededError(resOrErr) || resOrErr.name === "AbortError") return false;
      return true;
    }
    return RETRY_STATUSES.has(resOrErr.status);
  };
  const shouldRetry = opts.retryOn ?? defaultRetryOn;

  const runOnce = async (
    input: RequestInfo | URL,
    init: RequestInit,
    baseSignal?: AbortSignal,
    key?: string
  ): Promise<Response> => {
    if (!timeoutMs || timeoutMs <= 0) {
      return fetchImpl(input, { ...init, ...(baseSignal ? { signal: baseSignal } : {}) });
    }
    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      const err = new TimeoutError(`Request timed out after ${timeoutMs}ms`);
      timeoutController.abort(err);
      if (key) opts.onTimeout?.({ key, timeoutMs });
    }, timeoutMs);

    const merged = mergeSignals([baseSignal, timeoutController.signal]);
    try {
      return await fetchImpl(input, { ...init, signal: merged.signal });
    } catch (err) {
      if (timedOut) {
        throw new TimeoutError(`Request timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      merged.cleanup();
    }
  };

  return async function raceSafeFetch(
    input: RequestInfo | URL,
    init: RequestInit = {}
  ): Promise<Response> {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const method = (
      init?.method ||
      (typeof input === "object" && "method" in input ? input.method : undefined) ||
      "GET"
    ).toUpperCase();
    const key = normalizeKey(url, method);

    const headers = new Headers(
      init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined)
    );
    if (opts.idempotencyKey && MUTATION_METHODS.has(method) && !headers.has("Idempotency-Key")) {
      const ikey =
        typeof opts.idempotencyKey === "function"
          ? opts.idempotencyKey(url, method)
          : `${key}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      headers.set("Idempotency-Key", ikey);
    }
    const nextInit: RequestInit = { ...init, headers };

    if (supersedeMethods.has(method)) {
      const prev = controllers.get(key);
      if (prev) {
        opts.onAbort?.({ key, url, method });
        prev.abort(new SupersededError());
      }
      const controller = new AbortController();
      controllers.set(key, controller);

      const merged = mergeSignals([
        init?.signal ?? (typeof input === "object" && "signal" in input ? input.signal : undefined),
        controller.signal,
      ]);

      const totalDeadline = totalTimeoutMs > 0 ? Date.now() + totalTimeoutMs : Infinity;

      try {
        let attempt = 0;
        while (true) {
          try {
            const res = await runOnce(input, nextInit, merged.signal, key);
            if (
              attempt < retries &&
              retryMethods.has(method) &&
              shouldRetry(res, attempt + 1) &&
              Date.now() < totalDeadline
            ) {
              attempt++;
              const ra = respectRetryAfter ? parseRetryAfterMs(res.headers?.get?.("Retry-After") ?? null) : null;
              const rawDelay = ra ?? Math.min(maxRetryDelayMs, retryDelayMs * retryBackoff ** (attempt - 1));
              const d = retryJitter ? Math.floor(rawDelay * (0.5 + Math.random() * 0.5)) : rawDelay;
              opts.onRetry?.({ key, attempt, delayMs: d });
              await sleep(d, merged.signal);
              continue;
            }
            return res;
          } catch (err) {
            const userAborted =
              isSupersededError(err) ||
              (err as Error)?.name === "AbortError" ||
              merged.signal.aborted;
            if (
              !userAborted &&
              attempt < retries &&
              retryMethods.has(method) &&
              shouldRetry(err as Error, attempt + 1) &&
              Date.now() < totalDeadline
            ) {
              attempt++;
              const rawDelay = Math.min(maxRetryDelayMs, retryDelayMs * retryBackoff ** (attempt - 1));
              const d = retryJitter ? Math.floor(rawDelay * (0.5 + Math.random() * 0.5)) : rawDelay;
              opts.onRetry?.({ key, attempt, delayMs: d });
              await sleep(d, merged.signal);
              continue;
            }
            throw err;
          }
        }
      } finally {
        merged.cleanup();
        if (controllers.get(key) === controller) {
          controllers.delete(key);
        }
      }
    }

    if (dedupeMutations && MUTATION_METHODS.has(method)) {
      const existing = inFlightMutations.get(key);
      if (existing && (dedupeWindowMs === 0 || Date.now() - existing.startedAt <= dedupeWindowMs)) {
        opts.onDedupe?.({ key, url });
        const res = await existing.promise;
        return typeof res?.clone === "function" ? res.clone() : res;
      }

      const promise = Promise.resolve(runOnce(input, nextInit, init?.signal ?? undefined, key)).finally(() => {
        if (inFlightMutations.get(key)?.promise === promise) {
          inFlightMutations.delete(key);
        }
      });
      inFlightMutations.set(key, { promise, startedAt: Date.now() });
      const res = await promise;
      return typeof res?.clone === "function" ? res.clone() : res;
    }

    return runOnce(input, nextInit, init?.signal ?? undefined, key);
  };
}

export function createLatestGuard() {
  let currentId = 0;
  let currentController: AbortController | null = null;

  return {
    next() {
      currentController?.abort(new SupersededError());
      currentId++;
      const id = currentId;
      const controller = new AbortController();
      currentController = controller;
      return {
        id,
        signal: controller.signal,
        isLatest: () => id === currentId,
      };
    },
    async run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<{ stale: boolean; value?: T }> {
      const ticket = this.next();
      const value = await fn(ticket.signal);
      if (!ticket.isLatest()) {
        return { stale: true };
      }
      return { stale: false, value };
    },
    reset() {
      currentController?.abort(new SupersededError());
      currentController = null;
      currentId++;
    },
  };
}

export function createLatestOnly<T extends (...args: never[]) => Promise<unknown>>(
  fn: T,
  options: { onSuperseded?: "reject" | "resolve-undefined" } = {}
): T & { cancel: () => void } {
  const mode = options.onSuperseded ?? "reject";
  let seq = 0;

  const wrapped = async function (this: unknown, ...args: Parameters<T>) {
    const id = ++seq;
    const res = await fn.apply(this, args);
    if (id !== seq) {
      if (mode === "resolve-undefined") return undefined;
      throw new SupersededError();
    }
    return res;
  } as T & { cancel: () => void };

  wrapped.cancel = () => {
    seq++;
  };
  return wrapped;
}

export function createMutationLock<T extends (...args: never[]) => Promise<unknown>>(
  fn: T,
  options: { mode?: "ignore" | "share" | "queue" } = {}
): T & { isPending: () => boolean } {
  const mode = options.mode ?? "ignore";
  let pending: Promise<unknown> | null = null;

  const wrapped = async function (this: unknown, ...args: Parameters<T>) {
    if (pending) {
      if (mode === "ignore") return undefined;
      if (mode === "share") return pending;
      await pending.catch(() => {});
    }
    const p = Promise.resolve(fn.apply(this, args)).finally(() => {
      if (pending === p) pending = null;
    });
    pending = p;
    return p;
  } as T & { isPending: () => boolean };

  wrapped.isPending = () => Boolean(pending);
  return wrapped;
}
