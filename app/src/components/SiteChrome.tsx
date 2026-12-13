import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  ChevronDown,
  Code2,
  FileCode2,
  FolderOpen,
  Hash,
  Image as ImageIcon,
  Layers,
  Moon,
  Package,
  Palette,
  Scale,
  Search,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import { navigateTo } from "../router";
import { BROWSE_LICENSES, TOOL_CARDS, type ToolCardItem } from "./landingData";
import brandIconUrl from "../../Public/icon.svg?inline";

export const BrandMark: React.FC<{ className?: string }> = ({ className = "size-7" }) => (
  <img
    src={brandIconUrl}
    alt="SVG Icon Library"
    className={`${className} shrink-0 object-contain`}
  />
);

export function renderToolIcon(key: ToolCardItem["iconKey"]): React.ReactNode {
  switch (key) {
    case "viewer":
      return <Code2 className="size-4" />;
    case "optimizer":
      return <Wand2 className="size-4" />;
    case "react":
      return <FileCode2 className="size-4" />;
    case "mobile":
      return <Layers className="size-4" />;
    case "png":
      return <ImageIcon className="size-4" />;
    case "favicon":
      return <Sparkles className="size-4" />;
    case "datauri":
      return <Terminal className="size-4" />;
    case "palette":
      return <Palette className="size-4" />;
    case "collections":
      return <FolderOpen className="size-4" />;
  }
}

export function inferCollectionBadge(name?: string | null, slug?: string | null): string {
  const text = `${name ?? ""} ${slug ?? ""}`.toLowerCase();
  if (text.includes("lucide")) return "ISC";
  if (text.includes("material") || text.includes("remix")) return "Apache-2.0";
  if (
    text.includes("fluent") ||
    text.includes("tabler") ||
    text.includes("hero") ||
    text.includes("phosphor") ||
    text.includes("bootstrap") ||
    text.includes("feather")
  ) {
    return "MIT";
  }
  if (text.includes("cc0")) return "CC0";
  return "SVG Pack";
}

export const McpAnnouncementBanner: React.FC = () => {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;

  return (
    <div
      id="mcp-banner"
      className="relative z-[60] flex h-9 w-full items-center justify-center overflow-hidden bg-[#d4440f] px-9 py-2 text-[13px] font-medium text-white"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "repeating-conic-gradient(rgba(255,255,255,0.22) 0% 25%, transparent 0% 50%)",
          backgroundSize: "3px 3px",
          maskImage: "linear-gradient(90deg, black, transparent 35%, transparent 65%, black)",
          WebkitMaskImage:
            "linear-gradient(90deg, black, transparent 35%, transparent 65%, black)",
        }}
      />
      <button
        type="button"
        onClick={() => navigateTo("/mcp-server")}
        className="relative z-10 flex max-w-screen-2xl items-center gap-2 truncate transition hover:opacity-90"
      >
        <span className="rounded-full bg-white/20 px-1.5 py-px text-[9px] font-bold tracking-widest uppercase">
          FREE
        </span>
        <span className="truncate">
          Let Claude, Cursor, or Antigravity pick and paste icons for you. Free to connect →
        </span>
      </button>
      <button
        type="button"
        onClick={() => setVisible(false)}
        aria-label="Dismiss banner"
        className="absolute right-2.5 z-10 rounded p-1 text-white/80 transition hover:bg-white/15 hover:text-white"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
};

interface SiteHeaderProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  showBanner?: boolean;
  stickyHeader?: boolean;
  hideBrand?: boolean;
  leftSlot?: React.ReactNode;
  onSearchIconClick?: () => void;
}

type NavMenuKey = "icons" | "tools" | "licenses" | null;

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  darkMode,
  onToggleDarkMode,
  showBanner = true,
  stickyHeader = true,
  hideBrand = false,
  leftSlot,
  onSearchIconClick,
}) => {
  const [openMenu, setOpenMenu] = useState<NavMenuKey>(null);
  const navRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (onSearchIconClick) onSearchIconClick();
        else navigateTo("/search/");
      } else if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSearchIconClick]);

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [openMenu]);

  return (
    <>
      {showBanner && <McpAnnouncementBanner />}

      <header
        className={`${
          stickyHeader ? "sticky top-0" : "relative"
        } z-50 w-full border-y border-dashed border-neutral-950/[0.06] bg-[#fafafa]/95 backdrop-blur supports-[backdrop-filter]:bg-[#fafafa]/80 dark:border-white/[0.08] dark:bg-neutral-950/95`}
      >
        <div className="mx-auto max-w-[1440px] border-x border-dashed border-neutral-950/[0.06] dark:border-white/[0.08]">
          <div
            ref={navRef}
            className="flex h-14 items-center justify-between px-4"
          >
            <div className="flex items-center">
              {leftSlot && <div className="mr-2 flex items-center">{leftSlot}</div>}
              {!hideBrand && (
                <button
                  type="button"
                  onClick={() => navigateTo("/")}
                  className="mr-6 flex items-center gap-2 text-left transition hover:opacity-90"
                >
                  <BrandMark />
                  <span className="text-[15px] font-bold tracking-tight text-neutral-950 dark:text-white">
                    SVG Icon Library
                  </span>
                </button>
              )}

              <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
                {/* Icons Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === "icons" ? null : "icons")}
                    aria-expanded={openMenu === "icons"}
                    className="flex h-8 items-center gap-1 rounded-md px-3 text-sm font-medium text-neutral-700 transition hover:bg-neutral-200/60 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                  >
                    Icons
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                  {openMenu === "icons" && (
                    <div className="absolute top-full left-0 z-50 mt-2 w-80 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
                      {[
                        {
                          title: "Icon Packs",
                          desc: "Browse every open-source icon library",
                          href: "/pack/",
                          icon: <Package className="size-4" />,
                        },
                        {
                          title: "Collections",
                          desc: "Categories, styles, licenses & topics",
                          href: "/collections/",
                          icon: <Layers className="size-4" />,
                        },
                        {
                          title: "Icon Pages",
                          desc: "Arrows, settings, mail, charts and more",
                          href: "/icons/",
                          icon: <Hash className="size-4" />,
                        },
                        {
                          title: "Search Icons",
                          desc: "Filter 532k+ icons across all packs",
                          href: "/search/",
                          icon: <Search className="size-4" />,
                        },
                        {
                          title: "Outline & Filled Icons",
                          desc: "Filter icons by visual stroke or solid style",
                          href: "/search/?style=outline",
                          icon: <SlidersHorizontal className="size-4" />,
                        },
                        {
                          title: "Random Icon in Studio",
                          desc: "Open a surprise SVG inside the Studio editor",
                          href: "/studio?random=1",
                          icon: <Shuffle className="size-4" />,
                        },
                      ].map((item) => (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            navigateTo(item.href);
                          }}
                          className="group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-700 transition group-hover:bg-orange-50 group-hover:text-[#d4440f] dark:bg-neutral-800 dark:text-neutral-300 dark:group-hover:bg-orange-950/40 dark:group-hover:text-orange-400">
                            {item.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                              {item.title}
                            </span>
                            <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                              {item.desc}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Tools Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === "tools" ? null : "tools")}
                    aria-expanded={openMenu === "tools"}
                    className="flex h-8 items-center gap-1 rounded-md px-3 text-sm font-medium text-neutral-700 transition hover:bg-neutral-200/60 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                  >
                    Tools
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                  {openMenu === "tools" && (
                    <div className="absolute top-full left-0 z-50 mt-2 grid w-[520px] grid-cols-2 gap-1 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          navigateTo("/tools/");
                        }}
                        className="group col-span-2 flex items-center gap-3 rounded-lg bg-neutral-50 px-2.5 py-2 text-left transition hover:bg-neutral-100 dark:bg-neutral-800/60 dark:hover:bg-neutral-800"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-950 text-white dark:bg-white dark:text-neutral-950">
                          <Wrench className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                            All Tools →
                          </span>
                          <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                            Browse every browser-local SVG utility &amp; converter
                          </span>
                        </span>
                      </button>
                      {TOOL_CARDS.map((tool) => (
                        <button
                          key={tool.title}
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            navigateTo(tool.href);
                          }}
                          className="group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-700 transition group-hover:bg-orange-50 group-hover:text-[#d4440f] dark:bg-neutral-800 dark:text-neutral-300 dark:group-hover:bg-orange-950/40 dark:group-hover:text-orange-400">
                            {renderToolIcon(tool.iconKey)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                              {tool.title}
                            </span>
                            <span className="line-clamp-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                              {tool.description}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Licenses Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === "licenses" ? null : "licenses")}
                    aria-expanded={openMenu === "licenses"}
                    className="flex h-8 items-center gap-1 rounded-md px-3 text-sm font-medium text-neutral-700 transition hover:bg-neutral-200/60 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                  >
                    Licenses
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                  {openMenu === "licenses" && (
                    <div className="absolute top-full left-0 z-50 mt-2 w-72 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
                      {BROWSE_LICENSES.map((lic) => (
                        <button
                          key={lic.title}
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            navigateTo(lic.href);
                          }}
                          className="group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-700 transition group-hover:bg-orange-50 group-hover:text-[#d4440f] dark:bg-neutral-800 dark:text-neutral-300 dark:group-hover:bg-orange-950/40 dark:group-hover:text-orange-400">
                            {lic.slug === "cc0" ? (
                              <ShieldCheck className="size-4" />
                            ) : (
                              <Scale className="size-4" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                              {lic.title}
                            </span>
                            <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                              {lic.description}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => navigateTo("/mcp-server")}
                  className="flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-neutral-700 transition hover:bg-neutral-200/60 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
                >
                  <Bot className="size-3.5 text-[#d4440f]" />
                  MCP
                </button>
              </nav>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigateTo("/studio")}
                style={{
                  background: "linear-gradient(180deg, #4C7FF0 0%, #1E56D4 100%)",
                  boxShadow: "0px 0.7px 0.2px rgba(255, 255, 255, 0.40) inset",
                }}
                className="inline-flex h-9 items-center justify-center gap-1.5 overflow-hidden rounded-[6px] px-3.5 text-[13px] leading-none font-semibold text-white transition hover:brightness-110 active:brightness-95"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <rect
                    x="3.4"
                    y="9.85"
                    width="13.2"
                    height="6.75"
                    stroke="white"
                    strokeWidth="1.7"
                  />
                  <g transform="translate(2.47 5.78) rotate(-13)">
                    <rect
                      x="0.85"
                      y="0.85"
                      width="12.9"
                      height="1.55"
                      stroke="white"
                      strokeWidth="1.7"
                    />
                  </g>
                  <g transform="translate(5.64 5.05) rotate(-13)">
                    <rect
                      x="0.85"
                      y="0.85"
                      width="5.95"
                      height="1.55"
                      stroke="white"
                      strokeWidth="1.7"
                    />
                  </g>
                </svg>
                <span>Open Studio</span>
              </button>
              <button
                type="button"
                onClick={() => (onSearchIconClick ? onSearchIconClick() : navigateTo("/search/"))}
                title="Search icons (Ctrl+K)"
                aria-label="Search icons"
                className="flex size-9 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-700 shadow-xs transition hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
              >
                <Search className="size-4" />
              </button>
              <button
                type="button"
                onClick={onToggleDarkMode}
                title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                aria-label="Toggle theme"
                className="flex size-9 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-700 shadow-xs transition hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
              >
                {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            </div>
          </div>
        </div>
      </header>
    </>
  );
};

interface SiteFooterProps {
  totalIconsLabel?: string;
  totalCollectionsLabel?: string;
}

export const SiteFooter: React.FC<SiteFooterProps> = ({
  totalIconsLabel = "532k+",
  totalCollectionsLabel = "6,983+",
}) => (
  <footer className="w-full border-t border-dashed border-neutral-200 bg-[#fafafa]/95 backdrop-blur supports-[backdrop-filter]:bg-[#fafafa]/60 dark:border-neutral-800 dark:bg-neutral-950/95">
    <div className="mx-auto max-w-[1440px] border-x border-dashed border-neutral-950/[0.06] py-8 md:py-12 dark:border-white/[0.08]">
      <div className="mx-auto max-w-[1024px] px-4">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          <div className="col-span-2 md:col-span-1">
            <button
              type="button"
              onClick={() => navigateTo("/")}
              className="flex items-center gap-2 text-left"
            >
              <BrandMark />
              <span className="text-sm font-bold tracking-tight">SVG Icon Library</span>
            </button>
            <p className="mt-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
              Browse and download {totalIconsLabel} free SVG icons across {totalCollectionsLabel}{" "}
              open-source collections. Copy raw SVG code or export as PNG, React JSX, React Native,
              or Base64.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">Free tools</h3>
            <ul className="mt-3 space-y-2 text-xs text-neutral-500 dark:text-neutral-400">
              {[
                { label: "SVG viewer", href: "/svg-viewer/" },
                { label: "SVG optimizer", href: "/svg-optimizer/" },
                { label: "SVG to React JSX", href: "/svg-to-react-jsx" },
                { label: "SVG to React Native", href: "/svg-to-react-native-jsx" },
                { label: "SVG to PNG / ICO", href: "/svg-to-png" },
                { label: "SVG to Base64", href: "/svg-to-base64/" },
              ].map((link) => (
                <li key={link.label}>
                  <button
                    type="button"
                    onClick={() => navigateTo(link.href)}
                    className="transition hover:text-neutral-950 dark:hover:text-white"
                  >
                    {link.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              Browse icons
            </h3>
            <ul className="mt-3 space-y-2 text-xs text-neutral-500 dark:text-neutral-400">
              {[
                { label: "All icon packs", href: "/pack/" },
                { label: "Curated collections", href: "/collections/" },
                { label: "Keyword icon pages", href: "/icons/" },
                { label: "Global icon search", href: "/search/" },
                { label: "Outline icons", href: "/search/?style=outline" },
                { label: "MIT licensed icons", href: "/search/?license=MIT" },
              ].map((link) => (
                <li key={link.label}>
                  <button
                    type="button"
                    onClick={() => navigateTo(link.href)}
                    className="transition hover:text-neutral-950 dark:hover:text-white"
                  >
                    {link.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              Developers &amp; MCP
            </h3>
            <ul className="mt-3 space-y-2 text-xs text-neutral-500 dark:text-neutral-400">
              <li>
                <button
                  type="button"
                  onClick={() => navigateTo("/mcp-server")}
                  className="transition hover:text-neutral-950 dark:hover:text-white"
                >
                  MCP for AI Agents
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTo("/studio")}
                  className="transition hover:text-neutral-950 dark:hover:text-white"
                >
                  CodeMirror SVG Studio
                </button>
              </li>
              <li>
                <a
                  href="/health"
                  target="_blank"
                  rel="noreferrer"
                  className="transition hover:text-neutral-950 dark:hover:text-white"
                >
                  API Health &amp; Stats
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/nehalmahamuddev/svg-icon-library-mcp"
                  target="_blank"
                  rel="noreferrer"
                  className="transition hover:text-neutral-950 dark:hover:text-white"
                >
                  GitHub Repository
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="my-8 border-t border-dashed border-neutral-200 dark:border-neutral-800" />

        <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            SVG Icon Library MCP &amp; Studio — Free Open-Source SVG Workspace.
          </div>
          <div className="flex flex-col items-center gap-2 md:items-end">
            <div className="flex flex-wrap items-center justify-center gap-4 text-sm text-neutral-700 dark:text-neutral-300">
              <button
                type="button"
                onClick={() => navigateTo("/pack/")}
                className="transition hover:text-neutral-950 dark:hover:text-white"
              >
                Packs
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/collections/")}
                className="transition hover:text-neutral-950 dark:hover:text-white"
              >
                Collections
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/icons/")}
                className="transition hover:text-neutral-950 dark:hover:text-white"
              >
                Icon pages
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/tools/")}
                className="transition hover:text-neutral-950 dark:hover:text-white"
              >
                Tools
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/mcp-server")}
                className="transition hover:text-neutral-950 dark:hover:text-white"
              >
                MCP for AI Agents
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-neutral-400 dark:text-neutral-500">
              <button
                type="button"
                onClick={() => navigateTo("/search/")}
                className="transition hover:text-neutral-700 dark:hover:text-neutral-300"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => navigateTo("/studio")}
                className="transition hover:text-neutral-700 dark:hover:text-neutral-300"
              >
                Studio
              </button>
              <a
                href="/health"
                target="_blank"
                rel="noreferrer"
                className="transition hover:text-neutral-700 dark:hover:text-neutral-300"
              >
                Status
              </a>
              <a
                href="https://github.com/nehalmahamuddev/svg-icon-library-mcp"
                target="_blank"
                rel="noreferrer"
                className="transition hover:text-neutral-700 dark:hover:text-neutral-300"
              >
                GitHub
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  </footer>
);
