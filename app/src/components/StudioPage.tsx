import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchIconById,
  fetchIcons,
  fetchLicenses,
  fetchRandomIcon,
  fetchStats,
  saveIconToLibrary,
} from "../api";
import type { IconRecord, LibraryStats, RightTab } from "../types";
import { EditorPane } from "./EditorPane";
import { RightPane } from "./RightPane";
import { Sidebar } from "./Sidebar";

interface StudioPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

function parseIconIdFromPath(): number | null {
  const m = window.location.pathname.match(/^\/s\/(\d+)/);
  return m ? Number(m[1]) : null;
}

function parseTabFromLocation(): RightTab {
  const p = window.location.pathname;
  if (p.startsWith("/svg-to-react-native-jsx")) return "react-native";
  if (p.startsWith("/svg-to-react-jsx") || p.startsWith("/svg-to-component")) return "react";
  if (p.startsWith("/svg-to-png")) return "png";
  if (p.startsWith("/svg-to-data-uri") || p.startsWith("/svg-to-base64")) return "data-uri";

  const tabParam = new URLSearchParams(window.location.search).get("tab");
  if (
    tabParam === "preview" ||
    tabParam === "react" ||
    tabParam === "react-native" ||
    tabParam === "png" ||
    tabParam === "data-uri"
  ) {
    return tabParam;
  }
  return "preview";
}

/** Main 3-pane SVG Studio workspace (Sidebar, CodeMirror Editor, Live Preview & Converters). */
export const StudioPage: React.FC<StudioPageProps> = ({ darkMode, onToggleDarkMode }) => {
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(210);
  const [editorRatio, setEditorRatio] = useState(0.5);

  const [activeIcon, setActiveIcon] = useState<IconRecord | null>(null);
  const [svg, setSvg] = useState<string>("");
  const [activeTab, setActiveTab] = useState<RightTab>(parseTabFromLocation);
  const [licenses, setLicenses] = useState<{ name: string; count: number }[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    document.title = "Studio — SVG Icon Library";
    fetchStats().then(setStats).catch(() => {});
    fetchLicenses().then(setLicenses).catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const wantsRandom = params.get("random") === "1";
    const urlId = parseIconIdFromPath();

    if (wantsRandom) {
      fetchRandomIcon()
        .then((icon) => {
          setActiveIcon(icon);
          setSvg(icon.svg || "");
          document.title = `${icon.title} — SVGViewer Studio`;
        })
        .catch(() => {});
      return;
    }

    const preferredId = urlId ?? 626871;
    fetchIconById(preferredId)
      .then((icon) => {
        setActiveIcon(icon);
        setSvg(icon.svg || "");
        if (urlId) {
          document.title = `${icon.title} — SVGViewer Studio`;
        }
      })
      .catch(() => {
        fetchIcons({ limit: 1, include_svg: true })
          .then((res) => {
            if (res.icons[0]) {
              setActiveIcon(res.icons[0]);
              setSvg(res.icons[0].svg || "");
            }
          })
          .catch(() => {});
      });
  }, []);

  const handleSelectIcon = useCallback((icon: IconRecord) => {
    setActiveIcon(icon);
    if (icon.svg) {
      setSvg(icon.svg);
    } else {
      fetchIconById(icon.id).then((full) => {
        setActiveIcon(full);
        setSvg(full.svg || "");
      });
    }
    const nextPath = `/s/${icon.id}/${icon.slug}`;
    if (window.location.pathname !== nextPath) {
      window.history.replaceState(null, "", nextPath);
    }
    document.title = `${icon.title} — SVGViewer Studio`;
  }, []);

  const handleRandomIcon = useCallback(() => {
    fetchRandomIcon()
      .then((icon) => {
        handleSelectIcon(icon);
        notify(`Loaded random icon: ${icon.title}`);
      })
      .catch(() => notify("Failed to load random icon"));
  }, [handleSelectIcon, notify]);

  const handleDownloadSvg = useCallback(() => {
    if (!svg.trim()) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeIcon?.slug || "icon"}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify(`Downloaded ${activeIcon?.slug || "icon"}.svg`);
  }, [svg, activeIcon, notify]);

  const handleSaveToLibrary = useCallback(async () => {
    if (!activeIcon) return;
    setSaving(true);
    try {
      await saveIconToLibrary(activeIcon.id, svg, activeIcon.title);
      notify(`Saved edits to ${activeIcon.file_path}`);
    } catch (err) {
      notify(`Save failed: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      setSaving(false);
    }
  }, [activeIcon, svg, notify]);

  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(150, Math.min(380, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startSplitResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const rel = (ev.clientX - rect.left) / rect.width;
      setEditorRatio(Math.max(0.25, Math.min(0.75, rel)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <main className="relative flex h-screen w-screen overflow-hidden bg-neutral-50 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
      {!sidebarHidden && (
        <>
          <Sidebar
            width={sidebarWidth}
            darkMode={darkMode}
            onToggleDarkMode={onToggleDarkMode}
            onHideSidebar={() => setSidebarHidden(true)}
            activeIcon={activeIcon}
            onSelectIcon={handleSelectIcon}
            onRandomIcon={handleRandomIcon}
            licenses={licenses}
            stats={stats}
          />
          <div
            onPointerDown={startSidebarResize}
            title="Drag to resize sidebar"
            className="w-1 shrink-0 cursor-col-resize bg-transparent transition hover:bg-orange-500/60"
          />
        </>
      )}

      <div ref={workspaceRef} className="flex min-w-0 flex-1 overflow-hidden">
        <div style={{ width: `${editorRatio * 100}%` }} className="flex h-full min-w-0 shrink-0">
          <EditorPane
            svg={svg}
            onChangeSvg={setSvg}
            activeIcon={activeIcon}
            sidebarHidden={sidebarHidden}
            onShowSidebar={() => setSidebarHidden(false)}
            onDownloadSvg={handleDownloadSvg}
            onSaveToLibrary={handleSaveToLibrary}
            savingToLibrary={saving}
            onNotify={notify}
          />
        </div>

        <div
          onPointerDown={startSplitResize}
          title="Drag to resize editor and preview"
          className="w-1.5 shrink-0 cursor-col-resize border-l border-neutral-200 bg-neutral-200/40 transition hover:bg-orange-500/60 dark:border-neutral-700 dark:bg-neutral-800"
        />

        <div className="flex h-full min-w-0 flex-1">
          <RightPane
            svg={svg}
            activeIcon={activeIcon}
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            onDownloadSvg={handleDownloadSvg}
            onNotify={notify}
          />
        </div>
      </div>

      {toast && (
        <div className="pointer-events-none fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-neutral-700 bg-neutral-900/95 px-4 py-2 text-xs font-medium text-neutral-100 shadow-2xl">
          {toast}
        </div>
      )}
    </main>
  );
};
