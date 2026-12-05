import test from "node:test";
import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "playwright";
import { assertNoZTraps, scanPageForZTraps } from "../dist/esm/playwright.js";

const browsers = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
];

for (const [name, browserType] of browsers) {
  test(`z-trap E2E (${name}): passes on clean DOM and detects overflow trap`, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage();

      await page.setContent(`
        <!doctype html>
        <html>
          <body>
            <div style="position: relative; z-index: 1;">Clean</div>
          </body>
        </html>
      `);
      const cleanReport = await assertNoZTraps(page);
      assert.equal(cleanReport.summary.error, 0);

      await page.setContent(`
        <!doctype html>
        <html>
          <body>
            <div id="parent" style="position: relative; overflow: hidden; width: 100px; height: 40px;">
              <div id="child" style="position: fixed; top: 0; left: 0; width: 200px; height: 200px; transform: translateZ(0);"></div>
            </div>
            <div style="transform: translateZ(0); overflow: hidden; width: 50px; height: 50px;">
              <div style="position: fixed; top: 0; left: 0; width: 100px; height: 100px;">Hijacked</div>
            </div>
          </body>
        </html>
      `);
      const trapReport = await scanPageForZTraps(page);
      assert.ok(trapReport.summary.total > 0, `expected traps in ${name}`);
    } finally {
      await browser.close();
    }
  });
}
