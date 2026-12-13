import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Grid3x3,
  Maximize2,
  Minus,
  Package,
  Plus,
  Settings,
} from "lucide-react";
import type { IconRecord, PreviewBg, RasterFormat, ReactOptions, RightTab } from "../types";
import {
  generateFaviconZip,
  rasterizeSvg,
  svgToDataUris,
  svgToOptimizedDataUris,
  svgToReactJsx,
  svgToReactNativeJsx,
} from "../utils/svgConverters";
import { formatBytes, inspectSvg } from "../utils/svgTransforms";
import { ReadOnlyCodeViewer } from "./SvgCodeEditor";

interface RightPaneProps {
  svg: string;
  activeIcon: IconRecord | null;
  activeTab: RightTab;
  onChangeTab: (tab: RightTab) => void;
  onDownloadSvg: () => void;
  onNotify: (msg: string) => void;
}

const TABS: Array<{ id: RightTab; label: string }> = [
  { id: "preview", label: "Preview" },
  { id: "react", label: "React" },
  { id: "react-native", label: "React Native" },
  { id: "png", label: "PNG" },
  { id: "data-uri", label: "Data URI" },
];

const SCALE_OPTIONS = [0.5, 1, 2, 4, 8, 16];

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const RightPane: React.FC<RightPaneProps> = ({
  svg,
  activeIcon,
  activeTab,
  onChangeTab,
  onDownloadSvg,
  onNotify,
}) => {
  const deferredSvg = useDeferredValue(svg);
  const info = useMemo(() => inspectSvg(deferredSvg), [deferredSvg]);
  const baseName = activeIcon?.slug || "icon";

  // ── Preview State ───────────────────────────────────────────────────────────
  const [zoom, setZoom] = useState(1); // 1 = 100%
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomPanRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  zoomPanRef.current = { zoom, pan };
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [showGrid, setShowGrid] = useState(false);
  const [bgMode, setBgMode] = useState<PreviewBg>("grey");
  const [customBg, setCustomBg] = useState("#f59e0b");
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);

  // Reset pan when switching icon
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }, [activeIcon?.id]);

  // Non-passive wheel listener so Ctrl+Wheel & trackpad pinch zoom the preview instead of the browser page
  useEffect(() => {
    if (activeTab !== "preview") return;
    const el = canvasBoxRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Normalize delta across mouse wheel lines/pages and smooth trackpad pinch
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 32; // DOM_DELTA_LINE
      else if (e.deltaMode === 2) dy *= 300; // DOM_DELTA_PAGE
      const clamped = Math.max(-140, Math.min(140, dy));
      const sensitivity = e.ctrlKey || e.metaKey ? 0.003 : 0.002;
      const factor = Math.exp(-clamped * sensitivity);

      const { zoom: oldZoom, pan: oldPan } = zoomPanRef.current;
      const nextZoom = Math.max(0.1, Math.min(30, +(oldZoom * factor).toFixed(4)));
      if (nextZoom === oldZoom) return;

      const rect = el.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextZoom / oldZoom;
      const nextPan = {
        x: cx - (cx - oldPan.x) * ratio,
        y: cy - (cy - oldPan.y) * ratio,
      };

      zoomPanRef.current = { zoom: nextZoom, pan: nextPan };
      setZoom(nextZoom);
      setPan(nextPan);
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [activeTab]);

  // ── React / React Native Options ────────────────────────────────────────────
  const [reactSettingsOpen, setReactSettingsOpen] = useState(false);
  const [reactOpts, setReactOpts] = useState<ReactOptions>({
    typescript: false,
    singleQuotes: false,
    stripSemicolons: false,
    memo: false,
  });

  const reactCode = useMemo(() => {
    if (activeTab === "react") return svgToReactJsx(deferredSvg, reactOpts);
    if (activeTab === "react-native") return svgToReactNativeJsx(deferredSvg, reactOpts);
    return "";
  }, [deferredSvg, activeTab, reactOpts]);

  // ── PNG / Raster State ──────────────────────────────────────────────────────
  const [rasterFormat, setRasterFormat] = useState<RasterFormat>("png");
  const [rasterScale, setRasterScale] = useState<number>(1);
  const [rasterW, setRasterW] = useState<number>(info.width || 512);
  const [rasterH, setRasterH] = useState<number>(info.height || 512);
  const [rasterPreview, setRasterPreview] = useState<{
    dataUrl: string;
    blob: Blob;
    byteSize: number;
  } | null>(null);
  const [faviconBusy, setFaviconBusy] = useState(false);

  // Sync raster W/H when SVG base dimensions or scale change
  useEffect(() => {
    const baseW = Math.max(16, Math.min(2048, Math.round(info.viewBox.width || info.width || 512)));
    const baseH = Math.max(16, Math.min(2048, Math.round(info.viewBox.height || info.height || 512)));
    setRasterW(Math.max(1, Math.min(4096, Math.round(baseW * rasterScale))));
    setRasterH(Math.max(1, Math.min(4096, Math.round(baseH * rasterScale))));
  }, [info.viewBox.width, info.viewBox.height, info.width, info.height, rasterScale]);

  useEffect(() => {
    if (activeTab !== "png" || !info.valid) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      rasterizeSvg(svg, rasterFormat, rasterW, rasterH)
        .then((res) => {
          if (!cancelled) setRasterPreview(res);
        })
        .catch(() => {
          if (!cancelled) setRasterPreview(null);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, svg, info.valid, rasterFormat, rasterW, rasterH]);

  // ── Data URI Outputs ────────────────────────────────────────────────────────
  const fastDataUris = useMemo(() => {
    if (activeTab !== "data-uri" || !deferredSvg.trim()) return null;
    return svgToDataUris(deferredSvg);
  }, [activeTab, deferredSvg]);
  const [optimizedDataUris, setOptimizedDataUris] = useState<ReturnType<typeof svgToDataUris> | null>(null);

  useEffect(() => {
    if (activeTab !== "data-uri" || !deferredSvg.trim()) {
      setOptimizedDataUris(null);
      return;
    }
    setOptimizedDataUris(null);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void svgToOptimizedDataUris(deferredSvg)
        .then((res) => {
          if (!cancelled) setOptimizedDataUris(res);
        })
        .catch(() => {});
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, deferredSvg]);

  const dataUris = optimizedDataUris ?? fastDataUris;

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify(`Copied ${label}`);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      onNotify("Clipboard copy failed");
    }
  };

  // Zoom to fit artwork inside right preview pane
  const handleZoomToFit = () => {
    setPan({ x: 0, y: 0 });
    setZoom(1.45);
  };

  const getCanvasStyle = (): { className: string; style?: React.CSSProperties } => {
    switch (bgMode) {
      case "white":
        return { className: "bg-white text-black" };
      case "dark-grey":
        return { className: "bg-neutral-700 text-white" };
      case "black":
        return { className: "bg-neutral-950 text-white" };
      case "transparent":
        return { className: "bg-checkerboard text-black" };
      case "custom":
        return { className: "text-black", style: { backgroundColor: customBg } };
      case "grey":
      default:
        return { className: "bg-[#d4d4d4] text-black dark:bg-[#d4d4d4]" };
    }
  };

  const canvasBg = getCanvasStyle();

  const handleCopyRasterImage = async () => {
    if (!rasterPreview) return;
    try {
      const pngRes =
        rasterFormat === "png"
          ? rasterPreview
          : await rasterizeSvg(svg, "png", rasterW, rasterH);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngRes.blob })]);
      setCopiedKey("png");
      onNotify("Copied PNG image to clipboard");
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      onNotify("Image copy failed in this browser context");
    }
  };

  const handleDownloadFavicons = async () => {
    if (faviconBusy || !info.valid) return;
    setFaviconBusy(true);
    try {
      const zipBlob = await generateFaviconZip(svg, baseName);
      triggerBlobDownload(zipBlob, `${baseName}-favicons.zip`);
      onNotify("Downloaded favicon set (.zip)");
    } catch {
      onNotify("Failed to generate favicon set");
    } finally {
      setFaviconBusy(false);
    }
  };

  // Make preview SVG display crisply at a comfortable default size while honoring user W/H
  const previewBasePx = 220;
  const aspect = info.viewBox.width > 0 && info.viewBox.height > 0
    ? info.viewBox.width / info.viewBox.height
    : 1;
  const renderW = aspect >= 1 ? previewBasePx : previewBasePx * aspect;
  const renderH = aspect >= 1 ? previewBasePx / aspect : previewBasePx;

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-white text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100">
      {/* Top 5-Tab Navigation Bar */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-neutral-200 px-4 dark:border-neutral-700">
        <div className="flex items-center gap-1" role="tablist">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? "bg-orange-500/12 text-orange-600 dark:text-orange-300"
                    : "text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-700/60 dark:hover:text-neutral-100"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {(activeTab === "react" || activeTab === "react-native") && (
          <button
            type="button"
            onClick={() => setReactSettingsOpen((v) => !v)}
            aria-label="JSX conversion settings"
            title="Conversion settings"
            className={`flex size-8 items-center justify-center rounded-md transition ${
              reactSettingsOpen
                ? "bg-orange-500/15 text-orange-400"
                : "text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-white"
            }`}
          >
            <Settings className="size-4" />
          </button>
        )}
      </div>

      {/* Inline Settings Bar for React / React Native */}
      {(activeTab === "react" || activeTab === "react-native") && reactSettingsOpen && (
        <div className="flex flex-wrap items-center gap-5 border-b border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs dark:border-neutral-700 dark:bg-neutral-900/60">
          {(
            [
              ["typescript", "TypeScript"],
              ["singleQuotes", "Single Quotes"],
              ["stripSemicolons", "Strip Semicolons"],
              ["memo", "React.memo"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex cursor-pointer items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={reactOpts[key]}
                onChange={(e) => setReactOpts((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="size-3.5 accent-orange-500"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      )}

      {/* TAB 1: LIVE PREVIEW */}
      {activeTab === "preview" && (
        <>
          <div
            ref={canvasBoxRef}
            style={canvasBg.style}
            className={`relative min-h-0 flex-1 touch-none overflow-hidden select-none ${canvasBg.className} ${
              dragging ? "cursor-grabbing" : "cursor-grab"
            }`}
            onDoubleClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            onPointerDown={(e) => {
              setDragging(true);
              dragStartRef.current = {
                x: e.clientX,
                y: e.clientY,
                panX: pan.x,
                panY: pan.y,
              };
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              setPan({
                x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
                y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
              });
            }}
            onPointerUp={() => setDragging(false)}
          >
            {showGrid && (
              <div
                className="preview-pixel-grid absolute inset-0"
                style={{
                  backgroundSize: `${Math.max(8, Math.round(16 * zoom))}px ${Math.max(
                    8,
                    Math.round(16 * zoom)
                  )}px`,
                }}
              />
            )}

            <div className="flex h-full w-full items-center justify-center">
              {info.valid ? (
                <div
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    width: renderW,
                    height: renderH,
                  }}
                  className="svg-fit flex items-center justify-center"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              ) : (
                <div className="rounded-lg bg-neutral-900/75 px-4 py-2 text-xs text-neutral-200">
                  {svg.trim() ? "Invalid SVG markup" : "Paste or select an SVG icon to preview"}
                </div>
              )}
            </div>

            {/* Subtle top-right metadata pill for our local library */}
            {activeIcon && (
              <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-1.5 rounded-md bg-neutral-900/70 px-2.5 py-1 text-[11px] text-neutral-200 backdrop-blur-xs">
                <span>#{activeIcon.id}</span>
                {info.hasViewBox && (
                  <>
                    <span className="text-neutral-500">·</span>
                    <span className="font-mono">
                      {Math.round(info.viewBox.width)}×{Math.round(info.viewBox.height)}
                    </span>
                  </>
                )}
                {activeIcon.license && (
                  <>
                    <span className="text-neutral-500">·</span>
                    <span>{activeIcon.license}</span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Preview Bottom Bar */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-t border-neutral-200 bg-white px-3.5 dark:border-neutral-700 dark:bg-neutral-800">
            <div className="flex items-center gap-2">
              {/* Zoom Controls */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.1, +(z / 1.25).toFixed(3)))}
                  aria-label="Zoom out"
                  title="Zoom out"
                  className="flex size-7 items-center justify-center rounded-md bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600"
                >
                  <Minus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  title="Reset zoom to 100%"
                  className="min-w-12 rounded px-1.5 py-1 text-center font-mono text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(25, +(z * 1.25).toFixed(3)))}
                  aria-label="Zoom in"
                  title="Zoom in"
                  className="flex size-7 items-center justify-center rounded-md bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600"
                >
                  <Plus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleZoomToFit}
                  aria-label="Zoom to fit"
                  title="Zoom to fit"
                  className="flex size-7 items-center justify-center rounded-md bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600"
                >
                  <Maximize2 className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  aria-label="Toggle pixel grid"
                  aria-pressed={showGrid}
                  title="Toggle pixel grid"
                  className={`flex size-7 items-center justify-center rounded-md transition ${
                    showGrid
                      ? "bg-orange-500 text-white"
                      : "bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600"
                  }`}
                >
                  <Grid3x3 className="size-3.5" />
                </button>
              </div>

              {/* 6 Background Swatches */}
              <div className="ml-2 flex items-center gap-1.5">
                {(
                  [
                    ["grey", "Grey background", "bg-[#d4d4d4]"],
                    ["white", "White background", "bg-white border border-neutral-300"],
                    ["dark-grey", "Dark grey background", "bg-neutral-600"],
                    ["black", "Black background", "bg-neutral-950"],
                    ["transparent", "Transparent checkerboard", "bg-checkerboard-sm border border-neutral-300"],
                  ] as const
                ).map(([id, label, cls]) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    title={label}
                    onClick={() => setBgMode(id)}
                    className={`size-6 rounded-md transition ${cls} ${
                      bgMode === id
                        ? "ring-2 ring-orange-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-800"
                        : ""
                    }`}
                  />
                ))}

                <label
                  title="Custom background color"
                  className={`relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-md bg-rainbow-swatch ${
                    bgMode === "custom"
                      ? "ring-2 ring-orange-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-800"
                      : ""
                  }`}
                >
                  <input
                    type="color"
                    value={customBg}
                    onChange={(e) => {
                      setCustomBg(e.target.value);
                      setBgMode("custom");
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    aria-label="Custom background color"
                  />
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={onDownloadSvg}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-orange-600 px-3.5 text-xs font-medium text-white shadow-xs hover:bg-orange-500 active:bg-orange-700"
            >
              <Download className="size-3.5" />
              <span>Download SVG</span>
            </button>
          </div>
        </>
      )}

      {/* TAB 2 & 3: REACT / REACT NATIVE */}
      {(activeTab === "react" || activeTab === "react-native") && (
        <>
          <div className="min-h-0 flex-1 overflow-hidden">
            <ReadOnlyCodeViewer value={reactCode} />
          </div>

          <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-neutral-200 bg-white px-3.5 dark:border-neutral-700 dark:bg-neutral-800">
            <button
              type="button"
              onClick={() =>
                copyText(
                  activeTab,
                  reactCode,
                  activeTab === "react" ? "React JSX" : "React Native JSX"
                )
              }
              className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-200 px-3 text-xs font-medium text-neutral-800 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-600"
            >
              {copiedKey === activeTab ? (
                <Check className="size-3.5 text-emerald-400" />
              ) : (
                <Copy className="size-3.5" />
              )}
              <span>{copiedKey === activeTab ? "Copied" : "Copy"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const ext = reactOpts.typescript ? "tsx" : "jsx";
                const blob = new Blob([reactCode], { type: "text/plain;charset=utf-8" });
                triggerBlobDownload(blob, `${baseName}.${ext}`);
                onNotify(`Downloaded ${baseName}.${ext}`);
              }}
              className="flex h-8 items-center gap-1.5 rounded-md bg-orange-600 px-3.5 text-xs font-medium text-white shadow-xs hover:bg-orange-500"
            >
              <Download className="size-3.5" />
              <span>Download {reactOpts.typescript ? "TSX" : "JSX"}</span>
            </button>
          </div>
        </>
      )}

      {/* TAB 4: PNG / JPEG / WEBP / ICO */}
      {activeTab === "png" && (
        <>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#d4d4d4] p-6">
            {rasterPreview ? (
              <img
                src={rasterPreview.dataUrl}
                alt="PNG preview"
                className="max-h-full max-w-full object-contain drop-shadow-xs"
              />
            ) : (
              <div className="rounded-md bg-neutral-900/75 px-4 py-2 text-xs text-neutral-200">
                Rendering raster preview...
              </div>
            )}
          </div>

          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-t border-neutral-200 bg-white px-3.5 dark:border-neutral-700 dark:bg-neutral-800">
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Image format"
                value={rasterFormat}
                onChange={(e) => setRasterFormat(e.target.value as RasterFormat)}
                className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-xs font-medium dark:border-neutral-600 dark:bg-neutral-900"
              >
                <option value="png">PNG</option>
                <option value="jpeg">JPEG</option>
                <option value="webp">WebP</option>
                <option value="ico">ICO</option>
              </select>

              <select
                aria-label="Scale"
                value={rasterScale}
                onChange={(e) => setRasterScale(Number(e.target.value))}
                className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-xs font-medium dark:border-neutral-600 dark:bg-neutral-900"
              >
                {SCALE_OPTIONS.map((sc) => (
                  <option key={sc} value={sc}>
                    {sc}x
                  </option>
                ))}
              </select>

              <label className="relative flex items-center">
                <span className="pointer-events-none absolute left-2 text-[11px] text-neutral-400">
                  W
                </span>
                <input
                  type="number"
                  min={1}
                  max={4096}
                  value={rasterW}
                  onChange={(e) => setRasterW(Math.max(1, Number(e.target.value) || 1))}
                  className="h-8 w-20 rounded-md border border-neutral-300 bg-transparent pr-1.5 pl-6 font-mono text-xs focus:border-orange-400 focus:outline-none dark:border-neutral-600"
                />
              </label>

              <label className="relative flex items-center">
                <span className="pointer-events-none absolute left-2 text-[11px] text-neutral-400">
                  H
                </span>
                <input
                  type="number"
                  min={1}
                  max={4096}
                  value={rasterH}
                  onChange={(e) => setRasterH(Math.max(1, Number(e.target.value) || 1))}
                  className="h-8 w-20 rounded-md border border-neutral-300 bg-transparent pr-1.5 pl-6 font-mono text-xs focus:border-orange-400 focus:outline-none dark:border-neutral-600"
                />
              </label>

              {rasterPreview && (
                <span className="ml-1 hidden font-mono text-xs text-neutral-500 xl:inline dark:text-neutral-400">
                  {formatBytes(rasterPreview.byteSize)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyRasterImage}
                className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-200 px-2.5 text-xs font-medium text-neutral-800 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-600"
              >
                {copiedKey === "png" ? (
                  <Check className="size-3.5 text-emerald-400" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span>Copy</span>
              </button>

              <button
                type="button"
                disabled={faviconBusy}
                onClick={handleDownloadFavicons}
                title="Download a .zip of favicon files (ICO + PNG sizes + webmanifest)"
                className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-200 px-2.5 text-xs font-medium text-neutral-800 hover:bg-neutral-300 disabled:opacity-50 dark:bg-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-600"
              >
                <Package className="size-3.5" />
                <span>{faviconBusy ? "Zipping..." : "Favicon set"}</span>
              </button>

              <button
                type="button"
                disabled={!rasterPreview}
                onClick={() => {
                  if (!rasterPreview) return;
                  triggerBlobDownload(rasterPreview.blob, `${baseName}.${rasterFormat}`);
                  onNotify(`Downloaded ${baseName}.${rasterFormat}`);
                }}
                className="flex h-8 items-center gap-1.5 rounded-md bg-orange-600 px-3 text-xs font-medium text-white shadow-xs hover:bg-orange-500 disabled:opacity-50"
              >
                <Download className="size-3.5" />
                <span>Download {rasterFormat.toUpperCase()}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* TAB 5: DATA URI */}
      {activeTab === "data-uri" && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-neutral-100 p-4 dark:bg-neutral-900/60">
          {dataUris ? (
            (
              [
                ["minified", "Minified Data URI", dataUris.minified],
                ["base64", "base64", dataUris.base64],
                ["encoded", "encodeURIComponent", dataUris.encoded],
              ] as const
            ).map(([key, title, item]) => (
              <div
                key={key}
                className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800"
              >
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {title}
                    </span>
                    <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                      {formatBytes(item.bytes)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(key, item.uri, title)}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-700 dark:hover:text-white"
                  >
                    {copiedKey === key ? (
                      <>
                        <Check className="size-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <span>Copy</span>
                    )}
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto border-t border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-[#262626]">
                  <pre className="break-all whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-neutral-700 dark:text-neutral-200">
                    {item.uri}
                  </pre>
                </div>
              </div>
            ))
          ) : (
            <div className="py-12 text-center text-xs text-neutral-500">
              No SVG content to encode.
            </div>
          )}
        </div>
      )}
    </section>
  );
};
