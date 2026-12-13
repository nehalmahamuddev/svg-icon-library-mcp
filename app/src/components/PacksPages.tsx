import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  Code2,
  FolderOpen,
  Home,
  Search,
} from "lucide-react";
import { fetchCollectionById, fetchCollections, fetchIcons, fetchStats } from "../api";
import { navigateTo } from "../router";
import type { CollectionRecord, IconRecord, LibraryStats } from "../types";
import { CatalogShell } from "./CatalogShell";
import { IconInspectorDrawer } from "./IconInspectorDrawer";
import { inferCollectionBadge, SiteFooter, SiteHeader } from "./SiteChrome";
import { FALLBACK_GLYPHS } from "./landingData";

interface PacksPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

interface PackPreviewCard {
  collection: CollectionRecord;
  svgs: string[];
  badge: string;
  tags: string[];
}

function inferPackTags(name?: string | null, slug?: string | null): string[] {
  const txt = `${name ?? ""} ${slug ?? ""}`.toLowerCase();
  const tags: string[] = [];
  if (txt.includes("line") || txt.includes("outline")) tags.push("OUTLINE");
  if (txt.includes("fill") || txt.includes("solid") || txt.includes("bold")) tags.push("FILLED");
  if (txt.includes("duotone")) tags.push("DUOTONE");
  if (txt.includes("emoji") || txt.includes("color") || txt.includes("flat")) tags.push("COLOR");
  if (txt.includes("ui") || txt.includes("essential") || txt.includes("minimal")) tags.push("UI-ICONS");
  if (txt.includes("brand") || txt.includes("company")) tags.push("BRANDS");
  if (tags.length === 0) tags.push("SVG-PACK");
  return tags.slice(0, 2);
}

/** /pack/ — Cloned 1:1 from https://allsvgicons.com/pack/ */
export const PacksDirectoryPage: React.FC<PacksPageProps> = ({ darkMode, onToggleDarkMode }) => {
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [filter, setFilter] = useState("");
  const [debouncedFilter, setDebouncedFilter] = useState("");
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [popularCards, setPopularCards] = useState<PackPreviewCard[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    document.title = "Icon Packs — All SVG Icon Libraries";
    fetchStats().then(setStats).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedFilter(filter.trim()), 180);
    return () => clearTimeout(t);
  }, [filter]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchCollections(debouncedFilter, 60, 0)
      .then(async (res) => {
        if (cancelled) return;
        setCollections(res.collections);
        setTotal(res.total);
        setHasMore(res.has_more);

        if (!debouncedFilter) {
          const top16 = res.collections.slice(0, 16);
          const cards = await Promise.all(
            top16.map(async (col) => {
              try {
                const ic = await fetchIcons({
                  collection_id: col.collection_id,
                  limit: 6,
                  include_svg: true,
                });
                const svgs = ic.icons.map((x) => x.svg).filter((s): s is string => Boolean(s));
                while (svgs.length < 6) {
                  svgs.push(FALLBACK_GLYPHS[svgs.length % FALLBACK_GLYPHS.length]);
                }
                return {
                  collection: col,
                  svgs: svgs.slice(0, 6),
                  badge: ic.icons[0]?.license || inferCollectionBadge(col.name, col.slug),
                  tags: inferPackTags(col.name, col.slug),
                };
              } catch {
                return {
                  collection: col,
                  svgs: FALLBACK_GLYPHS.slice(0, 6),
                  badge: inferCollectionBadge(col.name, col.slug),
                  tags: inferPackTags(col.name, col.slug),
                };
              }
            })
          );
          if (!cancelled) setPopularCards(cards);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCollections([]);
          setTotal(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedFilter]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchCollections(debouncedFilter, 60, collections.length);
      setCollections((prev) => [...prev, ...res.collections]);
      setHasMore(res.has_more);
    } finally {
      setLoadingMore(false);
    }
  };

  const openPack = (col: CollectionRecord) => {
    navigateTo(`/pack/${col.collection_id}${col.slug ? `-${col.slug}` : ""}`);
  };

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader darkMode={darkMode} onToggleDarkMode={onToggleDarkMode} />

      <div className="mx-auto max-w-[1440px] border-x border-dashed border-neutral-950/[0.06] dark:border-white/[0.08]">
        <main className="mx-auto max-w-[1024px] px-4 py-8">
          {/* Breadcrumb */}
          <nav aria-label="breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm text-neutral-500 sm:gap-2.5 dark:text-neutral-400">
              <li className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => navigateTo("/")}
                  aria-label="Home"
                  className="inline-flex items-center transition-colors hover:text-neutral-950 dark:hover:text-white"
                >
                  <Home className="size-3.5" />
                </button>
              </li>
              <li>
                <ChevronRight className="size-3.5" />
              </li>
              <li>
                <span className="font-normal text-neutral-950 dark:text-white">Icon Packs</span>
              </li>
            </ol>
          </nav>

          {/* Header + Quick Links */}
          <div className="mt-6 mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <h1 className="text-3xl font-bold tracking-tight md:text-4xl">All icon libraries</h1>
              <p className="mt-3 text-base text-neutral-500 md:text-lg dark:text-neutral-400">
                {stats?.total_collections?.toLocaleString() ?? "6,983+"} open-source icon packs ·{" "}
                {stats?.total_icons?.toLocaleString() ?? "532,494+"} icons total. Browse, preview
                samples, and jump into any pack.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => navigateTo("/collections/")}
                className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 font-medium text-neutral-800 transition-colors hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                Browse by collection
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/icons/")}
                className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 font-medium text-neutral-800 transition-colors hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                Browse by keyword
              </button>
            </div>
          </div>

          {/* Filter Input */}
          <div className="mb-10 flex h-12 w-full max-w-xl items-center rounded-md border border-neutral-200 bg-white px-3 shadow-xs transition-[color,box-shadow] focus-within:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900">
            <Search className="mr-2.5 size-4 shrink-0 text-neutral-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter libraries: try 'lucide', 'material', 'flag'..."
              className="h-9 w-full min-w-0 bg-transparent text-sm text-neutral-950 placeholder:text-neutral-400 focus:outline-none dark:text-white"
            />
          </div>

          {/* Popular Libraries 4-Column Card Grid */}
          {!debouncedFilter && popularCards.length > 0 && (
            <section className="mb-14">
              <div className="mb-5 flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold tracking-tight">Popular libraries</h2>
                  <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                    Hand-picked, production-ready packs.
                  </p>
                </div>
                <span className="text-xs text-neutral-500 tabular-nums">
                  {popularCards.length} packs
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {popularCards.map(({ collection, svgs, badge, tags }) => (
                  <button
                    key={collection.collection_id}
                    type="button"
                    onClick={() => openPack(collection)}
                    className="group flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-neutral-400 hover:shadow-md active:scale-[0.99] dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate leading-tight font-semibold text-neutral-950 group-hover:text-[#d4440f] dark:text-white dark:group-hover:text-orange-400">
                          {collection.name || `Pack #${collection.collection_id}`}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-neutral-400">
                          {collection.slug || `pack-${collection.collection_id}`}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-md bg-neutral-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-neutral-600 tabular-nums dark:bg-neutral-800 dark:text-neutral-300">
                        {collection.icon_count.toLocaleString()}
                      </span>
                    </div>

                    <div className="grid grid-cols-6 gap-1.5 rounded-lg bg-neutral-100/60 p-2 dark:bg-neutral-800/60">
                      {svgs.map((g, i) => (
                        <span
                          key={i}
                          className="flex aspect-square items-center justify-center rounded bg-white/80 text-neutral-900 dark:bg-neutral-900/70 dark:text-neutral-100"
                        >
                          <span
                            className="svg-fit flex size-4 items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: g }}
                          />
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                      <span className="truncate font-mono">{badge}</span>
                      <span className="inline-flex items-center gap-1 transition-colors group-hover:text-neutral-950 dark:group-hover:text-white">
                        Browse
                        <ArrowRight className="size-3" />
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {tags.map((t) => (
                        <span
                          key={t}
                          className="rounded border border-neutral-200 px-1.5 py-0.5 font-mono text-[9px] tracking-wider text-neutral-400 uppercase dark:border-neutral-800"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* All Libraries Div-Grid Table */}
          <section>
            <div className="mb-5 flex items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">
                  {debouncedFilter ? "Matching libraries" : "All libraries"}
                </h2>
                <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                  Sorted by icon count across the library.
                </p>
              </div>
              <span className="text-xs text-neutral-500 tabular-nums">
                {total.toLocaleString()} packs
              </span>
            </div>

            {loading ? (
              <div className="flex h-40 items-center justify-center gap-2">
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
              </div>
            ) : collections.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
                No icon packs matched your filter.
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
                <div className="hidden grid-cols-[minmax(0,2fr)_8rem_8rem_2.5rem] items-center border-b border-neutral-200 bg-neutral-100/50 px-5 py-3 text-xs font-semibold tracking-widest text-neutral-500 uppercase sm:grid dark:border-neutral-800 dark:bg-neutral-800/40">
                  <span>Library</span>
                  <span className="text-right">Icons</span>
                  <span className="text-right">License</span>
                  <span />
                </div>

                <div>
                  {collections.map((col) => {
                    const badge = inferCollectionBadge(col.name, col.slug);
                    return (
                      <button
                        key={col.collection_id}
                        type="button"
                        onClick={() => openPack(col)}
                        className="grid w-full grid-cols-[minmax(0,1fr)_4.5rem_5rem_1.5rem] items-center gap-3 border-b border-neutral-200 px-5 py-3.5 text-left transition-colors duration-150 last:border-0 hover:bg-neutral-100/50 active:bg-neutral-100 sm:grid-cols-[minmax(0,2fr)_8rem_8rem_2.5rem] dark:border-neutral-800 dark:hover:bg-neutral-800/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="hidden size-7 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-800 sm:flex dark:bg-neutral-800 dark:text-neutral-200">
                            {col.sample_svg ? (
                              <span
                                className="svg-fit flex size-4 items-center justify-center opacity-80"
                                dangerouslySetInnerHTML={{ __html: col.sample_svg }}
                              />
                            ) : (
                              <FolderOpen className="size-3.5 opacity-60" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-neutral-950 dark:text-white">
                              {col.name || `Pack #${col.collection_id}`}
                            </p>
                            <p className="truncate font-mono text-[10px] text-neutral-400">
                              {col.slug || `pack-${col.collection_id}`}
                            </p>
                          </div>
                        </div>

                        <span className="text-right font-mono text-sm text-neutral-500 tabular-nums dark:text-neutral-400">
                          {col.icon_count.toLocaleString()}
                        </span>

                        <span className="truncate text-right font-mono text-xs text-neutral-500 dark:text-neutral-400">
                          {badge}
                        </span>

                        <ArrowRight className="ml-auto size-3.5 text-neutral-400/60" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {hasMore && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="h-10 rounded-[9px] border border-neutral-200 bg-white px-[18px] text-sm font-medium text-neutral-800 transition hover:border-neutral-400 disabled:opacity-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  {loadingMore ? "Loading..." : "Load more libraries"}
                </button>
              </div>
            )}
          </section>
        </main>
      </div>

      <SiteFooter />
    </div>
  );
};

interface PackDetailPageProps extends PacksPageProps {
  packParam: string;
}

/** /pack/:slug — Cloned 1:1 with collapsible 256px sidebar + square tile grid + drawer. */
export const PackDetailPage: React.FC<PackDetailPageProps> = ({
  darkMode,
  onToggleDarkMode,
  packParam,
}) => {
  const [collection, setCollection] = useState<CollectionRecord | null>(null);

  const [iconQuery, setIconQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [styleFilter, setStyleFilter] = useState("any");
  const [icons, setIcons] = useState<IconRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedIcon, setSelectedIcon] = useState<IconRecord | null>(null);

  const numericId = useMemo(() => {
    const m = packParam.match(/^(\d+)(?:-|$)/);
    return m ? Number(m[1]) : null;
  }, [packParam]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(iconQuery.trim()), 180);
    return () => clearTimeout(t);
  }, [iconQuery]);

  useEffect(() => {
    let cancelled = false;
    setCollection(null);

    if (numericId != null) {
      fetchCollectionById(numericId)
        .then((col) => {
          if (!cancelled) {
            setCollection(col);
            document.title = `${col.name || `Pack #${col.collection_id}`} — SVG Icon Library`;
          }
        })
        .catch(() => {});
    } else {
      const slugGuess = packParam.replace(/-/g, " ").trim();
      fetchCollections(slugGuess, 10, 0)
        .then((res) => {
          if (cancelled || !res.collections.length) return;
          const exact =
            res.collections.find((c) => c.slug?.toLowerCase() === packParam.toLowerCase()) ||
            res.collections[0];
          setCollection(exact);
          document.title = `${exact.name || packParam} — SVG Icon Library`;
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [numericId, packParam]);

  const resolvedId = numericId ?? collection?.collection_id ?? null;

  useEffect(() => {
    if (resolvedId == null) return;
    let cancelled = false;
    setLoading(true);
    fetchIcons({
      collection_id: resolvedId,
      q: debouncedQuery || undefined,
      style: styleFilter !== "any" ? styleFilter : undefined,
      limit: 80,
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
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedId, debouncedQuery, styleFilter]);

  const handleLoadMore = async () => {
    if (resolvedId == null || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchIcons({
        collection_id: resolvedId,
        q: debouncedQuery || undefined,
        style: styleFilter !== "any" ? styleFilter : undefined,
        limit: 80,
        offset: icons.length,
        include_svg: true,
      });
      setIcons((prev) => [...prev, ...res.icons]);
      setHasMore(res.has_more);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSelectIcon = (ic: IconRecord) => {
    setSelectedIcon(ic);
    window.history.replaceState(null, "", `${window.location.pathname}#${ic.slug || ic.id}`);
  };

  const packName = collection?.name || packParam.replace(/^\d+-/, "").replace(/-/g, " ");

  return (
    <CatalogShell
      darkMode={darkMode}
      onToggleDarkMode={onToggleDarkMode}
      activePackId={resolvedId}
    >
      {/* Main Pack Content */}
      <main className="min-w-0 flex-1 px-4 py-8 sm:px-6">
        <div className="mx-auto max-w-[1024px] space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav className="flex items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400">
              <button
                type="button"
                onClick={() => navigateTo("/")}
                className="hover:text-neutral-950 dark:hover:text-white"
              >
                Home
              </button>
              <ChevronRight className="size-3.5" />
              <button
                type="button"
                onClick={() => navigateTo("/pack/")}
                className="hover:text-neutral-950 dark:hover:text-white"
              >
                Packs
              </button>
              <ChevronRight className="size-3.5" />
              <span className="truncate font-medium text-neutral-950 dark:text-white">
                {packName}
              </span>
            </nav>

              {resolvedId != null && (
                <button
                  type="button"
                  onClick={() =>
                    navigateTo(
                      `/studio?collection_id=${resolvedId}&collection_name=${encodeURIComponent(packName)}`
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <Code2 className="size-3.5 text-[#d4440f]" />
                  Open Pack in Studio
                </button>
              )}
            </div>

            <div className="space-y-4 border-b border-neutral-200 pb-6 dark:border-neutral-800">
              <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{packName}</h1>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                {(collection?.icon_count ?? total).toLocaleString()} icons ·{" "}
                {inferCollectionBadge(collection?.name, collection?.slug)} · Click any icon to copy
                SVG, PNG, React TSX, or customize colors
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={iconQuery}
                    onChange={(e) => setIconQuery(e.target.value)}
                    placeholder={`Search icons inside ${packName}...`}
                    className="h-10 w-full rounded-lg border border-neutral-200 bg-white pr-3 pl-9 text-sm placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none dark:border-neutral-800 dark:bg-neutral-900"
                  />
                </div>
                <select
                  aria-label="Filter pack by style"
                  value={styleFilter}
                  onChange={(e) => setStyleFilter(e.target.value)}
                  className="h-10 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-800 focus:outline-none dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  <option value="any">All styles</option>
                  <option value="outline">Outline</option>
                  <option value="filled">Filled</option>
                  <option value="duotone">Duotone</option>
                  <option value="multicolor">Multicolor</option>
                </select>
              </div>
            </div>

            {loading ? (
              <div className="flex h-48 items-center justify-center gap-2">
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
              </div>
            ) : icons.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
                No matching icons found in this pack.
              </div>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2.5">
                {icons.map((ic) => (
                  <li key={ic.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectIcon(ic)}
                      title={ic.title}
                      className="group flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-white p-2 text-neutral-900 transition ease-out hover:border-neutral-950 hover:bg-neutral-50 active:scale-95 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-white dark:hover:bg-neutral-800"
                    >
                      <span className="flex w-full flex-1 items-center justify-center p-1.5">
                        {ic.svg ? (
                          <span
                            className="svg-fit flex size-9 items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: ic.svg }}
                          />
                        ) : (
                          <img
                            src={`/api/icons/${ic.id}/svg`}
                            alt={ic.title}
                            loading="lazy"
                            className="size-9 object-contain"
                          />
                        )}
                      </span>
                      <span className="w-full truncate px-1 pb-0.5 text-center font-mono text-[10px] text-neutral-500 opacity-75 transition-opacity group-hover:opacity-100 dark:text-neutral-400">
                        {ic.title}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="h-10 rounded-[9px] border border-neutral-200 bg-white px-[18px] text-sm font-medium text-neutral-800 transition hover:border-neutral-400 disabled:opacity-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  {loadingMore ? "Loading..." : "Load more icons"}
                </button>
              </div>
            )}
          </div>
        </main>
      <IconInspectorDrawer icon={selectedIcon} onClose={() => setSelectedIcon(null)} />
    </CatalogShell>
  );
};
