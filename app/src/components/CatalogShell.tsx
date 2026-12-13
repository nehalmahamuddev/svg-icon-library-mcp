import React, { useEffect, useState } from "react";
import {
  Bot,
  ChevronRight,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from "lucide-react";
import { fetchCollections } from "../api";
import { navigateTo } from "../router";
import type { CollectionRecord } from "../types";
import { BrandMark, McpAnnouncementBanner, SiteFooter, SiteHeader } from "./SiteChrome";

interface CatalogShellProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  activePackId?: number | null;
  children: React.ReactNode;
}

/**
 * Full-height app shell matching allsvgicons.com/collections/ and /pack/:slug:
 * - Left: sticky 256px sidebar (top=0, h-svh) with brand header, pack search, Browse Collections, and pack list
 * - Right: flex-1 column containing Banner + Header (with collapse toggle) + Main content + Footer
 */
export const CatalogShell: React.FC<CatalogShellProps> = ({
  darkMode,
  onToggleDarkMode,
  activePackId = null,
  children,
}) => {
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [packSearch, setPackSearch] = useState("");
  const [packs, setPacks] = useState<CollectionRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      fetchCollections(packSearch.trim(), 60, 0)
        .then((res) => {
          if (!cancelled) setPacks(res.collections);
        })
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [packSearch]);

  const sidebarContent = (
    <div className="flex h-full w-72 shrink-0 flex-col lg:w-64">
      {/* Sidebar Header: Brand + Search */}
      <div className="flex flex-col gap-3 p-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigateTo("/");
            }}
            className="inline-flex h-12 items-center gap-2.5 px-1.5 text-left transition hover:opacity-90"
          >
            <BrandMark />
            <span className="text-base font-semibold tracking-tight text-neutral-950 dark:text-white">
              SVG Icon Library
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
            className="inline-flex size-8 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 lg:hidden dark:hover:bg-neutral-800"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={packSearch}
            onChange={(e) => setPackSearch(e.target.value)}
            placeholder="Icon packs..."
            aria-label="Filter icon packs"
            className="h-9 w-full rounded-md border border-neutral-200 bg-[#fafafa] pr-3 pl-8 text-sm text-neutral-950 shadow-xs outline-none placeholder:text-neutral-400 focus:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
          />
        </div>
      </div>

      {/* Scroll Area: Browse Collections + Icon Packs */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            navigateTo("/collections/");
          }}
          className="group/collections mb-2 flex w-full items-center gap-2.5 rounded-lg border border-neutral-200 bg-neutral-100/60 px-3 py-2 text-left text-xs font-semibold text-neutral-900 transition-colors duration-150 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
        >
          <Layers className="size-4 text-[#d4440f]" />
          <span className="flex-1">Browse Collections</span>
          <ChevronRight className="size-3.5 text-neutral-400 transition-transform group-hover/collections:translate-x-0.5" />
        </button>

        <div className="flex h-8 items-center gap-1 px-2 pb-1">
          <span className="flex-1 text-[11px] font-medium tracking-wider text-neutral-500 uppercase">
            Icon Packs
          </span>
        </div>

        <ul className="space-y-0.5">
          {packs.map((p) => {
            const isActive = activePackId != null && p.collection_id === activePackId;
            return (
              <li key={p.collection_id} className="group/item relative">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    navigateTo(`/pack/${p.collection_id}${p.slug ? `-${p.slug}` : ""}`);
                  }}
                  className={`flex w-full items-center rounded-md py-1.5 pr-12 pl-2 text-left text-sm transition-colors ${
                    isActive
                      ? "bg-neutral-950 font-medium text-white dark:bg-white dark:text-neutral-950"
                      : "text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900 dark:hover:text-white"
                  }`}
                >
                  <span className="line-clamp-1 transition-transform duration-150 ease-out group-hover/item:translate-x-0.5">
                    {p.name || `Pack #${p.collection_id}`}
                  </span>
                </button>
                <span
                  className={`pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs tabular-nums ${
                    isActive ? "text-neutral-300 dark:text-neutral-600" : "text-neutral-400"
                  }`}
                >
                  {p.icon_count.toLocaleString()}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Bottom Dashed MCP Callout */}
      <div className="flex flex-col gap-2 p-3 pt-0">
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            navigateTo("/mcp-server");
          }}
          className="block rounded-lg border border-dashed border-blue-500/30 bg-blue-500/[0.06] p-3 text-left transition-colors duration-150 hover:border-blue-500/55 hover:bg-blue-500/[0.12]"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-white">
            <Bot className="size-3.5 text-blue-600 dark:text-blue-400" />
            Connect AI Agent MCP
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">
            Zero-auth icon search in Claude, Cursor &amp; Antigravity.
          </p>
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-screen flex-col bg-[#fafafa] text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      {/* Full-width Top Announcement Banner above Sidebar + Main Content */}
      <McpAnnouncementBanner />

      <div className="flex min-h-svh w-full flex-1">
        {/* Mobile Backdrop */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-[65] bg-black/40 lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {/* Left Sidebar (Full-Height sticky top-0 on lg+, slide-over drawer on mobile) */}
        <aside
          className={`fixed inset-y-0 left-0 z-[70] flex h-svh flex-col overflow-hidden border-r border-neutral-200 bg-white transition-[width,transform] duration-200 ease-out dark:border-neutral-800 dark:bg-neutral-950 ${
            mobileOpen ? "w-72 translate-x-0" : "w-72 -translate-x-full"
          } lg:sticky lg:top-0 lg:z-0 lg:translate-x-0 ${
            desktopOpen ? "lg:w-64" : "lg:w-0 lg:border-r-0"
          }`}
        >
          {sidebarContent}
        </aside>

        {/* Right Column: Non-sticky Header + Main Content + Footer */}
        <div className="flex min-w-0 flex-1 flex-col">
          <SiteHeader
            darkMode={darkMode}
            onToggleDarkMode={onToggleDarkMode}
            showBanner={false}
            stickyHeader={false}
            hideBrand={true}
            leftSlot={
              <>
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Open sidebar"
                  className="inline-flex size-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-950 lg:hidden dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  <PanelLeftOpen className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDesktopOpen((v) => !v)}
                  aria-label="Toggle sidebar"
                  title={desktopOpen ? "Collapse sidebar" : "Expand sidebar"}
                  className="hidden size-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-950 lg:inline-flex dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                >
                  {desktopOpen ? (
                    <PanelLeftClose className="size-4" />
                  ) : (
                    <PanelLeftOpen className="size-4" />
                  )}
                </button>
              </>
            }
          />

          <div className="flex-1">{children}</div>

          <SiteFooter />
        </div>
      </div>
    </div>
  );
};
