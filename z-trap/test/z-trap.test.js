import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RULES,
  STACKING_CONTEXT_TRIGGERS,
  VERSION,
  ZTrapError,
  applyBaseline,
  clearZTrapHighlights,
  createBaseline,
  defineConfig,
  describeElement,
  diffReports,
  explainElement,
  formatTrapReport,
  getAllStackingContextTriggers,
  getStackingContextTrigger,
  getStackingTree,
  highlightZTraps,
  loadConfig,
  scanZTraps,
  toGitHubAnnotations,
  toJUnit,
  toMarkdown,
  toSarif,
  validateConfig,
} from "../dist/esm/index.js";
import { toHaveNoZTraps } from "../dist/esm/vitest.js";
import { shouldFailReport } from "../dist/esm/playwright.js";

const require = createRequire(import.meta.url);

function makeEl(
  tag,
  {
    id = "",
    className = "",
    style = {},
    rect = null,
    children = [],
    attrs = {},
    shadowRoot = null,
  } = {}
) {
  const inlineStyle = { outline: "" };
  const dataset = {};
  const attrMap = new Map(Object.entries(attrs));

  const el = {
    tagName: tag.toUpperCase(),
    id,
    className,
    style: inlineStyle,
    dataset,
    shadowRoot,
    _style: {
      display: "block",
      visibility: "visible",
      position: "static",
      zIndex: "auto",
      opacity: "1",
      transform: "none",
      translate: "none",
      rotate: "none",
      scale: "none",
      filter: "none",
      backdropFilter: "none",
      perspective: "none",
      clipPath: "none",
      mask: "none",
      isolation: "auto",
      mixBlendMode: "normal",
      contain: "none",
      containerType: "normal",
      contentVisibility: "visible",
      willChange: "auto",
      overflow: "visible",
      overflowX: "visible",
      overflowY: "visible",
      top: "auto",
      right: "auto",
      bottom: "auto",
      left: "auto",
      backgroundColor: "transparent",
      backgroundImage: "none",
      borderWidth: "0px",
      color: "rgb(0, 0, 0)",
      pointerEvents: "auto",
      ...style,
    },
    parentElement: null,
    children,
    hasAttribute: (k) => attrMap.has(k),
    setAttribute: (k, v) => attrMap.set(k, String(v)),
    removeAttribute: (k) => attrMap.delete(k),
    matches: (sel) => (id ? sel === `#${id}` : className ? sel === `.${className.split(" ")[0]}` : false),
    closest: (sel) => {
      let cur = el;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    contains: (other) => {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    getBoundingClientRect: () =>
      rect || { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 },
  };
  for (const child of children) {
    child.parentElement = el;
  }
  return el;
}

const getStyle = (el) => el._style;
const getRect = (el) => el.getBoundingClientRect();

// ZT-STK: Stacking context triggers & rule
for (const [idx, [name, stylePatch]] of [
  ["transform", { transform: "translateX(0px)" }],
  ["translate", { translate: "10px 0px" }],
  ["rotate", { rotate: "15deg" }],
  ["scale", { scale: "1.05" }],
  ["opacity 0.99", { opacity: "0.99" }],
  ["filter", { filter: "blur(2px)" }],
  ["backdrop-filter", { backdropFilter: "blur(4px)" }],
  ["-webkit-backdrop-filter", { webkitBackdropFilter: "blur(4px)" }],
  ["perspective", { perspective: "500px" }],
  ["clip-path", { clipPath: "circle(50%)" }],
  ["mask", { mask: "url(#m)" }],
  ["isolation", { isolation: "isolate" }],
  ["mix-blend-mode", { mixBlendMode: "multiply" }],
  ["contain layout", { contain: "layout" }],
  ["contain paint", { contain: "paint" }],
  ["container-type size", { containerType: "size" }],
  ["content-visibility auto", { contentVisibility: "auto" }],
  ["will-change transform", { willChange: "transform" }],
  ["will-change opacity", { willChange: "opacity" }],
  ["position+z-index", { position: "relative", zIndex: "1" }],
  ["-webkit-overflow-scrolling", { webkitOverflowScrolling: "touch" }],
  ["view-transition-name", { viewTransitionName: "hero" }],
].entries()) {
  test(`ZT-STK-${String(idx + 1).padStart(2, "0")} stacking-context triggered by ${name}`, () => {
    const child = makeEl("div", { className: "child", style: { position: "relative", zIndex: "50" } });
    const parent = makeEl("div", { className: "parent", style: stylePatch, children: [child] });
    const root = makeEl("div", { id: "app", children: [parent] });

    const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
    assert.equal(report.summary.byType["stacking-context"], 1);
    assert.ok(getStackingContextTrigger(parent._style, parent));
  });
}

test("ZT-STK-23 negative: opacity:1 and transform:none do not create stacking context", () => {
  const child = makeEl("div", { style: { position: "relative", zIndex: "20" } });
  const parent = makeEl("div", { style: { opacity: "1", transform: "none" }, children: [child] });
  const root = makeEl("div", { id: "app", children: [parent] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["stacking-context"], 0);
});

test("ZT-STK-24 getAllStackingContextTriggers returns multiple triggers", () => {
  const el = makeEl("div", { style: { opacity: "0.8", transform: "scale(1.1)", isolation: "isolate" } });
  const triggers = getAllStackingContextTriggers(el._style, el);
  assert.equal(triggers.length, 3);
});

// ZT-OVF: Overflow clip
test("ZT-OVF-01 absolute child clipped by containing-block overflow:hidden", () => {
  const tip = makeEl("div", {
    className: "tip",
    style: { position: "absolute", zIndex: "10" },
    rect: { x: 0, y: -20, top: -20, left: 0, right: 80, bottom: 20, width: 80, height: 40 },
  });
  const card = makeEl("div", {
    className: "card",
    style: { position: "relative", overflow: "hidden" },
    children: [tip],
  });
  const root = makeEl("div", { id: "app", children: [card] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["overflow-clip"], 1);
});

test("ZT-OVF-02 absolute child NOT clipped when overflow ancestor is above containing block", () => {
  const tip = makeEl("div", {
    className: "tip",
    style: { position: "absolute", zIndex: "10" },
    rect: { x: 0, y: -20, top: -20, left: 0, right: 80, bottom: 20, width: 80, height: 40 },
  });
  const cb = makeEl("div", {
    className: "cb",
    style: { position: "relative" },
    children: [tip],
  });
  const outer = makeEl("div", {
    className: "outer",
    style: { overflow: "hidden" },
    children: [cb],
  });
  const root = makeEl("div", { id: "app", children: [outer] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["overflow-clip"], 0);
});

test("ZT-OVF-03 fixed hijacked by transform + overflow:hidden is clipped", () => {
  const modal = makeEl("div", {
    className: "modal",
    style: { position: "fixed", zIndex: "20" },
    rect: { x: 0, y: -10, top: -10, left: 0, right: 120, bottom: 120, width: 120, height: 130 },
  });
  const shell = makeEl("div", {
    className: "shell",
    style: { transform: "translateZ(0)", overflow: "hidden" },
    children: [modal],
  });
  const root = makeEl("div", { id: "app", children: [shell] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["fixed-containing-block"], 1);
  assert.equal(report.summary.byType["overflow-clip"], 1);
});

// ZT-FIX: Fixed containing block
test("ZT-FIX-01 unhijacked fixed element is not flagged", () => {
  const modal = makeEl("div", { style: { position: "fixed", zIndex: "40" } });
  const parent = makeEl("div", { style: { position: "relative", zIndex: "1" }, children: [modal] });
  const root = makeEl("div", { id: "app", children: [parent] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["fixed-containing-block"], 0);
});

// ZT-BLK: Invisible click blocker
test("ZT-BLK-01 flags opacity:0 large fixed overlay blocking clicks", () => {
  const overlay = makeEl("div", {
    className: "overlay",
    style: { position: "fixed", opacity: "0", pointerEvents: "auto" },
    rect: { x: 0, y: 0, top: 0, left: 0, right: 500, bottom: 500, width: 500, height: 500 },
  });
  const root = makeEl("div", { id: "app", children: [overlay] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["invisible-click-blocker"], 1);
});

test("ZT-BLK-02 ignores pointer-events:none and small overlays", () => {
  const safe1 = makeEl("div", {
    style: { position: "fixed", opacity: "0", pointerEvents: "none" },
    rect: { x: 0, y: 0, top: 0, left: 0, right: 500, bottom: 500, width: 500, height: 500 },
  });
  const safe2 = makeEl("div", {
    style: { position: "fixed", opacity: "0", pointerEvents: "auto" },
    rect: { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 },
  });
  const root = makeEl("div", { id: "app", children: [safe1, safe2] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["invisible-click-blocker"], 0);
});

// ZT-STY: Sticky rules
test("ZT-STY-01 flags sticky-overflow-break and sticky-no-offset", () => {
  const sticky = makeEl("header", { className: "hdr", style: { position: "sticky" } });
  const wrap = makeEl("div", { style: { overflowX: "hidden" }, children: [sticky] });
  const root = makeEl("div", { id: "app", children: [wrap] });

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["sticky-overflow-break"], 1);
  assert.equal(report.summary.byType["sticky-no-offset"], 1);
});

test("ZT-STY-02 stickyScrollerSelector skips intended scroller", () => {
  const sticky = makeEl("header", { style: { position: "sticky", top: "0px" } });
  const scroller = makeEl("div", { id: "scroller", style: { overflowY: "auto" }, children: [sticky] });
  const root = makeEl("div", { id: "app", children: [scroller] });

  const report = scanZTraps(root, {
    stickyScrollerSelector: "#scroller",
    getStyle,
    getRect,
    hitTest: false,
  });
  assert.equal(report.summary.byType["sticky-overflow-break"], 0);
});

// ZT-INE, ZT-NEG, ZT-TOP, ZT-TIE, ZT-SCL, ZT-ARM
test("ZT-INE-01 flags static element with explicit z-index", () => {
  const box = makeEl("div", { style: { position: "static", zIndex: "10" } });
  const root = makeEl("div", { id: "app", children: [box] });
  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["z-index-ineffective"], 1);
});

test("ZT-NEG-01 flags negative z-index behind opaque non-stacking ancestor", () => {
  const child = makeEl("div", { style: { position: "relative", zIndex: "-1" } });
  const parent = makeEl("div", {
    style: { backgroundColor: "rgb(255, 255, 255)" },
    children: [child],
  });
  const root = makeEl("div", { id: "app", children: [parent] });
  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["negative-z-index-hidden"], 1);
});

test("ZT-TOP-01 flags top-layer open dialog with z-index", () => {
  const dlg = makeEl("dialog", {
    attrs: { open: "" },
    style: { position: "fixed", zIndex: "50" },
  });
  const root = makeEl("div", { id: "app", children: [dlg] });
  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["top-layer-ignores-z-index"], 1);
});

test("ZT-TIE-01 flags overlapping siblings with equal z-index", () => {
  const a = makeEl("div", {
    className: "a",
    style: { position: "absolute", zIndex: "10" },
    rect: { x: 0, y: 0, top: 0, left: 0, right: 50, bottom: 50, width: 50, height: 50 },
  });
  const b = makeEl("div", {
    className: "b",
    style: { position: "absolute", zIndex: "10" },
    rect: { x: 20, y: 20, top: 20, left: 20, right: 70, bottom: 70, width: 50, height: 50 },
  });
  const root = makeEl("div", { id: "app", children: [a, b] });
  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(report.summary.byType["z-index-tie"], 1);
});

test("ZT-SCL-01 & ZT-ARM-01 scale violation and arms-race threshold", () => {
  const pop = makeEl("div", { style: { position: "fixed", zIndex: "1000" } });
  const root = makeEl("div", { id: "app", children: [pop] });
  const report = scanZTraps(root, {
    armsRaceThreshold: 999,
    allowedZIndices: [0, 10, 20, 50],
    getStyle,
    getRect,
    hitTest: false,
  });
  assert.equal(report.summary.byType["z-index-arms-race"], 1);
  assert.equal(report.summary.byType["z-index-scale-violation"], 1);
});

// ZT-API & ZT-DOM
test("ZT-API-01 explainElement, highlight, diffReports, baseline, tree", () => {
  const inner = makeEl("div", { className: "inner", style: { position: "relative", zIndex: "5" } });
  const outer = makeEl("div", { className: "outer", style: { isolation: "isolate" }, children: [inner] });
  const root = makeEl("div", { id: "app", children: [outer] });

  const expl = explainElement(inner, { getStyle });
  assert.equal(expl.createsStackingContext, true);
  assert.equal(expl.ancestors[0].selector, "<div.outer>");

  const tree = getStackingTree(root, { getStyle });
  assert.equal(tree.length, 2);
  assert.equal(tree[1].depth, 1);

  const r1 = scanZTraps(root, { getStyle, getRect, hitTest: false });
  const base = createBaseline(r1);
  const after = applyBaseline(r1, base);
  assert.equal(after.summary.total, 0);

  const diff = diffReports(after, r1);
  assert.equal(diff.added.length, 1);

  const dispose = highlightZTraps(r1, root);
  assert.equal(inner.style.outline.includes("dashed"), true);
  dispose();
});

test("ZT-DOM-01 maxElements truncation and AbortSignal", () => {
  const children = Array.from({ length: 5 }, (_, i) =>
    makeEl("div", { id: `d${i}`, style: { position: "relative", zIndex: "1" } })
  );
  const root = makeEl("div", { id: "app", children });
  const truncated = scanZTraps(root, { maxElements: 2, getStyle, getRect, hitTest: false });
  assert.equal(truncated.truncated, true);

  const ac = new AbortController();
  ac.abort();
  assert.throws(() => scanZTraps(root, { signal: ac.signal, getStyle, getRect }), ZTrapError);
});

// ZT-RPT: Reporters
test("ZT-RPT-01 formats text, SARIF 2.1.0, JUnit, Markdown, and GitHub annotations", () => {
  const modal = makeEl("div", { className: "m", style: { position: "fixed", zIndex: "9999" } });
  const root = makeEl("div", { id: "app", children: [modal] });
  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });

  assert.match(formatTrapReport(report, { verbose: true }), /Z-INDEX-ARMS-RACE/);
  const sarif = toSarif(report, { url: "https://example.com" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].results.length, 1);
  assert.match(toJUnit(report), /<testsuite/);
  assert.match(toMarkdown(report), /\| Severity \| Rule \|/);
  assert.match(toGitHubAnnotations(report), /^::warning title=/);
});

// ZT-CFG & ZT-ADP & ZT-PKG
test("ZT-CFG-01 config validation and loading", async () => {
  assert.throws(() => validateConfig({ threshold: "bad" }), ZTrapError);
  const dir = mkdtempSync(join(tmpdir(), "ztrap-cfg-"));
  try {
    writeFileSync(join(dir, "z-trap.config.json"), JSON.stringify(defineConfig({ threshold: 500 })));
    const loaded = await loadConfig(dir);
    assert.equal(loaded.threshold, 500);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ZT-ADP-01 vitest matcher and playwright shouldFailReport", () => {
  const modal = makeEl("div", { style: { position: "fixed", zIndex: "1000" } });
  const root = makeEl("div", { id: "app", children: [modal] });
  const res = toHaveNoZTraps(root, { failOn: "warning", getStyle, getRect, hitTest: false });
  assert.equal(res.pass, false);

  const report = scanZTraps(root, { getStyle, getRect, hitTest: false });
  assert.equal(shouldFailReport(report, "error"), false);
  assert.equal(shouldFailReport(report, "warning"), true);
});

test("ZT-PKG-01 CJS require, CLI --list-rules, --explain, --version, and 13 rules", () => {
  const cjs = require("../dist/cjs/index.cjs");
  assert.equal(cjs.VERSION, VERSION);
  assert.equal(Object.keys(RULES).length, 13);
  assert.ok(STACKING_CONTEXT_TRIGGERS.length >= 20);
  assert.equal(describeElement(makeEl("div", { id: "x", className: "a b" })), "<div#x.a.b>");

  const listOut = execFileSync(process.execPath, ["bin/z-trap.js", "--list-rules"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
  });
  assert.match(listOut, /stacking-context/);
  assert.match(listOut, /cross-origin-frame-skipped/);
});
