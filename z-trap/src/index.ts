export {
  describeElement,
  scanZTraps,
  getStackingTree,
  explainElement,
  highlightZTraps,
  clearZTrapHighlights,
  observeZTraps,
  diffReports,
  createBaseline,
  applyBaseline,
} from "./core.js";

export {
  STACKING_CONTEXT_TRIGGERS,
  getStackingContextTrigger,
  getAllStackingContextTriggers,
} from "./triggers.js";

export { RULES, DEFAULT_OPTIONS, VERSION } from "./rules.js";

export {
  formatTrapReport,
  toSarif,
  toJUnit,
  toMarkdown,
  toGitHubAnnotations,
} from "./reporters.js";

export { defineConfig, loadConfig, validateConfig } from "./config.js";

export { ZTrapError } from "./types.js";
export type {
  RuleId,
  TrapType,
  RuleSeverity,
  ActiveSeverity,
  Trap,
  ZTrapReport,
  StackingContextNode,
  ElementExplanation,
  ScanOptions,
  HighlightOptions,
  Baseline,
  ZTrapConfig,
  CustomRule,
  CustomRuleContext,
} from "./types.js";
