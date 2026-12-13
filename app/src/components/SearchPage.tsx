import React, { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronRight, Copy, Grid, Home, Layers, Search, X } from "lucide-react";
import { fetchCollections, fetchIcons, fetchLicenses } from "../api";
import { navigateTo, useRouteLocation } from "../router";
import type { CollectionRecord, IconRecord } from "../types";
import { IconInspectorDrawer } from "./IconInspectorDrawer";
import { SiteFooter, SiteHeader } from "./SiteChrome";
import { KEYWORD_TOPICS } from "./landingData";

interface SearchPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

const STYLE_CHIPS: Array<{ value: string; label: string; svg: string }> = [
  {
    value: "any",
    label: "All",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>`,
  },
  {
    value: "outline",
    label: "Outline",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  {
    value: "filled",
    label: "Filled",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>`,
  },
  {
    value: "duotone",
    label: "Duotone",
    svg: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>`,
  },
  {
    value: "multicolor",
    label: "Color",
    svg: `<svg viewBox="0 0 24 24"><circle cx="9.5" cy="10" r="4.5" fill="#ef4444" fill-opacity="0.85"/><circle cx="14.5" cy="10" r="4.5" fill="#3b82f6" fill-opacity="0.85"/><circle cx="12" cy="14.5" r="4.5" fill="#f59e0b" fill-opacity="0.85"/></svg>`,
  },
];

/** /search/ — Cloned 1:1 from https://allsvgicons.com/search/?q=home */
export const SearchPage: React.FC<SearchPageProps> = ({ darkMode, onToggleDarkMode }) => {
  const location = useRouteLocation();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const qParam = params.get("q") || "";
  const styleParam = params.get("style") || "any";
  const licenseParam = params.get("license") || "any";
  const collectionIdParam = params.get("collection_id");
  const collectionId =
    collectionIdParam && /^\d+$/.test(collectionIdParam) ? Number(collectionIdParam) : null;

  const [inputValue, setInputValue] = useState(qParam);
  const [layoutMode, setLayoutMode] = useState<"all" | "by-pack">("all");
  const [icons, setIcons] = useState<IconRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [licenses, setLicenses] = useState<{ name: string; count: number }[]>([]);
  const [packQuery, setPackQuery] = useState("");
  const [packs, setPacks] = useState<CollectionRecord[]>([]);
  const [selectedIcon, setSelectedIcon] = useState<IconRecord | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setInputValue(qParam);
    document.title = qParam
      ? `${qParam} Icons — SVG Icon Library`
      : "Search SVG Icons — SVG Icon Library";
  }, [qParam]);

  useEffect(() => {
    fetchLicenses().then(setLicenses).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      fetchCollections(packQuery.trim(), 40, 0)
        .then((res) => {
          if (!cancelled) setPacks(res.collections);
        })
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [packQuery]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchIcons({
      q: qParam.trim() || undefined,
      style: styleParam !== "any" ? styleParam : undefined,
      license: licenseParam !== "any" ? licenseParam : undefined,
      collection_id: collectionId,
      limit: 60,
      offset: 0,
      include_svg: true,
    })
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
  }, [qParam, styleParam, licenseParam, collectionId]);

  const updateQueryParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "any") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    navigateTo(qs ? `/search/?${qs}` : "/search/");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateQueryParams({ q: inputValue.trim() || null });
  };

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchIcons({
        q: qParam.trim() || undefined,
        style: styleParam !== "any" ? styleParam : undefined,
        license: licenseParam !== "any" ? licenseParam : undefined,
        collection_id: collectionId,
        limit: 60,
        offset: icons.length,
        include_svg: true,
      });
      setIcons((prev) => [...prev, ...res.icons]);
      setHasMore(res.has_more);
    } finally {
      setLoadingMore(false);
    }
  };

  const groupedByPack = useMemo(() => {
    if (layoutMode !== "by-pack") return [];
    const map = new Map<
      string,
      { id: number | null; name: string; slug: string | null; items: IconRecord[] }
    >();
    for (const ic of icons) {
      const key = String(ic.collection_id ?? "other");
      const existing = map.get(key);
      if (existing) {
        existing.items.push(ic);
      } else {
        map.set(key, {
          id: ic.collection_id,
          name: ic.collection_name || "Uncategorized",
          slug: ic.collection_slug,
          items: [ic],
        });
      }
    }
    return Array.from(map.values());
  }, [icons, layoutMode]);

  const copyAgentPrompt = () => {
    const term = qParam.trim() || "home";
    const prompt = `Search the svg-icon-library MCP for "${term}" icons and inline the best clean SVG with currentColor.`;
    navigator.clipboard?.writeText(prompt).then(() => {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    });
  };

  const renderIconCard = (ic: IconRecord) => (
    <button
      key={ic.id}
      type="button"
      onClick={() => setSelectedIcon(ic)}
      title={`${ic.title}${ic.collection_name ? ` · ${ic.collection_name}` : ""}`}
      className="group relative flex h-[84px] min-w-0 flex-col items-center justify-center gap-2 rounded-[10px] border border-neutral-200 bg-white px-1.5 text-neutral-900 transition ease-out hover:border-neutral-400 active:scale-95 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-neutral-600"
    >
      <span className="flex size-8 items-center justify-center">
        {ic.svg ? (
          <span
            className="svg-fit flex size-8 items-center justify-center transition-transform duration-150 group-hover:scale-105"
            dangerouslySetInnerHTML={{ __html: ic.svg }}
          />
        ) : (
          <img
            src={`/api/icons/${ic.id}/svg`}
            alt={ic.title}
            loading="lazy"
            className="size-8 object-contain"
          />
        )}
      </span>
      <span className="w-full truncate text-center text-[11px] text-neutral-500 group-hover:text-neutral-950 dark:text-neutral-400 dark:group-hover:text-white">
        {ic.title}
      </span>
    </button>
  );

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader
        darkMode={darkMode}
        onToggleDarkMode={onToggleDarkMode}
        onSearchIconClick={() => searchInputRef.current?.focus()}
      />

      <div className="mx-auto max-w-[1440px] border-x border-dashed border-neutral-950/[0.06] dark:border-white/[0.08]">
        <main className="mx-auto max-w-[1200px] px-4 py-5 md:px-6">
          {/* 2-Column Search Grid (224px Left Sidebar + Main Results) */}
          <div className="mb-8 flex flex-col xl:grid xl:grid-cols-[224px_minmax(0,1fr)] xl:gap-x-8">
            {/* Left Filter Sidebar (224px wide, sticky) */}
            <aside
              aria-label="Filter icons"
              className="mb-6 xl:col-start-1 xl:row-span-4 xl:row-start-1 xl:mb-0"
            >
              <div className="flex flex-col gap-5 xl:sticky xl:top-16 xl:max-h-[calc(100svh-4.5rem)] xl:overflow-y-auto xl:pt-1 xl:pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {/* Style Chips (3-col grid on xl, 5-col on mobile) */}
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    Style
                  </span>
                  <div className="grid grid-cols-5 gap-1 xl:grid-cols-3">
                    {STYLE_CHIPS.map((chip) => {
                      const active = styleParam === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => updateQueryParams({ style: chip.value })}
                          className={`flex aspect-square min-w-0 flex-col items-center justify-center gap-1 rounded-lg border transition-colors outline-none xl:aspect-auto xl:py-1.5 ${
                            active
                              ? "border-neutral-950 bg-neutral-100 text-neutral-950 ring-1 ring-neutral-950 dark:border-white dark:bg-neutral-800 dark:text-white dark:ring-white"
                              : "border-neutral-200 bg-white text-neutral-500 hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:border-neutral-600 dark:hover:text-white"
                          }`}
                        >
                          <span
                            className="svg-fit flex size-[18px] items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: chip.svg }}
                          />
                          <span className="w-full truncate px-px text-center text-[10px] leading-none">
                            {chip.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Layout Toggle */}
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    Layout
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLayoutMode("all")}
                      className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-md border px-1.5 text-xs transition-colors ${
                        layoutMode === "all"
                          ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                          : "border-neutral-200 bg-white text-neutral-600 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                      }`}
                    >
                      <Grid className="size-3.5" />
                      All icons
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode("by-pack")}
                      className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-md border px-1.5 text-xs transition-colors ${
                        layoutMode === "by-pack"
                          ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                          : "border-neutral-200 bg-white text-neutral-600 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                      }`}
                    >
                      <Layers className="size-3.5" />
                      By pack
                    </button>
                  </div>
                </div>

                {/* License Filter */}
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    License
                  </span>
                  <select
                    aria-label="Filter by license"
                    value={licenseParam}
                    onChange={(e) => updateQueryParams({ license: e.target.value })}
                    className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-xs text-neutral-800 outline-none focus:border-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                  >
                    <option value="any">Any license</option>
                    {licenses.map((lic) => (
                      <option key={lic.name} value={lic.name}>
                        {lic.name} ({lic.count.toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Icon Packs Checkbox List */}
                <div className="flex min-h-48 flex-col gap-2 xl:flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      Icon packs
                    </span>
                    {collectionId != null && (
                      <button
                        type="button"
                        onClick={() => updateQueryParams({ collection_id: null })}
                        className="text-[11px] font-medium text-[#d4440f] hover:underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={packQuery}
                    onChange={(e) => setPackQuery(e.target.value)}
                    placeholder="Find a pack"
                    className="h-8 w-full shrink-0 rounded-md border border-neutral-200 bg-white px-2.5 text-sm outline-none focus:border-neutral-950 dark:border-neutral-800 dark:bg-neutral-900"
                  />
                  <div className="max-h-64 min-h-0 flex-1 overflow-y-auto pr-1">
                    {packs.map((pack) => {
                      const active = collectionId === pack.collection_id;
                      return (
                        <label
                          key={pack.collection_id}
                          className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-[3px] text-[13px] transition-colors hover:bg-neutral-200/60 hover:text-neutral-950 dark:hover:bg-neutral-800 dark:hover:text-white ${
                            active
                              ? "font-medium text-neutral-950 dark:text-white"
                              : "text-neutral-600 dark:text-neutral-400"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() =>
                              updateQueryParams({
                                collection_id: active ? null : String(pack.collection_id),
                              })
                            }
                            className="size-3.5 shrink-0 accent-neutral-950 opacity-75 checked:opacity-100 dark:accent-white"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {pack.name || `Pack #${pack.collection_id}`}
                          </span>
                          <span className="text-[11px] font-normal text-neutral-400 tabular-nums">
                            {pack.icon_count.toLocaleString()}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </aside>

            {/* Right Main Column: Search Bar + Status + Results */}
            <div className="min-w-0 xl:col-start-2">
              <div className="pb-3">
                <h1 className="text-xl font-semibold tracking-tight text-neutral-950 md:text-2xl dark:text-white">
                  {qParam ? `"${qParam}" icons` : "Search SVG icons"}
                </h1>
              </div>

              {/* Sticky Search Bar */}
              <div className="sticky top-14 z-10 bg-[#fafafa]/95 pt-1 pb-2 backdrop-blur dark:bg-neutral-950/95">
                <form onSubmit={handleSubmit} className="w-full min-w-0">
                  <div className="relative flex h-[50px] min-w-0 items-center gap-2 rounded-[10px] border-[1.5px] border-neutral-950 bg-white pr-2 pl-3.5 focus-within:ring-2 focus-within:ring-neutral-950/15 dark:border-white dark:bg-neutral-900 dark:focus-within:ring-white/15">
                    <Search className="size-4 shrink-0 text-neutral-400" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={inputValue}
                      onChange={(e) => setInputValue(e.target.value)}
                      placeholder="Search icons (e.g. home, arrow, rocket, github)..."
                      className="min-w-0 flex-1 bg-transparent text-base text-neutral-950 outline-none placeholder:text-neutral-400 md:text-[17px] dark:text-white"
                    />
                    {inputValue && (
                      <button
                        type="button"
                        onClick={() => {
                          setInputValue("");
                          updateQueryParams({ q: null });
                        }}
                        aria-label="Clear search"
                        className="-mr-0.5 rounded p-1 text-neutral-400 hover:text-neutral-950 dark:hover:text-white"
                      >
                        <X className="size-4" />
                      </button>
                    )}
                    <button
                      type="submit"
                      className="h-8 shrink-0 rounded-lg bg-neutral-950 px-3.5 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                    >
                      Search
                    </button>
                  </div>
                </form>
              </div>

              {/* Summary Count */}
              <div className="mt-1 mb-3 flex items-center justify-between gap-3">
                <p className="min-w-0 text-sm text-neutral-500 dark:text-neutral-400" aria-live="polite">
                  {loading ? (
                    "Searching..."
                  ) : (
                    <>
                      <b className="font-semibold text-neutral-950 dark:text-white">
                        {total.toLocaleString()}
                      </b>{" "}
                      {qParam ? `${qParam} ` : ""}icons
                    </>
                  )}
                </p>
              </div>

              {/* Results Grid */}
              <section className="space-y-4">
                {loading ? (
                  <div className="flex h-52 items-center justify-center gap-2">
                    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                  </div>
                ) : icons.length === 0 ? (
                  <div className="rounded-[10px] border border-dashed border-neutral-200 bg-white py-14 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
                    No matching icons found. Try a different keyword or clear filters.
                  </div>
                ) : layoutMode === "all" ? (
                  <div className="grid [grid-template-columns:repeat(auto-fill,minmax(110px,1fr))] gap-2.5">
                    {icons.slice(0, 18).map(renderIconCard)}

                    {/* Inline MCP Callout Banner inside grid */}
                    <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-neutral-200 bg-neutral-950/[0.035] px-3 py-2 sm:flex-nowrap dark:border-neutral-800 dark:bg-white/[0.04]">
                      <Bot className="size-4 shrink-0 text-neutral-500" />
                      <p className="line-clamp-2 min-w-0 flex-[1_1_260px] text-sm text-neutral-700 sm:line-clamp-1 dark:text-neutral-200">
                        Let Claude, Cursor, or Antigravity pick &amp; inline SVG icons via MCP.
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={copyAgentPrompt}
                          className="flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-900 transition hover:border-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
                        >
                          {copiedPrompt ? (
                            <>
                              <Check className="size-3.5 text-emerald-500" />
                              Copied prompt
                            </>
                          ) : (
                            <>
                              <Copy className="size-3.5" />
                              Copy agent prompt
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateTo("/mcp-server")}
                          className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
                        >
                          Setup
                        </button>
                      </div>
                    </div>

                    {icons.slice(18).map(renderIconCard)}
                  </div>
                ) : (
                  <div className="grid [grid-template-columns:repeat(auto-fill,minmax(110px,1fr))] gap-2.5">
                    {groupedByPack.map((group) => (
                      <React.Fragment key={group.name}>
                        <div className="col-span-full flex items-baseline gap-2 pt-3">
                          {group.id ? (
                            <button
                              type="button"
                              onClick={() =>
                                navigateTo(
                                  `/pack/${group.id}${group.slug ? `-${group.slug}` : ""}`
                                )
                              }
                              className="text-sm font-medium text-neutral-950 hover:underline dark:text-white"
                            >
                              {group.name}
                            </button>
                          ) : (
                            <span className="text-sm font-medium text-neutral-950 dark:text-white">
                              {group.name}
                            </span>
                          )}
                          <span className="text-xs text-neutral-500 tabular-nums">
                            · {group.items.length} icons
                          </span>
                        </div>
                        {group.items.map(renderIconCard)}
                        {group.id && (
                          <button
                            type="button"
                            onClick={() =>
                              navigateTo(
                                `/pack/${group.id}${group.slug ? `-${group.slug}` : ""}`
                              )
                            }
                            className="flex h-[84px] items-center justify-center rounded-[10px] border border-neutral-200 bg-white px-2 text-center text-[13px] text-neutral-500 transition ease-out hover:border-neutral-400 hover:text-neutral-950 active:scale-95 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:text-white"
                          >
                            Show pack →
                          </button>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                )}

                {hasMore && (
                  <div className="mt-4 flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="h-10 rounded-[9px] border border-neutral-200 bg-white px-[18px] text-sm font-medium text-neutral-900 transition hover:border-neutral-400 disabled:opacity-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                    >
                      {loadingMore ? "Loading..." : "Load more"}
                    </button>
                  </div>
                )}
              </section>

              {/* Bottom Breadcrumb & Quick Topic Directory */}
              <div className="mt-12 space-y-6 border-t border-neutral-200 pt-8 dark:border-neutral-800">
                <nav className="flex items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                  <button
                    type="button"
                    onClick={() => navigateTo("/")}
                    className="inline-flex items-center gap-1 hover:text-neutral-950 dark:hover:text-white"
                  >
                    <Home className="size-3.5" />
                    Home
                  </button>
                  <ChevronRight className="size-3.5" />
                  <span className="text-neutral-950 dark:text-white">Search</span>
                </nav>

                <div>
                  <h2 className="mb-3 text-sm font-semibold text-neutral-950 dark:text-white">
                    Browse popular topics
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {KEYWORD_TOPICS.slice(0, 12).map((topic) => (
                      <button
                        key={topic.slug}
                        type="button"
                        onClick={() => navigateTo(`/icons/${topic.slug}/`)}
                        className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700 transition hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                      >
                        {topic.title}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      <SiteFooter />
      <IconInspectorDrawer icon={selectedIcon} onClose={() => setSelectedIcon(null)} />
    </div>
  );
};
