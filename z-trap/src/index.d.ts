export type TrapType =
  | "stacking-context"
  | "overflow-clip"
  | "fixed-containing-block"
  | "sticky-overflow-break"
  | "invisible-click-blocker"
  | "z-index-scale-violation"
  | "z-index-arms-race";

export interface ZTrap {
  type: TrapType;
  severity: "error" | "warning";
  element: {
    selector: string;
    tag: string;
    zIndex: string;
    position: string;
  };
  ancestor: {
    selector: string;
    tag: string;
    cssProperty: string;
    cssValue: string;
    reason: string;
  } | null;
  message: string;
  fix: string;
}

export interface ZTrapReport {
  scannedCount: number;
  summary: {
    total: number;
    errors: number;
    warnings: number;
    stackingContext: number;
    overflowClip: number;
    fixedContainingBlock: number;
    stickyOverflowBreak: number;
    invisibleClickBlocker: number;
    scaleViolation: number;
    armsRace: number;
  };
  traps: ZTrap[];
}

export interface StackingContextNode {
  selector: string;
  zIndex: string;
  cssProperty: string;
  cssValue: string;
  depth: number;
  parentSelector: string | null;
}

export interface ScanOptions {
  armsRaceThreshold?: number;
  allowedZIndices?: number[] | null;
  ignoreSelectors?: string[];
  getStyle?: (el: Element) => CSSStyleDeclaration;
}

export function describeElement(el: Element): string;
export function getStackingContextTrigger(
  style: CSSStyleDeclaration
): { cssProperty: string; cssValue: string; reason: string; hijacksFixed: boolean } | null;
export function scanZTraps(root?: ParentNode, options?: ScanOptions): ZTrapReport;
export function getStackingTree(root?: ParentNode, options?: ScanOptions): StackingContextNode[];
export function highlightZTraps(report: ZTrapReport, root?: ParentNode): number;
export function clearZTrapHighlights(root?: ParentNode): void;
export function formatTrapReport(report: ZTrapReport): string;
