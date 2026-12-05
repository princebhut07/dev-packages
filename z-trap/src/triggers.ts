export interface StackingTrigger {
  id: string;
  property: string;
  hijacksFixed?: boolean;
  test: (style: CSSStyleDeclaration, el?: Element) => boolean;
  describe: (style: CSSStyleDeclaration, el?: Element) => string;
}

const WILL_CHANGE_PROPS = new Set([
  "transform",
  "opacity",
  "filter",
  "backdrop-filter",
  "perspective",
  "clip-path",
  "mask",
  "mask-image",
  "isolation",
  "mix-blend-mode",
  "translate",
  "rotate",
  "scale",
  "contain",
  "z-index",
  "position",
]);

function isFlexOrGridChild(el?: Element): boolean {
  const parent = el?.parentElement;
  if (!parent || typeof globalThis.getComputedStyle !== "function") return false;
  try {
    const pStyle = globalThis.getComputedStyle(parent);
    return (
      pStyle.display === "flex" ||
      pStyle.display === "inline-flex" ||
      pStyle.display === "grid" ||
      pStyle.display === "inline-grid"
    );
  } catch {
    return false;
  }
}

export function isTopLayerElement(el?: Element): boolean {
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  if (tag === "dialog" && el.hasAttribute?.("open")) return true;
  if (el.hasAttribute?.("popover") && typeof el.matches === "function") {
    try {
      if (el.matches(":popover-open")) return true;
    } catch {
      // ignore unsupported pseudo
    }
  }
  if (typeof globalThis.document !== "undefined" && globalThis.document.fullscreenElement === el) {
    return true;
  }
  return false;
}

export const STACKING_CONTEXT_TRIGGERS: StackingTrigger[] = [
  {
    id: "root",
    property: "root",
    test: (_style, el) => el?.tagName?.toLowerCase() === "html",
    describe: () => "html",
  },
  {
    id: "fixed-sticky",
    property: "position",
    test: (style) => style.position === "fixed" || style.position === "sticky",
    describe: (style) => style.position,
  },
  {
    id: "positioned-z",
    property: "position + z-index",
    test: (style) =>
      (style.position === "relative" || style.position === "absolute") &&
      style.zIndex !== "auto" &&
      style.zIndex !== "",
    describe: (style) => `${style.position} (z-index: ${style.zIndex})`,
  },
  {
    id: "flex-grid-z",
    property: "flex/grid + z-index",
    test: (style, el) =>
      style.zIndex !== "auto" && style.zIndex !== "" && isFlexOrGridChild(el),
    describe: (style) => `z-index: ${style.zIndex}`,
  },
  {
    id: "opacity",
    property: "opacity",
    test: (style) => {
      const op = parseFloat(style.opacity);
      return !Number.isNaN(op) && op < 1;
    },
    describe: (style) => String(style.opacity),
  },
  {
    id: "mix-blend-mode",
    property: "mix-blend-mode",
    test: (style) => Boolean(style.mixBlendMode && style.mixBlendMode !== "normal"),
    describe: (style) => style.mixBlendMode,
  },
  {
    id: "transform",
    property: "transform",
    hijacksFixed: true,
    test: (style) => Boolean(style.transform && style.transform !== "none"),
    describe: (style) => style.transform,
  },
  {
    id: "translate",
    property: "translate",
    hijacksFixed: true,
    test: (style) => {
      const v = (style as unknown as Record<string, string>).translate;
      return Boolean(v && v !== "none");
    },
    describe: (style) => (style as unknown as Record<string, string>).translate || "none",
  },
  {
    id: "rotate",
    property: "rotate",
    hijacksFixed: true,
    test: (style) => {
      const v = (style as unknown as Record<string, string>).rotate;
      return Boolean(v && v !== "none");
    },
    describe: (style) => (style as unknown as Record<string, string>).rotate || "none",
  },
  {
    id: "scale",
    property: "scale",
    hijacksFixed: true,
    test: (style) => {
      const v = (style as unknown as Record<string, string>).scale;
      return Boolean(v && v !== "none");
    },
    describe: (style) => (style as unknown as Record<string, string>).scale || "none",
  },
  {
    id: "filter",
    property: "filter",
    hijacksFixed: true,
    test: (style) => Boolean(style.filter && style.filter !== "none"),
    describe: (style) => style.filter,
  },
  {
    id: "backdrop-filter",
    property: "backdrop-filter",
    hijacksFixed: true,
    test: (style) => {
      const s = style as unknown as Record<string, string>;
      return Boolean(
        (style.backdropFilter && style.backdropFilter !== "none") ||
          (s.webkitBackdropFilter && s.webkitBackdropFilter !== "none")
      );
    },
    describe: (style) =>
      style.backdropFilter ||
      (style as unknown as Record<string, string>).webkitBackdropFilter ||
      "none",
  },
  {
    id: "perspective",
    property: "perspective",
    hijacksFixed: true,
    test: (style) => Boolean(style.perspective && style.perspective !== "none"),
    describe: (style) => style.perspective,
  },
  {
    id: "clip-path",
    property: "clip-path",
    test: (style) => Boolean(style.clipPath && style.clipPath !== "none"),
    describe: (style) => style.clipPath,
  },
  {
    id: "mask",
    property: "mask",
    test: (style) => {
      const s = style as unknown as Record<string, string>;
      return Boolean(
        (s.mask && s.mask !== "none") ||
          (s.maskImage && s.maskImage !== "none") ||
          (s.maskBorder && s.maskBorder !== "none") ||
          (s.webkitMask && s.webkitMask !== "none") ||
          (s.webkitMaskImage && s.webkitMaskImage !== "none")
      );
    },
    describe: (style) => {
      const s = style as unknown as Record<string, string>;
      return s.mask || s.maskImage || s.webkitMaskImage || s.webkitMask || "none";
    },
  },
  {
    id: "isolation",
    property: "isolation",
    test: (style) => style.isolation === "isolate",
    describe: (style) => style.isolation,
  },
  {
    id: "contain",
    property: "contain",
    hijacksFixed: true,
    test: (style) => Boolean(style.contain && /\b(layout|paint|strict|content)\b/.test(style.contain)),
    describe: (style) => style.contain,
  },
  {
    id: "container-type",
    property: "container-type",
    hijacksFixed: true,
    test: (style) => {
      const v = (style as unknown as Record<string, string>).containerType;
      return Boolean(v && /\b(size|inline-size)\b/.test(v));
    },
    describe: (style) => (style as unknown as Record<string, string>).containerType || "normal",
  },
  {
    id: "content-visibility",
    property: "content-visibility",
    hijacksFixed: true,
    test: (style) => {
      const v = (style as unknown as Record<string, string>).contentVisibility;
      return Boolean(v && (v === "auto" || v === "hidden"));
    },
    describe: (style) => (style as unknown as Record<string, string>).contentVisibility || "visible",
  },
  {
    id: "will-change",
    property: "will-change",
    hijacksFixed: true,
    test: (style) => {
      if (!style.willChange || style.willChange === "auto") return false;
      return style.willChange
        .split(",")
        .map((p) => p.trim())
        .some((p) => WILL_CHANGE_PROPS.has(p));
    },
    describe: (style) => style.willChange,
  },
  {
    id: "webkit-overflow-scrolling",
    property: "-webkit-overflow-scrolling",
    test: (style) =>
      (style as unknown as Record<string, string>).webkitOverflowScrolling === "touch",
    describe: () => "touch",
  },
  {
    id: "view-transition-name",
    property: "view-transition-name",
    test: (style) => {
      const v = (style as unknown as Record<string, string>).viewTransitionName;
      return Boolean(v && v !== "none");
    },
    describe: (style) => (style as unknown as Record<string, string>).viewTransitionName || "none",
  },
];

export function getAllStackingContextTriggers(
  style: CSSStyleDeclaration,
  el?: Element
): Array<{ property: string; value: string; hijacksFixed?: boolean }> {
  if (!style || isTopLayerElement(el)) return [];
  const matches: Array<{ property: string; value: string; hijacksFixed?: boolean }> = [];
  for (const trigger of STACKING_CONTEXT_TRIGGERS) {
    if (trigger.test(style, el)) {
      matches.push({
        property: trigger.property,
        value: trigger.describe(style, el),
        hijacksFixed: Boolean(trigger.hijacksFixed),
      });
    }
  }
  return matches;
}

export function getStackingContextTrigger(
  style: CSSStyleDeclaration,
  el?: Element
): { property: string; value: string; hijacksFixed?: boolean } | null {
  const all = getAllStackingContextTriggers(style, el);
  return all[0] ?? null;
}
