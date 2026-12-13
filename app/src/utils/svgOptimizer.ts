import type { OptimizeOptions, PrettifyOptions } from "../types";

type SvgoModule = typeof import("svgo/dist/svgo.browser.js");
let svgoPromise: Promise<SvgoModule> | null = null;

function loadSvgo(): Promise<SvgoModule> {
  if (!svgoPromise) {
    svgoPromise = import("svgo/dist/svgo.browser.js");
  }
  return svgoPromise;
}

export interface SvgoPluginDef {
  id: string;
  label: string;
  defaultEnabled: boolean;
}

export const SVGO_PLUGINS: SvgoPluginDef[] = [
  { id: "removeDoctype", label: "Remove doctype", defaultEnabled: true },
  { id: "removeXMLProcInst", label: "Remove XML processing instructions", defaultEnabled: true },
  { id: "removeComments", label: "Remove comments", defaultEnabled: true },
  { id: "removeMetadata", label: "Remove <metadata>", defaultEnabled: true },
  { id: "removeEditorsNSData", label: "Remove editors data", defaultEnabled: true },
  { id: "cleanupAttrs", label: "Clean up attributes", defaultEnabled: true },
  { id: "mergeStyles", label: "Merge styles", defaultEnabled: true },
  { id: "inlineStyles", label: "Inline styles", defaultEnabled: true },
  { id: "minifyStyles", label: "Minify styles", defaultEnabled: true },
  { id: "cleanupIds", label: "Clean up IDs", defaultEnabled: true },
  { id: "removeUselessDefs", label: "Remove <defs> w/out <id>", defaultEnabled: true },
  { id: "cleanupNumericValues", label: "Round numeric values", defaultEnabled: true },
  { id: "cleanupListOfValues", label: "Round numeric values in lists", defaultEnabled: false },
  { id: "convertColors", label: "Convert colors to short hex", defaultEnabled: true },
  { id: "removeUnknownsAndDefaults", label: "Remove unknown content", defaultEnabled: true },
  { id: "removeNonInheritableGroupAttrs", label: "Remove non-inheritable groups", defaultEnabled: true },
  { id: "removeUselessStrokeAndFill", label: "Remove unused stroke & fill", defaultEnabled: true },
  { id: "removeViewBox", label: "Remove viewBox", defaultEnabled: false },
  { id: "removeDimensions", label: "Remove dimensions (W/H)", defaultEnabled: false },
  { id: "cleanupEnableBackground", label: "Clean up enable-background", defaultEnabled: true },
  { id: "removeHiddenElems", label: "Remove hidden elements", defaultEnabled: true },
  { id: "removeEmptyText", label: "Remove empty text", defaultEnabled: true },
  { id: "convertShapeToPath", label: "Convert shapes to paths", defaultEnabled: true },
  { id: "moveElemsAttrsToGroup", label: "Move element attrs to groups", defaultEnabled: true },
  { id: "moveGroupAttrsToElems", label: "Move group attrs to elements", defaultEnabled: true },
  { id: "collapseGroups", label: "Collapse groups", defaultEnabled: true },
  { id: "convertPathData", label: "Convert path data", defaultEnabled: true },
  { id: "convertTransform", label: "Convert transforms", defaultEnabled: true },
  { id: "removeEmptyAttrs", label: "Remove empty attributes", defaultEnabled: true },
  { id: "removeEmptyContainers", label: "Remove empty containers", defaultEnabled: true },
  { id: "mergePaths", label: "Merge paths", defaultEnabled: true },
  { id: "removeUnusedNS", label: "Remove unused namespaces", defaultEnabled: true },
  { id: "sortAttrs", label: "Sort attributes", defaultEnabled: false },
  { id: "sortDefsChildren", label: "Sort children of <defs>", defaultEnabled: true },
  { id: "removeTitle", label: "Remove <title>", defaultEnabled: false },
  { id: "removeDesc", label: "Remove <desc>", defaultEnabled: true },
  { id: "removeScriptElement", label: "Remove <script>", defaultEnabled: false },
  { id: "removeStyleElement", label: "Remove <style>", defaultEnabled: false },
  { id: "reusePaths", label: "Reuse paths", defaultEnabled: false },
];

export function createDefaultOptimizeOptions(): OptimizeOptions {
  const plugins: Record<string, boolean> = {};
  for (const p of SVGO_PLUGINS) {
    plugins[p.id] = p.defaultEnabled;
  }
  return {
    floatPrecision: 2,
    plugins,
  };
}

export function createDefaultPrettifyOptions(): PrettifyOptions {
  return {
    indent: "2",
    shortTags: true,
  };
}

export async function runSvgoOptimizeAsync(
  svgText: string,
  options: OptimizeOptions
): Promise<string> {
  const activePlugins: Array<{ name: string; params?: Record<string, unknown> }> = [];
  for (const def of SVGO_PLUGINS) {
    if (options.plugins[def.id]) {
      if (
        def.id === "cleanupNumericValues" ||
        def.id === "convertPathData" ||
        def.id === "convertTransform" ||
        def.id === "cleanupListOfValues"
      ) {
        activePlugins.push({
          name: def.id,
          params: { floatPrecision: options.floatPrecision },
        });
      } else {
        activePlugins.push({ name: def.id });
      }
    }
  }

  try {
    const { optimize } = await loadSvgo();
    const result = optimize(svgText, {
      multipass: true,
      floatPrecision: options.floatPrecision,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      plugins: activePlugins as any,
    });
    return result.data || svgText;
  } catch {
    return svgText;
  }
}

function getIndentUnit(indent: PrettifyOptions["indent"]): string {
  if (indent === "4") return "    ";
  if (indent === "tab") return "\t";
  return "  ";
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function formatNode(node: Node, depth: number, indentUnit: string, shortTags: boolean): string {
  const pad = indentUnit.repeat(depth);

  if (node.nodeType === Node.COMMENT_NODE) {
    const text = (node.textContent || "").trim();
    return `${pad}<!-- ${text} -->`;
  }

  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent || "").trim();
    return text ? `${pad}${text}` : "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const el = node as Element;
  const tag = el.tagName;
  const attrs = Array.from(el.attributes)
    .map((a) => `${a.name}="${escapeAttr(a.value)}"`)
    .join(" ");
  const openTag = attrs ? `<${tag} ${attrs}` : `<${tag}`;

  const meaningfulChildren = Array.from(el.childNodes).filter((c) => {
    if (c.nodeType === Node.TEXT_NODE) return Boolean((c.textContent || "").trim());
    return c.nodeType === Node.ELEMENT_NODE || c.nodeType === Node.COMMENT_NODE;
  });

  if (meaningfulChildren.length === 0) {
    return shortTags ? `${pad}${openTag} />` : `${pad}${openTag}></${tag}>`;
  }

  if (meaningfulChildren.length === 1 && meaningfulChildren[0].nodeType === Node.TEXT_NODE) {
    const text = (meaningfulChildren[0].textContent || "").trim();
    return `${pad}${openTag}>${text}</${tag}>`;
  }

  const formattedChildren = meaningfulChildren
    .map((child) => formatNode(child, depth + 1, indentUnit, shortTags))
    .filter(Boolean)
    .join("\n");

  return `${pad}${openTag}>\n${formattedChildren}\n${pad}</${tag}>`;
}

export function prettifySvg(svgText: string, options: PrettifyOptions): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    if (doc.querySelector("parsererror") || !doc.documentElement) {
      return svgText;
    }
    const indentUnit = getIndentUnit(options.indent);
    const lines: string[] = [];
    for (const child of Array.from(doc.childNodes)) {
      const formatted = formatNode(child, 0, indentUnit, options.shortTags);
      if (formatted) lines.push(formatted);
    }
    return lines.join("\n");
  } catch {
    return svgText;
  }
}
