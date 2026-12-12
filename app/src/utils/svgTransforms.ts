export interface ParsedViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ColorEntry {
  color: string; // lowercase normalized #rrggbb
  rawMatches: string[];
  count: number;
}

export interface ParsedSvgInfo {
  valid: boolean;
  viewBox: ParsedViewBox;
  hasViewBox: boolean;
  width: number;
  height: number;
  widthAttr: string | null;
  heightAttr: string | null;
  stroke: string;
  strokeWidth: number;
  colors: ColorEntry[];
}

const HEX_COLOR_RE = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g;

export function normalizeHex(hex: string): string {
  const clean = hex.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function parseNumericSize(val: string | null): number | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (trimmed.endsWith("%") || trimmed.endsWith("em") || trimmed.endsWith("rem")) {
    return null;
  }
  const num = parseFloat(trimmed);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseSvgDoc(svgText: string): { doc: Document; svgEl: SVGSVGElement } | null {
  if (!svgText || !svgText.trim()) return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    const parseErr = doc.querySelector("parsererror");
    const svgEl = doc.documentElement;
    if (parseErr || !svgEl || svgEl.tagName.toLowerCase() !== "svg") {
      return null;
    }
    return { doc, svgEl: svgEl as unknown as SVGSVGElement };
  } catch {
    return null;
  }
}

export function serializeSvg(svgEl: Element): string {
  const ser = new XMLSerializer();
  return ser.serializeToString(svgEl);
}

export function extractColors(svgText: string): ColorEntry[] {
  const map = new Map<string, { rawMatches: Set<string>; count: number }>();
  // Match hex colors inside fill/stroke attributes or CSS style rules
  const attrRe = /(?:fill|stroke|stop-color|color)\s*(?:=\s*["']|:\s*)([^;"'<>]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(svgText)) !== null) {
    const val = m[1];
    HEX_COLOR_RE.lastIndex = 0;
    let hm: RegExpExecArray | null;
    while ((hm = HEX_COLOR_RE.exec(val)) !== null) {
      const raw = hm[0];
      const norm = normalizeHex(raw);
      const entry = map.get(norm);
      if (entry) {
        entry.count += 1;
        entry.rawMatches.add(raw);
      } else {
        map.set(norm, { rawMatches: new Set([raw]), count: 1 });
      }
    }
  }
  return Array.from(map.entries()).map(([color, v]) => ({
    color,
    rawMatches: Array.from(v.rawMatches),
    count: v.count,
  }));
}

export function inspectSvg(svgText: string): ParsedSvgInfo {
  const parsed = parseSvgDoc(svgText);
  const colors = extractColors(svgText);

  if (!parsed) {
    return {
      valid: false,
      viewBox: { x: 0, y: 0, width: 24, height: 24 },
      hasViewBox: false,
      width: 24,
      height: 24,
      widthAttr: null,
      heightAttr: null,
      stroke: "#000000",
      strokeWidth: 0,
      colors,
    };
  }

  const { svgEl } = parsed;
  const vbRaw = svgEl.getAttribute("viewBox");
  let viewBox: ParsedViewBox = { x: 0, y: 0, width: 24, height: 24 };
  let hasViewBox = false;

  if (vbRaw) {
    const parts = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      viewBox = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
      hasViewBox = true;
    }
  }

  const widthAttr = svgEl.getAttribute("width");
  const heightAttr = svgEl.getAttribute("height");
  const wNum = parseNumericSize(widthAttr) ?? (hasViewBox ? viewBox.width : 24);
  const hNum = parseNumericSize(heightAttr) ?? (hasViewBox ? viewBox.height : 24);

  if (!hasViewBox) {
    viewBox = { x: 0, y: 0, width: wNum, height: hNum };
  }

  const strokeAttr = svgEl.getAttribute("stroke") || "#000000";
  const swRaw = svgEl.getAttribute("stroke-width");
  const strokeWidth = swRaw ? Math.max(0, parseFloat(swRaw) || 0) : 0;

  return {
    valid: true,
    viewBox,
    hasViewBox,
    width: Math.round(wNum),
    height: Math.round(hNum),
    widthAttr,
    heightAttr,
    stroke: strokeAttr,
    strokeWidth,
    colors,
  };
}

function wrapChildrenWithTransform(svgText: string, transformFn: (vb: ParsedViewBox) => string): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return svgText;
  const { doc, svgEl } = parsed;
  const info = inspectSvg(svgText);
  const transform = transformFn(info.viewBox);

  // Move non-defs children into a transform group so repeated transforms compose cleanly
  const defsNames = new Set(["defs", "title", "desc", "metadata", "style"]);
  const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute("transform", transform);

  const children = Array.from(svgEl.childNodes);
  for (const child of children) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      defsNames.has((child as Element).tagName.toLowerCase())
    ) {
      continue;
    }
    g.appendChild(child);
  }
  svgEl.appendChild(g);
  return serializeSvg(svgEl);
}

export function rotateSvg90(svgText: string): string {
  return wrapChildrenWithTransform(svgText, (vb) => {
    const cx = +(vb.x + vb.width / 2).toFixed(3);
    const cy = +(vb.y + vb.height / 2).toFixed(3);
    return `rotate(90 ${cx} ${cy})`;
  });
}

export function flipSvgX(svgText: string): string {
  return wrapChildrenWithTransform(svgText, (vb) => {
    const tx = +(2 * vb.x + vb.width).toFixed(3);
    return `translate(${tx} 0) scale(-1 1)`;
  });
}

export function flipSvgY(svgText: string): string {
  return wrapChildrenWithTransform(svgText, (vb) => {
    const ty = +(2 * vb.y + vb.height).toFixed(3);
    return `translate(0 ${ty}) scale(1 -1)`;
  });
}

export function replaceSvgColor(svgText: string, oldHex: string, newColor: string): string {
  const normOld = normalizeHex(oldHex);
  return svgText.replace(HEX_COLOR_RE, (match) => {
    return normalizeHex(match) === normOld ? newColor : match;
  });
}

export function convertAllColorsToCurrentColor(svgText: string): string {
  return svgText.replace(
    /((?:fill|stroke|stop-color)\s*(?:=\s*["']|:\s*))(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\b/gi,
    "$1currentColor"
  );
}

export function applySvgStroke(svgText: string, strokeWidth: number, strokeColor: string): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return svgText;
  const { svgEl } = parsed;
  if (strokeWidth <= 0) {
    svgEl.removeAttribute("stroke-width");
    svgEl.removeAttribute("stroke");
  } else {
    svgEl.setAttribute("stroke", strokeColor || "#000000");
    svgEl.setAttribute("stroke-width", String(strokeWidth));
    if (!svgEl.getAttribute("stroke-linecap")) {
      svgEl.setAttribute("stroke-linecap", "round");
    }
    if (!svgEl.getAttribute("stroke-linejoin")) {
      svgEl.setAttribute("stroke-linejoin", "round");
    }
  }
  return serializeSvg(svgEl);
}

export function setSvgDimensions(svgText: string, width: number | null, height: number | null): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return svgText;
  const { svgEl } = parsed;

  if (width && width > 0) {
    svgEl.setAttribute("width", String(width));
  } else {
    svgEl.removeAttribute("width");
  }

  if (height && height > 0) {
    svgEl.setAttribute("height", String(height));
  } else {
    svgEl.removeAttribute("height");
  }

  // If style has hardcoded width:1em;height:1em (common on iconfont SVGs), strip them so W/H takes effect
  const styleAttr = svgEl.getAttribute("style");
  if (styleAttr && (width || height)) {
    const cleaned = styleAttr
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s && !/^width\s*:/i.test(s) && !/^height\s*:/i.test(s))
      .join("; ");
    if (cleaned) svgEl.setAttribute("style", cleaned);
    else svgEl.removeAttribute("style");
  }

  return serializeSvg(svgEl);
}

export function cropViewBoxToBounds(svgText: string): { svg: string; changed: boolean } {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return { svg: svgText, changed: false };

  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "-99999px";
  container.style.top = "-99999px";
  container.style.width = "1024px";
  container.style.height = "1024px";
  container.style.visibility = "hidden";
  container.style.pointerEvents = "none";

  const clone = document.importNode(parsed.svgEl, true) as unknown as SVGSVGElement;
  container.appendChild(clone);
  document.body.appendChild(container);

  try {
    const bbox = clone.getBBox();
    if (!bbox || bbox.width <= 0 || bbox.height <= 0) {
      return { svg: svgText, changed: false };
    }
    const x = +bbox.x.toFixed(2);
    const y = +bbox.y.toFixed(2);
    const w = +bbox.width.toFixed(2);
    const h = +bbox.height.toFixed(2);
    const newVb = `${x} ${y} ${w} ${h}`;
    const oldVb = (parsed.svgEl.getAttribute("viewBox") || "").trim();
    if (oldVb === newVb) {
      return { svg: svgText, changed: false };
    }
    parsed.svgEl.setAttribute("viewBox", newVb);
    return { svg: serializeSvg(parsed.svgEl), changed: true };
  } catch {
    return { svg: svgText, changed: false };
  } finally {
    document.body.removeChild(container);
  }
}
