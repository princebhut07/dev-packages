import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chromium, firefox, webkit } from "playwright";
import { assertNoStaleRace } from "../dist/esm/playwright.js";

function startTestServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ q }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
        <body>
          <button id="b1" data-q="first">First</button>
          <button id="b2" data-q="second">Second</button>
          <div id="out"></div>
          <script>
            let controller = null;
            async function run(q) {
              if (controller) controller.abort();
              controller = new AbortController();
              try {
                const r = await fetch('/api/search?q=' + encodeURIComponent(q), { signal: controller.signal });
                const data = await r.json();
                document.getElementById('out').textContent = data.q;
              } catch (err) {
                if (err && err.name === 'AbortError') return;
                throw err;
              }
            }
            document.getElementById('b1').addEventListener('click', () => run('first'));
            document.getElementById('b2').addEventListener('click', () => run('second'));
          </script>
        </body>
      </html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

const browsers = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
];

for (const [name, browserType] of browsers) {
  test(`req-race E2E (${name}): assertNoStaleRace passes with AbortController`, async () => {
    const { server, port } = await startTestServer();
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      await assertNoStaleRace(page, {
        url: "**/api/search*",
        delayMs: 250,
        selector: "#out",
        expectedText: "second",
        trigger: async () => {
          await page.click("#b1");
          await page.click("#b2");
        },
      });
      assert.equal(await page.locator("#out").textContent(), "second");
    } finally {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
}
