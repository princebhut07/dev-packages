export type ChaosMode = "reverse-order" | "jitter" | "throttle-mutations" | "timeout";

export interface RaceStats {
  totalRequests: number;
  reorderedResponses: number;
  abortedCount: number;
  unabortedStaleCount: number;
  duplicateMutations: number;
  timeouts: number;
}

export interface RaceLogEntry {
  id: number;
  method: string;
  key: string;
  url: string;
  startedAt: number;
  finishedAt: number | null;
  aborted: boolean;
  delayedMs: number;
  staleRisk: boolean;
}

export interface RaceChaosOptions {
  target?: { fetch: typeof fetch };
  mode?: ChaosMode;
  delayMs?: number;
  timeoutMs?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  doubleSubmitWindowMs?: number;
  urlPattern?: string | RegExp | null;
  normalizeKey?: (url: string, method: string) => string;
  onRaceDetected?: (event: Record<string, unknown>) => void;
}

export interface RaceChaosController {
  disable: () => void;
  getStats: () => RaceStats;
  getLogs: () => RaceLogEntry[];
  resetStats: () => void;
}

export interface RaceSafeFetchOptions {
  normalizeKey?: (url: string, method: string) => string;
  dedupeMutations?: boolean;
  timeoutMs?: number;
  retries?: number;
}

export function enableFetchRaceChaos(options?: RaceChaosOptions): RaceChaosController;
export function createRaceSafeFetch(
  fetchImpl?: typeof fetch,
  optionsOrNormalizeKey?: ((url: string, method: string) => string) | RaceSafeFetchOptions
): typeof fetch;
export function formatRaceReport(stats: RaceStats): string;
