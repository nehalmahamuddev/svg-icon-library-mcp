import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { fetchIcons } from "../api";
import { navigateTo } from "../router";
import type { IconRecord } from "../types";
import { IconGrid } from "./IconGrid";
import { IconInspectorDrawer } from "./IconInspectorDrawer";
import { SiteFooter, SiteHeader } from "./SiteChrome";
import { KEYWORD_TOPICS } from "./landingData";

interface KeywordIconsPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  keyword?: string | null;
}

/** /icons/ directory and /icons/:keyword topic landing pages. */
export const KeywordIconsPage: React.FC<KeywordIconsPageProps> = ({
  darkMode,
  onToggleDarkMode,
  keyword,
}) => {
  const [icons, setIcons] = useState<IconRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedIcon, setSelectedIcon] = useState<IconRecord | null>(null);

  const cleanKeyword = keyword ? decodeURIComponent(keyword).replace(/-/g, " ").trim() : null;

  const topicInfo = useMemo(() => {
    if (!cleanKeyword) return null;
    const matched = KEYWORD_TOPICS.find(
      (k) => k.slug.toLowerCase() === cleanKeyword.toLowerCase()
    );
    return (
      matched || {
        slug: cleanKeyword,
        title: `${cleanKeyword.replace(/\b\w/g, (c) => c.toUpperCase())} SVG Icons`,
        description: `Browse, customize, and download free "${cleanKeyword}" vector SVG icons.`,
      }
    );
  }, [cleanKeyword]);

  useEffect(() => {
    if (!cleanKeyword || !topicInfo) {
      document.title = "Icon Pages by Keyword — SVG Icon Library";
      return;
    }
    document.title = `${topicInfo.title} — SVG Icon Library`;
    let cancelled = false;
    setLoading(true);
    fetchIcons({
      q: cleanKeyword,
      limit: 72,
      offset: 0,
      include_svg: true,
    })
      .then((res) => {
        if (!cancelled) {
          setIcons(res.icons);
          setTotal(res.total);
        }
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
  }, [cleanKeyword, topicInfo]);

  return (
    <div className="min-h-screen bg-white text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader darkMode={darkMode} onToggleDarkMode={onToggleDarkMode} />

      <main className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6">
        <nav className="mb-3 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          <button type="button" onClick={() => navigateTo("/")} className="hover:text-neutral-950 dark:hover:text-white">
            Home
          </button>
          <ChevronRight className="size-3.5" />
          <button
            type="button"
            onClick={() => navigateTo("/icons/")}
            className={topicInfo ? "hover:text-neutral-950 dark:hover:text-white" : "text-neutral-900 dark:text-neutral-100"}
          >
            Icons
          </button>
          {topicInfo && (
            <>
              <ChevronRight className="size-3.5" />
              <span className="text-neutral-900 dark:text-neutral-100">{topicInfo.title}</span>
            </>
          )}
        </nav>

        {!topicInfo ? (
          /* /icons/ Directory */
          <div>
            <div className="border-b border-neutral-200 pb-6 dark:border-neutral-800">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Popular SVG icon topics
              </h1>
              <p className="mt-1.5 text-xs text-neutral-500 sm:text-sm dark:text-neutral-400">
                Jump directly into curated icon keywords across 6,983+ collections.
              </p>
            </div>
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {KEYWORD_TOPICS.map((item) => (
                <button
                  key={item.slug}
                  type="button"
                  onClick={() => navigateTo(`/icons/${item.slug}/`)}
                  className="group rounded-xl border border-neutral-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-neutral-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold group-hover:text-[#d4440f] dark:group-hover:text-orange-400">
                      {item.title}
                    </span>
                    <ArrowRight className="size-3.5 text-neutral-400 group-hover:text-[#d4440f]" />
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-neutral-500 dark:text-neutral-400">
                    {item.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          /* /icons/:keyword Single Topic View */
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-6 dark:border-neutral-800">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  {topicInfo.title}
                </h1>
                <p className="mt-1.5 text-xs text-neutral-500 sm:text-sm dark:text-neutral-400">
                  {topicInfo.description} · Showing top {icons.length} of{" "}
                  {total.toLocaleString()} matches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo(`/search/?q=${encodeURIComponent(cleanKeyword!)}`)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950"
              >
                Search all {cleanKeyword} icons
                <ArrowRight className="size-3.5" />
              </button>
            </div>

            <IconGrid
              icons={icons}
              loading={loading}
              onSelectIcon={setSelectedIcon}
              columnsClassName="grid-cols-3 sm:grid-cols-5 md:grid-cols-8"
            />

            {/* Related Keyword Chips */}
            <div className="border-t border-neutral-200 pt-6 dark:border-neutral-800">
              <h2 className="mb-3 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                Related icon topics
              </h2>
              <div className="flex flex-wrap gap-2">
                {KEYWORD_TOPICS.filter((k) => k.slug !== topicInfo.slug)
                  .slice(0, 12)
                  .map((k) => (
                    <button
                      key={k.slug}
                      type="button"
                      onClick={() => navigateTo(`/icons/${k.slug}/`)}
                      className="rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                    >
                      {k.title}
                    </button>
                  ))}
              </div>
            </div>
          </div>
        )}
      </main>

      <SiteFooter />
      <IconInspectorDrawer icon={selectedIcon} onClose={() => setSelectedIcon(null)} />
    </div>
  );
};
