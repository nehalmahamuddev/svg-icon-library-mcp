import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  RotateCcw,
  X,
} from "lucide-react";
import { fetchIconById } from "../api";
import { navigateTo } from "../router";
import type { IconRecord } from "../types";
import {
  rasterizeSvg,
  svgToDataUris,
  svgToReactJsx,
  svgToReactNativeJsx,
} from "../utils/svgConverters";
import { parseSvgDoc, serializeSvg } from "../utils/svgTransforms";

interface IconInspectorDrawerProps {
  icon: IconRecord | null;
  onClose: () => void;
}

const PNG_SIZES = [16, 32, 64, 128, 256, 512, 1024];
const PREVIEW_SIZES = [16, 24, 32, 48, 64];
const SWATCH_COLORS = ["#111827", "#d4440f", "#2563eb", "#16a34a", "#9333ea", "#ffffff"];

function applyColorOverride(rawSvg: string, colorOverride: string | null): string {
  if (!colorOverride || !rawSvg.trim()) return rawSvg;
  const parsed = parseSvgDoc(rawSvg);
  if (!parsed) return rawSvg;
  const { svgEl } = parsed;

  const replaceElementColors = (el: Element) => {
    const fill = el.getAttribute("fill");
    const stroke = el.getAttribute("stroke");
    if (fill && fill !== "none" && fill !== "transparent") {
      el.setAttribute("fill", colorOverride);
    }
    if (stroke && stroke !== "none" && stroke !== "transparent") {
      el.setAttribute("stroke", colorOverride);
    }
    Array.from(el.children).forEach(replaceElementColors);
  };

  replaceElementColors(svgEl);
  const rootFill = svgEl.getAttribute("fill");
  const rootStroke = svgEl.getAttribute("stroke");
  if (!rootFill && !rootStroke) {
    svgEl.setAttribute("color", colorOverride);
  }
  return serializeSvg(svgEl);
}

/** Bottom inspector drawer shown when clicking an icon in Search, Packs, Collections, or Keyword pages. */
export const IconInspectorDrawer: React.FC<IconInspectorDrawerProps> = ({ icon, onClose }) => {
  const [fullIcon, setFullIcon] = useState<IconRecord | null>(icon);
  const [customColor, setCustomColor] = useState<string | null>(null);
  const [pngSize, setPngSize] = useState<number>(256);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyPng, setBusyPng] = useState(false);

  useEffect(() => {
    setFullIcon(icon);
    setCustomColor(null);
    if (!icon) return;
    if (!icon.svg) {
      fetchIconById(icon.id)
        .then((loaded) => setFullIcon(loaded))
        .catch(() => {});
    }
  }, [icon]);

  useEffect(() => {
    if (!icon) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [icon, onClose]);

  const effectiveSvg = useMemo(() => {
    const raw = fullIcon?.svg || "";
    return applyColorOverride(raw, customColor);
  }, [fullIcon?.svg, customColor]);

  if (!icon) return null;

  const active = fullIcon || icon;
  const slugRef = active.collection_slug
    ? `${active.collection_slug}:${active.slug}`
    : `${active.id}:${active.slug}`;
  const rawApiUrl = `${window.location.origin}/api/icons/${active.id}/svg`;

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const copyText = (key: string, text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => markCopied(key));
  };

  const downloadSvg = () => {
    if (!effectiveSvg) return;
    const blob = new Blob([effectiveSvg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${active.slug || "icon"}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePngAction = async (mode: "copy" | "download") => {
    if (!effectiveSvg || busyPng) return;
    setBusyPng(true);
    try {
      const res = await rasterizeSvg(effectiveSvg, "png", pngSize, pngSize);
      if (mode === "download") {
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${active.slug || "icon"}-${pngSize}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": res.blob })]);
        markCopied("png-copy");
      }
    } catch {
      // Fallback: ignore unsupported clipboard image writes
    } finally {
      setBusyPng(false);
    }
  };

  const copyReact = () => {
    const code = svgToReactJsx(effectiveSvg, {
      typescript: true,
      singleQuotes: false,
      stripSemicolons: false,
      memo: false,
    });
    copyText("react", code);
  };

  const copyReactNative = () => {
    const code = svgToReactNativeJsx(effectiveSvg, {
      typescript: true,
      singleQuotes: false,
      stripSemicolons: false,
      memo: false,
    });
    copyText("rn", code);
  };

  const copyDataUri = (kind: "minified" | "base64") => {
    const out = svgToDataUris(effectiveSvg);
    copyText(kind, out[kind].uri);
  };

  const copyImgTag = () => {
    const out = svgToDataUris(effectiveSvg);
    copyText("img", `<img src="${out.minified.uri}" alt="${active.title}" width="24" height="24" />`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={`Inspect ${active.title}`}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] w-full overflow-y-auto border-t border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-neutral-950"
      >
        <div className="mx-auto max-w-[1200px] px-4 py-5 sm:px-6">
          {/* Top Metadata & Close Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-neutral-950 dark:text-white">
                {active.title}
              </h2>
              <button
                type="button"
                onClick={() => copyText("slug-id", slugRef)}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-[11px] text-neutral-600 transition hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                title="Copy pack:icon identifier"
              >
                {copiedKey === "slug-id" ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3 opacity-60" />
                )}
                {slugRef}
              </button>
              {active.collection_id && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigateTo(
                      `/pack/${active.collection_id}${active.collection_slug ? `-${active.collection_slug}` : ""}`
                    );
                  }}
                  className="rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700 transition hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                >
                  {active.collection_name || `Pack #${active.collection_id}`}
                </button>
              )}
              {active.license && (
                <span className="rounded border border-neutral-200 px-2 py-0.5 font-mono text-[11px] text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
                  {active.license}
                </span>
              )}
              {active.author && (
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  by {active.author}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigateTo(`/s/${active.id}/${active.slug}`);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#d4440f] px-3 text-xs font-medium text-white transition hover:bg-[#b8380a]"
              >
                <Code2 className="size-3.5" />
                Edit in SVG Studio
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close inspector"
                className="flex size-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {/* Main 2-Column Body */}
          <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Multi-Size Preview Strip + Color Customizer */}
            <div className="space-y-4 lg:col-span-5">
              <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900">
                {PREVIEW_SIZES.map((sz) => (
                  <div key={sz} className="flex flex-col items-center gap-2">
                    <div
                      className="svg-fit flex items-center justify-center rounded-lg border border-neutral-200/80 bg-white p-2 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                      style={{ width: sz + 16, height: sz + 16 }}
                      dangerouslySetInnerHTML={{ __html: effectiveSvg }}
                    />
                    <span className="font-mono text-[10px] text-neutral-500">{sz}px</span>
                  </div>
                ))}
              </div>

              {/* Customize Color */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900/60">
                <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                  Customize color
                </span>
                <div className="flex items-center gap-2">
                  {SWATCH_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setCustomColor(hex)}
                      title={`Apply ${hex}`}
                      className={`size-5 rounded-full border transition ${
                        customColor === hex
                          ? "scale-110 ring-2 ring-[#d4440f] ring-offset-1"
                          : "border-neutral-300 dark:border-neutral-700"
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Pick custom color"
                    value={customColor || "#111827"}
                    onChange={(e) => setCustomColor(e.target.value)}
                    className="size-6 cursor-pointer rounded border border-neutral-300 bg-transparent p-0 dark:border-neutral-700"
                  />
                  {customColor && (
                    <button
                      type="button"
                      onClick={() => setCustomColor(null)}
                      title="Reset color"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <RotateCcw className="size-3" />
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Exports & Code Copy Buttons */}
            <div className="space-y-4 lg:col-span-7">
              {/* Primary SVG & PNG Actions */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-700">
                  <button
                    type="button"
                    onClick={() => copyText("svg", effectiveSvg)}
                    className="inline-flex h-9 items-center gap-1.5 bg-neutral-950 px-3.5 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                  >
                    {copiedKey === "svg" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copiedKey === "svg" ? "Copied SVG" : "Copy SVG"}
                  </button>
                  <button
                    type="button"
                    onClick={downloadSvg}
                    title="Download .svg"
                    className="inline-flex h-9 items-center gap-1 border-l border-neutral-700 bg-neutral-900 px-3 text-xs font-medium text-white transition hover:bg-neutral-800 dark:border-neutral-300 dark:bg-neutral-100 dark:text-neutral-950"
                  >
                    <Download className="size-3.5" />
                    SVG
                  </button>
                </div>

                <div className="inline-flex overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900">
                  <button
                    type="button"
                    disabled={busyPng}
                    onClick={() => handlePngAction("copy")}
                    className="inline-flex h-9 items-center gap-1.5 px-3 text-xs font-medium text-neutral-800 transition hover:bg-neutral-100 disabled:opacity-50 dark:text-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {copiedKey === "png-copy" ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    Copy PNG
                  </button>
                  <select
                    aria-label="PNG pixel size"
                    value={pngSize}
                    onChange={(e) => setPngSize(Number(e.target.value))}
                    className="h-9 border-l border-neutral-200 bg-transparent px-2 text-xs font-mono text-neutral-700 focus:outline-none dark:border-neutral-700 dark:text-neutral-200"
                  >
                    {PNG_SIZES.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}px
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyPng}
                    onClick={() => handlePngAction("download")}
                    title="Download PNG"
                    className="inline-flex h-9 items-center gap-1 border-l border-neutral-200 px-3 text-xs font-medium text-neutral-800 transition hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Download className="size-3.5" />
                    PNG
                  </button>
                </div>

                <a
                  href={`/api/icons/${active.id}/svg`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 px-3 text-xs font-medium text-neutral-600 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  Raw SVG
                  <ExternalLink className="size-3" />
                </a>
              </div>

              {/* Quick Format Copy Grid */}
              <div>
                <div className="mb-2 text-[11px] font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">
                  Copy as code or data URI
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { key: "react", label: "React TSX", onClick: copyReact },
                    { key: "rn", label: "React Native", onClick: copyReactNative },
                    { key: "minified", label: "Data URI", onClick: () => copyDataUri("minified") },
                    { key: "base64", label: "Base64", onClick: () => copyDataUri("base64") },
                    { key: "img", label: "<img> Tag", onClick: copyImgTag },
                    { key: "url", label: "API URL", onClick: () => copyText("url", rawApiUrl) },
                  ].map((btn) => (
                    <button
                      key={btn.key}
                      type="button"
                      onClick={btn.onClick}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3 text-xs font-medium text-neutral-800 transition hover:border-neutral-300 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:border-neutral-700 dark:hover:bg-neutral-800"
                    >
                      {copiedKey === btn.key ? (
                        <Check className="size-3 text-emerald-500" />
                      ) : (
                        <Copy className="size-3 opacity-60" />
                      )}
                      {copiedKey === btn.key ? "Copied!" : btn.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Raw SVG Snippet Preview */}
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-neutral-500">
                  <span className="font-mono">
                    {active.view_box ? `viewBox="${active.view_box}"` : "SVG markup"} ·{" "}
                    {active.style || "vector"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigateTo(`/s/${active.id}/${active.slug}`);
                    }}
                    className="font-medium text-[#d4440f] hover:underline dark:text-orange-400"
                  >
                    Customize &amp; optimize in Studio →
                  </button>
                </div>
                <pre className="max-h-20 overflow-hidden font-mono text-[11px] text-ellipsis text-neutral-600 dark:text-neutral-300">
                  {effectiveSvg}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
