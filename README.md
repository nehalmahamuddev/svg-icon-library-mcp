# SVG Icon Library + Cloudflare Workers Remote MCP + Studio

A **100% free, zero-credit-card, zero-cold-start** icon library with **532,494+ SVG icons** across **6,983+ collections**, deployed live on **Cloudflare Workers** + **GitHub Releases**:

### Live Production Endpoints (Cloudflare Workers)
- **Remote Streamable HTTP MCP URL (Muse / Claude / Antigravity / Cursor):**
  `https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp`
- **Live SVGViewer Studio Web App:**
  `https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/s/626871/order-in-progress`
- **Health Check:**
  `https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/health`

### Architecture
- **Cloudflare Workers (`cloudflare/worker.js`):** 100,000 requests/day FREE, global edge cache, serves BOTH the live React SVGViewer Studio UI (`/`) and the Streamable HTTP MCP (`/mcp`) using native Web `DecompressionStream("deflate")` and HTTP 206 Partial Content Range requests.
- **GitHub Releases (`latest`):** Hosts `cf-index.bin` (`17.4 MB`, 1,308 tiny zlib shards), `cf-dir.json` (`33 KB`), `svgs.bin` (`587.5 MB` HTTP Range SVG blob), and `icons-library.db.gz` (for offline local stdio MCP).
- **GitHub Actions Daily Sync (`.github/workflows/daily-sync.yml`):** Automatically scrapes new icons daily at `03:00 UTC` and updates all release assets.

---

## Connect Remote MCP (Muse / Any Cloud or Local Agent)

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "url": "https://svg-icon-library-mcp.sheikhshariarnehal.workers.dev/mcp"
    }
  }
}
```

## Optional: Local Offline Stdio MCP (Direct from GitHub via `uvx`)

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

---

## Available MCP Tools
| Tool | Description |
|---|---|
| `search_icons` | BM25 FTS5 full-text search across 532k+ icons (`query`, `style`, `license`, `collection`, `limit`) |
| `get_icon` | Returns raw SVG markup + metadata by `id`, with optional live `width`, `height`, `color`, or `current_color` overrides |
| `list_collections` | Search & browse 6,983+ curated icon collections |
| `get_collection_icons` | List icons from a single collection for consistent UI styling |
| `library_status` | Show total icons, build date, mode, and optionally sync newer daily releases (`sync_now: true`) |
