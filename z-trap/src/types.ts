export type RuleSeverity = "off" | "info" | "warning" | "error";
export type ActiveSeverity = "info" | "warning" | "error";

export type RuleId =
  | "stacking-context"
  | "overflow-clip"
  | "fixed-containing-block"
  | "invisible-click-blocker"
  | "sticky-overflow-break"
  | "z-index-scale-violation"
  | "z-index-arms-race"
  | "z-index-ineffective"
  | "negative-z-index-hidden"
  | "sticky-no-offset"
  | "top-layer-ignores-z-index"
  | "z-index-tie"
  | "cross-origin-frame-skipped";

export type TrapType = RuleId;

export class ZTrapError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ZTrapError";
    this.code = code;
  }
}

export interface RectLike {
  x: number;
  y: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Trap {
  id: string;
  type: RuleId;
  severity: ActiveSeverity;
  message: string;
  selector: string;
  culpritSelector?: string;
  cssProperty?: string;
  cssValue?: string;
  zIndex?: number;
  blockedBy?: string[];
  rect?: { x: number; y: number; width: number; height: number };
  suggestion: string;
  docs: string;
  viewport?: string;
}

export interface ZTrapReport {
  version: string;
  scannedCount: number;
  truncated: boolean;
  durationMs: number;
  summary: {
    total: number;
    error: number;
    warning: number;
    info: number;
    byType: Record<RuleId, number>;
  };
  traps: Trap[];
  notes: string[];
}

export interface StackingContextNode {
  selector: string;
  zIndex: string;
  cssProperty: string;
  cssValue: string;
  depth: number;
  parentSelector: string | null;
}

export interface ElementExplanation {
  selector: string;
  createsStackingContext: boolean;
  triggers: Array<{ property: string; value: string }>;
  ancestors: Array<{
    selector: string;
    triggers: Array<{ property: string; value: string }>;
    overflow: string;
    clips: boolean;
    hijacksFixed: boolean;
  }>;
}

export interface CustomRuleContext {
  elements: Element[];
  getStyle: (el: Element) => CSSStyleDeclaration;
  getRect: (el: Element) => RectLike;
  describeElement: (el: Element) => string;
}

export interface CustomRule {
  id: string;
  severity?: ActiveSeverity;
  check: (ctx: CustomRuleContext) => Trap[];
}

export interface ScanOptions {
  armsRaceThreshold?: number;
  allowedZIndices?: number[] | null;
  ignoreSelectors?: string[];
  getStyle?: (el: Element) => CSSStyleDeclaration;
  getRect?: (el: Element) => RectLike;
  rules?: Partial<Record<RuleId, RuleSeverity>>;
  customRules?: CustomRule[];
  includeShadowDom?: boolean;
  includeIframes?: boolean;
  skipHidden?: boolean;
  clipTolerancePx?: number;
  minBlockerSize?: { width: number; height: number };
  blockerOpacityMax?: number;
  hitTest?: boolean;
  stickyScrollerSelector?: string | null;
  maxElements?: number;
  signal?: AbortSignal;
}

export interface HighlightOptions {
  colors?: Partial<Record<ActiveSeverity, string>>;
  labels?: boolean;
  includeInfo?: boolean;
}

export interface Baseline {
  version: string;
  createdAt: string;
  ids: string[];
}

export interface ZTrapConfig {
  urls?: string[];
  threshold?: number;
  scale?: number[];
  ignore?: string[];
  rules?: Partial<Record<RuleId, RuleSeverity>>;
  failOn?: RuleSeverity;
  viewports?: string[];
  wait?: number;
  timeout?: number;
  format?: "text" | "json" | "sarif" | "junit" | "markdown" | "github";
}
