import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronRight } from "lucide-react";
import { fetchCollections, fetchIcons, fetchStats } from "../api";
import { navigateTo } from "../router";
import type { CollectionRecord, IconRecord, LibraryStats } from "../types";
import { CatalogShell } from "./CatalogShell";
import {
  BENTO_FEATURED_SLUG,
  BENTO_RIGHT_CARDS,
  COLLECTION_GROUPS,
  CURATED_COLLECTIONS,
  type CuratedCollectionDef,
} from "./collectionsData";
import { IconInspectorDrawer } from "./IconInspectorDrawer";
import { FALLBACK_GLYPHS } from "./landingData";

interface CollectionsPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  slug?: string | null;
}

const CAPABILITY_ITEMS = [
  "SVG and PNG download",
  "Color and size editor",
  "Copy SVG or Data URI",
  "License on every pack",
  "No account",
];

function buildUseCases(title: string): string[] {
  const short = title.replace(/^Free\s+/i, "").replace(/\s+SVG\s+Icons$/i, "").replace(/\s+Icons$/i, "");
  return [
    `Navigation bars, sidebars & dashboards using ${short}`,
    `Inline SVG or React TSX components with currentColor`,
    `High-DPI PNG & Data URI assets for emails and docs`,
    `Consistent stroke weight across web and mobile apps`,
    `AI coding agent lookup via zero-auth Remote MCP`,
    `Custom brand recoloring and SVGO optimization in Studio`,
  ];
}

function buildCollectionFaqs(curated: CuratedCollectionDef) {
  return [
    {
      q: `Are ${curated.titleLead} free for commercial use?`,
      a: `Yes — most icons in this collection come from permissive open-source packs (MIT, Apache-2.0, ISC, or CC0). Click any icon tile to inspect its exact license and author before downloading.`,
    },
    {
      q: `What formats can I export from ${curated.titleLead}?`,
      a: `Every icon opens in the Inspector Drawer where you can copy raw SVG, React TSX, React Native JSX, Base64, Data URI, or download PNGs from 16px up to 1024px.`,
    },
    {
      q: `Can I customize colors or edit SVG paths?`,
      a: `Yes. Use the color swatches inside the Inspector Drawer for quick recoloring, or click "Edit in SVG Studio" to open the icon in CodeMirror 6 with SVGO optimization and viewBox transforms.`,
    },
    {
      q: `Can AI agents search ${curated.titleLead} automatically?`,
      a: `Yes — connect Claude, Cursor, or Antigravity to our zero-auth /mcp endpoint so your agent can search and inline icons directly into your components.`,
    },
  ];
}

async function fetchPackRegistry(): Promise<Map<string, CollectionRecord>> {
  const pages = await Promise.all([
    fetchCollections("", 100, 0, false),
    fetchCollections("", 100, 100, false),
    fetchCollections("", 100, 200, false),
  ]);
  const bySlug = new Map<string, CollectionRecord>();
  for (const page of pages) {
    for (const col of page.collections) {
      if (col.slug) {
        const key = col.slug.toLowerCase();
        // Prefer curated >=100000 packs if duplicate slugs exist
        const prev = bySlug.get(key);
        if (!prev || col.collection_id >= 100000) {
          bySlug.set(key, col);
        }
      }
    }
  }
  return bySlug;
}

function interleaveIcons(buckets: IconRecord[][], maxTotal: number): IconRecord[] {
  const out: IconRecord[] = [];
  const seen = new Set<number>();
  let idx = 0;
  while (out.length < maxTotal) {
    let addedAny = false;
    for (const b of buckets) {
      if (idx < b.length) {
        const ic = b[idx];
        if (!seen.has(ic.id)) {
          seen.add(ic.id);
          out.push(ic);
          if (out.length >= maxTotal) break;
        }
        addedAny = true;
      }
    }
    if (!addedAny) break;
    idx += 1;
  }
  return out;
}

/** /collections/ and /collections/:slug — 1:1 clone of allsvgicons.com/collections/ */
export const CollectionsPage: React.FC<CollectionsPageProps> = ({
  darkMode,
  onToggleDarkMode,
  slug,
}) => {
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [packBySlug, setPackBySlug] = useState<Map<string, CollectionRecord>>(new Map());
  const [packSamples, setPackSamples] = useState<Map<string, string[]>>(new Map());

  const [icons, setIcons] = useState<IconRecord[]>([]);
  const [totalIcons, setTotalIcons] = useState(0);
  const [loadingIcons, setLoadingIcons] = useState(false);
  const [constituentPacks, setConstituentPacks] = useState<
    Array<{ col: CollectionRecord; svgs: string[] }>
  >([]);
  const [selectedIcon, setSelectedIcon] = useState<IconRecord | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const curated = useMemo<CuratedCollectionDef | null>(() => {
    if (!slug) return null;
    const clean = slug.toLowerCase().replace(/\/+$/, "");
    return (
      CURATED_COLLECTIONS.find((c) => c.slug === clean) || {
        slug: clean,
        group: "topic",
        titleLead: clean.replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase()),
        description: `Curated SVG icons matching "${clean.replace(/-/g, " ")}" across open-source packs.`,
        packsSummary: "Open-source SVG icon packs",
        packSlugs: [],
        query: clean.replace(/-/g, " "),
        fallbackCount: 0,
        fallbackIcons: FALLBACK_GLYPHS.slice(0, 3),
      }
    );
  }, [slug]);

  useEffect(() => {
    fetchStats().then(setStats).catch(() => {});
    fetchPackRegistry().then(setPackBySlug).catch(() => {});
  }, []);

  // Load real sample SVGs for the Bento & curated collection rows on /collections/
  useEffect(() => {
    if (curated || packBySlug.size === 0) return;
    let cancelled = false;

    const previewSlugs = [
      "lucide",
      "heroicons",
      "tabler",
      "flag",
      "circle-flags",
      "simple-icons",
      "devicon",
      "twemoji",
      "fluent-emoji",
      "svg-spinners",
      "line-md",
      "wi",
      "healthicons",
      "game-icons",
      "vscode-icons",
      "phosphor",
      "fluent-color",
      "pixelarticons",
      "material-symbols",
      "carbon",
    ];

    Promise.all(
      previewSlugs.map(async (ps): Promise<[string, string[]]> => {
        const col = packBySlug.get(ps);
        if (!col) return [ps, []];
        try {
          const limit = ps === "lucide" || ps === "heroicons" || ps === "tabler" ? 8 : 3;
          const res = await fetchIcons({
            collection_id: col.collection_id,
            limit,
            include_svg: true,
          });
          const svgs = res.icons.map((ic) => ic.svg).filter((s): s is string => Boolean(s));
          return [ps, svgs];
        } catch {
          return [ps, []];
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const next = new Map<string, string[]>();
      for (const [ps, svgs] of entries) {
        if (svgs.length > 0) next.set(ps, svgs);
      }
      setPackSamples(next);
    });

    return () => {
      cancelled = true;
    };
  }, [curated, packBySlug]);

  // Load detail icons & constituent Icon Packs when viewing /collections/:slug/
  useEffect(() => {
    if (!curated) {
      document.title = "SVG Icon Packs & Collections — SVG Icon Library";
      return;
    }
    document.title = `${curated.titleLead} — SVG Icon Library`;
    let cancelled = false;
    setLoadingIcons(true);
    setOpenFaq(0);
    setIcons([]);
    setConstituentPacks([]);

    const loadDetail = async () => {
      let registry = packBySlug;
      if (registry.size === 0) {
        try {
          registry = await fetchPackRegistry();
          if (!cancelled) setPackBySlug(registry);
        } catch {
          registry = new Map();
        }
      }

      // Resolve constituent packs from packSlugs
      let matchedCols: CollectionRecord[] = curated.packSlugs
        .map((ps) => registry.get(ps.toLowerCase()))
        .filter((c): c is CollectionRecord => Boolean(c));

      if (matchedCols.length === 0 && curated.query) {
        try {
          const colRes = await fetchCollections(curated.query, 8, 0, false);
          matchedCols = colRes.collections;
        } catch {
          matchedCols = [];
        }
      }

      // Fetch icons: topic-query collections use search, pack-based collections pull directly from matchedPacks
      try {
        if (curated.query && (curated.group === "topic" || matchedCols.length === 0)) {
          const res = await fetchIcons({
            q: curated.query,
            style: curated.styleFilter,
            limit: 60,
            offset: 0,
            include_svg: true,
          });
          if (!cancelled) {
            setIcons(res.icons);
            setTotalIcons(res.total);
          }
        } else if (matchedCols.length > 0) {
          const topPacks = matchedCols.slice(0, 3);
          const perPack = Math.ceil(60 / topPacks.length);
          const packIconResults = await Promise.all(
            topPacks.map((col) =>
              fetchIcons({
                collection_id: col.collection_id,
                style: curated.styleFilter,
                limit: perPack,
                offset: 0,
                include_svg: true,
              }).catch(() => ({ icons: [], total: 0 }))
            )
          );
          const merged = interleaveIcons(
            packIconResults.map((r) => r.icons),
            60
          );
          const sumPacks = matchedCols.reduce((acc, c) => acc + (c.icon_count || 0), 0);
          if (!cancelled) {
            setIcons(merged);
            setTotalIcons(sumPacks || merged.length);
          }
        }
      } catch {
        if (!cancelled) {
          setIcons([]);
          setTotalIcons(0);
        }
      } finally {
        if (!cancelled) setLoadingIcons(false);
      }

      // Populate Icon Packs cards (with 3 sample SVGs each)
      if (matchedCols.length > 0) {
        const packsToShow = matchedCols.slice(0, 12);
        const withSamples = await Promise.all(
          packsToShow.map(async (col) => {
            try {
              const ic = await fetchIcons({
                collection_id: col.collection_id,
                limit: 3,
                include_svg: true,
              });
              const svgs = ic.icons.map((x) => x.svg).filter((s): s is string => Boolean(s));
              while (svgs.length < 3) {
                svgs.push(FALLBACK_GLYPHS[svgs.length % FALLBACK_GLYPHS.length]);
              }
              return { col, svgs: svgs.slice(0, 3) };
            } catch {
              return { col, svgs: FALLBACK_GLYPHS.slice(0, 3) };
            }
          })
        );
        if (!cancelled) setConstituentPacks(withSamples);
      }
    };

    loadDetail();
    return () => {
      cancelled = true;
    };
  }, [curated, packBySlug]);

  const totalIconsLabel = stats?.total_icons ? stats.total_icons.toLocaleString() : "1,131,170";
  const totalPacksLabel = stats?.total_collections
    ? stats.total_collections.toLocaleString()
    : "7,272";

  const getCollectionStats = (def: CuratedCollectionDef) => {
    const matched = def.packSlugs
      .map((ps) => packBySlug.get(ps.toLowerCase()))
      .filter((c): c is CollectionRecord => Boolean(c));
    const count =
      matched.length > 0
        ? matched.reduce((acc, c) => acc + (c.icon_count || 0), 0)
        : def.fallbackCount;

    const previewSvgs: string[] = [];
    for (const ps of def.packSlugs) {
      const s = packSamples.get(ps.toLowerCase());
      if (s && s.length > 0) {
        for (const svg of s) {
          if (previewSvgs.length < 3) previewSvgs.push(svg);
        }
      }
      if (previewSvgs.length >= 3) break;
    }
    while (previewSvgs.length < 3) {
      previewSvgs.push(def.fallbackIcons[previewSvgs.length % def.fallbackIcons.length]);
    }
    return { count, packCount: matched.length || def.packSlugs.length, previewSvgs };
  };

  const featuredDef = useMemo(
    () => CURATED_COLLECTIONS.find((c) => c.slug === BENTO_FEATURED_SLUG)!,
    []
  );
  const featuredStats = getCollectionStats(featuredDef);

  const featuredMosaicSvgs = useMemo(() => {
    const pool: string[] = [];
    for (const ps of ["lucide", "heroicons", "tabler"]) {
      const arr = packSamples.get(ps);
      if (arr) pool.push(...arr);
    }
    if (pool.length === 0) {
      return Array.from({ length: 24 }, (_, i) => FALLBACK_GLYPHS[i % FALLBACK_GLYPHS.length]);
    }
    return Array.from({ length: 24 }, (_, i) => pool[i % pool.length]);
  }, [packSamples]);

  const siblingCollections = useMemo(() => {
    if (!curated) return [];
    return CURATED_COLLECTIONS.filter((c) => c.slug !== curated.slug).slice(0, 6);
  }, [curated]);

  const faqs = useMemo(() => (curated ? buildCollectionFaqs(curated) : []), [curated]);
  const useCases = useMemo(() => (curated ? buildUseCases(curated.titleLead) : []), [curated]);

  return (
    <CatalogShell darkMode={darkMode} onToggleDarkMode={onToggleDarkMode}>
      {!curated ? (
        /* ── /collections/ Directory View ── */
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          {/* Breadcrumb */}
          <nav className="mb-4 flex flex-wrap items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400">
            <button
              type="button"
              onClick={() => navigateTo("/")}
              className="hover:text-neutral-950 dark:hover:text-white"
            >
              Home
            </button>
            <ChevronRight className="size-3.5" />
            <span className="font-medium text-neutral-950 dark:text-white">Collections</span>
          </nav>

          {/* Hero Title & Group Anchor Pills */}
          <div className="mb-6">
            <h1 className="mb-3 text-3xl font-bold tracking-tight md:text-4xl">
              SVG Icon Packs &amp; Collections
            </h1>
            <p className="max-w-2xl text-base text-neutral-500 md:text-lg dark:text-neutral-400">
              {CURATED_COLLECTIONS.length} curated collections covering {totalIconsLabel} icons
              across {totalPacksLabel} icon packs. Find the perfect set for your project.
            </p>

            <nav aria-label="Collection groups" className="mt-4 flex flex-wrap gap-2 text-sm">
              {COLLECTION_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => navigateTo(`#${g.id}`)}
                  className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                >
                  {g.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Popular collections Bento */}
          <section
            aria-label="Popular collections"
            className="mt-8 grid gap-3 md:grid-cols-[1.4fr_1fr]"
          >
            {/* Featured Left Card: Free UI SVG Icons */}
            <button
              type="button"
              onClick={() => navigateTo(`/collections/${featuredDef.slug}/`)}
              className="group relative flex min-h-[280px] flex-col justify-end overflow-hidden rounded-xl border border-neutral-200 bg-white p-5 text-left transition-colors duration-150 hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 grid grid-cols-7 content-start gap-4 p-5 text-neutral-800 opacity-35 dark:text-neutral-200"
              >
                {featuredMosaicSvgs.map((g, idx) => (
                  <span
                    key={idx}
                    className="svg-fit flex size-6 items-center justify-center"
                    dangerouslySetInnerHTML={{ __html: g }}
                  />
                ))}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-neutral-900 dark:via-neutral-900/95"
              />
              <div className="relative z-10">
                <h2 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">
                  {featuredDef.titleLead}
                </h2>
                <p className="mt-1 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
                  {featuredStats.count.toLocaleString()} icons from {featuredStats.packCount} packs,
                  including Lucide, HeroIcons, Tabler Icons.
                </p>
                <span className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-md bg-neutral-950 px-4 text-sm font-medium text-white transition group-hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:group-hover:bg-neutral-200">
                  Browse UI icons
                  <ArrowRight className="size-3.5" />
                </span>
              </div>
            </button>

            {/* Right 2x2 Bento Grid */}
            <div className="grid grid-cols-2 gap-3">
              {BENTO_RIGHT_CARDS.map(({ slug: bSlug, label }) => {
                const def = CURATED_COLLECTIONS.find((c) => c.slug === bSlug)!;
                const st = getCollectionStats(def);
                return (
                  <button
                    key={bSlug}
                    type="button"
                    onClick={() => navigateTo(`/collections/${bSlug}/`)}
                    className="group flex min-h-[134px] flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 text-left transition-colors duration-150 hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                  >
                    <div className="flex gap-2.5 text-neutral-800 dark:text-neutral-100">
                      {st.previewSvgs.map((g, i) => (
                        <span
                          key={i}
                          className="svg-fit flex size-7 items-center justify-center transition-transform duration-150 group-hover:scale-105"
                          dangerouslySetInnerHTML={{ __html: g }}
                        />
                      ))}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-neutral-950 underline-offset-4 group-hover:underline dark:text-white">
                        {label}
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                        {st.count.toLocaleString()} icons
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 5-Item Capability Strip */}
          <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400">
            {CAPABILITY_ITEMS.map((cap) => (
              <li key={cap} className="flex items-center gap-1.5">
                <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{cap}</span>
              </li>
            ))}
          </ul>

          {/* 4 Grouped Collection Sections (36 total) */}
          {COLLECTION_GROUPS.map((group) => {
            const items = CURATED_COLLECTIONS.filter((c) => c.group === group.key);
            return (
              <section key={group.id} id={group.id} className="mt-14 scroll-mt-20">
                <div className="mb-2 border-b border-neutral-900/80 pb-3 dark:border-neutral-200/80">
                  <h2 className="text-xl font-semibold tracking-tight text-neutral-950 dark:text-white">
                    {group.title}
                  </h2>
                  <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                    {group.subtitle}
                  </p>
                </div>

                <ul className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
                  {items.map((item) => {
                    const st = getCollectionStats(item);
                    return (
                      <li
                        key={item.slug}
                        className="min-w-0 border-b border-neutral-200 dark:border-neutral-800"
                      >
                        <button
                          type="button"
                          onClick={() => navigateTo(`/collections/${item.slug}/`)}
                          className="group flex w-full items-center gap-4 py-3.5 text-left"
                        >
                          <span className="flex w-[76px] shrink-0 gap-2 text-neutral-800 dark:text-neutral-200">
                            {st.previewSvgs.map((g, idx) => (
                              <span
                                key={idx}
                                className={`svg-fit size-5 items-center justify-center ${
                                  idx === 2 ? "hidden sm:flex" : "flex"
                                }`}
                                dangerouslySetInnerHTML={{ __html: g }}
                              />
                            ))}
                          </span>

                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14.5px] leading-snug text-neutral-500 dark:text-neutral-400">
                              <span className="font-semibold text-neutral-950 underline-offset-4 group-hover:underline dark:text-white">
                                {item.titleLead}
                              </span>
                              {item.titleRest || ""}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-neutral-400 dark:text-neutral-500">
                              {item.packsSummary}
                            </span>
                          </span>

                          <span className="shrink-0 text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
                            {st.count.toLocaleString()}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        /* ── /collections/:slug Detail View ── */
        <div className="mx-auto w-full max-w-[1024px] space-y-12 px-4 py-8 sm:px-6">
          {/* Header */}
          <div className="space-y-4">
            <nav className="flex flex-wrap items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400">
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
                onClick={() => navigateTo("/collections/")}
                className="hover:text-neutral-950 dark:hover:text-white"
              >
                Collections
              </button>
              <ChevronRight className="size-3.5" />
              <span className="font-medium text-neutral-950 dark:text-white">
                {curated.titleLead}
              </span>
            </nav>

            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{curated.titleLead}</h1>
            <p className="max-w-3xl text-lg leading-relaxed text-neutral-500 dark:text-neutral-400">
              {curated.description}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-4 text-sm text-neutral-500 dark:text-neutral-400">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  {constituentPacks.length || curated.packSlugs.length || 1} icon packs
                </span>
                <span>·</span>
                <span>{totalIcons.toLocaleString()} total icons</span>
                <span>·</span>
                <span>Free &amp; open source</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateTo(
                    curated.query
                      ? `/search/?q=${encodeURIComponent(curated.query)}`
                      : "/search/"
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-neutral-950 px-4 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950"
              >
                Search all {curated.titleLead}
                <ArrowRight className="size-3.5" />
              </button>
            </div>
          </div>

          {/* Popular Icons Grid (square auto-fill tiles matching allsvgicons.com) */}
          <section>
            <h2 className="mb-2 text-2xl font-semibold tracking-tight">
              Popular {curated.titleLead}
            </h2>
            <p className="mb-6 text-sm text-neutral-500 dark:text-neutral-400">
              A sample from this collection&apos;s icon packs. Click any icon to preview, copy, or
              download it.
            </p>

            {loadingIcons ? (
              <div className="flex h-48 items-center justify-center gap-2">
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
                <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
              </div>
            ) : icons.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 py-12 text-center text-sm text-neutral-500 dark:border-neutral-800">
                No matching icons found for this collection.
              </div>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-3">
                {icons.map((ic) => (
                  <li key={ic.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedIcon(ic)}
                      title={ic.title}
                      className="group flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-white p-2 text-neutral-900 transition ease-out hover:border-neutral-950 hover:bg-neutral-50 active:scale-95 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-white dark:hover:bg-neutral-800"
                    >
                      <span className="flex w-full flex-1 items-center justify-center p-2">
                        {ic.svg ? (
                          <span
                            className="svg-fit flex size-10 items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: ic.svg }}
                          />
                        ) : (
                          <img
                            src={`/api/icons/${ic.id}/svg`}
                            alt={ic.title}
                            loading="lazy"
                            className="size-10 object-contain"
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
          </section>

          {/* Constituent Icon Packs */}
          {constituentPacks.length > 0 && (
            <section>
              <h2 className="mb-6 text-2xl font-semibold tracking-tight">Icon Packs</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {constituentPacks.map(({ col, svgs }) => (
                  <button
                    key={col.collection_id}
                    type="button"
                    onClick={() =>
                      navigateTo(`/pack/${col.collection_id}${col.slug ? `-${col.slug}` : ""}`)
                    }
                    className="group relative flex w-full flex-col gap-3 overflow-hidden rounded-xl border border-neutral-200 bg-white p-4 text-left shadow-sm transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-neutral-400 hover:shadow-md active:scale-[0.98] dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-neutral-950 dark:text-white">
                        {col.name || `Pack #${col.collection_id}`}
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-500 tabular-nums">
                        {col.icon_count.toLocaleString()} icons
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-neutral-100/70 p-2 dark:bg-neutral-800/70">
                      {svgs.map((g, idx) => (
                        <div
                          key={idx}
                          className="flex aspect-square items-center justify-center rounded bg-white/80 p-1.5 text-neutral-800 dark:bg-neutral-900/80 dark:text-neutral-100"
                        >
                          <span
                            className="svg-fit flex size-7 items-center justify-center"
                            dangerouslySetInnerHTML={{ __html: g }}
                          />
                        </div>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Common Use Cases */}
          <section>
            <h2 className="mb-5 text-xl font-semibold tracking-tight">Common Use Cases</h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {useCases.map((uc, idx) => (
                <div
                  key={uc}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-neutral-700 transition-colors hover:bg-neutral-100/70 dark:text-neutral-300 dark:hover:bg-neutral-900/50"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-orange-500/10 text-xs font-medium text-[#d4440f] dark:text-orange-400">
                    {idx + 1}
                  </span>
                  <span>{uc}</span>
                </div>
              ))}
            </div>
          </section>

          {/* FAQ Accordion */}
          <section className="max-w-3xl">
            <h2 className="mb-4 text-xl font-semibold tracking-tight">
              Frequently Asked Questions
            </h2>
            <div className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
              {faqs.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-neutral-950 dark:text-white"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`size-4 shrink-0 text-neutral-400 transition-transform duration-200 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
                        {faq.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* More Collections */}
          <section>
            <h2 className="mb-4 text-xl font-semibold tracking-tight">More Collections</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {siblingCollections.map((item) => (
                <button
                  key={item.slug}
                  type="button"
                  onClick={() => navigateTo(`/collections/${item.slug}/`)}
                  className="group flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-left transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-neutral-400 hover:shadow-md active:scale-[0.98] dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-100">
                    <span
                      className="svg-fit flex size-5 items-center justify-center"
                      dangerouslySetInnerHTML={{ __html: item.fallbackIcons[0] }}
                    />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-neutral-950 dark:text-white">
                      {item.titleLead}
                    </span>
                    <span className="block truncate text-xs text-neutral-500 dark:text-neutral-400">
                      {item.packsSummary}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => navigateTo("/collections/")}
              className="mt-4 inline-block text-sm text-neutral-500 transition-colors hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
            >
              View all collections →
            </button>
          </section>
        </div>
      )}
      <IconInspectorDrawer icon={selectedIcon} onClose={() => setSelectedIcon(null)} />
    </CatalogShell>
  );
};
