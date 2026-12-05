import { DEFAULT_OPTIONS, RULES, VERSION } from "./rules.js";
import {
  getAllStackingContextTriggers,
  getStackingContextTrigger,
  isTopLayerElement,
} from "./triggers.js";
import {
  ZTrapError,
  type ActiveSeverity,
  type Baseline,
  type ElementExplanation,
  type HighlightOptions,
  type RectLike,
  type RuleId,
  type RuleSeverity,
  type ScanOptions,
  type StackingContextNode,
  type Trap,
  type ZTrapReport,
} from "./types.js";

function hashId(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function describeElement(el: Element): string {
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

function getRuleSeverity(
  ruleId: RuleId,
  overrides?: Partial<Record<RuleId, RuleSeverity>>
): ActiveSeverity | null {
  const sev = overrides?.[ruleId] ?? RULES[ruleId].defaultSeverity;
  return sev === "off" ? null : sev;
}

function isIgnored(el: Element, ignoreSelectors: string[]): boolean {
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

function isHiddenElement(el: Element, style: CSSStyleDeclaration, rect: RectLike): boolean {
  if (style.display === "none" || style.visibility === "hidden") return true;
  if (el.hasAttribute?.("hidden")) return true;
  if (rect.width === 0 && rect.height === 0) return true;
  return false;
}

function isTransparentColor(color: string | undefined): boolean {
  if (!color) return true;
  const c = color.trim().toLowerCase();
  return c === "transparent" || c === "rgba(0, 0, 0, 0)" || /^rgba\([^)]+,\s*0(\.0+)?\)$/.test(c);
}

function hasOpaqueBackground(style: CSSStyleDeclaration): boolean {
  const bgImg = style.backgroundImage;
  if (bgImg && bgImg !== "none") return true;
  return !isTransparentColor(style.backgroundColor);
}

function rectsOverlap(a: RectLike, b: RectLike): boolean {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

function isPositionStickyOffsetSet(style: CSSStyleDeclaration): boolean {
  return (
    (style.top !== "auto" && style.top !== "") ||
    (style.right !== "auto" && style.right !== "") ||
    (style.bottom !== "auto" && style.bottom !== "") ||
    (style.left !== "auto" && style.left !== "")
  );
}

function getParentAcrossShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const rootNode = typeof el.getRootNode === "function" ? el.getRootNode() : null;
  if (rootNode && "host" in rootNode && (rootNode as ShadowRoot).host) {
    return (rootNode as ShadowRoot).host;
  }
  return null;
}

function collectDomElements(
  root: Element | Document | ShadowRoot,
  options: {
    includeShadowDom: boolean;
    includeIframes: boolean;
    maxElements: number;
    signal?: AbortSignal;
  }
): { elements: Element[]; truncated: boolean; notes: string[]; crossOriginFrames: Element[] } {
  const elements: Element[] = [];
  const notes: string[] = [];
  const crossOriginFrames: Element[] = [];
  let truncated = false;

  const visit = (node: Element | Document | ShadowRoot) => {
    if (options.signal?.aborted) {
      throw new ZTrapError("ABORTED", "z-trap scan aborted via AbortSignal.");
    }
    if (elements.length >= options.maxElements) {
      truncated = true;
      return;
    }

    const collectFallback = (n: Element): Element[] => {
      const out: Element[] = [];
      const kids = (n as unknown as { children?: Element[] }).children;
      if (Array.isArray(kids)) {
        for (const k of kids) {
          out.push(k, ...collectFallback(k));
        }
      }
      return out;
    };

    const list: Element[] =
      typeof (node as ParentNode).querySelectorAll === "function"
        ? Array.from((node as ParentNode).querySelectorAll("*"))
        : collectFallback(node as Element);

    for (const el of list) {
      if (elements.length >= options.maxElements) {
        truncated = true;
        return;
      }
      elements.push(el);

      if (options.includeShadowDom && (el as Element & { shadowRoot?: ShadowRoot }).shadowRoot) {
        visit((el as Element & { shadowRoot: ShadowRoot }).shadowRoot);
      }

      if (options.includeIframes && el.tagName?.toLowerCase() === "iframe") {
        try {
          const doc = (el as HTMLIFrameElement).contentDocument;
          if (doc) {
            visit(doc);
          } else {
            crossOriginFrames.push(el);
          }
        } catch {
          crossOriginFrames.push(el);
        }
      }
    }
  };

  visit(root);
  return { elements, truncated, notes, crossOriginFrames };
}

function isFlexOrGridParent(el: Element, getStyle: (e: Element) => CSSStyleDeclaration): boolean {
  const parent = getParentAcrossShadow(el);
  if (!parent) return false;
  const pStyle = getStyle(parent);
  if (!pStyle) return false;
  if (pStyle.display === "contents") {
    return isFlexOrGridParent(parent, getStyle);
  }
  return ["flex", "inline-flex", "grid", "inline-grid"].includes(pStyle.display);
}

function makeTrap(
  type: RuleId,
  severity: ActiveSeverity,
  fields: Omit<Trap, "id" | "type" | "severity" | "docs">
): Trap {
  return {
    id: hashId(`${type}:${fields.selector}:${fields.culpritSelector ?? ""}`),
    type,
    severity,
    docs: RULES[type].docsAnchor,
    ...fields,
  };
}

export function scanZTraps(
  root?: Element | Document | ShadowRoot,
  options: ScanOptions = {}
): ZTrapReport {
  const started = Date.now();
  const targetRoot =
    root || (typeof document !== "undefined" ? document.body || document.documentElement : null);

  if (!targetRoot) {
    throw new ZTrapError("NO_ROOT", "scanZTraps requires a DOM root element or global document.");
  }

  const armsRaceThreshold = options.armsRaceThreshold ?? DEFAULT_OPTIONS.armsRaceThreshold;
  const allowedZIndices = options.allowedZIndices ?? DEFAULT_OPTIONS.allowedZIndices;
  const ignoreSelectors = options.ignoreSelectors ?? DEFAULT_OPTIONS.ignoreSelectors;
  const getStyle = options.getStyle ?? ((el: Element) => window.getComputedStyle(el));
  const getRect =
    options.getRect ??
    ((el: Element): RectLike =>
      typeof el.getBoundingClientRect === "function"
        ? el.getBoundingClientRect()
        : { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 });
  const includeShadowDom = options.includeShadowDom ?? DEFAULT_OPTIONS.includeShadowDom;
  const includeIframes = options.includeIframes ?? DEFAULT_OPTIONS.includeIframes;
  const skipHidden = options.skipHidden ?? DEFAULT_OPTIONS.skipHidden;
  const clipTolerancePx = options.clipTolerancePx ?? DEFAULT_OPTIONS.clipTolerancePx;
  const minBlockerSize = options.minBlockerSize ?? DEFAULT_OPTIONS.minBlockerSize;
  const blockerOpacityMax = options.blockerOpacityMax ?? DEFAULT_OPTIONS.blockerOpacityMax;
  const hitTest = options.hitTest ?? DEFAULT_OPTIONS.hitTest;
  const stickyScrollerSelector =
    options.stickyScrollerSelector ?? DEFAULT_OPTIONS.stickyScrollerSelector;
  const maxElements = options.maxElements ?? DEFAULT_OPTIONS.maxElements;

  const { elements, truncated, notes, crossOriginFrames } = collectDomElements(targetRoot, {
    includeShadowDom,
    includeIframes,
    maxElements,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  const traps: Trap[] = [];
  let scannedCount = 0;

  // Report cross-origin iframes
  const crossOriginSev = getRuleSeverity("cross-origin-frame-skipped", options.rules);
  if (crossOriginSev) {
    for (const frame of crossOriginFrames) {
      const sel = describeElement(frame);
      traps.push(
        makeTrap("cross-origin-frame-skipped", crossOriginSev, {
          selector: sel,
          message: `Cross-origin iframe ${sel} could not be scanned.`,
          suggestion: "Scan the framed URL directly with z-trap.",
        })
      );
    }
  }

  // Pre-collect visible element styles & rects
  const metaList: Array<{ el: Element; style: CSSStyleDeclaration; rect: RectLike; sel: string }> =
    [];
  for (const el of elements) {
    if (isIgnored(el, ignoreSelectors)) continue;
    const style = getStyle(el);
    if (!style) continue;
    const rect = getRect(el);
    if (skipHidden && isHiddenElement(el, style, rect)) continue;
    metaList.push({ el, style, rect, sel: describeElement(el) });
  }

  // Track siblings for z-index-tie
  const tieSeen = new Set<string>();

  for (const { el, style, rect, sel } of metaList) {
    const zRaw = style.zIndex;
    const zNum = zRaw && zRaw !== "auto" ? parseInt(zRaw, 10) : NaN;
    const isLayeredPos = ["fixed", "sticky", "absolute", "relative"].includes(style.position);
    const isFlexGrid = isFlexOrGridParent(el, getStyle);
    const hasExplicitZ = !Number.isNaN(zNum);
    const isTopLayer = isTopLayerElement(el);

    if (!isLayeredPos && !hasExplicitZ && !isTopLayer) continue;
    scannedCount++;

    // Rule 11: top-layer-ignores-z-index
    const topLayerSev = getRuleSeverity("top-layer-ignores-z-index", options.rules);
    if (topLayerSev && isTopLayer && hasExplicitZ) {
      traps.push(
        makeTrap("top-layer-ignores-z-index", topLayerSev, {
          selector: sel,
          zIndex: zNum,
          message: `${sel} is in the browser top layer and ignores z-index: ${zNum}.`,
          suggestion: "Remove z-index from top-layer modal/popover elements.",
        })
      );
    }

    // Rule 8: z-index-ineffective
    const ineffectiveSev = getRuleSeverity("z-index-ineffective", options.rules);
    if (
      ineffectiveSev &&
      hasExplicitZ &&
      (!style.position || style.position === "static") &&
      !isFlexGrid &&
      !isTopLayer
    ) {
      traps.push(
        makeTrap("z-index-ineffective", ineffectiveSev, {
          selector: sel,
          zIndex: zNum,
          message: `${sel} has z-index: ${zNum} on position: static (not a flex/grid item), so z-index has no effect.`,
          suggestion: "Add position: relative (or make it a flex/grid item) or remove z-index.",
        })
      );
    }

    // Rule 7: z-index-arms-race
    const armsSev = getRuleSeverity("z-index-arms-race", options.rules);
    if (armsSev && hasExplicitZ && zNum >= armsRaceThreshold) {
      traps.push(
        makeTrap("z-index-arms-race", armsSev, {
          selector: sel,
          zIndex: zNum,
          message: `${sel} uses inflated z-index: ${zNum} (>= ${armsRaceThreshold}).`,
          suggestion: "Replace arbitrary high z-index with a semantic layer token or fix the trapping parent.",
        })
      );
    }

    // Rule 6: z-index-scale-violation
    const scaleSev = getRuleSeverity("z-index-scale-violation", options.rules);
    if (scaleSev && Array.isArray(allowedZIndices) && hasExplicitZ && !allowedZIndices.includes(zNum)) {
      traps.push(
        makeTrap("z-index-scale-violation", scaleSev, {
          selector: sel,
          zIndex: zNum,
          message: `${sel} uses z-index: ${zNum}, which is not in allowedZIndices [${allowedZIndices.join(", ")}].`,
          suggestion: "Use a standard design-system z-index token from your scale.",
        })
      );
    }

    // Rule 10: sticky-no-offset
    const stickyOffsetSev = getRuleSeverity("sticky-no-offset", options.rules);
    if (stickyOffsetSev && style.position === "sticky" && !isPositionStickyOffsetSet(style)) {
      traps.push(
        makeTrap("sticky-no-offset", stickyOffsetSev, {
          selector: sel,
          message: `${sel} has position: sticky without top/right/bottom/left offset and will never stick.`,
          suggestion: "Set at least one inset offset such as top: 0.",
        })
      );
    }

    // Rule 4: invisible-click-blocker
    const blockerSev = getRuleSeverity("invisible-click-blocker", options.rules);
    const elOpacity = parseFloat(style.opacity);
    const isInvisible =
      (!Number.isNaN(elOpacity) && elOpacity <= blockerOpacityMax) ||
      (isTransparentColor(style.backgroundColor) &&
        (!style.borderWidth || style.borderWidth === "0px") &&
        isTransparentColor(style.color) &&
        el.children?.length === 0);

    const vw = typeof window !== "undefined" ? window.innerWidth || 1024 : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight || 768 : 768;
    const isLarge =
      (rect.width >= minBlockerSize.width && rect.height >= minBlockerSize.height) ||
      rect.width * rect.height >= vw * vh * 0.5;

    if (
      blockerSev &&
      (style.position === "fixed" || style.position === "absolute") &&
      isLarge &&
      isInvisible &&
      style.pointerEvents !== "none"
    ) {
      let blocksClicks = true;
      if (hitTest && typeof document !== "undefined" && typeof document.elementFromPoint === "function") {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        blocksClicks = Boolean(hit && (hit === el || el.contains?.(hit)));
      }
      if (blocksClicks) {
        traps.push(
          makeTrap("invisible-click-blocker", blockerSev, {
            selector: sel,
            rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
            message: `${sel} is a large visually invisible overlay (${Math.round(rect.width)}x${Math.round(rect.height)}) with pointer-events: ${style.pointerEvents || "auto"}.`,
            suggestion: "Set pointer-events: none when hidden or unmount the overlay.",
          })
        );
      }
    }

    // Walk ancestors
    let ancestor = getParentAcrossShadow(el);
    let fixedHijacked = false;
    let reportedStacking = false;
    let reportedFixedHijack = false;
    let reportedStickyBreak = false;
    let reportedNegHidden = false;
    let passedContainingBlock = false;

    while (ancestor) {
      const aTag = ancestor.tagName?.toLowerCase() ?? "";
      if (aTag === "html" || aTag === "body") break;

      const aStyle = getStyle(ancestor);
      if (!aStyle) {
        ancestor = getParentAcrossShadow(ancestor);
        continue;
      }

      const aSel = describeElement(ancestor);
      const triggers = getAllStackingContextTriggers(aStyle, ancestor);
      const firstTrigger = triggers[0] ?? null;

      // Rule 3: fixed-containing-block
      const hijackTrigger = triggers.find((t) => t.hijacksFixed);
      if (!reportedFixedHijack && style.position === "fixed" && hijackTrigger) {
        reportedFixedHijack = true;
        fixedHijacked = true;
        const fixedSev = getRuleSeverity("fixed-containing-block", options.rules);
        if (fixedSev) {
          traps.push(
            makeTrap("fixed-containing-block", fixedSev, {
              selector: sel,
              culpritSelector: aSel,
              cssProperty: hijackTrigger.property,
              cssValue: hijackTrigger.value,
              message: `${sel} (position: fixed) is hijacked by ${aSel} (${hijackTrigger.property}: ${hijackTrigger.value}).`,
              suggestion: `Move ${sel} to a Portal at document.body or remove ${hijackTrigger.property} from ${aSel}.`,
            })
          );
        }
      }

      // Rule 1: stacking-context
      const stackSev = getRuleSeverity("stacking-context", options.rules);
      if (
        stackSev &&
        !reportedStacking &&
        !isTopLayer &&
        hasExplicitZ &&
        zNum > 0 &&
        firstTrigger &&
        !(style.position === "fixed" && !hijackTrigger)
      ) {
        reportedStacking = true;
        traps.push(
          makeTrap("stacking-context", stackSev, {
            selector: sel,
            culpritSelector: aSel,
            cssProperty: firstTrigger.property,
            cssValue: firstTrigger.value,
            zIndex: zNum,
            message: `${sel} (z-index: ${zNum}) is trapped inside ${aSel} due to ${firstTrigger.property}: ${firstTrigger.value}.`,
            suggestion: `Render ${sel} in a Portal/top-layer or remove ${firstTrigger.property} from ${aSel}.`,
          })
        );
      }

      // Rule 9: negative-z-index-hidden
      const negSev = getRuleSeverity("negative-z-index-hidden", options.rules);
      if (negSev && !reportedNegHidden && hasExplicitZ && zNum < 0) {
        if (hasOpaqueBackground(aStyle) && !firstTrigger) {
          reportedNegHidden = true;
          traps.push(
            makeTrap("negative-z-index-hidden", negSev, {
              selector: sel,
              culpritSelector: aSel,
              zIndex: zNum,
              message: `${sel} (z-index: ${zNum}) is painted behind opaque ancestor ${aSel} and may be invisible.`,
              suggestion: `Add isolation: isolate on ${aSel} or use a non-negative z-index.`,
            })
          );
        }
      }

      // Rule 2 & Rule 5: overflow-clip & sticky-overflow-break
      const overflowVals = [aStyle.overflow, aStyle.overflowX, aStyle.overflowY];
      const clips = overflowVals.some((v) => v === "hidden" || v === "clip");
      const breaksSticky = overflowVals.some((v) =>
        ["hidden", "clip", "auto", "scroll"].includes(v)
      );

      const stickyBreakSev = getRuleSeverity("sticky-overflow-break", options.rules);
      if (stickyBreakSev && !reportedStickyBreak && style.position === "sticky" && breaksSticky) {
        const isIntendedScroller =
          stickyScrollerSelector &&
          typeof ancestor.matches === "function" &&
          ancestor.matches(stickyScrollerSelector);
        if (!isIntendedScroller) {
          reportedStickyBreak = true;
          const culpritOv =
            overflowVals.find((v) => ["hidden", "clip", "auto", "scroll"].includes(v)) ?? "hidden";
          traps.push(
            makeTrap("sticky-overflow-break", stickyBreakSev, {
              selector: sel,
              culpritSelector: aSel,
              cssProperty: "overflow",
              cssValue: culpritOv,
              message: `${sel} (position: sticky) cannot stick because ${aSel} has overflow: ${culpritOv}.`,
              suggestion: `Change overflow: ${culpritOv} on ${aSel} to overflow: clip (if non-scrolling) or move ${sel} outside.`,
            })
          );
        }
      }

      const ovSev = getRuleSeverity("overflow-clip", options.rules);
      const canClipAbsolute = style.position === "absolute" && !passedContainingBlock;
      const canClipFixed = style.position === "fixed" && fixedHijacked;
      const canClipFlow = style.position === "relative" || style.position === "sticky";

      if (ovSev && clips && (canClipAbsolute || canClipFixed || canClipFlow)) {
        const aRect = getRect(ancestor);
        const isOverflowing =
          rect.top < aRect.top - clipTolerancePx ||
          rect.left < aRect.left - clipTolerancePx ||
          rect.right > aRect.right + clipTolerancePx ||
          rect.bottom > aRect.bottom + clipTolerancePx;

        if (isOverflowing) {
          traps.push(
            makeTrap("overflow-clip", ovSev, {
              selector: sel,
              culpritSelector: aSel,
              cssProperty: "overflow",
              cssValue: aStyle.overflow || aStyle.overflowY || aStyle.overflowX || "hidden",
              message: `${sel} (${style.position}) is clipped by ${aSel} (overflow: ${aStyle.overflow || "hidden"}).`,
              suggestion: `Move ${sel} outside ${aSel} using a Portal or switch overflow to visible.`,
            })
          );
        }
      }

      if (
        style.position === "absolute" &&
        (aStyle.position !== "static" || Boolean(hijackTrigger))
      ) {
        passedContainingBlock = true;
      }

      ancestor = getParentAcrossShadow(ancestor);
    }

    // Rule 12: z-index-tie (overlapping siblings with equal explicit z-index)
    const tieSev = getRuleSeverity("z-index-tie", options.rules);
    if (tieSev && hasExplicitZ && el.parentElement) {
      for (const peer of metaList) {
        if (peer.el === el || peer.el.parentElement !== el.parentElement) continue;
        const pZ = peer.style.zIndex && peer.style.zIndex !== "auto" ? parseInt(peer.style.zIndex, 10) : NaN;
        if (pZ === zNum && rectsOverlap(rect, peer.rect)) {
          const pairKey = [sel, peer.sel].sort().join("|");
          if (!tieSeen.has(pairKey)) {
            tieSeen.add(pairKey);
            traps.push(
              makeTrap("z-index-tie", tieSev, {
                selector: sel,
                culpritSelector: peer.sel,
                zIndex: zNum,
                message: `${sel} and sibling ${peer.sel} overlap with equal z-index: ${zNum}; paint order depends on DOM order.`,
                suggestion: "Assign distinct z-index layers if one should always sit above the other.",
              })
            );
          }
        }
      }
    }
  }

  // Custom rules
  if (Array.isArray(options.customRules)) {
    for (const rule of options.customRules) {
      const found = rule.check({ elements, getStyle, getRect, describeElement });
      for (const t of found) traps.push(t);
    }
  }

  const byType = {} as Record<RuleId, number>;
  for (const id of Object.keys(RULES) as RuleId[]) byType[id] = 0;
  for (const t of traps) byType[t.type] = (byType[t.type] ?? 0) + 1;

  return {
    version: VERSION,
    scannedCount,
    truncated,
    durationMs: Date.now() - started,
    summary: {
      total: traps.length,
      error: traps.filter((t) => t.severity === "error").length,
      warning: traps.filter((t) => t.severity === "warning").length,
      info: traps.filter((t) => t.severity === "info").length,
      byType,
    },
    traps,
    notes,
  };
}

export function getStackingTree(
  root?: Element | Document | ShadowRoot,
  options: ScanOptions = {}
): StackingContextNode[] {
  const targetRoot =
    root || (typeof document !== "undefined" ? document.body || document.documentElement : null);
  if (!targetRoot) {
    throw new ZTrapError("NO_ROOT", "getStackingTree requires a DOM root element or global document.");
  }

  const ignoreSelectors = options.ignoreSelectors ?? DEFAULT_OPTIONS.ignoreSelectors;
  const getStyle = options.getStyle ?? ((el: Element) => window.getComputedStyle(el));
  const { elements } = collectDomElements(targetRoot, {
    includeShadowDom: options.includeShadowDom ?? true,
    includeIframes: options.includeIframes ?? true,
    maxElements: options.maxElements ?? DEFAULT_OPTIONS.maxElements,
  });

  const contexts: StackingContextNode[] = [];
  const contextSet = new Set<Element>();

  for (const el of elements) {
    if (isIgnored(el, ignoreSelectors)) continue;
    const style = getStyle(el);
    if (!style || style.display === "none") continue;
    const trigger = getStackingContextTrigger(style, el);
    if (trigger) {
      contextSet.add(el);
      let depth = 0;
      let parentSelector: string | null = null;
      let p = getParentAcrossShadow(el);
      while (p) {
        if (contextSet.has(p)) {
          if (parentSelector === null) parentSelector = describeElement(p);
          depth++;
        }
        p = getParentAcrossShadow(p);
      }
      contexts.push({
        selector: describeElement(el),
        zIndex: style.zIndex || "auto",
        cssProperty: trigger.property,
        cssValue: trigger.value,
        depth,
        parentSelector,
      });
    }
  }

  return contexts;
}

export function explainElement(el: Element, options: ScanOptions = {}): ElementExplanation {
  const getStyle = options.getStyle ?? ((e: Element) => window.getComputedStyle(e));
  const style = getStyle(el);
  const triggers = getAllStackingContextTriggers(style, el).map((t) => ({
    property: t.property,
    value: t.value,
  }));

  const ancestors: ElementExplanation["ancestors"] = [];
  let cur = getParentAcrossShadow(el);
  while (cur) {
    const aStyle = getStyle(cur);
    if (aStyle) {
      const aTriggers = getAllStackingContextTriggers(aStyle, cur);
      const ov = aStyle.overflow || aStyle.overflowY || aStyle.overflowX || "visible";
      ancestors.push({
        selector: describeElement(cur),
        triggers: aTriggers.map((t) => ({ property: t.property, value: t.value })),
        overflow: ov,
        clips: ov === "hidden" || ov === "clip",
        hijacksFixed: aTriggers.some((t) => Boolean(t.hijacksFixed)),
      });
    }
    cur = getParentAcrossShadow(cur);
  }

  return {
    selector: describeElement(el),
    createsStackingContext: triggers.length > 0,
    triggers,
    ancestors,
  };
}

export function highlightZTraps(
  report: ZTrapReport,
  root: Element | Document | ShadowRoot = document,
  options: HighlightOptions = {}
): () => void {
  const includeInfo = options.includeInfo ?? false;
  const colors = {
    error: options.colors?.error ?? "#dc2626",
    warning: options.colors?.warning ?? "#d97706",
    info: options.colors?.info ?? "#2563eb",
  };

  const { elements } = collectDomElements(root, {
    includeShadowDom: true,
    includeIframes: true,
    maxElements: 50000,
  });
  const bySelector = new Map<string, Element>();
  for (const el of elements) {
    const d = describeElement(el);
    if (!bySelector.has(d)) bySelector.set(d, el);
  }

  for (const trap of report.traps) {
    if (!includeInfo && trap.severity === "info") continue;
    const el = bySelector.get(trap.selector) as (Element & { style?: CSSStyleDeclaration; dataset?: DOMStringMap }) | undefined;
    if (el?.style) {
      if (el.dataset) el.dataset.zTrapPrevOutline = el.style.outline || "";
      el.style.outline = `2px dashed ${colors[trap.severity]}`;
      el.setAttribute("data-z-trap-highlight", trap.type);
    }
  }

  return () => clearZTrapHighlights(root);
}

export function clearZTrapHighlights(root: Element | Document | ShadowRoot = document): void {
  if (typeof (root as ParentNode).querySelectorAll !== "function") return;
  for (const el of (root as ParentNode).querySelectorAll("[data-z-trap-highlight]")) {
    const htmlEl = el as Element & { style?: CSSStyleDeclaration; dataset?: DOMStringMap };
    if (htmlEl.style && htmlEl.dataset && "zTrapPrevOutline" in htmlEl.dataset) {
      htmlEl.style.outline = htmlEl.dataset.zTrapPrevOutline ?? "";
      delete htmlEl.dataset.zTrapPrevOutline;
    }
    el.removeAttribute("data-z-trap-highlight");
  }
}

export function observeZTraps(
  root: Element,
  options: ScanOptions,
  callback: (report: ZTrapReport) => void
): { disconnect(): void } {
  let scheduled = false;
  const run = () => {
    scheduled = false;
    callback(scanZTraps(root, options));
  };

  const observer = new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(run);
      } else {
        setTimeout(run, 16);
      }
    }
  });

  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "class", "hidden"],
  });

  return {
    disconnect() {
      observer.disconnect();
    },
  };
}

export function diffReports(
  before: ZTrapReport,
  after: ZTrapReport
): { added: Trap[]; removed: Trap[]; unchanged: Trap[] } {
  const beforeIds = new Set(before.traps.map((t) => t.id));
  const afterIds = new Set(after.traps.map((t) => t.id));

  return {
    added: after.traps.filter((t) => !beforeIds.has(t.id)),
    removed: before.traps.filter((t) => !afterIds.has(t.id)),
    unchanged: after.traps.filter((t) => beforeIds.has(t.id)),
  };
}

export function createBaseline(report: ZTrapReport): Baseline {
  return {
    version: VERSION,
    createdAt: new Date().toISOString(),
    ids: Array.from(new Set(report.traps.map((t) => t.id))),
  };
}

export function applyBaseline(report: ZTrapReport, baseline: Baseline): ZTrapReport {
  const ignored = new Set(baseline.ids);
  const traps = report.traps.filter((t) => !ignored.has(t.id));
  const byType = { ...report.summary.byType };
  for (const k of Object.keys(byType) as RuleId[]) byType[k] = 0;
  for (const t of traps) byType[t.type] = (byType[t.type] ?? 0) + 1;

  return {
    ...report,
    traps,
    summary: {
      total: traps.length,
      error: traps.filter((t) => t.severity === "error").length,
      warning: traps.filter((t) => t.severity === "warning").length,
      info: traps.filter((t) => t.severity === "info").length,
      byType,
    },
  };
}
