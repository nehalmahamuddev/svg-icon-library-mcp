import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Search,
  Terminal,
} from "lucide-react";
import { fetchCollections, fetchIcons, fetchStats } from "../api";
import { navigateTo } from "../router";
import type { CollectionRecord, LibraryStats } from "../types";
import {
  inferCollectionBadge,
  renderToolIcon,
  SiteFooter,
  SiteHeader,
} from "./SiteChrome";
import {
  BROWSE_CATEGORIES,
  BROWSE_LICENSES,
  BROWSE_STYLES,
  FALLBACK_GLYPHS,
  FAQ_ITEMS,
  MARQUEE_BADGES,
  QUICK_TOPICS,
  TOOL_CARDS,
} from "./landingData";

interface LandingPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

interface CollectionWithSamples {
  collection: CollectionRecord;
  svgs: string[];
  badge: string;
}

type BrowseTabKey = "categories" | "styles" | "licenses";
type McpClientKey = "antigravity" | "cursor" | "claude" | "vscode";

const DEFAULT_MCP_URL = "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp";

function formatShortCount(count: number | undefined, fallback: string): string {
  if (!count || count <= 0) return fallback;
  if (count >= 1000) {
    return `${Math.floor(count / 1000).toLocaleString()}k+`;
  }
  return count.toLocaleString();
}

const FALLBACK_POPULAR: CollectionWithSamples[] = [
  {
    collection: { collection_id: 1, slug: "lucide", name: "Lucide Icons", icon_count: 1540 },
    svgs: FALLBACK_GLYPHS,
    badge: "ISC",
  },
  {
    collection: { collection_id: 2, slug: "tabler", name: "Tabler Icons", icon_count: 5820 },
    svgs: [...FALLBACK_GLYPHS.slice(2), ...FALLBACK_GLYPHS.slice(0, 2)],
    badge: "MIT",
  },
  {
    collection: { collection_id: 3, slug: "phosphor", name: "Phosphor Icons", icon_count: 9072 },
    svgs: [...FALLBACK_GLYPHS.slice(4), ...FALLBACK_GLYPHS.slice(0, 4)],
    badge: "MIT",
  },
  {
    collection: { collection_id: 4, slug: "material", name: "Material Design", icon_count: 7447 },
    svgs: [...FALLBACK_GLYPHS.slice(6), ...FALLBACK_GLYPHS.slice(0, 6)],
    badge: "Apache-2.0",
  },
  {
    collection: { collection_id: 5, slug: "heroicons", name: "HeroIcons", icon_count: 1288 },
    svgs: [...FALLBACK_GLYPHS.slice(1), ...FALLBACK_GLYPHS.slice(0, 1)],
    badge: "MIT",
  },
  {
    collection: { collection_id: 6, slug: "remix", name: "Remix Icon", icon_count: 3188 },
    svgs: [...FALLBACK_GLYPHS.slice(3), ...FALLBACK_GLYPHS.slice(0, 3)],
    badge: "Apache-2.0",
  },
  {
    collection: { collection_id: 7, slug: "bootstrap", name: "Bootstrap Icons", icon_count: 2078 },
    svgs: [...FALLBACK_GLYPHS.slice(5), ...FALLBACK_GLYPHS.slice(0, 5)],
    badge: "MIT",
  },
  {
    collection: { collection_id: 8, slug: "feather", name: "Feather Icons", icon_count: 287 },
    svgs: [...FALLBACK_GLYPHS.slice(7), ...FALLBACK_GLYPHS.slice(0, 7)],
    badge: "MIT",
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ darkMode, onToggleDarkMode }) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [popularCards, setPopularCards] = useState<CollectionWithSamples[]>(FALLBACK_POPULAR);
  const [moreCards, setMoreCards] = useState<CollectionWithSamples[]>(FALLBACK_POPULAR.slice(0, 6));
  const [hasLiveCollections, setHasLiveCollections] = useState(false);

  const [browseTab, setBrowseTab] = useState<BrowseTabKey>("categories");
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [mcpClient, setMcpClient] = useState<McpClientKey>("antigravity");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const mcpEndpoint = useMemo(() => {
    if (
      typeof window !== "undefined" &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      return `${window.location.origin}/mcp`;
    }
    return DEFAULT_MCP_URL;
  }, []);

  useEffect(() => {
    document.title = "SVG Icon Library — Search 532k+ Free SVG Icons & Studio";
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetchStats()
      .then((s) => {
        if (!cancelled) setStats(s);
      })
      .catch(() => {});

    fetchCollections("", 14, 0)
      .then(async (res) => {
        if (cancelled || !res.collections.length) return;

        const topEight = res.collections.slice(0, 8);
        const nextSix = res.collections.slice(8, 14);

        const loadSamples = async (cols: CollectionRecord[], perCol: number) => {
          return Promise.all(
            cols.map(async (col) => {
              try {
                const iconsRes = await fetchIcons({
                  collection_id: col.collection_id,
                  limit: perCol,
                  include_svg: true,
                });
                const svgs = iconsRes.icons
                  .map((ic) => ic.svg)
                  .filter((s): s is string => Boolean(s));
                while (svgs.length < perCol) {
                  svgs.push(FALLBACK_GLYPHS[svgs.length % FALLBACK_GLYPHS.length]);
                }
                return {
                  collection: col,
                  svgs: svgs.slice(0, perCol),
                  badge:
                    iconsRes.icons[0]?.license || inferCollectionBadge(col.name, col.slug),
                };
              } catch {
                const fallback = col.sample_svg
                  ? [col.sample_svg, ...FALLBACK_GLYPHS].slice(0, perCol)
                  : FALLBACK_GLYPHS.slice(0, perCol);
                return {
                  collection: col,
                  svgs: fallback,
                  badge: inferCollectionBadge(col.name, col.slug),
                };
              }
            })
          );
        };

        const [pop, more] = await Promise.all([
          loadSamples(topEight, 12),
          loadSamples(nextSix.length ? nextSix : topEight.slice(0, 6), 6),
        ]);

        if (!cancelled) {
          setPopularCards(pop);
          setMoreCards(more);
          setHasLiveCollections(true);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    navigateTo(q ? `/search/?q=${encodeURIComponent(q)}` : "/search/");
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    });
  };

  const openPack = (col: CollectionRecord) => {
    if (!hasLiveCollections) {
      const q = (col.name || col.slug || "").split(" ")[0].toLowerCase();
      navigateTo(q ? `/search/?q=${encodeURIComponent(q)}` : "/pack/");
      return;
    }
    navigateTo(`/pack/${col.collection_id}${col.slug ? `-${col.slug}` : ""}`);
  };

  const browseItems =
    browseTab === "categories"
      ? BROWSE_CATEGORIES
      : browseTab === "styles"
        ? BROWSE_STYLES
        : BROWSE_LICENSES;

  const mcpSnippet = useMemo(() => {
    switch (mcpClient) {
      case "antigravity":
        return JSON.stringify(
          {
            mcpServers: {
              "svg-icon-library": {
                url: mcpEndpoint,
                serverUrl: mcpEndpoint,
              },
            },
          },
          null,
          2
        );
      case "cursor":
        return JSON.stringify(
          {
            mcpServers: {
              "svg-icon-library": {
                url: mcpEndpoint,
              },
            },
          },
          null,
          2
        );
      case "claude":
        return `claude mcp add --transport http svg-icon-library ${mcpEndpoint}`;
      case "vscode":
        return JSON.stringify(
          {
            servers: {
              "svg-icon-library": {
                type: "http",
                url: mcpEndpoint,
              },
            },
          },
          null,
          2
        );
    }
  }, [mcpClient, mcpEndpoint]);

  const totalIconsHeadline = formatShortCount(stats?.total_icons, "532k+");
  const totalCollectionsLabel = stats?.total_collections
    ? `${stats.total_collections.toLocaleString()}+`
    : "6,983+";

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader
        darkMode={darkMode}
        onToggleDarkMode={onToggleDarkMode}
        onSearchIconClick={() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
      />

      {/* Outer Dashed Container Wrapper (1440px max-width, matching allsvgicons.com) */}
      <div className="mx-auto max-w-[1440px] border-x border-dashed border-neutral-950/[0.06] dark:border-white/[0.08]">
        {/* Hero Section + Popular Libraries */}
        <section className="relative isolate px-4 pt-8 pb-8 text-center sm:px-6 sm:pt-14 sm:pb-10">
          {/* Pastel Iridescent Flowing Waves Backdrop */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[460px] overflow-hidden sm:h-[520px]"
            style={{
              maskImage: "linear-gradient(to bottom, #000 60%, transparent)",
              WebkitMaskImage: "linear-gradient(to bottom, #000 60%, transparent)",
            }}
          >
            {darkMode ? (
              <div
                className="h-full w-full"
                style={{
                  background:
                    "radial-gradient(60% 70% at 15% 20%, rgba(124, 58, 237, 0.22), transparent 65%), radial-gradient(55% 65% at 85% 25%, rgba(212, 68, 15, 0.20), transparent 65%), radial-gradient(65% 60% at 50% 60%, rgba(20, 184, 166, 0.16), transparent 70%), linear-gradient(180deg, #0d0d12 0%, #09090b 100%)",
                }}
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  backgroundColor: "#f3f4f8",
                  backgroundImage:
                    "radial-gradient(70% 80% at 10% 15%, rgba(221, 214, 254, 0.75), transparent 60%), radial-gradient(60% 75% at 88% 18%, rgba(186, 230, 253, 0.78), transparent 60%), radial-gradient(60% 65% at 22% 72%, rgba(167, 243, 208, 0.65), transparent 62%), radial-gradient(65% 70% at 82% 76%, rgba(254, 215, 170, 0.72), transparent 65%), linear-gradient(135deg, rgba(238,242,255,0.6) 0%, rgba(255,247,237,0.5) 100%)",
                }}
              />
            )}
          </div>

          {/* Headline & Search */}
          <div className="mx-auto max-w-[880px]">
            <h1 className="mb-3 text-[clamp(2rem,5vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.035em] text-balance text-neutral-950 dark:text-white">
              Search {totalIconsHeadline} free SVG icons.
            </h1>
            <p className="mx-auto mb-5 max-w-[600px] text-base leading-[1.5] text-neutral-950/75 sm:text-[17px] dark:text-neutral-200/75">
              {totalCollectionsLabel} open-source libraries, nearly all free for commercial use.
              Copy SVG, PNG, JSX or Base64, no sign-up.
            </p>

            {/* Elevated Search Box */}
            <form onSubmit={handleSearchSubmit} className="relative mx-auto max-w-[640px]">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-neutral-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Try home, arrow, github"
                className="h-14 w-full rounded-2xl border border-neutral-200 bg-white pr-[112px] pl-11 text-base text-neutral-950 shadow-[0_8px_30px_-12px_rgb(0_0_0/0.18)] transition placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-white dark:shadow-[0_8px_30px_-12px_rgb(0_0_0/0.6)] dark:focus:border-neutral-500"
              />
              <button
                type="submit"
                className="absolute top-1/2 right-2 h-10 -translate-y-1/2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
              >
                Search
              </button>
            </form>

            {/* Quick Topic Pills — single horizontal row matching allsvgicons.com */}
            <nav
              aria-label="Popular topics"
              className="-mx-4 mt-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0"
            >
              <div className="mx-auto flex w-max gap-2">
                {QUICK_TOPICS.map((topic) => (
                  <button
                    key={topic.label}
                    type="button"
                    onClick={() => navigateTo(topic.href)}
                    className="group inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-neutral-200 bg-white px-3.5 text-[13px] font-medium text-neutral-950 no-underline transition-[border-color,background-color] duration-150 hover:border-neutral-500 active:scale-[0.97] dark:border-white/10 dark:bg-neutral-900 dark:text-neutral-50 dark:hover:border-neutral-400"
                  >
                    <span
                      className="svg-fit flex size-4 items-center justify-center transition-transform duration-200 ease-[cubic-bezier(0.19,1,0.22,1)] motion-safe:group-hover:scale-110"
                      dangerouslySetInnerHTML={{ __html: topic.svg }}
                    />
                    {topic.label}
                  </button>
                ))}
              </div>
            </nav>
          </div>

          {/* Popular Libraries (1180px max-width, 4x2 grid) */}
          <div className="mx-auto mt-10 max-w-[1180px] text-left sm:mt-12">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white">
                Popular libraries
              </h2>
              <button
                type="button"
                onClick={() => navigateTo("/pack/")}
                className="text-sm font-medium text-neutral-950 hover:underline dark:text-white"
              >
                All {totalCollectionsLabel} libraries →
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {popularCards.map(({ collection, svgs, badge }) => (
                <button
                  key={collection.collection_id}
                  type="button"
                  onClick={() => openPack(collection)}
                  className="group flex flex-col rounded-xl border border-neutral-200/90 bg-white p-3 text-left shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition hover:border-neutral-400 hover:shadow-[0_6px_20px_-8px_rgb(0_0_0/0.15)] sm:p-4 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold text-neutral-950 dark:text-white">
                        {collection.name || `Pack #${collection.collection_id}`}
                      </div>
                      <div className="mt-0.5 text-[13px] text-neutral-500 dark:text-neutral-400">
                        {collection.icon_count.toLocaleString()} icons
                      </div>
                    </div>
                    <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                      {badge}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-3 justify-items-center gap-y-3 rounded-lg bg-neutral-100/70 py-3 text-neutral-900 sm:grid-cols-6 dark:bg-neutral-800/70 dark:text-neutral-100">
                    {svgs.map((glyph, idx) => (
                      <div
                        key={idx}
                        className="svg-fit flex size-[22px] items-center justify-center"
                        dangerouslySetInnerHTML={{ __html: glyph }}
                      />
                    ))}
                  </div>
                </button>
              ))}
            </div>

            <p className="mt-6 text-center text-[13px] text-neutral-500 dark:text-neutral-400">
              Coding with Claude, Cursor, or Antigravity?{" "}
              <button
                type="button"
                onClick={() => navigateTo("/mcp-server")}
                className="font-medium text-neutral-900 underline underline-offset-4 transition hover:text-[#d4440f] dark:text-neutral-200 dark:hover:text-orange-400"
              >
                Add the icon search to your agent
              </button>
            </p>
          </div>
        </section>

        {/* More Libraries (1024px container, 2-col compact rows) */}
        <section id="popular-libraries" className="mx-auto max-w-[1024px] px-4 pt-4 pb-14">
          <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white">
            More libraries
          </h2>

          <div className="mt-3 grid gap-x-12 lg:grid-cols-2">
            {moreCards.map(({ collection, svgs }) => (
              <button
                key={collection.collection_id}
                type="button"
                onClick={() => openPack(collection)}
                className="group flex items-center gap-4 border-b border-neutral-200 px-1 py-4 text-left transition hover:bg-neutral-100/50 dark:border-neutral-800 dark:hover:bg-neutral-900/40"
              >
                <div className="w-28 shrink-0 sm:w-44">
                  <div className="truncate text-[15px] font-semibold text-neutral-950 group-hover:text-[#d4440f] dark:text-white dark:group-hover:text-orange-400">
                    {collection.name || `Pack #${collection.collection_id}`}
                  </div>
                  <div className="text-[13px] text-neutral-500 dark:text-neutral-400">
                    {collection.icon_count.toLocaleString()} icons
                  </div>
                </div>
                <div className="flex flex-1 justify-end gap-3.5 text-neutral-800 sm:gap-4 dark:text-neutral-200">
                  {svgs.slice(0, 6).map((glyph, idx) => (
                    <span
                      key={idx}
                      className="svg-fit flex size-[22px] items-center justify-center opacity-85 transition group-hover:opacity-100"
                      dangerouslySetInnerHTML={{ __html: glyph }}
                    />
                  ))}
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Browse Icons (Full-width White Card Band) */}
        <div className="border-t border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
          <section id="browse" className="mx-auto max-w-[1024px] px-4 py-14">
            <div className="mb-5">
              <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                Browse icons
              </h2>
              <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                By category, by icon type, or by open-source license
              </p>
            </div>

            <div className="mb-4 flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
              {(
                [
                  { id: "categories", label: "Categories" },
                  { id: "styles", label: "Icon types" },
                  { id: "licenses", label: "Licenses" },
                ] as const
              ).map((tab) => {
                const active = browseTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setBrowseTab(tab.id)}
                    className={`-mb-px border-b-2 px-3.5 py-3 text-sm font-medium transition ${
                      active
                        ? "border-neutral-950 text-neutral-950 dark:border-white dark:text-white"
                        : "border-transparent text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 sm:gap-x-10 lg:grid-cols-3">
              {browseItems.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => navigateTo(item.href)}
                  className="group flex items-center gap-4 border-b border-neutral-200 px-1 py-3.5 text-left transition hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900/40"
                >
                  <div className="flex w-[86px] shrink-0 items-center gap-2.5 text-neutral-800 dark:text-neutral-200">
                    {item.icons.slice(0, 3).map((glyph, idx) => (
                      <span
                        key={idx}
                        className="svg-fit flex size-[22px] items-center justify-center"
                        dangerouslySetInnerHTML={{ __html: glyph }}
                      />
                    ))}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-neutral-950 group-hover:text-[#d4440f] dark:text-white dark:group-hover:text-orange-400">
                      {item.title}
                    </div>
                    <div className="truncate text-xs text-neutral-500 dark:text-neutral-400">
                      {item.description}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => navigateTo(browseTab === "styles" ? "/icons/" : "/collections/")}
                className="inline-flex items-center gap-1 text-sm font-medium text-neutral-600 transition hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
              >
                {browseTab === "styles" ? "All icon types" : "All collections"}
                <ChevronRight className="size-4" />
              </button>
            </div>
          </section>
        </div>

        {/* Curated Showcases (4-card visual preview grid matching Free resources band) */}
        <section className="mx-auto max-w-[1024px] px-4 py-14">
          <div className="mb-5 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                Explore by style &amp; workflow
              </h2>
              <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                Curated vector styles, live SVG code editing, and instant framework exports
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateTo("/collections/")}
              className="shrink-0 text-sm font-medium text-neutral-700 hover:underline dark:text-neutral-300"
            >
              All collections &gt;
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                title: "Outline UI sets",
                desc: "Clean 24px stroke icons for modern apps",
                href: "/search/?style=outline",
                bgClass:
                  "bg-gradient-to-br from-slate-100 via-sky-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-950",
                glyphs: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[6]],
              },
              {
                title: "Filled & solid glyphs",
                desc: "High-contrast icons for toolbars & tabs",
                href: "/search/?style=filled",
                bgClass:
                  "bg-gradient-to-br from-emerald-50 via-teal-50 to-cyan-100 dark:from-emerald-950 dark:via-teal-950 dark:to-cyan-950",
                glyphs: [
                  `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>`,
                  `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z"/></svg>`,
                  `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>`,
                  `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7z"/></svg>`,
                ],
              },
              {
                title: "Multicolor vector sets",
                desc: "Full-color illustrations, flags & badges",
                href: "/search/?style=multicolor",
                bgClass:
                  "bg-gradient-to-br from-orange-100 via-amber-50 to-rose-100 dark:from-orange-950 dark:via-amber-950 dark:to-rose-950",
                glyphs: [
                  `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#d4440f"/><path d="M9 12l2 2 4-4" stroke="#fff" stroke-width="2" fill="none"/></svg>`,
                  `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4" fill="#2563eb"/><circle cx="12" cy="12" r="4" fill="#fde047"/></svg>`,
                  `<svg viewBox="0 0 24 24"><path d="M12 3l8 16H4z" fill="#10b981"/></svg>`,
                  `<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3" fill="#f97316"/><circle cx="9" cy="12" r="2.5" fill="#fff"/></svg>`,
                ],
              },
              {
                title: "SVGViewer Studio",
                desc: "CodeMirror 6 editor, SVGO & React export",
                href: "/studio",
                bgClass: "bg-neutral-900 dark:bg-neutral-800",
                darkPreview: true,
                glyphs: [FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[11]],
              },
            ].map((card) => (
              <button
                key={card.title}
                type="button"
                onClick={() => navigateTo(card.href)}
                className="group overflow-hidden rounded-xl border border-neutral-200 bg-white text-left transition hover:border-neutral-400 hover:shadow-[0_6px_20px_-8px_rgb(0_0_0/0.12)] dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
              >
                <div
                  className={`flex aspect-[16/9] items-center justify-center gap-3 px-4 ${card.bgClass} ${
                    card.darkPreview
                      ? "text-orange-400"
                      : "text-neutral-800 dark:text-neutral-100"
                  }`}
                >
                  {card.glyphs.map((g, idx) => (
                    <span
                      key={idx}
                      className="svg-fit flex size-7 items-center justify-center rounded-lg bg-white/80 p-1.5 shadow-2xs transition group-hover:scale-105 dark:bg-black/30"
                      dangerouslySetInnerHTML={{ __html: g }}
                    />
                  ))}
                </div>
                <div className="p-3">
                  <div className="text-sm font-semibold text-neutral-950 dark:text-white">
                    {card.title}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-neutral-500 dark:text-neutral-400">
                    {card.desc}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Tools (Full-width Muted Surface Band, 3x3 grid) */}
        <div className="border-y border-neutral-200 bg-neutral-100/60 py-14 dark:border-neutral-800 dark:bg-neutral-900/35">
          <section id="tools" className="mx-auto max-w-[1024px] px-4">
            <div className="mb-5 flex items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                  Tools
                </h2>
                <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                  Utilities for working with SVG icons
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo("/tools/")}
                className="shrink-0 text-sm font-medium text-neutral-700 hover:underline dark:text-neutral-300"
              >
                All tools &gt;
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {TOOL_CARDS.map((tool) => (
                <button
                  key={tool.title}
                  type="button"
                  onClick={() => navigateTo(tool.href)}
                  className="group flex gap-3.5 rounded-xl border border-neutral-200 bg-white p-4 text-left transition hover:border-neutral-400 hover:shadow-[0_6px_20px_-8px_rgb(0_0_0/0.12)] dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-neutral-950/[0.06] text-neutral-900 transition group-hover:bg-orange-50 group-hover:text-[#d4440f] dark:bg-white/10 dark:text-neutral-100 dark:group-hover:bg-orange-950/40 dark:group-hover:text-orange-400">
                    {renderToolIcon(tool.iconKey)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-neutral-950 dark:text-white">
                      {tool.title}
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-neutral-500 dark:text-neutral-400">
                      {tool.description}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Two-Column Developer Section: Connect via MCP & MCP Tools / REST API */}
        <section id="mcp-setup" className="mx-auto max-w-[1024px] px-4 py-14">
          <div className="grid gap-8 lg:grid-cols-2">
            <div>
              <div className="mb-4 flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                    Connect via MCP
                  </h2>
                  <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                    Zero-auth Streamable HTTP &amp; offline SQLite FTS5
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo("/mcp-server")}
                  className="shrink-0 text-sm font-medium text-neutral-700 hover:underline dark:text-neutral-300"
                >
                  Setup guide &gt;
                </button>
              </div>

              <div className="space-y-2.5">
                <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bot className="size-4 text-[#d4440f]" />
                      <span className="text-sm font-semibold">Remote HTTPS MCP URL</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy("mcp-url", mcpEndpoint)}
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-600 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                    >
                      {copiedKey === "mcp-url" ? (
                        <>
                          <Check className="size-3 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <code className="mt-2 block truncate rounded-lg bg-neutral-100 px-2.5 py-1.5 font-mono text-[11px] text-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
                    {mcpEndpoint}
                  </code>
                </div>

                <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-800">
                      {(
                        [
                          { id: "antigravity", label: "Antigravity" },
                          { id: "cursor", label: "Cursor" },
                          { id: "claude", label: "Claude Code" },
                          { id: "vscode", label: "VS Code" },
                        ] as const
                      ).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setMcpClient(c.id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                            mcpClient === c.id
                              ? "bg-white text-neutral-950 shadow-2xs dark:bg-neutral-700 dark:text-white"
                              : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy("mcp-snippet", mcpSnippet)}
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-600 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                    >
                      {copiedKey === "mcp-snippet" ? (
                        <>
                          <Check className="size-3 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="mt-2.5 overflow-x-auto rounded-lg bg-neutral-100 p-2.5 font-mono text-[11px] leading-relaxed text-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
                    {mcpSnippet}
                  </pre>
                </div>

                <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Terminal className="size-4 text-[#d4440f]" />
                      <span className="text-sm font-semibold">Offline Local Stdio (&lt;2 ms)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          "uvx-cmd",
                          "uvx --from git+https://github.com/nehalmahamuddev/svg-icon-library-mcp svg-icon-mcp"
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-600 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                    >
                      {copiedKey === "uvx-cmd" ? (
                        <>
                          <Check className="size-3 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <code className="mt-2 block truncate rounded-lg bg-neutral-100 px-2.5 py-1.5 font-mono text-[11px] text-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
                    uvx --from git+https://github.com/nehalmahamuddev/svg-icon-library-mcp svg-icon-mcp
                  </code>
                </div>
              </div>
            </div>

            <div>
              <div className="mb-4 flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                    MCP Tools &amp; REST API
                  </h2>
                  <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                    Instant vector search, recoloring &amp; collection discovery
                  </p>
                </div>
                <a
                  href="/health"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-neutral-700 hover:underline dark:text-neutral-300"
                >
                  API Health
                  <ExternalLink className="size-3.5" />
                </a>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
                    <Search className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold">search_icons</span>
                      <span className="text-neutral-400">&amp;</span>
                      <span className="font-mono text-xs font-semibold">get_icon</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                      Full-text search across {totalIconsHeadline} icons with style (`filled`,
                      `outline`, `duotone`, `multicolor`) &amp; license filters, plus live hex
                      recoloring or `currentColor`.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
                    <FolderOpen className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold">list_collections</span>
                      <span className="text-neutral-400">&amp;</span>
                      <span className="font-mono text-xs font-semibold">get_collection_icons</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                      Keep UI icon styling consistent across your app by picking icons from the
                      same pack across {totalCollectionsLabel} collections.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 dark:border-neutral-800 dark:bg-neutral-900">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
                    <Download className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">
                        GET /api/icons/&#123;id&#125;/svg
                      </span>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        REST
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                      Fetch raw compressed SVG markup directly via HTTP or open any icon interactively
                      in Studio at <code className="font-mono">/s/&#123;id&#125;/&#123;slug&#125;</code>.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ Accordion (max-w-3xl centered) */}
        <section className="mx-auto max-w-3xl px-4 pb-14">
          <h2 className="mb-5 text-center text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
            Questions about free SVG icons
          </h2>

          <div className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div key={item.question}>
                  <button
                    type="button"
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-neutral-950 transition hover:bg-neutral-50 dark:text-white dark:hover:bg-neutral-800/50"
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      className={`size-4 shrink-0 text-neutral-400 transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                      <p>{item.answer}</p>
                      {item.linkHref && item.linkLabel && (
                        <button
                          type="button"
                          onClick={() => navigateTo(item.linkHref!)}
                          className="mt-2 inline-flex items-center gap-1 font-medium text-[#d4440f] underline underline-offset-4 dark:text-orange-400"
                        >
                          {item.linkLabel}
                          <ArrowRight className="size-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Capabilities Marquee Strip with Edge Fades */}
        <section className="relative overflow-hidden border-t border-neutral-200 py-8 dark:border-neutral-800">
          <div className="mb-5 text-center font-mono text-[10px] font-semibold tracking-widest text-neutral-400 uppercase">
            Built for developers &amp; AI agents
          </div>
          <div className="relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-[#fafafa] to-transparent dark:from-neutral-950"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-[#fafafa] to-transparent dark:from-neutral-950"
            />
            <div className="animate-marquee flex items-center gap-4">
              {[...MARQUEE_BADGES, ...MARQUEE_BADGES].map((badge, idx) => (
                <span
                  key={`${badge}-${idx}`}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-4 text-xs font-medium text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                >
                  <Cpu className="size-3.5 text-[#d4440f]" />
                  {badge}
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>

      <SiteFooter
        totalIconsLabel={totalIconsHeadline}
        totalCollectionsLabel={totalCollectionsLabel}
      />
    </div>
  );
};
