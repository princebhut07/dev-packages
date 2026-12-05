import {
  clearZTrapHighlights,
  explainElement,
  getStackingTree,
  highlightZTraps,
  observeZTraps,
  scanZTraps,
} from "./core.js";
import { formatTrapReport } from "./reporters.js";

export interface ZTrapBrowserAPI {
  scan: typeof scanZTraps;
  tree: typeof getStackingTree;
  highlight: typeof highlightZTraps;
  clear: typeof clearZTrapHighlights;
  observe: typeof observeZTraps;
  explain: typeof explainElement;
  format: typeof formatTrapReport;
}

const api: ZTrapBrowserAPI = {
  scan: scanZTraps,
  tree: getStackingTree,
  highlight: highlightZTraps,
  clear: clearZTrapHighlights,
  observe: observeZTraps,
  explain: explainElement,
  format: formatTrapReport,
};

if (typeof globalThis !== "undefined") {
  (globalThis as unknown as { ZTrap?: ZTrapBrowserAPI }).ZTrap = api;
}

export default api;
export {
  scanZTraps,
  getStackingTree,
  highlightZTraps,
  clearZTrapHighlights,
  observeZTraps,
  explainElement,
  formatTrapReport,
};
