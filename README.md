---
title: SVG Icon Library Studio & MCP
emoji: 🎨
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# SVG Icon Library + Remote HTTPS MCP + Local Studio

A **100% free, zero-credit-card** icon library with **532,494+ SVG icons** across **6,983+ collections**, powered by **GitHub Releases + GitHub Actions + Hugging Face Spaces**:

1. **Remote HTTPS MCP Server (`/mcp` & `/sse`)** — Connect cloud AI agents (**Muse**, Claude, Antigravity, Cursor, Windsurf) using a clean **HTTPS URL** with zero local code execution risk!
2. **Zero-Dependency Local Stdio MCP (`mcp_server.py`)** — Pure Python stdlib stdio MCP server that auto-downloads & caches `icons-library.db.gz` from GitHub Releases for `<2 ms` offline search.
3. **Automated Daily Sync (`.github/workflows/daily-sync.yml`)** — Incrementally scrapes new icons daily (`03:00 UTC`) and updates the rolling `latest` GitHub Release automatically.
4. **Live SVGViewer Studio UI (`/`)** — Full 3-pane visual icon browser, CodeMirror 6 editor with inline color pickers, SVGO optimizer, prettifier, Rotate/Flip/Crop/Stroke/Dimensions tools, React & React Native JSX export, PNG/JPEG/WebP/ICO + Favicon ZIP export, and Data URI generator.

---

## 1. Deploy Free Remote HTTPS MCP on Hugging Face Spaces (No Credit Card!)

Hugging Face Spaces provides **2 vCPU, 16 GB RAM, 50 GB disk** completely free for Docker Spaces:

1. Create a free account at [huggingface.co](https://huggingface.co) and click **New Space**.
2. Choose **Space name** (e.g., `svg-icon-library-mcp`), select **Docker -> Blank**, visibility **Public**, hardware **CPU basic (Free)**.
3. Push this GitHub repo to your new Hugging Face Space (or add `HF_TOKEN` secret + `HF_SPACE_REPO` variable in GitHub repo settings to auto-sync on every push):
   ```bash
   git push --force https://<HF_USERNAME>:<HF_TOKEN>@huggingface.co/spaces/<HF_USERNAME>/svg-icon-library-mcp main:main
   ```
4. Once built (~2 minutes), your live endpoints are:
   - **Streamable HTTP MCP URL (for Muse / Claude / Cursor / Antigravity):**
     `https://<HF_USERNAME>-svg-icon-library-mcp.hf.space/mcp`
   - **Legacy SSE MCP URL:**
     `https://<HF_USERNAME>-svg-icon-library-mcp.hf.space/sse`
   - **Live SVGViewer Studio Web App:**
     `https://<HF_USERNAME>-svg-icon-library-mcp.hf.space/`
   - **Health Check:**
     `https://<HF_USERNAME>-svg-icon-library-mcp.hf.space/health`

On boot, the container downloads `icons-library.db.gz` directly from GitHub Releases (`latest`), verifies SHA-256, and checks for new daily updates every 6 hours automatically.

---

## 2. Connect Local Stdio MCP (Windows / macOS / Linux)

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

---

## Available MCP Tools
| Tool | Description |
|---|---|
| `search_icons` | BM25 FTS5 full-text search across 532k+ icons (`query`, `style`, `license`, `collection`, `limit`) |
| `get_icon` | Returns raw SVG markup + metadata by `id`, with optional live `width`, `height`, `color`, or `current_color` overrides |
| `list_collections` | Search & browse 6,983+ curated icon collections |
| `get_collection_icons` | List icons from a single collection for consistent UI styling |
| `library_status` | Show total icons, build date, mode, and optionally sync newer daily releases (`sync_now: true`) |
