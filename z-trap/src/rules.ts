import type { ActiveSeverity, RuleId } from "./types.js";

export const VERSION = "1.1.0";

export interface RuleMeta {
  id: RuleId;
  defaultSeverity: ActiveSeverity;
  description: string;
  docsAnchor: string;
}

export const RULES: Record<RuleId, RuleMeta> = {
  "stacking-context": {
    id: "stacking-context",
    defaultSeverity: "error",
    description:
      "Element with z-index is trapped inside an ancestor stacking context and cannot rise above overlapping outsiders.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#stacking-context",
  },
  "overflow-clip": {
    id: "overflow-clip",
    defaultSeverity: "error",
    description:
      "Positioned element extends outside an overflow: hidden/clip ancestor that clips it.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#overflow-clip",
  },
  "fixed-containing-block": {
    id: "fixed-containing-block",
    defaultSeverity: "error",
    description:
      "position: fixed element has its containing block hijacked by an ancestor transform, filter, perspective, or contain.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#fixed-containing-block",
  },
  "invisible-click-blocker": {
    id: "invisible-click-blocker",
    defaultSeverity: "error",
    description:
      "Large visually invisible overlay intercepts pointer events over interactive elements.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#invisible-click-blocker",
  },
  "sticky-overflow-break": {
    id: "sticky-overflow-break",
    defaultSeverity: "warning",
    description:
      "position: sticky element cannot stick because an ancestor has overflow: hidden/clip/auto/scroll.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#sticky-overflow-break",
  },
  "z-index-scale-violation": {
    id: "z-index-scale-violation",
    defaultSeverity: "warning",
    description: "Element z-index is not in the configured allowedZIndices scale.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#z-index-scale-violation",
  },
  "z-index-arms-race": {
    id: "z-index-arms-race",
    defaultSeverity: "warning",
    description: "Element uses an inflated z-index (>= armsRaceThreshold).",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#z-index-arms-race",
  },
  "z-index-ineffective": {
    id: "z-index-ineffective",
    defaultSeverity: "warning",
    description: "z-index on a static non-flex/non-grid element has no effect.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#z-index-ineffective",
  },
  "negative-z-index-hidden": {
    id: "negative-z-index-hidden",
    defaultSeverity: "warning",
    description:
      "Negative z-index paints behind an opaque-background ancestor in the same stacking context.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#negative-z-index-hidden",
  },
  "sticky-no-offset": {
    id: "sticky-no-offset",
    defaultSeverity: "warning",
    description: "position: sticky element has no top/right/bottom/left offset and will never stick.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#sticky-no-offset",
  },
  "top-layer-ignores-z-index": {
    id: "top-layer-ignores-z-index",
    defaultSeverity: "info",
    description: "Top-layer element (modal <dialog>, popover, fullscreen) ignores z-index.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#top-layer-ignores-z-index",
  },
  "z-index-tie": {
    id: "z-index-tie",
    defaultSeverity: "info",
    description:
      "Overlapping siblings in the same stacking context share equal z-index and depend on DOM order.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#z-index-tie",
  },
  "cross-origin-frame-skipped": {
    id: "cross-origin-frame-skipped",
    defaultSeverity: "info",
    description: "Cross-origin <iframe> could not be scanned.",
    docsAnchor: "https://github.com/princebhut07/dev-packages/blob/main/z-trap/docs/RULES.md#cross-origin-frame-skipped",
  },
};

export const DEFAULT_OPTIONS = {
  armsRaceThreshold: 999,
  allowedZIndices: null as number[] | null,
  ignoreSelectors: [] as string[],
  includeShadowDom: true,
  includeIframes: true,
  skipHidden: true,
  clipTolerancePx: 1,
  minBlockerSize: { width: 300, height: 300 },
  blockerOpacityMax: 0.01,
  hitTest: true,
  stickyScrollerSelector: null as string | null,
  maxElements: 50000,
};
