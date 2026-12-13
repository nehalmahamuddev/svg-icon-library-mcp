import type { RasterFormat, ReactOptions } from "../types";
import { createDefaultOptimizeOptions, runSvgoOptimizeAsync } from "./svgOptimizer";
import { byteLength, parseSvgDoc } from "./svgTransforms";

// ── React & React Native JSX Conversion ───────────────────────────────────────

const SPECIAL_ATTR_MAP: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  "xlink:href": "xlinkHref",
  "xmlns:xlink": "xmlnsXlink",
  "xml:space": "xmlSpace",
  "xml:lang": "xmlLang",
  tabindex: "tabIndex",
  readonly: "readOnly",
};

const RN_TAG_MAP: Record<string, string> = {
  svg: "Svg",
  circle: "Circle",
  ellipse: "Ellipse",
  g: "G",
  text: "Text",
  tspan: "TSpan",
  textpath: "TextPath",
  path: "Path",
  polygon: "Polygon",
  polyline: "Polyline",
  line: "Line",
  rect: "Rect",
  use: "Use",
  image: "Image",
  symbol: "Symbol",
  defs: "Defs",
  lineargradient: "LinearGradient",
  radialgradient: "RadialGradient",
  stop: "Stop",
  clippath: "ClipPath",
  pattern: "Pattern",
  mask: "Mask",
  marker: "Marker",
  foreignobject: "ForeignObject",
  filter: "Filter",
  fegaussianblur: "FeGaussianBlur",
  feoffset: "FeOffset",
  feblend: "FeBlend",
  fecolormatrix: "FeColorMatrix",
};

function toCamelCase(str: string): string {
  return str.replace(/[-:](\w)/g, (_, c: string) => c.toUpperCase());
}

function convertAttrName(name: string, isReactNative: boolean): string | null {
  const lower = name.toLowerCase();
  if (isReactNative && (lower === "xmlns" || lower === "xmlns:xlink" || lower === "class" || lower === "version")) {
    return null;
  }
  if (SPECIAL_ATTR_MAP[lower]) return SPECIAL_ATTR_MAP[lower];
  if (lower.startsWith("data-") || lower.startsWith("aria-")) return lower;
  return toCamelCase(name);
}

function formatCssStyleObject(styleStr: string, quote: string): string {
  const entries = styleStr
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf(":");
      if (idx === -1) return null;
      const prop = toCamelCase(pair.slice(0, idx).trim());
      const val = pair.slice(idx + 1).trim();
      return `${prop}: ${quote}${val.replace(new RegExp(quote, "g"), "\\" + quote)}${quote}`;
    })
    .filter(Boolean);
  return `{{ ${entries.join(", ")} }}`;
}

function convertElementToJsx(
  el: Element,
  depth: number,
  options: ReactOptions,
  isReactNative: boolean,
  rnImports: Set<string>,
  isRoot = false
): string {
  const pad = "  ".repeat(depth);
  const q = options.singleQuotes ? "'" : '"';
  const rawTag = el.tagName;
  const lowerTag = rawTag.toLowerCase();

  let tag = rawTag;
  if (isReactNative) {
    const mapped = RN_TAG_MAP[lowerTag];
    if (!mapped) return "";
    tag = mapped;
    if (tag !== "Svg") rnImports.add(tag);
  }

  const attrs: string[] = [];
  for (const attr of Array.from(el.attributes)) {
    const attrName = convertAttrName(attr.name, isReactNative);
    if (!attrName) continue;
    if (attrName === "style") {
      attrs.push(`style=${formatCssStyleObject(attr.value, q)}`);
    } else {
      const escaped = attr.value.replace(new RegExp(q, "g"), "\\" + q);
      attrs.push(`${attrName}=${q}${escaped}${q}`);
    }
  }

  if (isRoot) {
    attrs.push("{...props}");
  }

  const children = Array.from(el.childNodes)
    .map((child) => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        return convertElementToJsx(
          child as Element,
          depth + 1,
          options,
          isReactNative,
          rnImports,
          false
        );
      }
      if (child.nodeType === Node.TEXT_NODE) {
        const txt = (child.textContent || "").trim();
        return txt ? `${"  ".repeat(depth + 1)}${txt}` : "";
      }
      return "";
    })
    .filter(Boolean);

  const multilineAttrs = attrs.length > 3 || isRoot;
  let openTag: string;
  if (multilineAttrs) {
    const innerPad = "  ".repeat(depth + 1);
    openTag = `${pad}<${tag}\n${attrs.map((a) => `${innerPad}${a}`).join("\n")}\n${pad}`;
  } else {
    openTag = attrs.length ? `${pad}<${tag} ${attrs.join(" ")}` : `${pad}<${tag}`;
  }

  if (children.length === 0) {
    return multilineAttrs ? `${openTag}/>` : `${openTag} />`;
  }

  return `${openTag}>\n${children.join("\n")}\n${pad}</${tag}>`;
}

export function svgToReactJsx(svgText: string, options: ReactOptions): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return "// Invalid SVG markup";

  const q = options.singleQuotes ? "'" : '"';
  const semi = options.stripSemicolons ? "" : ";";
  const rnImports = new Set<string>();
  const jsxBody = convertElementToJsx(parsed.svgEl, 1, options, false, rnImports, true);

  const reactImport = options.typescript
    ? `import * as React from ${q}react${q}${semi}\nimport type { SVGProps } from ${q}react${q}${semi}`
    : `import * as React from ${q}react${q}${semi}`;

  const propsSignature = options.typescript ? "(props: SVGProps<SVGSVGElement>)" : "(props)";
  const exportLine = options.memo
    ? `export default React.memo(SVGComponent)${semi}`
    : `export default SVGComponent${semi}`;

  return `${reactImport}\n\nconst SVGComponent = ${propsSignature} => (\n${jsxBody}\n)${semi}\n\n${exportLine}\n`;
}

export function svgToReactNativeJsx(svgText: string, options: ReactOptions): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return "// Invalid SVG markup";

  const q = options.singleQuotes ? "'" : '"';
  const semi = options.stripSemicolons ? "" : ";";
  const rnImports = new Set<string>();
  const jsxBody = convertElementToJsx(parsed.svgEl, 1, options, true, rnImports, true);

  const sortedComponents = Array.from(rnImports).sort();
  const importList = sortedComponents.length ? `, { ${sortedComponents.join(", ")} }` : "";
  const rnImport = options.typescript
    ? `import * as React from ${q}react${q}${semi}\nimport Svg${importList} from ${q}react-native-svg${q}${semi}\nimport type { SvgProps } from ${q}react-native-svg${q}${semi}`
    : `import * as React from ${q}react${q}${semi}\nimport Svg${importList} from ${q}react-native-svg${q}${semi}`;

  const propsSignature = options.typescript ? "(props: SvgProps)" : "(props)";
  const exportLine = options.memo
    ? `export default React.memo(SVGComponent)${semi}`
    : `export default SVGComponent${semi}`;

  return `${rnImport}\n\nconst SVGComponent = ${propsSignature} => (\n${jsxBody}\n)${semi}\n\n${exportLine}\n`;
}

// ── Data URI Generators ───────────────────────────────────────────────────────

export interface DataUriOutputs {
  minified: { uri: string; bytes: number };
  base64: { uri: string; bytes: number };
  encoded: { uri: string; bytes: number };
}

function miniEncodeSvg(svg: string): string {
  return (
    "data:image/svg+xml," +
    svg
      .replace(/\s+/g, " ")
      .replace(/>\s+</g, "><")
      .trim()
      .replace(/%/g, "%25")
      .replace(/#/g, "%23")
      .replace(/\{/g, "%7B")
      .replace(/\}/g, "%7D")
      .replace(/</g, "%3C")
      .replace(/>/g, "%3E")
      .replace(/"/g, "'")
  );
}

function toUtf8Base64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fastMinifySvg(svgText: string): string {
  return svgText
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function svgToDataUris(svgText: string): DataUriOutputs {
  const minified = fastMinifySvg(svgText);
  const minUri = miniEncodeSvg(minified);
  const b64Uri = `data:image/svg+xml;base64,${toUtf8Base64(svgText)}`;
  const encUri = `data:image/svg+xml,${encodeURIComponent(svgText)}`;
  return {
    minified: { uri: minUri, bytes: byteLength(minUri) },
    base64: { uri: b64Uri, bytes: byteLength(b64Uri) },
    encoded: { uri: encUri, bytes: byteLength(encUri) },
  };
}

export async function svgToOptimizedDataUris(svgText: string): Promise<DataUriOutputs> {
  const optimized = await runSvgoOptimizeAsync(svgText, createDefaultOptimizeOptions());
  const minUri = miniEncodeSvg(optimized);
  const b64Uri = `data:image/svg+xml;base64,${toUtf8Base64(svgText)}`;
  const encUri = `data:image/svg+xml,${encodeURIComponent(svgText)}`;
  return {
    minified: { uri: minUri, bytes: byteLength(minUri) },
    base64: { uri: b64Uri, bytes: byteLength(b64Uri) },
    encoded: { uri: encUri, bytes: byteLength(encUri) },
  };
}

// ── PNG / JPEG / WebP / ICO Rasterizer & Favicon ZIP ──────────────────────────

function prepareSvgForRaster(svgText: string, width: number, height: number): string {
  const parsed = parseSvgDoc(svgText);
  if (!parsed) return svgText;
  const { svgEl } = parsed;
  if (!svgEl.getAttribute("xmlns")) {
    svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  svgEl.setAttribute("width", String(width));
  svgEl.setAttribute("height", String(height));
  const styleAttr = svgEl.getAttribute("style");
  if (styleAttr) {
    const cleaned = styleAttr
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s && !/^width\s*:/i.test(s) && !/^height\s*:/i.test(s))
      .join("; ");
    if (cleaned) svgEl.setAttribute("style", cleaned);
    else svgEl.removeAttribute("style");
  }
  return new XMLSerializer().serializeToString(svgEl);
}

async function pngBytesToIcoBlob(pngBlob: Blob, width: number, height: number): Promise<Blob> {
  const pngBuf = new Uint8Array(await pngBlob.arrayBuffer());
  const ico = new Uint8Array(6 + 16 + pngBuf.length);
  const view = new DataView(ico.buffer);
  // ICONDIR header
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type 1 = ICO
  view.setUint16(4, 1, true); // 1 image
  // ICONDIRENTRY
  ico[6] = width >= 256 ? 0 : width;
  ico[7] = height >= 256 ? 0 : height;
  ico[8] = 0; // color palette
  ico[9] = 0; // reserved
  view.setUint16(10, 1, true); // color planes
  view.setUint16(12, 32, true); // bits per pixel
  view.setUint32(14, pngBuf.length, true); // image data size
  view.setUint32(18, 22, true); // offset (6 + 16)
  ico.set(pngBuf, 22);
  return new Blob([ico], { type: "image/x-icon" });
}

export async function rasterizeSvg(
  svgText: string,
  format: RasterFormat,
  width: number,
  height: number
): Promise<{ blob: Blob; dataUrl: string; byteSize: number }> {
  const safeW = Math.max(1, Math.min(4096, Math.round(width)));
  const safeH = Math.max(1, Math.min(4096, Math.round(height)));
  const prepared = prepareSvgForRaster(svgText, safeW, safeH);
  const svgBlob = new Blob([prepared], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to render SVG to canvas"));
      el.src = objectUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = safeW;
    canvas.height = safeH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    if (format === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, safeW, safeH);
    }
    ctx.drawImage(img, 0, 0, safeW, safeH);

    const mime =
      format === "jpeg"
        ? "image/jpeg"
        : format === "webp"
          ? "image/webp"
          : "image/png";

    const rawBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
        mime,
        0.95
      );
    });

    const finalBlob =
      format === "ico"
        ? await pngBytesToIcoBlob(rawBlob, Math.min(256, safeW), Math.min(256, safeH))
        : rawBlob;

    const previewUrl = canvas.toDataURL(mime, 0.95);
    return {
      blob: finalBlob,
      dataUrl: previewUrl,
      byteSize: finalBlob.size,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateFaviconZip(svgText: string, name = "icon"): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const sizes: Array<{ file: string; size: number; format: RasterFormat }> = [
    { file: "favicon.ico", size: 32, format: "ico" },
    { file: "favicon-16x16.png", size: 16, format: "png" },
    { file: "favicon-32x32.png", size: 32, format: "png" },
    { file: "apple-touch-icon.png", size: 180, format: "png" },
    { file: "android-chrome-192x192.png", size: 192, format: "png" },
    { file: "android-chrome-512x512.png", size: 512, format: "png" },
  ];

  for (const item of sizes) {
    const res = await rasterizeSvg(svgText, item.format, item.size, item.size);
    zip.file(item.file, res.blob);
  }

  zip.file("icon.svg", svgText);
  zip.file(
    "site.webmanifest",
    JSON.stringify(
      {
        name,
        short_name: name,
        icons: [
          { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
        ],
        theme_color: "#ffffff",
        background_color: "#ffffff",
        display: "standalone",
      },
      null,
      2
    )
  );

  return zip.generateAsync({ type: "blob" });
}
