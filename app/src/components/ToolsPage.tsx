import React, { useEffect } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { navigateTo } from "../router";
import { renderToolIcon, SiteFooter, SiteHeader } from "./SiteChrome";
import { TOOL_CARDS } from "./landingData";

interface ToolsPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

/** /tools/ — Directory of all browser-local SVG utilities and converters. */
export const ToolsPage: React.FC<ToolsPageProps> = ({ darkMode, onToggleDarkMode }) => {
  useEffect(() => {
    document.title = "Free SVG Developer Tools — SVG Icon Library";
  }, []);

  return (
    <div className="min-h-screen bg-white text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader darkMode={darkMode} onToggleDarkMode={onToggleDarkMode} />

      <main className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6">
        <nav className="mb-3 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          <button type="button" onClick={() => navigateTo("/")} className="hover:text-neutral-950 dark:hover:text-white">
            Home
          </button>
          <ChevronRight className="size-3.5" />
          <span className="text-neutral-900 dark:text-neutral-100">Tools</span>
        </nav>

        <div className="border-b border-neutral-200 pb-6 dark:border-neutral-800">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Free SVG developer tools
          </h1>
          <p className="mt-1.5 text-xs text-neutral-500 sm:text-sm dark:text-neutral-400">
            Browser-local utilities for inspecting, optimizing, recoloring, and exporting SVGs —
            powered by SVGViewer Studio.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {TOOL_CARDS.map((tool) => (
            <button
              key={tool.title}
              type="button"
              onClick={() => navigateTo(tool.href)}
              className="group flex items-start gap-3.5 rounded-xl border border-neutral-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-neutral-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-100 text-neutral-700 transition group-hover:border-orange-200 group-hover:bg-orange-50 group-hover:text-[#d4440f] dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:group-hover:border-orange-900/60 dark:group-hover:bg-orange-950/40 dark:group-hover:text-orange-400">
                {renderToolIcon(tool.iconKey)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{tool.title}</span>
                  <ArrowRight className="size-3.5 shrink-0 text-neutral-400 group-hover:text-[#d4440f]" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  {tool.description}
                </p>
              </div>
            </button>
          ))}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
};
