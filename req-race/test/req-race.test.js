import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AlreadyEnabledError,
  ChaosCallbackError,
  DEFAULT_OPTIONS,
  MODES,
  RaceAssertionError,
  SupersededError,
  TimeoutError,
  UnknownModeError,
  VERSION,
  createLatestGuard,
  createLatestOnly,
  createMutationLock,
  createRaceSafeFetch,
  createSeededRandom,
  defineConfig,
  enableFetchRaceChaos,
  enableXhrRaceChaos,
  formatRaceReport,
  isSupersededError,
  isTimeoutError,
  loadConfig,
  toJUnit,
  toJson,
  toMarkdown,
  toSarif,
} from "../dist/esm/index.js";

const require = createRequire(import.meta.url);

function createMockTarget(networkLatencyMs = 10) {
  return {
    fetch: (url, init = {}) =>
      new Promise((resolve, reject) => {
        if (init.signal?.aborted) {
          reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }
        const timer = setTimeout(() => {
          const body = JSON.stringify({ url: String(url), method: init.method || "GET" });
          resolve(
            new Response(body, {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          );
        }, networkLatencyMs);
        init.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      }),
  };
}

// RR-REV
test("RR-REV-01 reverse-order resolves Request #2 before Request #1 and flags unabortedStaleCount", async () => {
  const target = createMockTarget(5);
  const chaos = enableFetchRaceChaos({ target, mode: "reverse-order", delayMs: 40 });
  const order = [];
  const p1 = target.fetch("/api/search?q=react").then(async (r) => order.push((await r.json()).url));
  await new Promise((r) => setTimeout(r, 2));
  const p2 = target.fetch("/api/search?q=rust").then(async (r) => order.push((await r.json()).url));
  await Promise.all([p1, p2]);
  chaos.disable();

  assert.deepEqual(order, ["/api/search?q=rust", "/api/search?q=react"]);
  assert.equal(chaos.getStats().reorderedResponses, 1);
  assert.equal(chaos.getStats().unabortedStaleCount, 1);
});

test("RR-REV-02 aborted Request #1 increments abortedCount and avoids stale flag", async () => {
  const target = createMockTarget(10);
  const chaos = enableFetchRaceChaos({ target, mode: "reverse-order", delayMs: 40 });
  const c1 = new AbortController();
  const p1 = target.fetch("/api/search?q=a", { signal: c1.signal }).catch((e) => e.name);
  c1.abort();
  const p2 = target.fetch("/api/search?q=b");
  const [r1, r2] = await Promise.all([p1, p2]);
  chaos.disable();

  assert.equal(r1, "AbortError");
  assert.equal(r2.status, 200);
  assert.equal(chaos.getStats().abortedCount, 1);
  assert.equal(chaos.getStats().unabortedStaleCount, 0);
});

// RR-JIT, RR-THR, RR-TMO
test("RR-JIT-01 jitter mode uses seeded determinism", async () => {
  const t1 = createMockTarget(1);
  const c1 = enableFetchRaceChaos({ target: t1, mode: "jitter", minDelayMs: 5, maxDelayMs: 25, seed: "s1" });
  await t1.fetch("/api/a");
  const d1 = c1.getLogs()[0].delayApplied;
  c1.disable();

  const t2 = createMockTarget(1);
  const c2 = enableFetchRaceChaos({ target: t2, mode: "jitter", minDelayMs: 5, maxDelayMs: 25, seed: "s1" });
  await t2.fetch("/api/a");
  const d2 = c2.getLogs()[0].delayApplied;
  c2.disable();

  assert.equal(d1, d2);
});

test("RR-THR-01 throttle-mutations detects duplicate POSTs within window", async () => {
  const target = createMockTarget(2);
  const chaos = enableFetchRaceChaos({
    target,
    mode: "throttle-mutations",
    delayMs: 10,
    doubleSubmitWindowMs: 200,
  });
  await Promise.all([
    target.fetch("/api/orders", { method: "POST" }),
    target.fetch("/api/orders", { method: "POST" }),
  ]);
  chaos.disable();
  assert.equal(chaos.getStats().duplicateMutations, 1);
});

test("RR-TMO-01 timeout mode rejects with TimeoutError", async () => {
  const target = createMockTarget(5);
  const chaos = enableFetchRaceChaos({ target, mode: "timeout", timeoutMs: 10 });
  await assert.rejects(() => target.fetch("/api/slow"), (e) => isTimeoutError(e));
  assert.equal(chaos.getStats().timeouts, 1);
  chaos.disable();
});

// RR-SLO, RR-FLK, RR-ERR, RR-RLM, RR-OFF, RR-HNG, RR-PRT, RR-SHF, RR-MOD
test("RR-SLO-01 slow mode adds fixed latency", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "slow", delayMs: 20 });
  await target.fetch("/api/x");
  assert.equal(chaos.getLogs()[0].delayApplied, 20);
  chaos.disable();
});

test("RR-FLK-01 flaky mode with errorRate 1 fails all requests", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "flaky", errorRate: 1 });
  await assert.rejects(() => target.fetch("/api/flaky"), TypeError);
  assert.equal(chaos.getStats().injectedErrors, 1);
  chaos.disable();
});

test("RR-ERR-01 error-status returns synthetic 503", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({
    target,
    mode: "error-status",
    errorRate: 1,
    status: 503,
    body: "down",
  });
  const res = await target.fetch("/api/err");
  assert.equal(res.status, 503);
  assert.equal(await res.text(), "down");
  chaos.disable();
});

test("RR-RLM-01 rate-limit returns 429 with Retry-After after threshold", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({
    target,
    mode: "rate-limit",
    rateLimitAfter: 2,
    rateLimitWindowMs: 500,
    retryAfterSeconds: 3,
  });
  const r1 = await target.fetch("/api/rl");
  const r2 = await target.fetch("/api/rl");
  const r3 = await target.fetch("/api/rl");
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);
  assert.equal(r3.headers.get("Retry-After"), "3");
  assert.equal(chaos.getStats().rateLimited, 1);
  chaos.disable();
});

test("RR-OFF-01 offline mode and setOffline runtime toggle", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "slow", delayMs: 0 });
  chaos.setOffline(true);
  await assert.rejects(() => target.fetch("/api/off"), TypeError);
  chaos.setOffline(false);
  const ok = await target.fetch("/api/off");
  assert.equal(ok.status, 200);
  chaos.disable();
});

test("RR-HNG-01 hang mode respects AbortSignal and increments hungRequests", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "hang" });
  const ac = new AbortController();
  const p = target.fetch("/api/hang", { signal: ac.signal });
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(() => p, (e) => e.name === "AbortError");
  assert.equal(chaos.getStats().hungRequests, 1);
  chaos.disable();
});

test("RR-PRT-01 abort-mid-body errors stream after partialBytes", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "abort-mid-body", partialBytes: 4 });
  const res = await target.fetch("/api/part");
  await assert.rejects(() => res.text(), TypeError);
  assert.equal(chaos.getStats().partialBodies, 1);
  chaos.disable();
});

test("RR-SHF-01 shuffle mode completes all requests", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "shuffle", shuffleWindowMs: 20, seed: 42 });
  const res = await Promise.all([target.fetch("/api/1"), target.fetch("/api/2")]);
  assert.equal(res.length, 2);
  chaos.disable();
});

test("RR-MOD-01 custom callback, per-URL rules, UnknownModeError, ChaosCallbackError", async () => {
  const target = createMockTarget(1);
  assert.throws(
    () => enableFetchRaceChaos({ target, mode: "bogus" }),
    UnknownModeError
  );

  const chaos = enableFetchRaceChaos({
    target,
    mode: "custom",
    rules: [{ urlPattern: "/special", mode: "error-status", errorRate: 1, status: 418 }],
    chaos: (req) => {
      if (req.url.includes("boom")) throw new Error("cb fail");
      return { respond: { status: 202, body: "custom" } };
    },
  });

  const rSpecial = await target.fetch("/special");
  assert.equal(rSpecial.status, 418);
  const rCustom = await target.fetch("/normal");
  assert.equal(rCustom.status, 202);
  await assert.rejects(() => target.fetch("/boom"), ChaosCallbackError);
  chaos.disable();
});

// RR-CTL
test("RR-CTL-01 double enable throws AlreadyEnabledError; disable restores identity", () => {
  const target = createMockTarget(1);
  const orig = target.fetch;
  const c = enableFetchRaceChaos({ target });
  assert.equal(c.isEnabled(), true);
  assert.throws(() => enableFetchRaceChaos({ target }), AlreadyEnabledError);
  c.disable();
  c.disable(); // idempotent
  assert.equal(c.isEnabled(), false);
  assert.equal(target.fetch, orig);

  const xhrC = enableXhrRaceChaos({ target });
  xhrC.disable();
});

// RR-SAF
test("RR-SAF-01 supersede, dedupeMutations with clone, Request method, retries, timeoutMs", async () => {
  let calls = 0;
  const target = {
    fetch: (input, init = {}) =>
      new Promise((resolve, reject) => {
        calls++;
        if (init.signal?.aborted) {
          reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }
        const t = setTimeout(() => {
          resolve(new Response(JSON.stringify({ calls, method: init.method || input.method }), { status: 200 }));
        }, 15);
        init.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      }),
  };

  const safe = createRaceSafeFetch(target.fetch, {
    dedupeMutations: true,
    idempotencyKey: true,
  });

  // Supersede GET
  const g1 = safe("/api/q?1").catch((e) => isSupersededError(e));
  const g2 = safe("/api/q?2");
  const [g1Res, g2Res] = await Promise.all([g1, g2]);
  assert.equal(g1Res, true);
  assert.equal(g2Res.status, 200);

  // Dedupe concurrent POST with independent clone() bodies
  calls = 0;
  const [m1, m2] = await Promise.all([
    safe(new Request("http://localhost/api/orders", { method: "POST" })),
    safe(new Request("http://localhost/api/orders", { method: "POST" })),
  ]);
  assert.equal(calls, 1);
  assert.equal((await m1.json()).calls, 1);
  assert.equal((await m2.json()).calls, 1);
});

test("RR-SAF-02 retries on 503 and timeoutMs rejects with TimeoutError", async () => {
  let attempts = 0;
  const flakyTarget = {
    fetch: () => {
      attempts++;
      return Promise.resolve(new Response("", { status: attempts < 3 ? 503 : 200 }));
    },
  };
  const safe = createRaceSafeFetch(flakyTarget.fetch, { retries: 2, retryDelayMs: 5, retryJitter: false });
  const ok = await safe("/api/retry");
  assert.equal(ok.status, 200);
  assert.equal(attempts, 3);

  const slowSafe = createRaceSafeFetch(
    (_u, init) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(init.signal.reason), { once: true });
      }),
    { timeoutMs: 15 }
  );
  await assert.rejects(() => slowSafe("/api/hang"), (e) => isTimeoutError(e));
});

// RR-LAT, RR-PRNG, RR-RPT, RR-CFG, RR-PKG
test("RR-LAT-01 createLatestGuard, createLatestOnly, createMutationLock", async () => {
  const guard = createLatestGuard();
  const t1 = guard.next();
  const t2 = guard.next();
  assert.equal(t1.isLatest(), false);
  assert.equal(t2.isLatest(), true);
  guard.reset();

  const latestOnly = createLatestOnly(
    async (val) => {
      await new Promise((r) => setTimeout(r, 15));
      return val;
    },
    { onSuperseded: "resolve-undefined" }
  );
  const [a, b] = await Promise.all([latestOnly("first"), latestOnly("second")]);
  assert.equal(a, undefined);
  assert.equal(b, "second");

  let runs = 0;
  const locked = createMutationLock(
    async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 15));
      return runs;
    },
    { mode: "share" }
  );
  const [l1, l2] = await Promise.all([locked(), locked()]);
  assert.equal(runs, 1);
  assert.equal(l1, 1);
  assert.equal(l2, 1);
});

test("RR-PRNG & RR-RPT & RR-CFG & RR-PKG", async () => {
  const r = createSeededRandom("abc");
  const v = r();
  assert.ok(v >= 0 && v < 1);

  const stats = {
    totalRequests: 2,
    reorderedResponses: 1,
    abortedCount: 0,
    unabortedStaleCount: 1,
    duplicateMutations: 1,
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
    seed: "abc",
  };
  assert.match(formatRaceReport(stats, { verbose: true }), /detected potential race conditions/);
  assert.equal(toJson(stats, []).version, VERSION);
  assert.match(toMarkdown(stats, []), /Issues Found/);
  assert.match(toJUnit(stats, []), /<failure/);
  assert.equal(toSarif(stats, []).version, "2.1.0");

  const dir = mkdtempSync(join(tmpdir(), "reqrace-cfg-"));
  try {
    writeFileSync(join(dir, "req-race.config.json"), JSON.stringify(defineConfig({ delay: 250 })));
    const loaded = await loadConfig(dir);
    assert.equal(loaded.delay, 250);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const cjs = require("../dist/cjs/index.cjs");
  assert.equal(cjs.VERSION, VERSION);
  assert.equal(MODES.length, 13);
  assert.ok(DEFAULT_OPTIONS.delayMs === 1000);
  assert.equal(new SupersededError().name, "AbortError");
  assert.equal(new TimeoutError().code, "ETIMEDOUT");
  assert.equal(new RaceAssertionError("x").code, "ERR_RACE_ASSERTION");

  const modesOut = execFileSync(process.execPath, ["bin/req-race.js", "--list-modes"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
  });
  assert.match(modesOut, /abort-mid-body/);
});
