export type ChaosMode = "reverse-order" | "jitter" | "throttle-mutations";

export interface RaceStats {
  totalRequests: number;
  reorderedResponses: number;
  abortedCount: number;
  unabortedStaleCount: number;
  duplicateMutations: number;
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

export function enableFetchRaceChaos(options?: RaceChaosOptions): RaceChaosController;
export function createRaceSafeFetch(
  fetchImpl?: typeof fetch,
  normalizeKey?: (url: string, method: string) => string
): typeof fetch;
export function formatRaceReport(stats: RaceStats): string;
