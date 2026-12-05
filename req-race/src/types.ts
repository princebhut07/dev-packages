export type ChaosMode =
  | "reverse-order"
  | "jitter"
  | "throttle-mutations"
  | "timeout"
  | "slow"
  | "flaky"
  | "error-status"
  | "rate-limit"
  | "offline"
  | "hang"
  | "abort-mid-body"
  | "shuffle"
  | "custom";

export class SupersededError extends Error {
  readonly code = "ERR_SUPERSEDED";
  readonly reason = "superseded";
  constructor(message = "Superseded by newer request") {
    super(message);
    this.name = "AbortError";
  }
}

export class TimeoutError extends Error {
  readonly code = "ETIMEDOUT";
  constructor(message = "Request timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

export class RaceAssertionError extends Error {
  readonly code = "ERR_RACE_ASSERTION";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RaceAssertionError";
  }
}

export class AlreadyEnabledError extends Error {
  readonly code = "ALREADY_ENABLED";
  constructor(message = "req-race chaos is already enabled on this target. Call disable() first.") {
    super(message);
    this.name = "AlreadyEnabledError";
  }
}

export class ChaosCallbackError extends Error {
  readonly code = "ERR_CHAOS_CALLBACK";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ChaosCallbackError";
  }
}

export class UnknownModeError extends Error {
  readonly code = "ERR_UNKNOWN_MODE";
  constructor(mode: string) {
    super(`Unknown req-race mode: "${mode}".`);
    this.name = "UnknownModeError";
  }
}

export function isSupersededError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      ((err as { code?: string }).code === "ERR_SUPERSEDED" ||
        (err as { reason?: string }).reason === "superseded")
  );
}

export function isTimeoutError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      ((err as { name?: string }).name === "TimeoutError" ||
        (err as { code?: string }).code === "ETIMEDOUT")
  );
}

export interface Clock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

export interface KeyStats {
  requests: number;
  reordered: number;
  unabortedStale: number;
}

export interface RaceStats {
  totalRequests: number;
  reorderedResponses: number;
  abortedCount: number;
  unabortedStaleCount: number;
  duplicateMutations: number;
  timeouts: number;
  failedRequests: number;
  injectedErrors: number;
  rateLimited: number;
  hungRequests: number;
  partialBodies: number;
  retriedCount: number;
  deduplicatedCount: number;
  maxConcurrentPerKey: Record<string, number>;
  byKey: Record<string, KeyStats>;
  seed: number | string;
}

export interface RaceLogEntry {
  id: number;
  key: string;
  method: string;
  url: string;
  startedAt: number;
  endedAt: number | null;
  delayApplied: number;
  action: string;
  status: number | null;
  aborted: boolean;
  reordered: boolean;
  staleRisk: boolean;
  error?: string;
  mode: string;
}

export interface RaceEvent {
  type:
    | "stale-response"
    | "unaborted-stale"
    | "duplicate-mutation"
    | "timeout"
    | "hang"
    | "rate-limited";
  key: string;
  method: string;
  url: string;
  requestId: number;
  supersededBy?: number;
  detail: string;
}

export type CustomChaosDecision =
  | undefined
  | { delayMs: number }
  | { fail: "network" | "timeout" | "abort" }
  | { respond: { status: number; headers?: Record<string, string>; body?: string } }
  | { hang: true };

export interface ChaosRequestInfo {
  method: string;
  url: string;
  key: string;
  headers: Record<string, string>;
  attempt: number;
  index: number;
  indexForKey: number;
  signal?: AbortSignal;
}

export interface ChaosRule {
  urlPattern?: RegExp | string | ((url: string) => boolean);
  methods?: string[];
  mode: ChaosMode | ChaosMode[];
  delayMs?: number;
  timeoutMs?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  errorRate?: number;
  status?: number;
  statusText?: string;
  body?: string;
  headers?: Record<string, string>;
}

export interface RaceChaosOptions {
  target?: { fetch: typeof fetch };
  mode?: ChaosMode | ChaosMode[];
  rules?: ChaosRule[];
  delayMs?: number;
  timeoutMs?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  doubleSubmitWindowMs?: number;
  errorRate?: number;
  status?: number;
  statusText?: string;
  body?: string;
  headers?: Record<string, string>;
  rateLimitAfter?: number;
  rateLimitWindowMs?: number;
  retryAfterSeconds?: number;
  partialBytes?: number;
  shuffleWindowMs?: number;
  seed?: number | string;
  urlPattern?: RegExp | string | ((url: string) => boolean) | null;
  methods?: string[];
  normalizeKey?: (url: string, method: string) => string;
  patchXhr?: boolean;
  patchBeacon?: boolean;
  maxLogs?: number;
  clock?: Clock;
  chaos?: (
    req: ChaosRequestInfo,
    ctx: { random: () => number; now: () => number }
  ) => CustomChaosDecision | Promise<CustomChaosDecision>;
  onRaceDetected?: (event: RaceEvent) => void;
  onRequest?: (entry: RaceLogEntry) => void;
  onResponse?: (entry: RaceLogEntry) => void;
}

export interface RaceChaosController {
  disable: () => void;
  getStats: () => RaceStats;
  getLogs: () => RaceLogEntry[];
  resetStats: () => void;
  setOffline: (offline: boolean) => void;
  setMode: (mode: ChaosMode | ChaosMode[]) => void;
  getSeed: () => number | string;
  isEnabled: () => boolean;
}

export interface RaceSafeFetchOptions {
  normalizeKey?: (url: string, method: string) => string;
  keyBy?: (url: string, method: string) => string;
  supersedeMethods?: string[];
  dedupeMutations?: boolean;
  dedupeWindowMs?: number;
  idempotencyKey?: boolean | ((url: string, method: string) => string);
  timeoutMs?: number;
  totalTimeoutMs?: number;
  retries?: number;
  retryMethods?: string[];
  retryOn?: (resOrErr: Response | Error, attempt: number) => boolean;
  retryDelayMs?: number;
  retryBackoff?: number;
  maxRetryDelayMs?: number;
  retryJitter?: boolean | number;
  respectRetryAfter?: boolean;
  onAbort?: (info: { key: string; url: string; method: string }) => void;
  onRetry?: (info: { key: string; attempt: number; delayMs: number }) => void;
  onDedupe?: (info: { key: string; url: string }) => void;
  onTimeout?: (info: { key: string; timeoutMs: number }) => void;
}

export interface ReqRaceConfig {
  urls?: string[];
  mode?: ChaosMode | ChaosMode[];
  delay?: number;
  timeout?: number;
  wait?: number;
  seed?: number | string;
  failOn?: string[];
  format?: "text" | "json" | "sarif" | "junit" | "markdown" | "github";
}
