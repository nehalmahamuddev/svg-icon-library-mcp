# SVG Icon Library MCP & Studio

A **free, zero-auth, globally edge-hosted** Model Context Protocol (**MCP**) server and visual SVG editor giving AI agents and developers instant access to **532,494+ SVG icons** across **6,983+ curated collections** — automatically updated daily.

---

## Live Endpoints

| Service | URL |
|---|---|
| **Remote MCP Server (Streamable HTTP)** | `https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp` |
| **Live Icon Preview & Editor Studio** | https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/ |
| **Health & Stats Endpoint** | https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/health |
| **Direct Raw SVG Endpoint** | `https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/api/icons/{id}/svg` |

- **No API key or login required**
- **No installation needed** (Remote Streamable HTTP transport, MCP `2025-03-26`)
- **Daily auto-sync** via GitHub Actions + GitHub Releases

---

## Quick Setup — Connect the MCP Server

### Method 1: Remote HTTPS MCP (Recommended — Works Everywhere)

Just point your MCP client to:

```text
https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp
```

#### Antigravity
Add to `~/.gemini/config/mcp_config.json`, then click **Additional Options (`...`) → MCP Servers → Refresh**:

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "url": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp",
      "serverUrl": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
    }
  }
}
```

#### Cursor
Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "url": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
    }
  }
}
```

#### Claude Code (CLI)
```bash
claude mcp add --transport http svg-icon-library https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp
```

#### VS Code (GitHub Copilot)
Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "svg-icon-library": {
      "type": "http",
      "url": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
    }
  }
}
```

#### Windsurf
Add to `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "serverUrl": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
    }
  }
}
```

#### Claude Desktop (via `mcp-remote`)
Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
      ]
    }
  }
}
```

#### Cloud Agents (Muse, Web MCP Clients, etc.)
Paste the Remote Streamable HTTP MCP URL directly into your agent's MCP URL field:

```text
https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp
```

---

### Method 2: Offline Local Stdio MCP (Direct from GitHub via `uvx`)

Prefer fully offline `<2 ms` SQLite FTS5 search on your own machine? Run the zero-dependency Python MCP server directly from GitHub — it automatically downloads, verifies (`SHA-256`), and caches `icons-library.db.gz` from GitHub Releases on first launch:

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "command": "uvx",
      "args": [
        "--from",
        "git+https://github.com/nehalmahamuddev/svg-icon-library-mcp",
        "svg-icon-mcp"
      ]
    }
  }
}
```

*(Requires Python 3.10+ and [`uv`](https://docs.astral.sh/uv/); zero third-party Python dependencies needed.)*

---

## Available MCP Tools

| Tool | Description | Key Parameters |
|---|---|---|
| `search_icons` | Instant full-text search across 532,494+ icons | `query` *(required)*, `style` (`filled` \| `outline` \| `duotone` \| `multicolor`), `license`, `collection`, `limit` (`1–50`) |
| `get_icon` | Fetch raw `<svg>` markup, `preview_url`, `svg_url`, and metadata | `id` *(required)*, `width`, `height`, `color` (hex), `current_color` (`boolean`) |
| `list_collections` | Browse or search 6,983+ icon packs for consistent UI styling | `query`, `limit` (`1–100`), `offset` |
| `get_collection_icons` | List all icons inside a specific collection | `collection_id` *(required)*, `limit` (`1–100`), `offset` |
| `library_status` | Return icon counts, release timestamp, and optional cache sync | `sync_now` (`boolean`) |

### Example Prompts You Can Ask Your AI Agent
- *"Find a clean outline shopping cart SVG icon and inline it into my navbar at 24×24 with `currentColor`."*
- *"Search the `feathericon` collection for `home`, `settings`, and `user` icons so my sidebar has a consistent style."*
- *"Get a CC0 rocket icon, recolor it to `#f97316`, and save it as `public/rocket.svg`."*

---

## Verify Connection with `curl`

```bash
curl -s -X POST https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_icons","arguments":{"query":"rocket","limit":3}}}'
```

---

## Architecture

```text
GitHub Actions (.github/workflows/daily-sync.yml, 03:00 UTC daily)
   │  Incremental scrape of new icons + collection enrichment
   ▼
GitHub Releases ("latest")
   ├── cf-index.bin (17.4 MB, 1,308 zlib-compressed search & metadata shards)
   ├── cf-dir.json  (33 KB shard byte-offset directory)
   ├── svgs.bin     (587.5 MB HTTP 206 Range-addressable compressed SVG blob)
   └── icons-library.db.gz (self-contained SQLite + FTS5 for offline stdio MCP)
   │
   ▼  HTTP 206 Range requests + Cloudflare Edge Cache
Cloudflare Workers (cloudflare/worker.js)
   ├── POST /mcp           → Remote Streamable HTTP MCP server
   ├── GET  /api/*         → REST API for the web studio
   └── GET  /, /s/:id/:slug → Live React + CodeMirror 6 SVGViewer Studio UI
```

---

## Run Locally (Development / Self-Hosting)

```bash
# 1. Clone the repository
git clone https://github.com/nehalmahamuddev/svg-icon-library-mcp.git
cd svg-icon-library-mcp

# 2. Install Python dependencies & build the React Studio frontend
pip install -r requirements.txt
cd app && npm ci && npm run build && cd ..

# 3. Start the local Studio + Remote MCP server (auto-downloads DB from GitHub Releases)
USE_GITHUB_RELEASE=1 python server.py --port 3456
# Studio UI : http://127.0.0.1:3456/
# Local MCP : http://127.0.0.1:3456/mcp

---

## Icon Sources & Attribution

- **Its Hover Icons** (`collection_id=100289`, slug `itshover`, 263 icons) — animated React icons from [itshover.com](https://www.itshover.com) / [itshover/itshover](https://github.com/itshover/itshover), licensed under the **Apache License 2.0**. Static initial-state SVGs are extracted into `library/icons/itshover/itshover/` by `scrape_itshover.py` (`python scrape_itshover.py scrape` / `verify`).
- **Iconsax Icons** (95 category collections, slug prefix `iconsax-`, 50,960 icons; 50,964 in the live upstream index) — free and pro tiers of rounded/straight variants across 6 styles from [iconsax.io](https://iconsax.io) / [app.iconsax.io](https://app.iconsax.io), scraped via `scrape_iconsax.py` (`python scrape_iconsax.py discover` / `scrape` / `verify`) into `library/icons/iconsax/<category>/`. Four pro/straight `ai` index entries currently return HTTP 404 from the upstream CDN and are recorded in `UPSTREAM_UNAVAILABLE_URLS`. SVGs are decrypted and normalized to `currentColor`; tier, term (rounded/straight), variant style and category are stored as tags/keywords and collection membership.
```
