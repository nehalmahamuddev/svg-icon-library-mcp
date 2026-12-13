import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, Bot, Check, ChevronRight, Copy, Cpu, Terminal } from "lucide-react";
import { navigateTo } from "../router";
import { SiteFooter, SiteHeader } from "./SiteChrome";

interface McpPageProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

type ClientTab = "antigravity" | "cursor" | "claude" | "vscode" | "windsurf" | "uvx";

const DEFAULT_MCP_URL = "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp";

const DEMO_PROMPTS = [
  {
    label: "Navbar cart",
    prompt: "Find a clean outline shopping cart SVG icon at 24x24 with currentColor.",
    tool: 'search_icons({ query: "shopping cart", style: "outline", limit: 3 })',
    output: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">...</svg>',
  },
  {
    label: "Consistent pack",
    prompt: "List Feather icons for home, settings, and user so my sidebar stays consistent.",
    tool: 'list_collections({ query: "feather" }) -> get_collection_icons({ collection_id })',
    output: 'Returned 287 matching icons from "Feather Icons" (MIT) with uniform 2px stroke.',
  },
  {
    label: "Recolored rocket",
    prompt: "Get a CC0 rocket icon recolored to #d4440f for my hero section.",
    tool: 'get_icon({ id: 626871, color: "#d4440f", width: 32, height: 32 })',
    output: '<svg width="32" height="32" fill="#d4440f" viewBox="0 0 24 24">...</svg>',
  },
];

export const McpPage: React.FC<McpPageProps> = ({ darkMode, onToggleDarkMode }) => {
  const [client, setClient] = useState<ClientTab>("antigravity");
  const [demoIdx, setDemoIdx] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
    document.title = "Icon Search MCP Server for AI Agents — SVG Icon Library";
  }, []);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    });
  };

  const configSnippet = useMemo(() => {
    switch (client) {
      case "antigravity":
        return JSON.stringify(
          { mcpServers: { "svg-icon-library": { url: mcpEndpoint, serverUrl: mcpEndpoint } } },
          null,
          2
        );
      case "cursor":
        return JSON.stringify(
          { mcpServers: { "svg-icon-library": { url: mcpEndpoint } } },
          null,
          2
        );
      case "claude":
        return `claude mcp add --transport http svg-icon-library ${mcpEndpoint}`;
      case "vscode":
        return JSON.stringify(
          { servers: { "svg-icon-library": { type: "http", url: mcpEndpoint } } },
          null,
          2
        );
      case "windsurf":
        return JSON.stringify(
          { mcpServers: { "svg-icon-library": { serverUrl: mcpEndpoint } } },
          null,
          2
        );
      case "uvx":
        return JSON.stringify(
          {
            mcpServers: {
              "svg-icon-library": {
                command: "uvx",
                args: [
                  "--from",
                  "git+https://github.com/nehalmahamuddev/svg-icon-library-mcp",
                  "svg-icon-mcp",
                ],
              },
            },
          },
          null,
          2
        );
    }
  }, [client, mcpEndpoint]);

  const activeDemo = DEMO_PROMPTS[demoIdx];

  return (
    <div className="min-h-screen bg-white text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <SiteHeader darkMode={darkMode} onToggleDarkMode={onToggleDarkMode} showBanner={false} />

      <main className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6">
        <nav className="mb-4 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          <button type="button" onClick={() => navigateTo("/")} className="hover:text-neutral-950 dark:hover:text-white">
            Home
          </button>
          <ChevronRight className="size-3.5" />
          <span className="text-neutral-900 dark:text-neutral-100">MCP</span>
        </nav>

        {/* Split Hero */}
        <section className="grid grid-cols-1 items-center gap-8 border-b border-dashed border-neutral-200 pb-12 lg:grid-cols-12 dark:border-neutral-800">
          <div className="lg:col-span-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-[11px] font-semibold text-[#d4440f] dark:border-orange-900/50 dark:bg-orange-950/50 dark:text-orange-400">
              <Bot className="size-3.5" />
              Zero-Auth MCP 2025-03-26
            </span>
            <h1 className="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.03em] sm:text-4xl">
              Ask for an icon. Get it in your code.
            </h1>
            <p className="mt-3.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              Connect Claude Code, Cursor, Antigravity, VS Code, or Windsurf to 532,494+ open-source
              SVG icons across 6,983+ collections. Zero API keys, zero sign-up, edge-cached via
              Streamable HTTP or offline SQLite FTS5.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a
                href="#setup"
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-950 px-5 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
              >
                Connect your agent, free
                <ArrowRight className="size-3.5" />
              </a>
              <button
                type="button"
                onClick={() => navigateTo("/search/")}
                className="inline-flex h-10 items-center rounded-xl border border-neutral-200 px-4 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-900"
              >
                Browse icons in UI
              </button>
            </div>
          </div>

          {/* Interactive Demo Terminal */}
          <div className="rounded-2xl border border-neutral-200 bg-neutral-950 p-4 text-neutral-100 shadow-xl lg:col-span-6 dark:border-neutral-800">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-rose-500" />
                <span className="size-2.5 rounded-full bg-amber-400" />
                <span className="size-2.5 rounded-full bg-emerald-500" />
                <span className="ml-2 font-mono text-[11px] text-neutral-400">
                  mcp-agent-session
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {DEMO_PROMPTS.map((d, i) => (
                  <button
                    key={d.label}
                    type="button"
                    onClick={() => setDemoIdx(i)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                      demoIdx === i
                        ? "bg-[#d4440f] text-white"
                        : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 font-mono text-xs leading-relaxed">
              <div>
                <span className="text-neutral-500">user &gt; </span>
                <span className="text-neutral-100">{activeDemo.prompt}</span>
              </div>
              <div className="rounded-lg bg-neutral-900 px-3 py-2 text-[11px] text-orange-400">
                call: {activeDemo.tool}
              </div>
              <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-[11px] text-emerald-400">
                {activeDemo.output}
              </div>
            </div>
          </div>
        </section>

        {/* Setup Guide */}
        <section
          id="setup"
          className="border-b border-dashed border-neutral-200 py-12 dark:border-neutral-800"
        >
          <h2 className="text-xl font-semibold tracking-tight">Quick Setup</h2>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Pick your MCP client below and paste the configuration — no authentication required.
          </p>

          <div className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 rounded-xl bg-neutral-100 p-1 dark:bg-neutral-800">
                {(
                  [
                    { id: "antigravity", label: "Antigravity" },
                    { id: "cursor", label: "Cursor" },
                    { id: "claude", label: "Claude Code" },
                    { id: "vscode", label: "VS Code" },
                    { id: "windsurf", label: "Windsurf" },
                    { id: "uvx", label: "Offline (uvx)" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setClient(c.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      client === c.id
                        ? "bg-white text-neutral-950 shadow-xs dark:bg-neutral-700 dark:text-white"
                        : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => copyText("config", configSnippet)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                {copiedKey === "config" ? (
                  <>
                    <Check className="size-3.5 text-emerald-500" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    Copy config
                  </>
                )}
              </button>
            </div>

            <pre className="mt-4 overflow-x-auto rounded-xl bg-neutral-950 p-4 font-mono text-xs leading-relaxed text-neutral-100">
              {configSnippet}
            </pre>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
              <div className="flex items-center gap-2">
                <Terminal className="size-3.5 text-[#d4440f]" />
                <span>Endpoint:</span>
                <code className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200">
                  {mcpEndpoint}
                </code>
              </div>
              <button
                type="button"
                onClick={() => copyText("endpoint", mcpEndpoint)}
                className="font-medium text-[#d4440f] hover:underline dark:text-orange-400"
              >
                {copiedKey === "endpoint" ? "Copied URL!" : "Copy URL"}
              </button>
            </div>
          </div>
        </section>

        {/* Tools Specification */}
        <section className="py-12">
          <h2 className="text-xl font-semibold tracking-tight">Available MCP Tools (5)</h2>
          <div className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {[
              {
                name: "search_icons",
                params: "query, style, license, collection, limit (1–50)",
                desc: "Full-text search across 532,494+ SVG icons with style and license filtering.",
              },
              {
                name: "get_icon",
                params: "id, width, height, color, current_color",
                desc: "Fetch raw <svg> markup, preview URL, direct SVG URL, and optional live recoloring.",
              },
              {
                name: "list_collections",
                params: "query, limit (1–100), offset",
                desc: "Discover 6,983+ curated icon packs so your UI stays visually consistent.",
              },
              {
                name: "get_collection_icons",
                params: "collection_id, limit (1–100), offset",
                desc: "List every icon inside a specific icon pack.",
              },
              {
                name: "library_status",
                params: "sync_now",
                desc: "Inspect live icon & collection counts and release sync metadata.",
              },
            ].map((tool) => (
              <div
                key={tool.name}
                className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/70"
              >
                <div className="flex items-center gap-2">
                  <Cpu className="size-4 text-[#d4440f]" />
                  <span className="font-mono text-sm font-semibold">{tool.name}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                  {tool.desc}
                </p>
                <div className="mt-2 font-mono text-[11px] text-neutral-400">
                  params: {tool.params}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
};
