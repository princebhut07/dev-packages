/**
 * z-trap — Automated CSS Stacking-Context, Overflow-Clip, Fixed-Hijack,
 * Sticky-Break, and Z-Index Arms-Race Detector.
 * Zero-dependency browser & Node-compatible core.
 */

/**
 * Build a concise CSS selector for an element.
 * @param {Element} el
 * @returns {string}
 */
export function describeElement(el) {
  if (!el || !el.tagName) return "unknown";
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : "";
  const rawClass = typeof el.className === "string" ? el.className.trim() : "";
  const classes = rawClass
    ? rawClass
        .split(/\s+/)
        .slice(0, 3)
        .map((c) => `.${c}`)
        .join("")
    : "";
  return `<${tag}${id}${classes}>`;
}

/**
 * Check if a computed style creates a new CSS stacking context.
 * Returns { cssProperty, cssValue, reason, hijacksFixed } or null.
 * @param {CSSStyleDeclaration} style
 * @returns {{ cssProperty: string, cssValue: string, reason: string, hijacksFixed: boolean } | null}
 */
export function getStackingContextTrigger(style) {
  if (!style) return null;

  if (
    ["relative", "absolute", "fixed", "sticky"].includes(style.position) &&
    style.zIndex !== "auto" &&
    style.zIndex !== ""
  ) {
    return {
      cssProperty: "position + z-index",
      cssValue: `${style.position} (z-index: ${style.zIndex})`,
      reason: "Positioned ancestor with explicit z-index creates a local stacking context.",
      hijacksFixed: false,
    };
  }

  const opacity = parseFloat(style.opacity);
  if (!Number.isNaN(opacity) && opacity < 1) {
    return {
      cssProperty: "opacity",
      cssValue: String(style.opacity),
      reason: "opacity < 1 creates a new stacking context.",
      hijacksFixed: false,
    };
  }

  const checks = [
    ["transform", "none", "transform creates a new stacking context and hijacks position: fixed descendants.", true],
    ["filter", "none", "filter creates a new stacking context and hijacks position: fixed descendants.", true],
    ["backdropFilter", "none", "backdrop-filter creates a new stacking context and hijacks position: fixed descendants.", true],
    ["perspective", "none", "perspective creates a new stacking context and hijacks position: fixed descendants.", true],
    ["clipPath", "none", "clip-path creates a new stacking context.", false],
    ["isolation", "auto", "isolation: isolate explicitly creates a new stacking context.", false, "isolate"],
    ["mixBlendMode", "normal", "mix-blend-mode creates a new stacking context.", false],
  ];

  for (const [prop, defaultVal, reason, hijacksFixed, matchExact] of checks) {
    const val = style[prop];
    if (!val) continue;
    if (matchExact ? val === matchExact : val !== defaultVal) {
      return {
        cssProperty: prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`),
        cssValue: val,
        reason,
        hijacksFixed,
      };
    }
  }

  if (style.contain && /\b(layout|paint|strict|content)\b/.test(style.contain)) {
    return {
      cssProperty: "contain",
      cssValue: style.contain,
      reason: "CSS containment (layout/paint/strict/content) creates a stacking context and hijacks position: fixed.",
      hijacksFixed: true,
    };
  }

  if (
    style.willChange &&
    /\b(transform|opacity|filter|backdrop-filter|perspective|z-index)\b/.test(style.willChange)
  ) {
    const hijacksFixed = /\b(transform|filter|backdrop-filter|perspective)\b/.test(style.willChange);
    return {
      cssProperty: "will-change",
      cssValue: style.willChange,
      reason: "will-change on a stacking property creates a new stacking context.",
      hijacksFixed,
    };
  }

  return null;
}

function collectElements(targetRoot) {
  const allElements = [];
  if (typeof targetRoot.querySelectorAll === "function") {
    allElements.push(...targetRoot.querySelectorAll("*"));
  } else if (Array.isArray(targetRoot.children)) {
    const walk = (node) => {
      for (const child of node.children || []) {
        allElements.push(child);
        walk(child);
      }
    };
    walk(targetRoot);
  }
  return allElements;
}

function isIgnored(el, ignoreSelectors) {
  if (ignoreSelectors.length === 0) return false;
  return ignoreSelectors.some((sel) => {
    try {
      if (typeof el.matches === "function" && el.matches(sel)) return true;
      if (typeof el.closest === "function" && el.closest(sel)) return true;
      return false;
    } catch {
      return false;
    }
  });
}

/**
 * Scan a DOM subtree for CSS stacking-context, overflow-clip, fixed-hijack,
 * sticky-break, and z-index arms-race traps.
 * @param {ParentNode} [root]
 * @param {object} [options]
 * @param {number} [options.armsRaceThreshold=999]
 * @param {string[]} [options.ignoreSelectors=[]]
 * @param {(el: Element) => CSSStyleDeclaration} [options.getStyle]
 * @returns {object}
 */
export function scanZTraps(root, options = {}) {
  const targetRoot =
    root || (typeof document !== "undefined" ? document.body || document.documentElement : null);

  if (!targetRoot) {
    throw new Error("scanZTraps requires a DOM root element or global document.");
  }

  const {
    armsRaceThreshold = 999,
    allowedZIndices = null,
    ignoreSelectors = [],
    getStyle = (el) => window.getComputedStyle(el),
  } = options;

  const allElements = collectElements(targetRoot);
  const traps = [];
  let scannedCount = 0;

  for (const el of allElements) {
    if (isIgnored(el, ignoreSelectors)) continue;

    const style = getStyle(el);
    if (!style || style.display === "none" || style.visibility === "hidden") continue;

    const zRaw = style.zIndex;
    const zNum = zRaw && zRaw !== "auto" ? parseInt(zRaw, 10) : NaN;
    const isLayeredPosition = ["fixed", "sticky", "absolute"].includes(style.position);
    const hasExplicitZ = !Number.isNaN(zNum) && zNum !== 0;

    if (!isLayeredPosition && !hasExplicitZ) continue;
    scannedCount++;

    const elInfo = {
      selector: describeElement(el),
      tag: el.tagName ? el.tagName.toLowerCase() : "unknown",
      zIndex: zRaw || "auto",
      position: style.position || "static",
    };

    // 1. Z-Index Arms Race
    if (!Number.isNaN(zNum) && zNum >= armsRaceThreshold) {
      traps.push({
        type: "z-index-arms-race",
        severity: "warning",
        element: elInfo,
        ancestor: null,
        message: `${elInfo.selector} uses inflated z-index: ${zNum} (>= ${armsRaceThreshold}).`,
        fix: "Replace arbitrary high z-index with a semantic layer token or fix the trapping parent.",
      });
    }

    // 1b. Non-standard z-index scale violation
    if (
      Array.isArray(allowedZIndices) &&
      !Number.isNaN(zNum) &&
      !allowedZIndices.includes(zNum)
    ) {
      traps.push({
        type: "z-index-scale-violation",
        severity: "warning",
        element: elInfo,
        ancestor: null,
        message: `${elInfo.selector} uses z-index: ${zNum}, which is not in allowedZIndices [${allowedZIndices.join(", ")}].`,
        fix: "Use a standard design-system z-index token from your scale.",
      });
    }

    // 1c. Invisible full-screen click blocker (opacity: 0 + pointer-events !== none)
    const elOpacity = parseFloat(style.opacity);
    const elRect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    if (
      style.position === "fixed" &&
      !Number.isNaN(elOpacity) &&
      elOpacity === 0 &&
      style.pointerEvents !== "none" &&
      elRect &&
      elRect.width >= 300 &&
      elRect.height >= 300
    ) {
      traps.push({
        type: "invisible-click-blocker",
        severity: "error",
        element: elInfo,
        ancestor: null,
        message: `${elInfo.selector} is a large fixed element (${Math.round(elRect.width)}x${Math.round(elRect.height)}) with opacity: 0 and pointer-events: ${style.pointerEvents || "auto"}, silently blocking clicks.`,
        fix: "Set pointer-events: none when hidden or unmount the overlay from the DOM.",
      });
    }

    let ancestor = el.parentElement;
    let reportedStacking = false;
    let reportedFixedHijack = false;
    let reportedStickyBreak = false;

    while (ancestor && ancestor !== targetRoot.parentElement) {
      const aTag = ancestor.tagName ? ancestor.tagName.toLowerCase() : "";
      if (aTag === "html" || aTag === "body") break;

      const aStyle = getStyle(ancestor);
      if (!aStyle) {
        ancestor = ancestor.parentElement;
        continue;
      }

      const aInfoBase = {
        selector: describeElement(ancestor),
        tag: aTag,
      };

      const trigger = getStackingContextTrigger(aStyle);

      // 2. Stacking Context Trap
      if (!reportedStacking && hasExplicitZ && zNum > 0 && trigger) {
        reportedStacking = true;
        traps.push({
          type: "stacking-context",
          severity: "error",
          element: elInfo,
          ancestor: {
            ...aInfoBase,
            cssProperty: trigger.cssProperty,
            cssValue: trigger.cssValue,
            reason: trigger.reason,
          },
          message: `${elInfo.selector} (z-index: ${zNum}) is trapped inside ${aInfoBase.selector} due to ${trigger.cssProperty}: ${trigger.cssValue}.`,
          fix: `Render ${elInfo.selector} in a Portal/top-layer or remove ${trigger.cssProperty} from ${aInfoBase.selector}.`,
        });
      }

      // 3. Fixed Containing-Block Hijack
      if (!reportedFixedHijack && style.position === "fixed" && trigger && trigger.hijacksFixed) {
        reportedFixedHijack = true;
        traps.push({
          type: "fixed-containing-block",
          severity: "error",
          element: elInfo,
          ancestor: {
            ...aInfoBase,
            cssProperty: trigger.cssProperty,
            cssValue: trigger.cssValue,
            reason: `${trigger.cssProperty} turns ${aInfoBase.selector} into the containing block for position: fixed.`,
          },
          message: `${elInfo.selector} (position: fixed) is hijacked by ${aInfoBase.selector} (${trigger.cssProperty}: ${trigger.cssValue}) and will not position relative to the viewport.`,
          fix: `Move ${elInfo.selector} to a Portal at document.body or remove ${trigger.cssProperty} from ${aInfoBase.selector}.`,
        });
      }

      // 4. Overflow Clip Trap & Sticky Break
      const overflowValues = [aStyle.overflow, aStyle.overflowX, aStyle.overflowY];
      const clips = overflowValues.some((v) => v === "hidden" || v === "clip");
      const breaksSticky = overflowValues.some((v) =>
        ["hidden", "clip", "auto", "scroll"].includes(v)
      );

      if (!reportedStickyBreak && style.position === "sticky" && breaksSticky) {
        reportedStickyBreak = true;
        const culpritOverflow =
          overflowValues.find((v) => ["hidden", "clip", "auto", "scroll"].includes(v)) || "hidden";
        traps.push({
          type: "sticky-overflow-break",
          severity: "warning",
          element: elInfo,
          ancestor: {
            ...aInfoBase,
            cssProperty: "overflow",
            cssValue: culpritOverflow,
            reason: "Ancestor overflow prevents position: sticky from sticking to the outer scrollport.",
          },
          message: `${elInfo.selector} (position: sticky) may fail to stick because ${aInfoBase.selector} has overflow: ${culpritOverflow}.`,
          fix: `Change overflow: ${culpritOverflow} on ${aInfoBase.selector} to overflow: clip (for horizontal clipping) or move the sticky element outside it.`,
        });
      }

      if (clips && isLayeredPosition && (style.position !== "fixed" || reportedFixedHijack)) {
        const aRect =
          typeof ancestor.getBoundingClientRect === "function"
            ? ancestor.getBoundingClientRect()
            : null;
        const isOverflowing =
          elRect &&
          aRect &&
          (elRect.top < aRect.top ||
            elRect.left < aRect.left ||
            elRect.right > aRect.right ||
            elRect.bottom > aRect.bottom);

        if (isOverflowing || !elRect) {
          traps.push({
            type: "overflow-clip",
            severity: "error",
            element: elInfo,
            ancestor: {
              ...aInfoBase,
              cssProperty: "overflow",
              cssValue: aStyle.overflow || aStyle.overflowY || aStyle.overflowX,
              reason: "Ancestor clips positioned descendant regardless of z-index.",
            },
            message: `${elInfo.selector} (${style.position}) is clipped by ${aInfoBase.selector} (overflow: ${aStyle.overflow || "hidden"}).`,
            fix: `Move ${elInfo.selector} outside ${aInfoBase.selector} using a Portal or switch overflow: hidden to overflow: visible.`,
          });
        }
      }

      ancestor = ancestor.parentElement;
    }
  }

  const summary = {
    total: traps.length,
    errors: traps.filter((t) => t.severity === "error").length,
    warnings: traps.filter((t) => t.severity === "warning").length,
    stackingContext: traps.filter((t) => t.type === "stacking-context").length,
    overflowClip: traps.filter((t) => t.type === "overflow-clip").length,
    fixedContainingBlock: traps.filter((t) => t.type === "fixed-containing-block").length,
    stickyOverflowBreak: traps.filter((t) => t.type === "sticky-overflow-break").length,
    invisibleClickBlocker: traps.filter((t) => t.type === "invisible-click-blocker").length,
    scaleViolation: traps.filter((t) => t.type === "z-index-scale-violation").length,
    armsRace: traps.filter((t) => t.type === "z-index-arms-race").length,
  };

  return {
    scannedCount,
    summary,
    traps,
  };
}

/**
 * List all stacking contexts inside a DOM subtree.
 * @param {ParentNode} [root]
 * @param {object} [options]
 * @returns {Array<{ selector: string, zIndex: string, cssProperty: string, cssValue: string }>}
 */
export function getStackingTree(root, options = {}) {
  const targetRoot =
    root || (typeof document !== "undefined" ? document.body || document.documentElement : null);
  if (!targetRoot) {
    throw new Error("getStackingTree requires a DOM root element or global document.");
  }

  const { ignoreSelectors = [], getStyle = (el) => window.getComputedStyle(el) } = options;
  const contexts = [];
  const contextSet = new Set();

  for (const el of collectElements(targetRoot)) {
    if (isIgnored(el, ignoreSelectors)) continue;
    const style = getStyle(el);
    if (!style || style.display === "none") continue;
    const trigger = getStackingContextTrigger(style);
    if (trigger) {
      contextSet.add(el);
      let depth = 0;
      let parentSelector = null;
      let p = el.parentElement;
      while (p) {
        if (contextSet.has(p)) {
          if (parentSelector === null) parentSelector = describeElement(p);
          depth++;
        }
        p = p.parentElement;
      }
      contexts.push({
        selector: describeElement(el),
        zIndex: style.zIndex || "auto",
        cssProperty: trigger.cssProperty,
        cssValue: trigger.cssValue,
        depth,
        parentSelector,
      });
    }
  }

  return contexts;
}

/**
 * Visually highlight trapped elements and culprit ancestors in a live browser DOM.
 * @param {object} report
 * @param {ParentNode} [root]
 * @returns {number} Number of highlighted elements
 */
export function highlightZTraps(report, root = typeof document !== "undefined" ? document : null) {
  if (!root || !report || !Array.isArray(report.traps)) return 0;
  let count = 0;
  const all = collectElements(root);
  const bySelector = new Map();
  for (const el of all) {
    const desc = describeElement(el);
    if (!bySelector.has(desc)) bySelector.set(desc, el);
  }

  for (const trap of report.traps) {
    const el = bySelector.get(trap.element?.selector);
    if (el && el.style) {
      el.dataset.zTrapPrevOutline = el.style.outline || "";
      el.style.outline = trap.severity === "error" ? "2px dashed #dc2626" : "2px dashed #d97706";
      el.setAttribute?.("data-z-trap-highlight", trap.type);
      count++;
    }
    const anc = trap.ancestor ? bySelector.get(trap.ancestor.selector) : null;
    if (anc && anc.style) {
      anc.dataset.zTrapPrevOutline = anc.style.outline || "";
      anc.style.outline = "2px dotted #f59e0b";
      anc.setAttribute?.("data-z-trap-ancestor", trap.ancestor.cssProperty);
    }
  }
  return count;
}

/**
 * Remove visual outlines added by highlightZTraps().
 * @param {ParentNode} [root]
 */
export function clearZTrapHighlights(root = typeof document !== "undefined" ? document : null) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of root.querySelectorAll("[data-z-trap-highlight], [data-z-trap-ancestor]")) {
    if (el.style && "zTrapPrevOutline" in el.dataset) {
      el.style.outline = el.dataset.zTrapPrevOutline;
      delete el.dataset.zTrapPrevOutline;
    }
    el.removeAttribute("data-z-trap-highlight");
    el.removeAttribute("data-z-trap-ancestor");
  }
}

/**
 * Format a ZTrapReport into a human-readable CLI string.
 * @param {object} report
 * @returns {string}
 */
export function formatTrapReport(report) {
  if (!report || report.traps.length === 0) {
    return `✔ No z-index or stacking-context traps found (${report?.scannedCount ?? 0} layered elements scanned).`;
  }

  const lines = [
    `z-trap scanned ${report.scannedCount} layered element(s) and found ${report.summary.total} issue(s) (${report.summary.errors} errors, ${report.summary.warnings} warnings):`,
    "",
  ];

  for (const trap of report.traps) {
    const icon = trap.severity === "error" ? "✖" : "⚠";
    lines.push(
      `${icon} [${trap.type.toUpperCase()}] ${trap.element.selector} (z-index: ${trap.element.zIndex}, position: ${trap.element.position})`
    );
    if (trap.ancestor) {
      lines.push(`  ├─ Trapped by: ${trap.ancestor.selector}`);
      lines.push(`  ├─ Culprit CSS: ${trap.ancestor.cssProperty}: ${trap.ancestor.cssValue}`);
    }
    lines.push(`  └─ Fix: ${trap.fix}`);
    lines.push("");
  }

  return lines.join("\n");
}
