# SVG Icon Library + MCP Server + Local Studio

A **100% free, GitHub Releases-backed** library of **532,494+ SVG icons** across **6,983+ collections**, featuring:

1. **Zero-Dependency MCP Server (`mcp_server.py`)** — Auto-downloads & verifies (`SHA-256`) the compressed SQLite + FTS5 database (`icons-library.db.gz`) from GitHub Releases, caches it locally, and lets AI agents search and pull any SVG icon in `<2 ms`.
2. **Automated Daily Sync (`.github/workflows/daily-sync.yml`)** — Runs daily via GitHub Actions to incrementally scrape newly added icons from `svgviewer.dev`, enrich new collections, repack `icons-library.db.gz`, and update the rolling `latest` GitHub Release automatically.
3. **SVGViewer Local Studio (`server.py` + `app/`)** — Full 3-pane visual icon browser, CodeMirror 6 editor with inline color pickers, SVGO optimizer, prettifier, Rotate/Flip/Crop/Stroke/Dimensions tools, React & React Native JSX export, PNG/JPEG/WebP/ICO + Favicon ZIP export, and Data URI generator.

---

## Architecture (Option A — 100% Free on GitHub)

```text
GitHub Actions (Daily Cron 03:00 UTC)
   │  Incremental scrape (new icons only, ~15-30s)
   ▼
GitHub Releases ("latest")
   ├── icons-library.db.gz      (~350-450 MB self-contained SQLite + FTS5 + zlib SVGs)
   └── release-manifest.json    (version, icon count, SHA-256, download URL)
   │
   ▼  Auto-downloaded & cached once on first launch
mcp_server.py (Zero external dependencies, Python 3.10+)
   └── Sub-2ms FTS5 BM25 search & instant SVG retrieval for AI agents
```

---

## Connect the MCP Server to Your AI Agent

`mcp_server.py` uses **only the Python standard library** — no `pip install` required!

### Antigravity / Claude Desktop / Cursor (`mcp_config.json`)

```json
{
  "mcpServers": {
    "svg-icon-library": {
      "command": "python",
      "args": ["/absolute/path/to/mcp_server.py"],
      "env": {
        "ICON_LIBRARY_REPO": "nehalmahamuddev/svg-icon-library-mcp",
        "ICON_LIBRARY_TAG": "latest"
      }
    }
  }
}
```

### Available MCP Tools
| Tool | Description |
|---|---|
| `search_icons` | BM25 FTS5 full-text search across 532k+ icons (`query`, `style`, `license`, `collection`, `limit`) |
| `get_icon` | Returns raw SVG markup + metadata by `id`, with optional live `width`, `height`, `color`, or `current_color` overrides |
| `list_collections` | Search & browse 6,983+ curated icon collections |
| `get_collection_icons` | List icons from a single collection for consistent UI styling |
| `library_status` | Show total icons, cache path, build date, and optionally sync newer daily releases (`sync_now: true`) |

---

## Run the Visual Studio UI Locally

```powershell
# 1. Install dependencies & build frontend
pip install -r requirements.txt
cd app && npm install && npm run build && cd ..

# 2. Start local studio server
python server.py --port 3456
# Open http://127.0.0.1:3456/s/626871/order-in-progress
```

---

## Scraper & Release Packaging Commands

```powershell
# Full resumable scrape (1..10,652+ pages)
python scrape_svgviewer.py scrape --concurrency 8 --delay 0.05

# Enrich real collection names (1 request per collection)
python scrape_svgviewer.py enrich-collections --concurrency 6

# Verify local library integrity
python scrape_svgviewer.py verify

# Pack local library/ into a self-contained GitHub Release archive
python release_tools.py pack --repo nehalmahamuddev/svg-icon-library-mcp --tag latest
```
