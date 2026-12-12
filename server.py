#!/usr/bin/env python3
"""
Local SVGViewer Studio Backend Server
Serves the 532,494-icon SQLite FTS5 library via fast REST APIs + the built React frontend.

Usage:
    python server.py --port 3456
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any

from aiohttp import web

from scraper.svg_analyzer import analyze_svg, build_keywords

ROOT_DIR = Path(__file__).resolve().parent
LIBRARY_DIR = ROOT_DIR / "library"
DB_PATH = LIBRARY_DIR / "catalog.db"
DIST_DIR = ROOT_DIR / "app" / "dist"


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only = OFF")
    conn.execute("PRAGMA cache_size = -64000")
    conn.execute("PRAGMA temp_store = MEMORY")
    return conn


def read_svg_file(file_path: str) -> str:
    full = LIBRARY_DIR / Path(file_path)
    if full.exists():
        return full.read_text(encoding="utf-8", errors="replace")
    return ""


def row_to_icon_dict(row: sqlite3.Row, include_svg: bool = False) -> dict[str, Any]:
    d = dict(row)
    for json_field in ("tags", "colors"):
        if json_field in d and isinstance(d[json_field], str):
            try:
                d[json_field] = json.loads(d[json_field])
            except Exception:
                d[json_field] = []
    if "is_multicolor" in d:
        d["is_multicolor"] = bool(d["is_multicolor"])
    if include_svg:
        d["svg"] = read_svg_file(d["file_path"])
    return d


def build_fts_expr(query: str) -> str:
    tokens = [t.strip() for t in query.strip().split() if t.strip()]
    if not tokens:
        return ""
    return " AND ".join('"' + t.replace('"', '""') + '"*' for t in tokens)


@web.middleware
async def cors_middleware(request: web.Request, handler: Any) -> web.StreamResponse:
    if request.method == "OPTIONS":
        resp = web.Response(status=204)
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


async def handle_stats(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    stats_file = LIBRARY_DIR / "stats.json"
    if stats_file.exists():
        data = json.loads(stats_file.read_text(encoding="utf-8"))
        return web.json_response(data)
    total_icons = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    total_collections = conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0]
    return web.json_response(
        {"total_icons": total_icons, "total_collections": total_collections}
    )


async def handle_licenses(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    rows = conn.execute(
        """
        SELECT license, COUNT(*) AS count
        FROM icons
        WHERE license IS NOT NULL AND license != ''
        GROUP BY license
        ORDER BY count DESC
        """
    ).fetchall()
    return web.json_response(
        {"licenses": [{"name": r["license"], "count": r["count"]} for r in rows]}
    )


async def handle_list_icons(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    q = (request.query.get("q") or "").strip()
    license_filter = (request.query.get("license") or "").strip()
    style_filter = (request.query.get("style") or "").strip()
    col_id_raw = (request.query.get("collection_id") or "").strip()
    include_svg = request.query.get("include_svg", "1") != "0"

    try:
        limit = min(max(int(request.query.get("limit", "48")), 1), 100)
    except ValueError:
        limit = 48
    try:
        offset = max(int(request.query.get("offset", "0")), 0)
    except ValueError:
        offset = 0

    where: list[str] = []
    params: list[Any] = []
    use_fts = bool(q)

    if use_fts:
        fts_expr = build_fts_expr(q)
        if fts_expr:
            where.append("icons_fts MATCH ?")
            params.append(fts_expr)
        else:
            use_fts = False

    if license_filter and license_filter.lower() != "any":
        where.append("i.license = ?")
        params.append(license_filter)

    if style_filter and style_filter.lower() != "any":
        where.append("i.style = ?")
        params.append(style_filter)

    if col_id_raw:
        try:
            where.append("i.collection_id = ?")
            params.append(int(col_id_raw))
        except ValueError:
            pass

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""

    if use_fts:
        sql = f"""
            SELECT
                i.id, i.title, i.slug, i.author, i.license,
                i.collection_id, i.collection_slug, i.collection_name,
                i.tags, i.view_box, i.width, i.height, i.element_count,
                i.colors, i.color_count, i.is_multicolor, i.style,
                i.byte_size, i.file_path, i.source_url
            FROM icons_fts
            JOIN icons i ON i.id = icons_fts.rowid
            {where_sql}
            ORDER BY bm25(icons_fts, 10.0, 8.0, 4.0, 6.0, 2.0, 3.0) ASC
            LIMIT ? OFFSET ?
        """
        count_sql = f"""
            SELECT COUNT(*)
            FROM icons_fts
            JOIN icons i ON i.id = icons_fts.rowid
            {where_sql}
        """
    else:
        sql = f"""
            SELECT
                i.id, i.title, i.slug, i.author, i.license,
                i.collection_id, i.collection_slug, i.collection_name,
                i.tags, i.view_box, i.width, i.height, i.element_count,
                i.colors, i.color_count, i.is_multicolor, i.style,
                i.byte_size, i.file_path, i.source_url
            FROM icons i
            {where_sql}
            ORDER BY i.id DESC
            LIMIT ? OFFSET ?
        """
        count_sql = f"SELECT COUNT(*) FROM icons i {where_sql}"

    try:
        rows = conn.execute(sql, [*params, limit, offset]).fetchall()
        # Only compute exact count when filtered or small; for unfiltered 532k use fast lookup
        if where:
            total = conn.execute(count_sql, params).fetchone()[0]
        else:
            total = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    except sqlite3.OperationalError as exc:
        return web.json_response({"error": str(exc), "icons": [], "total": 0}, status=400)

    icons = [row_to_icon_dict(r, include_svg=include_svg) for r in rows]
    return web.json_response(
        {
            "icons": icons,
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": (offset + len(icons)) < total,
        }
    )


async def handle_random_icon(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    row = conn.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, file_path, source_url, original_url, created_at
        FROM icons
        WHERE id >= (ABS(RANDOM()) % (SELECT MAX(id) FROM icons))
        LIMIT 1
        """
    ).fetchone()
    if not row:
        return web.json_response({"error": "No icons found"}, status=404)
    return web.json_response({"icon": row_to_icon_dict(row, include_svg=True)})


async def handle_get_icon(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    try:
        icon_id = int(request.match_info["id"])
    except ValueError:
        return web.json_response({"error": "Invalid icon ID"}, status=400)

    row = conn.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, sha256, file_path, source_url, original_url, created_at
        FROM icons
        WHERE id = ?
        """,
        (icon_id,),
    ).fetchone()
    if not row:
        return web.json_response({"error": "Icon not found"}, status=404)
    return web.json_response({"icon": row_to_icon_dict(row, include_svg=True)})


async def handle_get_icon_svg(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    try:
        icon_id = int(request.match_info["id"])
    except ValueError:
        return web.Response(status=400, text="Invalid icon ID")

    row = conn.execute("SELECT file_path FROM icons WHERE id = ?", (icon_id,)).fetchone()
    if not row:
        return web.Response(status=404, text="Icon not found")
    svg_text = read_svg_file(row["file_path"])
    return web.Response(
        text=svg_text,
        content_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


async def handle_update_icon(request: web.Request) -> web.Response:
    """Persist an edited SVG back to the local library file & update catalog metadata."""
    conn: sqlite3.Connection = request.app["db"]
    try:
        icon_id = int(request.match_info["id"])
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid request payload"}, status=400)

    svg_text = body.get("svg")
    if not isinstance(svg_text, str) or "<svg" not in svg_text.lower():
        return web.json_response({"error": "Invalid SVG markup"}, status=400)

    row = conn.execute(
        "SELECT id, title, slug, author, collection_name, tags, file_path FROM icons WHERE id = ?",
        (icon_id,),
    ).fetchone()
    if not row:
        return web.json_response({"error": "Icon not found"}, status=404)

    metrics = analyze_svg(svg_text)
    full_path = LIBRARY_DIR / Path(row["file_path"])
    full_path.parent.mkdir(parents=True, exist_ok=True)
    full_path.write_text(svg_text, encoding="utf-8", newline="\n")

    new_title = (body.get("title") or row["title"]).strip() or row["title"]
    try:
        tags = json.loads(row["tags"]) if row["tags"] else []
    except Exception:
        tags = []
    kw = build_keywords(new_title, row["slug"], row["collection_name"], tags, row["author"])

    with conn:
        conn.execute(
            """
            UPDATE icons
            SET title = ?, keywords = ?, view_box = ?, width = ?, height = ?,
                element_count = ?, colors = ?, color_count = ?, is_multicolor = ?,
                style = ?, byte_size = ?, sha256 = ?
            WHERE id = ?
            """,
            (
                new_title,
                kw,
                metrics.view_box,
                metrics.width,
                metrics.height,
                metrics.element_count,
                json.dumps(metrics.colors),
                metrics.color_count,
                1 if metrics.is_multicolor else 0,
                metrics.style,
                metrics.byte_size,
                metrics.sha256,
                icon_id,
            ),
        )
    return web.json_response({"ok": True, "id": icon_id, "byte_size": metrics.byte_size})


async def handle_list_collections(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    q = (request.query.get("q") or "").strip()
    try:
        limit = min(max(int(request.query.get("limit", "40")), 1), 100)
    except ValueError:
        limit = 40
    try:
        offset = max(int(request.query.get("offset", "0")), 0)
    except ValueError:
        offset = 0

    if q:
        like = f"%{q}%"
        rows = conn.execute(
            """
            SELECT collection_id, slug, name, icon_count, sample_icon_id
            FROM collections
            WHERE icon_count > 0 AND (name LIKE ? OR slug LIKE ?)
            ORDER BY icon_count DESC
            LIMIT ? OFFSET ?
            """,
            (like, like, limit, offset),
        ).fetchall()
        total = conn.execute(
            "SELECT COUNT(*) FROM collections WHERE icon_count > 0 AND (name LIKE ? OR slug LIKE ?)",
            (like, like),
        ).fetchone()[0]
    else:
        rows = conn.execute(
            """
            SELECT collection_id, slug, name, icon_count, sample_icon_id
            FROM collections
            WHERE icon_count > 0
            ORDER BY collection_id DESC
            LIMIT ? OFFSET ?
            """,
            (limit, offset),
        ).fetchall()
        total = conn.execute(
            "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
        ).fetchone()[0]

    collections = []
    for r in rows:
        d = dict(r)
        sample_id = d.get("sample_icon_id")
        if sample_id:
            srow = conn.execute("SELECT file_path FROM icons WHERE id = ?", (sample_id,)).fetchone()
            d["sample_svg"] = read_svg_file(srow["file_path"]) if srow else ""
        else:
            d["sample_svg"] = ""
        collections.append(d)

    return web.json_response(
        {
            "collections": collections,
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": (offset + len(collections)) < total,
        }
    )


async def handle_get_collection(request: web.Request) -> web.Response:
    conn: sqlite3.Connection = request.app["db"]
    try:
        cid = int(request.match_info["id"])
    except ValueError:
        return web.json_response({"error": "Invalid collection ID"}, status=400)

    col = conn.execute(
        "SELECT collection_id, slug, name, icon_count FROM collections WHERE collection_id = ?",
        (cid,),
    ).fetchone()
    if not col:
        return web.json_response({"error": "Collection not found"}, status=404)
    return web.json_response({"collection": dict(col)})


async def handle_spa_fallback(request: web.Request) -> web.StreamResponse:
    index_file = DIST_DIR / "index.html"
    if not index_file.exists():
        return web.Response(
            status=503,
            text="Frontend not built yet. Run 'npm run build' inside app/ or run Vite dev server.",
        )
    return web.FileResponse(index_file)


def create_app() -> web.Application:
    if not DB_PATH.exists():
        raise FileNotFoundError(f"Catalog database not found at {DB_PATH}")

    app = web.Application(middlewares=[cors_middleware], client_max_size=10 * 1024 * 1024)
    app["db"] = get_db()

    app.router.add_get("/api/stats", handle_stats)
    app.router.add_get("/api/licenses", handle_licenses)
    app.router.add_get("/api/icons", handle_list_icons)
    app.router.add_get("/api/icons/random", handle_random_icon)
    app.router.add_get("/api/icons/{id}", handle_get_icon)
    app.router.add_get("/api/icons/{id}/svg", handle_get_icon_svg)
    app.router.add_put("/api/icons/{id}", handle_update_icon)
    app.router.add_get("/api/collections", handle_list_collections)
    app.router.add_get("/api/collections/{id}", handle_get_collection)

    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.router.add_static("/assets", assets_dir)

    # SPA routes matching svgviewer.dev URL structure
    app.router.add_get("/", handle_spa_fallback)
    app.router.add_get("/s/{id}", handle_spa_fallback)
    app.router.add_get("/s/{id}/{slug}", handle_spa_fallback)
    app.router.add_get("/svg-to-react-jsx", handle_spa_fallback)
    app.router.add_get("/svg-to-react-native-jsx", handle_spa_fallback)
    app.router.add_get("/svg-to-png", handle_spa_fallback)
    app.router.add_get("/svg-to-data-uri", handle_spa_fallback)
    app.router.add_get("/collections", handle_spa_fallback)

    async def on_cleanup(a: web.Application) -> None:
        a["db"].close()

    app.on_cleanup.append(on_cleanup)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="SVGViewer Local Library Studio Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3456)
    args = parser.parse_args()

    app = create_app()
    print(f"SVGViewer Local Studio running at http://{args.host}:{args.port}")
    web.run_app(app, host=args.host, port=args.port, print=None)


if __name__ == "__main__":
    main()
