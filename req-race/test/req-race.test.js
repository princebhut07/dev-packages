import test from "node:test";
import assert from "node:assert/strict";
import {
  enableFetchRaceChaos,
  createRaceSafeFetch,
  formatRaceReport,
} from "../src/index.js";

function createMockTarget(networkLatencyMs = 20) {
  return {
    fetch: (url, init = {}) =>
      new Promise((resolve, reject) => {
        if (init.signal?.aborted) {
          reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }
        const timer = setTimeout(() => {
          resolve({ ok: true, url, method: init.method || "GET" });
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

test("1. reverse-order resolves Request #2 before Request #1 and flags unabortedStaleCount", async () => {
  const target = createMockTarget(15);
  const chaos = enableFetchRaceChaos({ target, mode: "reverse-order", delayMs: 80 });

  const order = [];
  const p1 = target.fetch("/api/search?q=react").then((r) => order.push(r.url));
  await new Promise((r) => setTimeout(r, 5));
  const p2 = target.fetch("/api/search?q=rust").then((r) => order.push(r.url));

  await Promise.all([p1, p2]);
  chaos.disable();

  assert.deepEqual(order, ["/api/search?q=rust", "/api/search?q=react"]);
  const stats = chaos.getStats();
  assert.equal(stats.reorderedResponses, 1);
  assert.equal(stats.unabortedStaleCount, 1);
  assert.equal(stats.abortedCount, 0);
});

test("2. properly aborted Request #1 increments abortedCount and avoids reordered resolution", async () => {
  const target = createMockTarget(15);
  const chaos = enableFetchRaceChaos({ target, mode: "reverse-order", delayMs: 80 });

  const c1 = new AbortController();
  const p1 = target.fetch("/api/search?q=react", { signal: c1.signal }).catch((e) => e.name);
  c1.abort();
  const p2 = target.fetch("/api/search?q=rust");

  const [res1, res2] = await Promise.all([p1, p2]);
  chaos.disable();

  assert.equal(res1, "AbortError");
  assert.equal(res2.url, "/api/search?q=rust");
  const stats = chaos.getStats();
  assert.equal(stats.abortedCount, 1);
  assert.equal(stats.unabortedStaleCount, 0);
});

test("3. duplicateMutations detects rapid double POST within doubleSubmitWindowMs", async () => {
  const target = createMockTarget(5);
  const events = [];
  const chaos = enableFetchRaceChaos({
    target,
    doubleSubmitWindowMs: 400,
    onRaceDetected: (e) => events.push(e),
  });

  await Promise.all([
    target.fetch("/api/orders", { method: "POST" }),
    target.fetch("/api/orders", { method: "POST" }),
  ]);
  chaos.disable();

  assert.equal(chaos.getStats().duplicateMutations, 1);
  assert.equal(events.some((e) => e.type === "duplicate-mutation"), true);
});

test("4. spaced-out POST requests outside window do not trigger duplicateMutations", async () => {
  const target = createMockTarget(5);
  const chaos = enableFetchRaceChaos({ target, doubleSubmitWindowMs: 40 });

  await target.fetch("/api/orders", { method: "POST" });
  await new Promise((r) => setTimeout(r, 60));
  await target.fetch("/api/orders", { method: "POST" });
  chaos.disable();

  assert.equal(chaos.getStats().duplicateMutations, 0);
});

test("5. jitter mode delays requests within configured bounds", async () => {
  const target = createMockTarget(1);
  const chaos = enableFetchRaceChaos({ target, mode: "jitter", minDelayMs: 25, maxDelayMs: 50 });

  const start = Date.now();
  await target.fetch("/api/items");
  const elapsed = Date.now() - start;
  chaos.disable();

  assert.ok(elapsed >= 20, `Expected jitter delay >= 20ms, got ${elapsed}ms`);
});

test("6. createRaceSafeFetch automatically aborts superseded GET requests", async () => {
  const target = createMockTarget(30);
  const safeFetch = createRaceSafeFetch(target.fetch);

  const p1 = safeFetch("/api/users?q=a").catch((e) => e.name);
  const p2 = safeFetch("/api/users?q=ab");

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, "AbortError");
  assert.equal(r2.url, "/api/users?q=ab");
});

test("7. disable restores original fetch and resetStats clears telemetry", async () => {
  const target = createMockTarget(5);
  const original = target.fetch;
  const chaos = enableFetchRaceChaos({ target });

  assert.notEqual(target.fetch, original);
  await target.fetch("/api/ping");
  assert.equal(chaos.getStats().totalRequests, 1);
  assert.equal(chaos.getLogs().length, 1);

  chaos.resetStats();
  assert.equal(chaos.getStats().totalRequests, 0);
  assert.equal(chaos.getLogs().length, 0);

  chaos.disable();
  assert.equal(target.fetch, original);
});

test("8. formatRaceReport formats clean and error summaries", () => {
  const clean = formatRaceReport({
    totalRequests: 4,
    reorderedResponses: 0,
    abortedCount: 1,
    unabortedStaleCount: 0,
    duplicateMutations: 0,
  });
  assert.match(clean, /✔ req-race passed/);

  const dirty = formatRaceReport({
    totalRequests: 4,
    reorderedResponses: 1,
    abortedCount: 0,
    unabortedStaleCount: 1,
    duplicateMutations: 1,
  });
  assert.match(dirty, /✖ req-race detected potential race conditions/);
});

test("9. timeout mode rejects with TimeoutError and increments timeouts stat", async () => {
  const target = createMockTarget(5);
  const chaos = enableFetchRaceChaos({ target, mode: "timeout", timeoutMs: 20 });

  await assert.rejects(() => target.fetch("/api/slow"), (err) => err.name === "TimeoutError");
  assert.equal(chaos.getStats().timeouts, 1);
  chaos.disable();
});

test("10. createRaceSafeFetch with dedupeMutations shares in-flight POST promise", async () => {
  let networkCalls = 0;
  const target = {
    fetch: () =>
      new Promise((resolve) => {
        networkCalls++;
        setTimeout(() => resolve({ ok: true, id: networkCalls }), 25);
      }),
  };

  const safeFetch = createRaceSafeFetch(target.fetch, { dedupeMutations: true });
  const [r1, r2] = await Promise.all([
    safeFetch("/api/orders", { method: "POST" }),
    safeFetch("/api/orders", { method: "POST" }),
  ]);

  assert.equal(networkCalls, 1);
  assert.equal(r1, r2);
});

test("11. createRaceSafeFetch preserves Request.method and does not abort POST", async () => {
  let calls = 0;
  const target = {
    fetch: (input) =>
      new Promise((resolve) => {
        calls++;
        setTimeout(() => resolve({ ok: true, method: input.method }), 15);
      }),
  };

  const safeFetch = createRaceSafeFetch(target.fetch);
  const req1 = new Request("http://localhost/api/orders", { method: "POST" });
  const req2 = new Request("http://localhost/api/orders", { method: "POST" });
  const [r1, r2] = await Promise.all([safeFetch(req1), safeFetch(req2)]);

  assert.equal(calls, 2);
  assert.equal(r1.method, "POST");
  assert.equal(r2.method, "POST");
});

test("12. createRaceSafeFetch retries failed GET requests up to configured retries", async () => {
  let attempts = 0;
  const target = {
    fetch: () => {
      attempts++;
      if (attempts < 3) {
        return Promise.reject(new Error("Transient network error"));
      }
      return Promise.resolve({ ok: true, attempts });
    },
  };

  const safeFetch = createRaceSafeFetch(target.fetch, { retries: 2 });
  const res = await safeFetch("/api/data");
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 3);
});
