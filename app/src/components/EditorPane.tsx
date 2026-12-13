import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Crop,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Link2,
  PanelLeftOpen,
  Redo2,
  RotateCw,
  Save,
  Scaling,
  Share2,
  SlidersHorizontal,
  Undo2,
  Upload,
  WrapText,
  X,
} from "lucide-react";
import type { IconRecord, OptimizeOptions, PrettifyOptions } from "../types";
import {
  SVGO_PLUGINS,
  createDefaultOptimizeOptions,
  createDefaultPrettifyOptions,
  prettifySvg,
  runSvgoOptimizeAsync,
} from "../utils/svgOptimizer";
import {
  applySvgStroke,
  byteLength,
  convertAllColorsToCurrentColor,
  cropViewBoxToBounds,
  flipSvgX,
  flipSvgY,
  formatBytes,
  inspectSvg,
  replaceSvgColor,
  rotateSvg90,
  setSvgDimensions,
} from "../utils/svgTransforms";
import { SvgCodeEditor, type SvgCodeEditorHandle } from "./SvgCodeEditor";

type PopoverId = "colors" | "stroke" | "dimensions" | "optimize" | "prettify" | null;

interface EditorPaneProps {
  svg: string;
  onChangeSvg: (next: string) => void;
  activeIcon: IconRecord | null;
  sidebarHidden: boolean;
  onShowSidebar: () => void;
  onDownloadSvg: () => void;
  onSaveToLibrary: () => Promise<void>;
  savingToLibrary: boolean;
  onNotify: (msg: string) => void;
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  svg,
  onChangeSvg,
  activeIcon,
  sidebarHidden,
  onShowSidebar,
  onDownloadSvg,
  onSaveToLibrary,
  savingToLibrary,
  onNotify,
}) => {
  const [openPopover, setOpenPopover] = useState<PopoverId>(null);
  const [lineWrap, setLineWrap] = useState(true);
  const [cursor, setCursor] = useState({ line: 1, col: 0 });
  const [copied, setCopied] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  const [optimizeOpts, setOptimizeOpts] = useState<OptimizeOptions>(createDefaultOptimizeOptions);
  const [prettifyOpts, setPrettifyOpts] = useState<PrettifyOptions>(createDefaultPrettifyOptions);
  const [lastOptStats, setLastOptStats] = useState<{ before: number; after: number } | null>(null);

  const editorHandleRef = useRef<SvgCodeEditorHandle | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const deferredSvg = useDeferredValue(svg);
  const info = useMemo(() => inspectSvg(deferredSvg), [deferredSvg]);
  const currentBytes = useMemo(() => byteLength(svg), [svg]);
  const [estimatedSavingsPct, setEstimatedSavingsPct] = useState(0);

  // Debounced async SVGO savings estimate (never blocks typing or loads SVGO until idle)
  useEffect(() => {
    if (!deferredSvg.trim() || !info.valid || currentBytes > 120_000) {
      setEstimatedSavingsPct(0);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      runSvgoOptimizeAsync(deferredSvg, optimizeOpts)
        .then((opt) => {
          if (cancelled) return;
          const optBytes = byteLength(opt);
          if (currentBytes <= 0 || optBytes >= currentBytes) {
            setEstimatedSavingsPct(0);
          } else {
            setEstimatedSavingsPct(Math.round(((currentBytes - optBytes) / currentBytes) * 100));
          }
        })
        .catch(() => {
          if (!cancelled) setEstimatedSavingsPct(0);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deferredSvg, info.valid, optimizeOpts, currentBytes]);

  const isAlreadyPrettified = useMemo(() => {
    if (!deferredSvg.trim() || !info.valid) return false;
    return prettifySvg(deferredSvg, prettifyOpts).trim() === deferredSvg.trim();
  }, [deferredSvg, info.valid, prettifyOpts]);

  // Controlled local inputs for Dimensions & Stroke popovers
  const [dimW, setDimW] = useState<string>(String(info.width));
  const [dimH, setDimH] = useState<string>(String(info.height));
  const [strokeW, setStrokeW] = useState<number>(info.strokeWidth);
  const [strokeColor, setStrokeColor] = useState<string>(
    info.stroke.startsWith("#") ? info.stroke : "#000000"
  );

  useEffect(() => {
    setDimW(String(info.width));
    setDimH(String(info.height));
    setStrokeW(info.strokeWidth);
    if (info.stroke.startsWith("#") && info.stroke.length === 7) {
      setStrokeColor(info.stroke);
    }
  }, [info.width, info.height, info.strokeWidth, info.stroke]);

  // Reset optimize comparison pill when switching icons
  useEffect(() => {
    setLastOptStats(null);
  }, [activeIcon?.id]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!openPopover) return;
    const onDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openPopover]);

  const togglePopover = (id: PopoverId) => {
    setOpenPopover((cur) => (cur === id ? null : id));
  };

  const handleOptimize = async () => {
    if (!svg.trim()) return;
    const before = byteLength(svg);
    const optimized = await runSvgoOptimizeAsync(svg, optimizeOpts);
    const after = byteLength(optimized);
    onChangeSvg(optimized);
    setLastOptStats({ before, after });
    const pct = before > 0 ? Math.round(((before - after) / before) * 100) : 0;
    onNotify(
      pct > 0
        ? `Optimized: ${formatBytes(before)} → ${formatBytes(after)} (-${pct}%)`
        : "SVG is already fully optimized"
    );
  };

  const handlePrettify = () => {
    if (!svg.trim()) return;
    const formatted = prettifySvg(svg, prettifyOpts);
    onChangeSvg(formatted);
    onNotify("SVG prettified");
  };

  const handleCropViewBox = () => {
    const res = cropViewBoxToBounds(svg);
    if (res.changed) {
      onChangeSvg(res.svg);
      onNotify("Trimmed viewBox to exact artwork bounds");
    } else {
      onNotify("viewBox is already tightly cropped");
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(svg);
      setCopied(true);
      onNotify("SVG copied to clipboard");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      onNotify("Clipboard permission denied");
    }
  };

  const handleFileUpload = (file: File | null | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChangeSvg(reader.result);
        onNotify(`Loaded ${file.name}`);
      }
    };
    reader.readAsText(file);
  };

  const handleDimApply = (nextW: string, nextH: string) => {
    setDimW(nextW);
    setDimH(nextH);
    const wVal = parseFloat(nextW);
    const hVal = parseFloat(nextH);
    if (Number.isFinite(wVal) && wVal > 0 && Number.isFinite(hVal) && hVal > 0) {
      onChangeSvg(setSvgDimensions(svg, wVal, hVal));
    }
  };

  const handleStrokeApply = (w: number, color: string) => {
    setStrokeW(w);
    setStrokeColor(color);
    onChangeSvg(applySvgStroke(svg, w, color));
  };

  const maxStroke = Math.max(130, Math.round(info.viewBox.width * 0.12));
  const strokeStep = maxStroke > 50 ? 5 : 0.5;
  const visibleSwatches = info.colors.slice(0, 4);

  return (
    <section
      className="relative flex h-full min-w-0 flex-1 flex-col bg-[#262626] text-neutral-100"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleFileUpload(file);
      }}
    >
      {/* Top Editor Toolbar (exact svgviewer.dev layout) */}
      <div
        ref={toolbarRef}
        className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-neutral-700 bg-neutral-800 px-3"
      >
        {/* Left: Transform + Colors + Stroke + Dimensions + Crop */}
        <div className="flex min-w-0 items-center gap-1">
          {sidebarHidden && (
            <button
              type="button"
              onClick={onShowSidebar}
              aria-label="Show sidebar"
              title="Show sidebar"
              className="mr-1 flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white"
            >
              <PanelLeftOpen className="size-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onChangeSvg(rotateSvg90(svg))}
            aria-label="Rotate"
            title="Rotate 90° clockwise"
            className="flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white"
          >
            <RotateCw className="size-4" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSvg(flipSvgY(svg))}
            aria-label="Flip Y"
            title="Flip vertically"
            className="flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white"
          >
            <FlipVertical2 className="size-4" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSvg(flipSvgX(svg))}
            aria-label="Flip X"
            title="Flip horizontally"
            className="flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white"
          >
            <FlipHorizontal2 className="size-4" />
          </button>

          {/* Colors Swatches Pill */}
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("colors")}
              aria-label="Colors"
              title="Edit SVG colors"
              className={`flex h-8 items-center rounded-md px-2 transition hover:bg-neutral-100/10 ${
                openPopover === "colors" ? "bg-neutral-100/10 ring-1 ring-orange-400/60" : ""
              }`}
            >
              {visibleSwatches.length > 0 ? (
                <span className="flex items-center -space-x-1.5">
                  {visibleSwatches.map((c) => (
                    <span
                      key={c.color}
                      style={{ backgroundColor: c.color }}
                      className="size-4 rounded-full border border-neutral-800 shadow-xs"
                    />
                  ))}
                </span>
              ) : (
                <span className="size-4 rounded-full border border-neutral-500 bg-neutral-300" />
              )}
            </button>

            {openPopover === "colors" && (
              <div className="absolute top-10 left-0 z-50 w-72 rounded-lg border border-neutral-700 bg-neutral-800 p-3 shadow-2xl">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                    Colors ({info.colors.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenPopover(null)}
                    className="text-neutral-400 hover:text-white"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>

                {info.colors.length === 0 ? (
                  <p className="py-3 text-xs text-neutral-400">
                    No explicit hex colors found in this SVG.
                  </p>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {info.colors.map((entry) => (
                      <div key={entry.color} className="flex items-center gap-2">
                        <input
                          type="color"
                          value={entry.color}
                          onChange={(e) =>
                            onChangeSvg(replaceSvgColor(svg, entry.color, e.target.value))
                          }
                          className="size-7 shrink-0 cursor-pointer rounded border border-neutral-600 bg-transparent p-0.5"
                          title={`Replace ${entry.color}`}
                        />
                        <input
                          type="text"
                          defaultValue={entry.color}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v && v !== entry.color) {
                              onChangeSvg(replaceSvgColor(svg, entry.color, v));
                            }
                          }}
                          className="h-7 w-24 rounded border border-neutral-700 bg-neutral-900/70 px-2 font-mono text-xs text-neutral-100 focus:border-orange-400 focus:outline-none"
                        />
                        <span className="w-7 text-right font-mono text-[11px] text-neutral-400">
                          x{entry.count}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeSvg(replaceSvgColor(svg, entry.color, "currentColor"))
                          }
                          className="ml-auto rounded px-1.5 py-1 text-[11px] text-neutral-300 hover:bg-neutral-700 hover:text-white"
                        >
                          currentColor
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {info.colors.length > 0 && (
                  <div className="mt-3 border-t border-neutral-700 pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSvg(convertAllColorsToCurrentColor(svg));
                        onNotify("Converted all colors to currentColor");
                      }}
                      className="h-8 w-full rounded-md border border-neutral-600 bg-neutral-700/60 text-xs font-medium text-neutral-100 hover:bg-neutral-700"
                    >
                      Convert all to currentColor
                    </button>
                    <p className="mt-2 text-[11px] leading-snug text-neutral-400">
                      currentColor makes the SVG inherit its color from CSS, e.g.{" "}
                      <code className="text-neutral-300">color: red</code>.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Stroke Popover Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("stroke")}
              aria-label="Stroke"
              title="Edit stroke width & color"
              className={`flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white ${
                openPopover === "stroke" ? "bg-neutral-100/10 text-orange-400" : ""
              }`}
            >
              <SlidersHorizontal className="size-4" />
            </button>

            {openPopover === "stroke" && (
              <div className="absolute top-10 left-0 z-50 w-68 rounded-lg border border-neutral-700 bg-neutral-800 p-3 shadow-2xl">
                <div className="mb-2.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Stroke
                </div>
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={0}
                    max={maxStroke}
                    step={strokeStep}
                    value={strokeW}
                    onChange={(e) => handleStrokeApply(parseFloat(e.target.value), strokeColor)}
                    className="h-1.5 flex-1 cursor-pointer accent-orange-500"
                  />
                  <input
                    type="number"
                    min={0}
                    step={strokeStep}
                    value={strokeW}
                    onChange={(e) =>
                      handleStrokeApply(Math.max(0, parseFloat(e.target.value) || 0), strokeColor)
                    }
                    className="h-7 w-16 rounded border border-neutral-600 bg-neutral-900/70 px-2 font-mono text-xs text-neutral-100 focus:border-orange-400 focus:outline-none"
                  />
                </div>
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    type="color"
                    value={strokeColor.startsWith("#") ? strokeColor : "#000000"}
                    onChange={(e) => handleStrokeApply(strokeW || strokeStep, e.target.value)}
                    className="size-7 shrink-0 cursor-pointer rounded border border-neutral-600 bg-transparent p-0.5"
                  />
                  <input
                    type="text"
                    value={strokeColor}
                    onChange={(e) => handleStrokeApply(strokeW || strokeStep, e.target.value)}
                    className="h-7 flex-1 rounded border border-neutral-600 bg-neutral-900/70 px-2 font-mono text-xs text-neutral-100 focus:border-orange-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleStrokeApply(strokeW || strokeStep, "currentColor")}
                    className="rounded px-1.5 py-1 text-[11px] text-neutral-300 hover:bg-neutral-700 hover:text-white"
                  >
                    currentColor
                  </button>
                </div>
                <p className="mt-2.5 text-[11px] leading-snug text-neutral-400">
                  Sets the stroke of the &lt;svg&gt;, which shapes with a stroke of their own keep
                  theirs over.
                </p>
              </div>
            )}
          </div>

          {/* Set Dimensions Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("dimensions")}
              title="Set SVG width & height"
              className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs text-neutral-300 hover:bg-neutral-100/10 hover:text-white ${
                openPopover === "dimensions" ? "bg-neutral-100/10 text-orange-400" : ""
              }`}
            >
              <Scaling className="size-3.5 shrink-0" />
              <span className="hidden xl:inline">Set Dimensions</span>
            </button>

            {openPopover === "dimensions" && (
              <div className="absolute top-10 left-0 z-50 w-56 rounded-lg border border-neutral-700 bg-neutral-800 p-3 shadow-2xl">
                <div className="mb-2.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Dimensions
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="relative flex items-center">
                    <span className="pointer-events-none absolute left-2.5 text-xs font-medium text-neutral-400">
                      W
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={dimW}
                      onChange={(e) => handleDimApply(e.target.value, dimH)}
                      className="h-9 w-full rounded-md border border-neutral-600 bg-neutral-900/70 pr-2 pl-7 font-mono text-xs text-neutral-100 focus:border-orange-400 focus:outline-none"
                    />
                  </label>
                  <label className="relative flex items-center">
                    <span className="pointer-events-none absolute left-2.5 text-xs font-medium text-neutral-400">
                      H
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={dimH}
                      onChange={(e) => handleDimApply(dimW, e.target.value)}
                      className="h-9 w-full rounded-md border border-neutral-600 bg-neutral-900/70 pr-2 pl-7 font-mono text-xs text-neutral-100 focus:border-orange-400 focus:outline-none"
                    />
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {[16, 24, 32, 48, 64, 128].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => handleDimApply(String(sz), String(sz))}
                      className="rounded bg-neutral-700/70 px-1.5 py-0.5 text-[11px] text-neutral-300 hover:bg-neutral-600 hover:text-white"
                    >
                      {sz}px
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Trim / Crop ViewBox Button */}
          <button
            type="button"
            onClick={handleCropViewBox}
            aria-label="Trim viewBox to bounds"
            title="Trim viewBox whitespace to artwork bounds"
            className="flex size-8 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-100/10 hover:text-white"
          >
            <Crop className="size-4" />
          </button>
        </div>

        {/* Right: Optimize Split Button + Prettify Split Button */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Optimize Split Button */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={handleOptimize}
              className="flex h-8 items-center gap-1.5 rounded-l-md px-2 text-xs font-medium text-neutral-200 hover:bg-neutral-100/10"
              title="Optimize SVG with SVGO"
            >
              <span>Optimize</span>
              {estimatedSavingsPct > 0 ? (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[11px] text-emerald-400">
                  -{estimatedSavingsPct}%
                </span>
              ) : lastOptStats && lastOptStats.before > lastOptStats.after ? (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[11px] text-emerald-400">
                  -
                  {Math.round(
                    ((lastOptStats.before - lastOptStats.after) / lastOptStats.before) * 100
                  )}
                  %
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => togglePopover("optimize")}
              aria-label="Optimize options"
              className={`flex h-8 w-6 items-center justify-center rounded-r-md text-neutral-400 hover:bg-neutral-100/10 hover:text-white ${
                openPopover === "optimize" ? "bg-neutral-100/10 text-orange-400" : ""
              }`}
            >
              <ChevronDown className="size-3.5" />
            </button>

            {openPopover === "optimize" && (
              <div className="absolute top-10 right-0 z-50 w-[460px] max-w-[90vw] rounded-lg border border-neutral-700 bg-neutral-800 p-3.5 shadow-2xl">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                    Optimize Options (SVGO)
                  </span>
                  <button
                    type="button"
                    onClick={() => setOptimizeOpts(createDefaultOptimizeOptions())}
                    className="text-[11px] text-orange-400 hover:text-orange-300"
                  >
                    Reset defaults
                  </button>
                </div>

                <div className="mb-3 flex items-center gap-3 rounded-md bg-neutral-900/60 px-3 py-2">
                  <span className="text-xs text-neutral-300">Number precision</span>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={optimizeOpts.floatPrecision}
                    onChange={(e) =>
                      setOptimizeOpts((prev) => ({
                        ...prev,
                        floatPrecision: Number(e.target.value),
                      }))
                    }
                    className="h-1.5 flex-1 cursor-pointer accent-orange-500"
                  />
                  <span className="w-5 text-right font-mono text-xs text-orange-400">
                    {optimizeOpts.floatPrecision}
                  </span>
                </div>

                <div className="grid max-h-72 grid-cols-2 gap-x-3 gap-y-1.5 overflow-y-auto pr-1">
                  {SVGO_PLUGINS.map((plugin) => (
                    <label
                      key={plugin.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs text-neutral-300 hover:bg-neutral-700/50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(optimizeOpts.plugins[plugin.id])}
                        onChange={(e) =>
                          setOptimizeOpts((prev) => ({
                            ...prev,
                            plugins: { ...prev.plugins, [plugin.id]: e.target.checked },
                          }))
                        }
                        className="size-3.5 rounded accent-orange-500"
                      />
                      <span className="truncate">{plugin.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Prettify Split Button */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={handlePrettify}
              className={`flex h-8 items-center gap-1 rounded-l-md px-2 text-xs font-medium hover:bg-neutral-100/10 ${
                isAlreadyPrettified ? "text-neutral-400" : "text-neutral-200"
              }`}
              title="Format & indent SVG markup"
            >
              {isAlreadyPrettified && <Check className="size-3.5 text-emerald-400" />}
              <span>{isAlreadyPrettified ? "Prettified" : "Prettify"}</span>
            </button>
            <button
              type="button"
              onClick={() => togglePopover("prettify")}
              aria-label="Prettify options"
              className={`flex h-8 w-6 items-center justify-center rounded-r-md text-neutral-400 hover:bg-neutral-100/10 hover:text-white ${
                openPopover === "prettify" ? "bg-neutral-100/10 text-orange-400" : ""
              }`}
            >
              <ChevronDown className="size-3.5" />
            </button>

            {openPopover === "prettify" && (
              <div className="absolute top-10 right-0 z-50 w-60 rounded-lg border border-neutral-700 bg-neutral-800 p-3 shadow-2xl">
                <div className="mb-2.5 text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Prettify Options
                </div>
                <div className="mb-3 grid grid-cols-3 gap-1 rounded-md bg-neutral-900/70 p-1">
                  {(
                    [
                      ["2", "2 spaces"],
                      ["4", "4 spaces"],
                      ["tab", "Tab"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPrettifyOpts((prev) => ({ ...prev, indent: val }))}
                      className={`rounded py-1 text-[11px] font-medium transition ${
                        prettifyOpts.indent === val
                          ? "bg-orange-600 text-white"
                          : "text-neutral-400 hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="mb-3 flex cursor-pointer items-center gap-2 text-xs text-neutral-200">
                  <input
                    type="checkbox"
                    checked={prettifyOpts.shortTags}
                    onChange={(e) =>
                      setPrettifyOpts((prev) => ({ ...prev, shortTags: e.target.checked }))
                    }
                    className="size-3.5 accent-orange-500"
                  />
                  <span>Short tags (&lt;path /&gt;)</span>
                </label>
                <button
                  type="button"
                  onClick={() => setPrettifyOpts(createDefaultPrettifyOptions())}
                  className="h-7 w-full rounded border border-neutral-600 text-xs text-neutral-300 hover:bg-neutral-700"
                >
                  Reset to defaults
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Editor Sub-Header Bar (Line X:Y | Undo/Redo, Wrap, Clear) */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-neutral-700/60 bg-[#262626] px-3 text-xs">
        <div className="flex items-center gap-3 font-mono text-[11px] text-neutral-400">
          <span>
            Line {cursor.line}:{cursor.col}
          </span>
          <span className="text-neutral-500">{formatBytes(currentBytes)}</span>
          {!info.valid && svg.trim().length > 0 && (
            <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-red-400">Invalid SVG</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => editorHandleRef.current?.undo()}
            title="Undo (Ctrl+Z)"
            className="flex size-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-700 hover:text-white"
          >
            <Undo2 className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => editorHandleRef.current?.redo()}
            title="Redo (Ctrl+Y)"
            className="flex size-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-700 hover:text-white"
          >
            <Redo2 className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setLineWrap((v) => !v)}
            aria-label="Wrap long lines"
            aria-pressed={lineWrap}
            className={`flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition ${
              lineWrap
                ? "bg-orange-500/15 text-orange-300"
                : "text-neutral-400 hover:bg-neutral-700 hover:text-neutral-200"
            }`}
          >
            <WrapText className="size-3.5" />
            <span>Wrap</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeSvg("")}
            className="h-6 rounded bg-neutral-700 px-2.5 text-xs font-medium text-white hover:bg-neutral-600"
          >
            Clear
          </button>
        </div>
      </div>

      {/* CodeMirror 6 Body */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <SvgCodeEditor
          value={svg}
          onChange={onChangeSvg}
          lineWrap={lineWrap}
          onCursorChange={(line, col) => setCursor({ line, col })}
          editorRef={editorHandleRef}
        />

        {dragActive && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-orange-400 bg-neutral-900/80 backdrop-blur-[1px]">
            <div className="rounded-lg bg-neutral-800 px-5 py-3 text-sm font-medium text-orange-300 shadow-lg">
              Drop .svg file to load into editor
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Bar (Upload | Copy, Download, Save/Share) */}
      <div className="flex h-14 shrink-0 items-center justify-between border-t border-neutral-700 bg-neutral-800 px-3.5">
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".svg,image/svg+xml"
            className="hidden"
            onChange={(e) => {
              handleFileUpload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-8 items-center gap-1.5 rounded-md bg-orange-600 px-3 text-xs font-medium text-white shadow-xs hover:bg-orange-500 active:bg-orange-700"
          >
            <Upload className="size-3.5" />
            <span>Upload</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-700 px-3 text-xs font-medium text-neutral-100 hover:bg-neutral-600"
          >
            {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>

          <button
            type="button"
            onClick={onDownloadSvg}
            className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-700 px-3 text-xs font-medium text-neutral-100 hover:bg-neutral-600"
          >
            <Download className="size-3.5" />
            <span>Download</span>
          </button>

          <button
            type="button"
            onClick={() => setShareModalOpen(true)}
            className="flex h-8 items-center gap-1.5 rounded-md bg-neutral-100 px-3 text-xs font-semibold text-neutral-900 hover:bg-white"
          >
            <Share2 className="size-3.5" />
            <span>Save / Share</span>
          </button>
        </div>
      </div>

      {/* Save / Share Modal */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
          onClick={() => setShareModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-neutral-700 bg-neutral-800 p-5 text-neutral-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Save or Share Icon</h3>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            {activeIcon && (
              <div className="mb-4 rounded-lg border border-neutral-700 bg-neutral-900/60 p-3 text-xs">
                <div className="font-semibold text-neutral-100">{activeIcon.title}</div>
                <div className="mt-0.5 text-neutral-400">
                  ID #{activeIcon.id} · {activeIcon.collection_name || "Uncategorized"}
                  {activeIcon.license ? ` · ${activeIcon.license}` : ""}
                </div>
                <div className="mt-2 truncate font-mono text-[11px] text-neutral-400">
                  {activeIcon.file_path}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              {activeIcon && (
                <button
                  type="button"
                  disabled={savingToLibrary}
                  onClick={async () => {
                    await onSaveToLibrary();
                    setShareModalOpen(false);
                  }}
                  className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-orange-600 text-xs font-medium text-white hover:bg-orange-500 disabled:opacity-50"
                >
                  <Save className="size-3.5" />
                  <span>{savingToLibrary ? "Saving..." : "Save edits to local library file"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(window.location.href);
                  onNotify("Copied direct local icon URL");
                  setShareModalOpen(false);
                }}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-neutral-700 text-xs font-medium text-neutral-100 hover:bg-neutral-600"
              >
                <Link2 className="size-3.5" />
                <span>Copy local studio URL</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
