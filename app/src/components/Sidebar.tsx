import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  FolderOpen,
  Home,
  Moon,
  MoreVertical,
  PanelLeftClose,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { fetchCollectionById, fetchCollections, fetchIcons } from "../api";
import { navigateTo } from "../router";
import type { CollectionRecord, IconRecord, LibraryStats } from "../types";

interface SidebarProps {
  width: number;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onHideSidebar: () => void;
  activeIcon: IconRecord | null;
  onSelectIcon: (icon: IconRecord) => void;
  onRandomIcon: () => void;
  licenses: { name: string; count: number }[];
  stats: LibraryStats | null;
}

const STYLE_OPTIONS = [
  { value: "any", label: "Any style" },
  { value: "filled", label: "Filled" },
  { value: "outline", label: "Outline" },
  { value: "duotone", label: "Duotone" },
  { value: "multicolor", label: "Multicolor" },
];

const STOP_WORDS = new Set([
  "icon",
  "icons",
  "svg",
  "outline",
  "filled",
  "solid",
  "line",
  "duotone",
  "multicolor",
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "with",
  "and",
  "or",
  "to",
  "for",
]);

function extractSimilarQueries(icon: IconRecord): { primary: string; fallback: string } {
  const words = (icon.title || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const primary = words.slice(0, 2).join(" ") || icon.tags?.[0] || icon.slug.replace(/-/g, " ");
  const fallback = words[0] || icon.tags?.[0] || "";
  return { primary: primary.trim(), fallback: fallback.trim() };
}

function readInitialSidebarParams() {
  const params = new URLSearchParams(window.location.search);
  const q = params.get("q")?.trim() || "";
  const license = params.get("license")?.trim() || "any";
  const style = params.get("style")?.trim() || "any";
  const cidRaw = params.get("collection_id");
  const cid = cidRaw && /^\d+$/.test(cidRaw) ? Number(cidRaw) : null;
  const cname = params.get("collection_name")?.trim() || (cid ? `Collection #${cid}` : "");
  const openCols =
    params.get("collections") === "1" || window.location.pathname.startsWith("/collections");
  const startedWithIcon = /^\/s\/\d+/.test(window.location.pathname) && !q && cid == null;
  return { q, license, style, cid, cname, openCols, startedWithIcon };
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  darkMode,
  onToggleDarkMode,
  onHideSidebar,
  activeIcon,
  onSelectIcon,
  onRandomIcon,
  licenses,
  stats,
}) => {
  const initialParams = useRef(readInitialSidebarParams()).current;
  const [query, setQuery] = useState(initialParams.q);
  const [debouncedQuery, setDebouncedQuery] = useState(initialParams.q);
  const [license, setLicense] = useState(initialParams.license);
  const [styleFilter, setStyleFilter] = useState(initialParams.style);
  const [showStyleFilter, setShowStyleFilter] = useState(initialParams.style !== "any");

  const [collectionMode, setCollectionMode] = useState<{
    id: number;
    name: string;
  } | null>(
    initialParams.cid != null
      ? { id: initialParams.cid, name: initialParams.cname }
      : null
  );
  const [similarMode, setSimilarMode] = useState<{
    title: string;
    query: string;
    fallbackQuery: string;
    collectionId: number | null;
  } | null>(null);
  const similarInitializedRef = useRef(false);

  const [icons, setIcons] = useState<IconRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [collectionsModalOpen, setCollectionsModalOpen] = useState(initialParams.openCols);
  const [colSearch, setColSearch] = useState("");
  const [colResults, setColResults] = useState<CollectionRecord[]>([]);
  const [colLoading, setColLoading] = useState(false);

  const menuRef = useRef<HTMLDivElement | null>(null);

  // Resolve real collection name if navigated via ?collection_id=... without collection_name
  useEffect(() => {
    if (initialParams.cid == null || new URLSearchParams(window.location.search).get("collection_name")) {
      return;
    }
    fetchCollectionById(initialParams.cid)
      .then((col) => {
        if (col.name) {
          setCollectionMode({ id: col.collection_id, name: col.name });
        }
      })
      .catch(() => {});
  }, [initialParams.cid]);

  // Initialize similar-icons mode when opening a specific icon via /s/:id/:slug
  useEffect(() => {
    if (!initialParams.startedWithIcon || similarInitializedRef.current || !activeIcon) {
      return;
    }
    similarInitializedRef.current = true;
    const { primary, fallback } = extractSimilarQueries(activeIcon);
    if (primary || activeIcon.collection_id) {
      setSimilarMode({
        title: activeIcon.title,
        query: primary,
        fallbackQuery: fallback,
        collectionId: activeIcon.collection_id,
      });
    }
  }, [activeIcon, initialParams.startedWithIcon]);

  // Debounce search query
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

  // Load icons whenever filters, collectionMode, or similarMode change
  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    const loadIcons = async () => {
      const lic = license !== "any" ? license : undefined;
      const sty = styleFilter !== "any" ? styleFilter : undefined;

      if (debouncedQuery || collectionMode) {
        return fetchIcons({
          q: debouncedQuery || undefined,
          license: lic,
          style: sty,
          collection_id: collectionMode ? collectionMode.id : undefined,
          limit: 48,
          offset: 0,
          include_svg: true,
        });
      }

      if (similarMode) {
        if (similarMode.query) {
          const primaryRes = await fetchIcons({
            q: similarMode.query,
            license: lic,
            style: sty,
            limit: 48,
            offset: 0,
            include_svg: true,
          });
          if (primaryRes.icons.length >= 4 || (!similarMode.fallbackQuery && !similarMode.collectionId)) {
            return primaryRes;
          }
        }

        if (similarMode.fallbackQuery && similarMode.fallbackQuery !== similarMode.query) {
          const fbRes = await fetchIcons({
            q: similarMode.fallbackQuery,
            license: lic,
            style: sty,
            limit: 48,
            offset: 0,
            include_svg: true,
          });
          if (fbRes.icons.length >= 4 || !similarMode.collectionId) {
            return fbRes;
          }
        }

        if (similarMode.collectionId != null) {
          return fetchIcons({
            collection_id: similarMode.collectionId,
            license: lic,
            style: sty,
            limit: 48,
            offset: 0,
            include_svg: true,
          });
        }
      }

      return fetchIcons({
        license: lic,
        style: sty,
        limit: 48,
        offset: 0,
        include_svg: true,
      });
    };

    loadIcons()
      .then((res) => {
        if (cancelled) return;
        setIcons(res.icons);
        setTotal(res.total);
        setHasMore(res.has_more);
      })
      .catch(() => {
        if (!cancelled) {
          setIcons([]);
          setTotal(0);
          setHasMore(false);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, license, styleFilter, collectionMode, similarMode]);

  // Close 3-dot menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  // Load collections when modal opens or search changes
  useEffect(() => {
    if (!collectionsModalOpen) return;
    let cancelled = false;
    setColLoading(true);
    const t = setTimeout(() => {
      fetchCollections(colSearch.trim(), 60, 0)
        .then((res) => {
          if (!cancelled) setColResults(res.collections);
        })
        .finally(() => {
          if (!cancelled) setColLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [collectionsModalOpen, colSearch]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const effectiveQ = debouncedQuery || (similarMode && !collectionMode ? similarMode.query : "");
      const res = await fetchIcons({
        q: effectiveQ || undefined,
        license: license !== "any" ? license : undefined,
        style: styleFilter !== "any" ? styleFilter : undefined,
        collection_id: collectionMode ? collectionMode.id : undefined,
        limit: 48,
        offset: icons.length,
        include_svg: true,
      });
      setIcons((prev) => [...prev, ...res.icons]);
      setHasMore(res.has_more);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpenCurrentCollection = () => {
    if (!activeIcon?.collection_id) return;
    setQuery("");
    setCollectionMode({
      id: activeIcon.collection_id,
      name: activeIcon.collection_name || `Collection #${activeIcon.collection_id}`,
    });
  };

  const compact = width < 175;

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col border-r border-neutral-200 bg-white text-neutral-900 select-none dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
    >
      {/* Top Brand + Theme + Collapse Header */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2.5">
        <button
          type="button"
          onClick={() => {
            setCollectionMode(null);
            setQuery("");
            setLicense("any");
            setStyleFilter("any");
          }}
          className="flex items-center gap-2 text-left hover:opacity-90"
          title="SVGViewer Local Library"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-orange-500 text-white shadow-xs">
            <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
              <path d="M5 18L12 5l7 13H5z" />
            </svg>
          </span>
          {!compact && (
            <span className="text-sm font-semibold tracking-tight">
              <span className="text-orange-400">SVG</span>Viewer
            </span>
          )}
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => navigateTo("/")}
            aria-label="Back to home"
            title="Back to Home"
            className="flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
          >
            <Home className="size-4" />
          </button>
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label="Toggle dark mode"
            title={darkMode ? "Light mode" : "Dark mode"}
            className="flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
          >
            {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
          <button
            type="button"
            onClick={onHideSidebar}
            aria-label="Hide sidebar"
            title="Hide sidebar"
            className="flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
          >
            <PanelLeftClose className="size-4" />
          </button>
        </div>
      </div>

      {/* Search + License Filter */}
      <div className="space-y-2 px-3 pb-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              if (val.trim()) setSimilarMode(null);
            }}
            placeholder={collectionMode ? "Search collection" : "Search SVGs"}
            className="h-9 w-full rounded-md border border-neutral-300 bg-transparent pr-7 pl-8 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-orange-400 focus:outline-none dark:border-neutral-600 dark:text-neutral-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:text-neutral-200"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        <select
          aria-label="License"
          value={license}
          onChange={(e) => setLicense(e.target.value)}
          className="h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm text-neutral-800 focus:border-orange-400 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        >
          <option value="any">Any license</option>
          {licenses.map((lic) => (
            <option key={lic.name} value={lic.name}>
              {lic.name}
            </option>
          ))}
        </select>

        {showStyleFilter && (
          <select
            aria-label="Style"
            value={styleFilter}
            onChange={(e) => setStyleFilter(e.target.value)}
            className="h-8 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-xs text-neutral-800 focus:border-orange-400 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
          >
            {STYLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Collection Mode Header OR Active Icon Info + View Collection CTA */}
      <div className="border-b border-neutral-200 px-3 pb-3 dark:border-neutral-700">
        {collectionMode ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCollectionMode(null)}
                aria-label="Back to all SVGs"
                className="flex size-7 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600"
              >
                <ArrowLeft className="size-4" />
              </button>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold leading-tight">
                  {collectionMode.name}
                </div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {total.toLocaleString()} icons
                </div>
              </div>
            </div>
          </div>
        ) : activeIcon ? (
          <div className="space-y-2">
            <div>
              <div className="truncate text-xs font-semibold leading-snug" title={activeIcon.title}>
                {activeIcon.title}
              </div>
              <div
                className="truncate text-[11px] text-neutral-500 dark:text-neutral-400"
                title={activeIcon.collection_name || "Uncategorized"}
              >
                {activeIcon.collection_name || "Uncategorized"}
              </div>
            </div>
            {activeIcon.collection_id && (
              <button
                type="button"
                onClick={handleOpenCurrentCollection}
                className="flex h-8 w-full items-center justify-center rounded-md bg-orange-600 px-3 text-xs font-medium text-white shadow-xs transition hover:bg-orange-500 active:bg-orange-700"
              >
                View collection
              </button>
            )}
          </div>
        ) : null}
      </div>

      {/* Scrollable Thumbnail Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {similarMode && !debouncedQuery && !collectionMode && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-100/80 px-2 py-1 text-[11px] dark:border-neutral-700 dark:bg-neutral-700/50">
            <span className="truncate text-neutral-600 dark:text-neutral-300" title={`Similar to ${similarMode.title}`}>
              Similar: <strong className="font-medium text-neutral-900 dark:text-white">{similarMode.title}</strong>
            </span>
            <button
              type="button"
              onClick={() => setSimilarMode(null)}
              className="shrink-0 font-medium text-orange-500 hover:underline dark:text-orange-400"
            >
              All
            </button>
          </div>
        )}
        {loading ? (
          <div className="flex h-36 items-center justify-center gap-1.5">
            <span className="loading-dot size-2 rounded-full bg-orange-500" />
            <span className="loading-dot size-2 rounded-full bg-orange-500" />
            <span className="loading-dot size-2 rounded-full bg-orange-500" />
          </div>
        ) : icons.length === 0 ? (
          <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
            No matching icons found.
          </div>
        ) : (
          <>
            <div
              className="grid gap-2.5"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(54px, 1fr))" }}
            >
              {icons.map((icon) => {
                const isActive = activeIcon?.id === icon.id;
                return (
                  <button
                    key={icon.id}
                    type="button"
                    onClick={() => onSelectIcon(icon)}
                    title={`${icon.title}${icon.license ? ` (${icon.license})` : ""}`}
                    className={`group relative flex aspect-square items-center justify-center rounded-md bg-neutral-100 p-2.5 text-black transition hover:bg-neutral-200/90 dark:bg-neutral-200 dark:hover:bg-white ${
                      isActive
                        ? "ring-2 ring-orange-400 ring-offset-1 ring-offset-white dark:ring-offset-neutral-800"
                        : ""
                    }`}
                  >
                    {icon.svg ? (
                      <div
                        className="svg-fit flex size-8 items-center justify-center"
                        dangerouslySetInnerHTML={{ __html: icon.svg }}
                      />
                    ) : (
                      <img
                        src={`/api/icons/${icon.id}/svg`}
                        alt={icon.title}
                        loading="lazy"
                        className="size-8 object-contain"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {hasMore && (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="mt-3 flex h-8 w-full items-center justify-center rounded-md border border-neutral-300 bg-neutral-50 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-700/60 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                {loadingMore ? "Loading..." : "Load More SVGs"}
              </button>
            )}
          </>
        )}
      </div>

      {/* Footer Bar */}
      <div className="relative flex h-11 shrink-0 items-center justify-between border-t border-neutral-200 px-3 text-xs text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">
        <span className="truncate" title="Total icons indexed in local library">
          {debouncedQuery || license !== "any" || styleFilter !== "any" || collectionMode || similarMode
            ? `${total.toLocaleString()} results`
            : stats
              ? `${stats.total_icons.toLocaleString()} SVGs`
              : "Local Library"}
        </span>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More options"
            aria-expanded={menuOpen}
            className="flex size-8 items-center justify-center rounded-md hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
          >
            <MoreVertical className="size-4" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 bottom-10 z-50 w-48 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-800">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setCollectionsModalOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                <FolderOpen className="size-3.5 text-orange-400" />
                Browse collections ({stats?.total_collections?.toLocaleString() ?? "6,983"})
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRandomIcon();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                <Shuffle className="size-3.5 text-orange-400" />
                Random icon
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setShowStyleFilter((v) => !v);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                <SlidersHorizontal className="size-3.5 text-orange-400" />
                {showStyleFilter ? "Hide style filter" : "Filter by style"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  navigateTo("/");
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                <Home className="size-3.5 text-orange-400" />
                Back to Home
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Collections Browser Modal */}
      {collectionsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
          onClick={() => setCollectionsModalOpen(false)}
        >
          <div
            className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-700">
              <div>
                <h2 className="text-sm font-semibold">Browse Collections</h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {stats?.total_collections?.toLocaleString() ?? "6,983"} curated icon packs in your local library
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectionsModalOpen(false)}
                className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-700 dark:hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="border-b border-neutral-200 p-3 dark:border-neutral-700">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  autoFocus
                  value={colSearch}
                  onChange={(e) => setColSearch(e.target.value)}
                  placeholder="Search collections (e.g. dining, finance, essential, outline)..."
                  className="h-9 w-full rounded-md border border-neutral-300 bg-transparent pr-3 pl-9 text-sm focus:border-orange-400 focus:outline-none dark:border-neutral-600"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {colLoading ? (
                <div className="flex h-32 items-center justify-center gap-1.5">
                  <span className="loading-dot size-2 rounded-full bg-orange-500" />
                  <span className="loading-dot size-2 rounded-full bg-orange-500" />
                  <span className="loading-dot size-2 rounded-full bg-orange-500" />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {colResults.map((col) => (
                    <button
                      key={col.collection_id}
                      type="button"
                      onClick={() => {
                        setCollectionMode({
                          id: col.collection_id,
                          name: col.name || `Collection #${col.collection_id}`,
                        });
                        setQuery("");
                        setCollectionsModalOpen(false);
                      }}
                      className="flex items-center gap-2.5 rounded-lg border border-neutral-200 p-2.5 text-left transition hover:border-orange-400 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-700/50"
                    >
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-neutral-100 p-1.5 text-black dark:bg-neutral-200">
                        {col.sample_svg ? (
                          <div
                            className="svg-fit flex size-7 items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: col.sample_svg }}
                          />
                        ) : (
                          <FolderOpen className="size-5 text-neutral-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium">
                          {col.name || `Collection #${col.collection_id}`}
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          {col.icon_count.toLocaleString()} icons
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
