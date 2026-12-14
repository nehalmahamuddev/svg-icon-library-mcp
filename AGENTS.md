# Project Agent Rules — SVG Icon Library (`icons.arc.bd`)

## Architecture & Critical Safety Rules
- **Production Domain:** `https://icons.arc.bd` is attached as a Custom Domain directly to the Cloudflare Worker **`svg-icon-library-mcp`** ([cloudflare/worker.js](cloudflare/worker.js), [cloudflare/wrangler.jsonc](cloudflare/wrangler.jsonc)).
- **Single Worker Serves Both MCP & Frontend:**
  - `/mcp` serves the production MCP protocol.
  - `/` and `/assets/*` serve the Studio frontend UI.
- **NEVER break MCP:** Do **not** move `icons.arc.bd` to a separate Cloudflare Pages project, and do **not** delete, replace, or alter the `svg-icon-library-mcp` Worker deployment without explicit user approval.

## How Frontend Deployment Works (GitHub Release `latest`)
- `cloudflare/worker.js` loads the frontend (`studio-index.html` and `/assets/*`) directly from the **`latest` GitHub Release** of `nehalmahamuddev/svg-icon-library-mcp` (with Cloudflare edge caching).
- **Pushing to `main` alone does NOT update `https://icons.arc.bd`.**

## Required Steps After Any Frontend (`app/`) Change
1. **Favicon & Header Icon Sync:**
   - The header icon imports `app/Public/icon.svg?inline` in `app/src/components/SiteChrome.tsx`.
   - The browser tab favicon in `app/index.html` uses a hardcoded `data:image/svg+xml;base64,...` `<link rel="icon">`. If `app/Public/icon.svg` is updated, update the base64 favicon in `app/index.html` to match.
2. **Build the Frontend:**
   ```bash
   cd app
   npm run build
   ```
3. **Upload Built Assets to GitHub Release `latest`:**
   - Upload `app/dist/index.html` renamed as `studio-index.html` and all files in `app/dist/assets/*` (flat filenames, without changing `worker.js`):
   ```powershell
   $dist = "app\dist"
   $studioHtml = Join-Path $dist "studio-index.html"
   Copy-Item (Join-Path $dist "index.html") $studioHtml -Force
   $files = @($studioHtml) + (Get-ChildItem (Join-Path $dist "assets") -File | ForEach-Object { $_.FullName })
   gh release upload latest @files --repo nehalmahamuddev/svg-icon-library-mcp --clobber
   Remove-Item $studioHtml -Force
   ```
4. **Verify Live:**
   - Confirm `https://icons.arc.bd/` (HTTP 200), the updated `/assets/*.js` (HTTP 200), and `https://icons.arc.bd/mcp` (`initialize` -> HTTP 200) all work after deployment.
