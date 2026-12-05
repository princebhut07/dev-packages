import test from "node:test";
import assert from "node:assert/strict";
import { scanZTraps, getStackingTree, formatTrapReport } from "../src/index.js";

function makeEl(
  tag,
  { id = "", className = "", style = {}, rect = null, children = [], matchesFn } = {}
) {
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className,
    _style: {
      display: "block",
      visibility: "visible",
      position: "static",
      zIndex: "auto",
      opacity: "1",
      transform: "none",
      filter: "none",
      backdropFilter: "none",
      perspective: "none",
      clipPath: "none",
      isolation: "auto",
      mixBlendMode: "normal",
      contain: "none",
      willChange: "auto",
      overflow: "visible",
      overflowX: "visible",
      overflowY: "visible",
      ...style,
    },
    parentElement: null,
    children,
    matches: matchesFn || ((sel) => (id ? sel === `#${id}` : false)),
    getBoundingClientRect: () => rect || { top: 0, left: 0, right: 100, bottom: 100 },
  };
  for (const child of children) {
    child.parentElement = el;
  }
  return el;
}

test("1. detects stacking-context trap caused by ancestor transform", () => {
  const dropdown = makeEl("div", {
    className: "dropdown-menu",
    style: { position: "absolute", zIndex: "50" },
  });
  const sidebar = makeEl("aside", {
    className: "sidebar",
    style: { transform: "translateX(0px)" },
    children: [dropdown],
  });
  const root = makeEl("div", { id: "app", children: [sidebar] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.stackingContext, 1);
  assert.equal(report.traps[0].ancestor.cssProperty, "transform");
});

test("2. detects stacking-context trap caused by opacity < 1", () => {
  const badge = makeEl("span", {
    className: "badge",
    style: { position: "relative", zIndex: "20" },
  });
  const wrapper = makeEl("section", {
    className: "fade-panel",
    style: { opacity: "0.99" },
    children: [badge],
  });
  const root = makeEl("div", { id: "app", children: [wrapper] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.stackingContext, 1);
  assert.equal(report.traps[0].ancestor.cssProperty, "opacity");
});

test("3. detects stacking-context trap caused by isolation, filter, and will-change", () => {
  const child1 = makeEl("div", { style: { position: "relative", zIndex: "10" } });
  const iso = makeEl("div", { style: { isolation: "isolate" }, children: [child1] });

  const child2 = makeEl("div", { style: { position: "relative", zIndex: "10" } });
  const filt = makeEl("div", { style: { filter: "blur(1px)" }, children: [child2] });

  const child3 = makeEl("div", { style: { position: "relative", zIndex: "10" } });
  const wc = makeEl("div", { style: { willChange: "transform" }, children: [child3] });

  const root = makeEl("div", { id: "app", children: [iso, filt, wc] });
  const report = scanZTraps(root, { getStyle: (el) => el._style });

  assert.equal(report.summary.stackingContext, 3);
  assert.deepEqual(
    report.traps.map((t) => t.ancestor.cssProperty),
    ["isolation", "filter", "will-change"]
  );
});

test("4. detects overflow-clip trap when positioned child overflows hidden parent", () => {
  const tooltip = makeEl("div", {
    className: "tooltip",
    style: { position: "absolute", zIndex: "20" },
    rect: { top: -20, left: 10, right: 90, bottom: 30 },
  });
  const card = makeEl("div", {
    className: "card",
    style: { overflow: "hidden" },
    rect: { top: 0, left: 0, right: 100, bottom: 100 },
    children: [tooltip],
  });
  const root = makeEl("div", { id: "app", children: [card] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.overflowClip, 1);
  assert.equal(report.traps[0].ancestor.cssProperty, "overflow");
});

test("5. does NOT report overflow-clip when child fits inside hidden parent", () => {
  const badge = makeEl("div", {
    className: "badge",
    style: { position: "absolute", zIndex: "10" },
    rect: { top: 10, left: 10, right: 50, bottom: 50 },
  });
  const card = makeEl("div", {
    className: "card",
    style: { overflow: "hidden" },
    rect: { top: 0, left: 0, right: 100, bottom: 100 },
    children: [badge],
  });
  const root = makeEl("div", { id: "app", children: [card] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.overflowClip, 0);
  assert.equal(report.summary.total, 0);
});

test("6. detects fixed-containing-block when position: fixed has transform or filter ancestor", () => {
  const modal = makeEl("div", {
    className: "modal-overlay",
    style: { position: "fixed", zIndex: "50" },
  });
  const layout = makeEl("main", {
    className: "animated-page",
    style: { transform: "translateY(0px)" },
    children: [modal],
  });
  const root = makeEl("div", { id: "app", children: [layout] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.fixedContainingBlock, 1);
  assert.equal(report.summary.stackingContext, 1);
});

test("7. detects sticky-overflow-break when position: sticky has overflow ancestor", () => {
  const header = makeEl("header", {
    className: "sticky-header",
    style: { position: "sticky", zIndex: "10" },
  });
  const wrapper = makeEl("div", {
    className: "page-shell",
    style: { overflowX: "hidden" },
    children: [header],
  });
  const root = makeEl("div", { id: "app", children: [wrapper] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.stickyOverflowBreak, 1);
  const stickyTrap = report.traps.find((t) => t.type === "sticky-overflow-break");
  assert.equal(stickyTrap.severity, "warning");
});

test("8. detects z-index arms race warning with custom threshold", () => {
  const modal = makeEl("div", {
    className: "modal",
    style: { position: "fixed", zIndex: "500" },
  });
  const root = makeEl("div", { id: "app", children: [modal] });

  const cleanReport = scanZTraps(root, { armsRaceThreshold: 999, getStyle: (el) => el._style });
  assert.equal(cleanReport.summary.armsRace, 0);

  const strictReport = scanZTraps(root, { armsRaceThreshold: 500, getStyle: (el) => el._style });
  assert.equal(strictReport.summary.armsRace, 1);
  assert.match(formatTrapReport(strictReport), /Z-INDEX-ARMS-RACE/);
});

test("9. skips ignored selectors and hidden elements", () => {
  const ignored = makeEl("div", {
    id: "devtools",
    style: { position: "fixed", zIndex: "99999" },
  });
  const hidden = makeEl("div", {
    className: "hidden-el",
    style: { display: "none", position: "fixed", zIndex: "99999" },
  });
  const root = makeEl("div", { id: "app", children: [ignored, hidden] });

  const report = scanZTraps(root, {
    ignoreSelectors: ["#devtools"],
    getStyle: (el) => el._style,
  });
  assert.equal(report.scannedCount, 0);
  assert.equal(report.summary.total, 0);
  assert.match(formatTrapReport(report), /No z-index or stacking-context traps found/);
});

test("10. getStackingTree lists all stacking contexts", () => {
  const boxA = makeEl("div", { className: "a", style: { isolation: "isolate" } });
  const boxB = makeEl("div", { className: "b", style: { position: "relative", zIndex: "10" } });
  const boxC = makeEl("div", { className: "c", style: { position: "static" } });
  const root = makeEl("div", { id: "app", children: [boxA, boxB, boxC] });

  const tree = getStackingTree(root, { getStyle: (el) => el._style });
  assert.equal(tree.length, 2);
  assert.equal(tree[0].cssProperty, "isolation");
  assert.equal(tree[1].cssProperty, "position + z-index");
});

test("11. detects invisible-click-blocker on fixed opacity:0 overlay with pointer-events:auto", () => {
  const overlay = makeEl("div", {
    className: "backdrop",
    style: { position: "fixed", zIndex: "40", opacity: "0", pointerEvents: "auto" },
    rect: { top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800 },
  });
  const root = makeEl("div", { id: "app", children: [overlay] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.invisibleClickBlocker, 1);
  assert.equal(report.traps[0].severity, "error");
});

test("12. detects z-index-scale-violation when allowedZIndices is configured", () => {
  const popover = makeEl("div", {
    className: "popover",
    style: { position: "absolute", zIndex: "47" },
  });
  const root = makeEl("div", { id: "app", children: [popover] });

  const report = scanZTraps(root, {
    allowedZIndices: [0, 10, 20, 30, 40, 50],
    getStyle: (el) => el._style,
  });
  assert.equal(report.summary.scaleViolation, 1);
  assert.equal(report.traps[0].severity, "warning");
});

test("13. detects overflow-clip on hijacked position:fixed inside transform + overflow:hidden ancestor", () => {
  const modal = makeEl("div", {
    className: "modal",
    style: { position: "fixed", zIndex: "40" },
    rect: { top: -10, left: 0, right: 120, bottom: 120 },
  });
  const shell = makeEl("div", {
    className: "shell",
    style: { transform: "translateZ(0)", overflow: "hidden" },
    rect: { top: 0, left: 0, right: 100, bottom: 100 },
    children: [modal],
  });
  const root = makeEl("div", { id: "app", children: [shell] });

  const report = scanZTraps(root, { getStyle: (el) => el._style });
  assert.equal(report.summary.fixedContainingBlock, 1);
  assert.equal(report.summary.overflowClip, 1);
});

test("14. getStackingTree computes depth and parentSelector", () => {
  const inner = makeEl("div", { className: "inner", style: { opacity: "0.9" } });
  const outer = makeEl("div", { className: "outer", style: { isolation: "isolate" }, children: [inner] });
  const root = makeEl("div", { id: "app", children: [outer] });

  const tree = getStackingTree(root, { getStyle: (el) => el._style });
  assert.equal(tree.length, 2);
  assert.equal(tree[0].depth, 0);
  assert.equal(tree[0].parentSelector, null);
  assert.equal(tree[1].depth, 1);
  assert.equal(tree[1].parentSelector, "<div.outer>");
});
