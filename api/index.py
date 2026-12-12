"""
Vercel Serverless Function: Remote Streamable HTTP MCP (/mcp) + Studio REST API (/api/*)

Zero third-party Python dependencies (100% Python stdlib).
Architecture:
  - Downloads compact `search-index.db.gz` (~30 MB -> ~163 MB in /tmp) from GitHub Releases
    on cold start and keeps SQLite FTS5 warm in memory across invocations.
  - Fetches raw SVGs on demand via HTTP 206 Partial Content Range requests against `svgs.bin`
    on GitHub Releases CDN (only ~700 bytes per icon, with range coalescing + LRU cache).
"""

from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import gzip
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse
import urllib.request
import uuid
import zlib

REPO = os.environ.get("ICON_LIBRARY_REPO", "nehalmahamuddev/svg-icon-library-mcp")
TAG = os.environ.get("ICON_LIBRARY_TAG", "latest")
BASE_RELEASE_URL = f"https://github.com/{REPO}/releases/download/{TAG}"
INDEX_GZ_URL = os.environ.get("SEARCH_INDEX_URL", f"{BASE_RELEASE_URL}/search-index.db.gz")
SVGS_BIN_URL = os.environ.get("SVGS_BIN_URL", f"{BASE_RELEASE_URL}/svgs.bin")
MANIFEST_URL = os.environ.get("MANIFEST_URL", f"{BASE_RELEASE_URL}/release-manifest.json")

TMP_DIR = Path(os.environ.get("VERCEL_TMP_DIR", "/tmp/svg-icon-edge"))
INDEX_DB_PATH = TMP_DIR / "search-index.db"
MANIFEST_CACHE_PATH = TMP_DIR / "release-manifest.json"
MANIFEST_TTL_SECONDS = 6 * 3600

SERVER_INFO = {"name": "svg-icon-library-mcp", "version": "1.1.0"}
PROTOCOL_VERSION = "2025-03-26"

TOOLS_SPEC = [
    {
        "name": "search_icons",
        "description": (
            "Search 532,000+ SVG icons using instant BM25 full-text search. "
            "Returns ranked matches with id, title, collection, style, license, viewBox, and colors. "
            "Use get_icon with an icon's id to retrieve its full SVG markup."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search keywords (e.g. 'shopping cart', 'analytics dashboard', 'rocket')",
                },
                "style": {
                    "type": "string",
                    "enum": ["filled", "outline", "duotone", "multicolor"],
                    "description": "Optional visual style filter",
                },
                "license": {
                    "type": "string",
                    "description": "Optional license filter (e.g. 'CC0', 'MIT', 'CC Attribution')",
                },
                "collection": {
                    "type": "string",
                    "description": "Optional collection slug or name substring filter",
                },
                "limit": {
                    "type": "integer",
                    "default": 15,
                    "minimum": 1,
                    "maximum": 50,
                    "description": "Max results to return (default 15, max 50)",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "get_icon",
        "description": (
            "Retrieve the complete raw SVG markup and metadata for an icon by its numeric ID. "
            "Optionally override width, height, or recolor fills/strokes on the fly."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "integer",
                    "description": "Numeric icon ID returned by search_icons or get_collection_icons",
                },
                "width": {
                    "type": "string",
                    "description": "Optional SVG width attribute override (e.g. '24', '32px', '1em')",
                },
                "height": {
                    "type": "string",
                    "description": "Optional SVG height attribute override (e.g. '24', '32px', '1em')",
                },
                "current_color": {
                    "type": "boolean",
                    "default": False,
                    "description": "If true, convert all explicit hex fill/stroke colors to currentColor",
                },
                "color": {
                    "type": "string",
                    "description": "Optional hex color (e.g. '#f97316') to replace all hex fills/strokes",
                },
            },
            "required": ["id"],
        },
    },
    {
        "name": "list_collections",
        "description": (
            "Browse or search the 6,980+ curated icon collections/packs so you can pick "
            "visually consistent icons from a single design set."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Optional keyword to filter collection names (e.g. 'finance', 'line', 'food')",
                },
                "limit": {"type": "integer", "default": 25, "minimum": 1, "maximum": 100},
                "offset": {"type": "integer", "default": 0, "minimum": 0},
            },
        },
    },
    {
        "name": "get_collection_icons",
        "description": "List icons belonging to a specific collection_id for visual consistency across a UI.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "collection_id": {"type": "integer", "description": "Collection ID"},
                "limit": {"type": "integer", "default": 40, "minimum": 1, "maximum": 100},
                "offset": {"type": "integer", "default": 0, "minimum": 0},
            },
            "required": ["collection_id"],
        },
    },
    {
        "name": "library_status",
        "description": "Return icon library statistics (total icons, collections, release version).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "sync_now": {
                    "type": "boolean",
                    "default": False,
                    "description": "If true, check GitHub Releases for a newer daily index",
                },
            },
        },
    },
]

_INIT_LOCK = threading.Lock()
_CONN: sqlite3.Connection | None = None
_LAST_CHECK_AT: float = 0.0
_RESOLVED_SVGS_URL: str = SVGS_BIN_URL
_RESOLVED_SVGS_EXPIRES: float = 0.0
_SVG_CACHE: OrderedDict[int, str] = OrderedDict()
_SVG_CACHE_LOCK = threading.Lock()
_SVG_CACHE_MAX = 2000


def _cache_get(icon_id: int) -> str | None:
    with _SVG_CACHE_LOCK:
        val = _SVG_CACHE.get(icon_id)
        if val is not None:
            _SVG_CACHE.move_to_end(icon_id)
        return val


def _cache_put(icon_id: int, svg_text: str) -> None:
    with _SVG_CACHE_LOCK:
        _SVG_CACHE[icon_id] = svg_text
        _SVG_CACHE.move_to_end(icon_id)
        while len(_SVG_CACHE) > _SVG_CACHE_MAX:
            _SVG_CACHE.popitem(last=False)


def _fetch_json(url: str, timeout: float = 20.0) -> dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": "svg-icon-library-vercel/1.1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _download_index(force: bool = False) -> bool:
    global _CONN, _LAST_CHECK_AT
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    _LAST_CHECK_AT = time.time()

    remote_sha = ""
    dl_url = INDEX_GZ_URL
    try:
        remote = _fetch_json(MANIFEST_URL, timeout=15.0)
        remote_sha = remote.get("search_index_sha256", "")
        dl_url = remote.get("search_index_url") or INDEX_GZ_URL
    except Exception:
        remote = None

    local_sha = ""
    if MANIFEST_CACHE_PATH.exists():
        try:
            local_sha = json.loads(MANIFEST_CACHE_PATH.read_text(encoding="utf-8")).get(
                "search_index_sha256", ""
            )
        except Exception:
            local_sha = ""

    if not force and INDEX_DB_PATH.exists() and (not remote_sha or remote_sha == local_sha):
        return False

    gz_tmp = TMP_DIR / "search-index.db.gz.tmp"
    db_tmp = TMP_DIR / "search-index.db.tmp"
    req = urllib.request.Request(dl_url, headers={"User-Agent": "svg-icon-library-vercel/1.1"})
    with urllib.request.urlopen(req, timeout=50.0) as resp, gz_tmp.open("wb") as out:
        shutil.copyfileobj(resp, out, length=1024 * 1024)

    with gzip.open(gz_tmp, "rb") as src, db_tmp.open("wb") as dst:
        shutil.copyfileobj(src, dst, length=1024 * 1024)
    gz_tmp.unlink(missing_ok=True)

    if _CONN is not None:
        try:
            _CONN.close()
        except Exception:
            pass
        _CONN = None

    db_tmp.replace(INDEX_DB_PATH)
    if remote is not None:
        MANIFEST_CACHE_PATH.write_text(json.dumps(remote), encoding="utf-8")
    return True


def _get_conn(force_sync: bool = False) -> sqlite3.Connection:
    global _CONN
    now = time.time()
    need_init = _CONN is None or not INDEX_DB_PATH.exists()
    need_refresh = force_sync or (now - _LAST_CHECK_AT > MANIFEST_TTL_SECONDS)

    if need_init or need_refresh:
        with _INIT_LOCK:
            if _CONN is None or not INDEX_DB_PATH.exists() or force_sync or (
                time.time() - _LAST_CHECK_AT > MANIFEST_TTL_SECONDS
            ):
                _download_index(force=(not INDEX_DB_PATH.exists()))
            if _CONN is None:
                conn = sqlite3.connect(str(INDEX_DB_PATH), timeout=30.0, check_same_thread=False)
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA query_only = ON")
                conn.execute("PRAGMA cache_size = -32000")
                _CONN = conn
    assert _CONN is not None
    return _CONN


def _fetch_range_bytes(start: int, end_inclusive: int) -> bytes:
    """Fetch an exact byte slice from svgs.bin via HTTP 206 Partial Content."""
    global _RESOLVED_SVGS_URL, _RESOLVED_SVGS_EXPIRES
    url = _RESOLVED_SVGS_URL if time.time() < _RESOLVED_SVGS_EXPIRES else SVGS_BIN_URL
    req = urllib.request.Request(
        url,
        headers={
            "Range": f"bytes={start}-{end_inclusive}",
            "User-Agent": "svg-icon-library-vercel/1.1",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20.0) as resp:
            # Cache resolved signed CDN URL briefly (~2 min) to avoid redirect round-trip on batch fetches
            final_url = resp.geturl()
            if final_url and final_url != SVGS_BIN_URL:
                _RESOLVED_SVGS_URL = final_url
                _RESOLVED_SVGS_EXPIRES = time.time() + 120.0
            return resp.read()
    except Exception:
        # Retry once against canonical GitHub Release URL in case signed redirect expired
        if url != SVGS_BIN_URL:
            _RESOLVED_SVGS_URL = SVGS_BIN_URL
            _RESOLVED_SVGS_EXPIRES = 0.0
            req2 = urllib.request.Request(
                SVGS_BIN_URL,
                headers={
                    "Range": f"bytes={start}-{end_inclusive}",
                    "User-Agent": "svg-icon-library-vercel/1.1",
                },
            )
            with urllib.request.urlopen(req2, timeout=20.0) as resp2:
                return resp2.read()
        raise


def fetch_svgs_for_items(items: list[tuple[int, int, int]]) -> dict[int, str]:
    """Fetch & decompress SVGs for [(icon_id, svg_offset, svg_len), ...] using range coalescing."""
    result: dict[int, str] = {}
    missing: list[tuple[int, int, int]] = []

    for icon_id, off, length in items:
        cached = _cache_get(icon_id)
        if cached is not None:
            result[icon_id] = cached
        elif length > 0:
            missing.append((icon_id, off, length))

    if not missing:
        return result

    # Sort by offset and coalesce ranges within 16 KB gap (up to 512 KB per range)
    missing.sort(key=lambda x: x[1])
    groups: list[list[tuple[int, int, int]]] = []
    cur_group: list[tuple[int, int, int]] = [missing[0]]
    group_start = missing[0][1]
    group_end = missing[0][1] + missing[0][2]

    for item in missing[1:]:
        _, off, length = item
        if (off - group_end) <= 16384 and (off + length - group_start) <= 524288:
            cur_group.append(item)
            group_end = max(group_end, off + length)
        else:
            groups.append(cur_group)
            cur_group = [item]
            group_start = off
            group_end = off + length
    groups.append(cur_group)

    def _fetch_group(grp: list[tuple[int, int, int]]) -> list[tuple[int, str]]:
        start = grp[0][1]
        end = max(x[1] + x[2] for x in grp) - 1
        buf = _fetch_range_bytes(start, end)
        out: list[tuple[int, str]] = []
        for icon_id, off, length in grp:
            rel = off - start
            chunk = buf[rel : rel + length]
            svg_text = zlib.decompress(chunk).decode("utf-8", errors="replace")
            _cache_put(icon_id, svg_text)
            out.append((icon_id, svg_text))
        return out

    if len(groups) == 1:
        for icon_id, svg_text in _fetch_group(groups[0]):
            result[icon_id] = svg_text
    else:
        with ThreadPoolExecutor(max_workers=min(10, len(groups))) as pool:
            for grp_res in pool.map(_fetch_group, groups):
                for icon_id, svg_text in grp_res:
                    result[icon_id] = svg_text

    return result


# ── Query Helpers ─────────────────────────────────────────────────────────────


def _build_fts_expr(q: str) -> str:
    tokens = [t.strip() for t in q.strip().split() if t.strip()]
    return " AND ".join('"' + t.replace('"', '""') + '"*' for t in tokens) if tokens else ""


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = {k: row[k] for k in row.keys() if k not in ("svg_offset", "svg_len")}
    for jf in ("tags", "colors"):
        if jf in d and isinstance(d[jf], str):
            try:
                d[jf] = json.loads(d[jf])
            except Exception:
                d[jf] = []
    if "is_multicolor" in d:
        d["is_multicolor"] = bool(d["is_multicolor"])
    return d


def query_stats(sync_now: bool = False) -> dict[str, Any]:
    conn = _get_conn(force_sync=sync_now)
    total_icons = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    total_collections = conn.execute(
        "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
    ).fetchone()[0]
    max_id = conn.execute("SELECT COALESCE(MAX(id), 0) FROM icons").fetchone()[0]
    styles = {
        r[0]: r[1]
        for r in conn.execute("SELECT style, COUNT(*) FROM icons GROUP BY style").fetchall()
    }
    meta = {r[0]: r[1] for r in conn.execute("SELECT key, value FROM meta").fetchall()}
    return {
        "mode": "edge-range",
        "repo": REPO,
        "release_tag": TAG,
        "total_icons": total_icons,
        "total_collections": total_collections,
        "max_icon_id": max_id,
        "styles": styles,
        "built_at": meta.get("built_at"),
    }


def query_icons(
    q: str = "",
    license_filter: str = "",
    style_filter: str = "",
    collection: str = "",
    collection_id: int | None = None,
    limit: int = 48,
    offset: int = 0,
    include_svg: bool = True,
) -> dict[str, Any]:
    conn = _get_conn()
    where: list[str] = []
    params: list[Any] = []
    use_fts = bool(q.strip())

    if use_fts:
        fts_expr = _build_fts_expr(q)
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
    if collection_id is not None:
        where.append("i.collection_id = ?")
        params.append(collection_id)
    elif collection:
        where.append("(i.collection_slug = ? OR i.collection_name LIKE ?)")
        params.extend([collection, f"%{collection}%"])

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""
    cols = """
        i.id, i.title, i.slug, i.author, i.license,
        i.collection_id, i.collection_slug, i.collection_name,
        i.tags, i.view_box, i.width, i.height, i.element_count,
        i.colors, i.color_count, i.is_multicolor, i.style,
        i.byte_size, i.source_url, i.svg_offset, i.svg_len
    """
    if use_fts:
        sql = f"""
            SELECT {cols}
            FROM icons_fts
            JOIN icons i ON i.id = icons_fts.rowid
            {where_sql}
            ORDER BY bm25(icons_fts) ASC
            LIMIT ? OFFSET ?
        """
        count_sql = f"SELECT COUNT(*) FROM icons_fts JOIN icons i ON i.id = icons_fts.rowid {where_sql}"
    else:
        sql = f"SELECT {cols} FROM icons i {where_sql} ORDER BY i.id DESC LIMIT ? OFFSET ?"
        count_sql = f"SELECT COUNT(*) FROM icons i {where_sql}"

    rows = conn.execute(sql, [*params, limit, offset]).fetchall()
    total = (
        conn.execute(count_sql, params).fetchone()[0]
        if where
        else conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    )

    svg_map: dict[int, str] = {}
    if include_svg and rows:
        svg_map = fetch_svgs_for_items([(r["id"], r["svg_offset"], r["svg_len"]) for r in rows])

    icons = []
    for r in rows:
        d = _row_to_dict(r)
        if include_svg:
            d["svg"] = svg_map.get(r["id"], "")
        icons.append(d)

    return {
        "icons": icons,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(icons)) < total,
    }


def query_icon_by_id(
    icon_id: int,
    width: str | None = None,
    height: str | None = None,
    current_color: bool = False,
    color: str | None = None,
) -> dict[str, Any] | None:
    conn = _get_conn()
    row = conn.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, source_url, svg_offset, svg_len
        FROM icons WHERE id = ?
        """,
        (int(icon_id),),
    ).fetchone()
    if not row:
        return None

    svg_map = fetch_svgs_for_items([(row["id"], row["svg_offset"], row["svg_len"])])
    svg_text = svg_map.get(row["id"], "")

    if current_color:
        svg_text = re.sub(
            r'((?:fill|stroke|stop-color)\s*(?:=\s*["\']|:\s*))(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\b',
            r"\1currentColor",
            svg_text,
            flags=re.IGNORECASE,
        )
    elif color:
        svg_text = re.sub(
            r'((?:fill|stroke|stop-color)\s*(?:=\s*["\']|:\s*))(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\b',
            rf"\1{color}",
            svg_text,
            flags=re.IGNORECASE,
        )

    if width or height:
        def _inject_dims(m: re.Match[str]) -> str:
            attrs = m.group(1)
            if width:
                if re.search(r'\bwidth\s*=', attrs, re.I):
                    attrs = re.sub(r'\bwidth\s*=\s*["\'][^"\']*["\']', f'width="{width}"', attrs, flags=re.I)
                else:
                    attrs += f' width="{width}"'
            if height:
                if re.search(r'\bheight\s*=', attrs, re.I):
                    attrs = re.sub(r'\bheight\s*=\s*["\'][^"\']*["\']', f'height="{height}"', attrs, flags=re.I)
                else:
                    attrs += f' height="{height}"'
            return f"<svg{attrs}>"

        svg_text = re.sub(r"<svg\b([^>]*)>", _inject_dims, svg_text, count=1, flags=re.I | re.S)

    data = _row_to_dict(row)
    data["svg"] = svg_text
    return data


def query_collections(
    q: str = "", limit: int = 40, offset: int = 0, include_sample_svg: bool = False
) -> dict[str, Any]:
    conn = _get_conn()
    q = q.strip()
    if q:
        like = f"%{q}%"
        rows = conn.execute(
            """
            SELECT collection_id, slug, name, icon_count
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
            SELECT collection_id, slug, name, icon_count
            FROM collections
            WHERE icon_count > 0
            ORDER BY icon_count DESC
            LIMIT ? OFFSET ?
            """,
            (limit, offset),
        ).fetchall()
        total = conn.execute("SELECT COUNT(*) FROM collections WHERE icon_count > 0").fetchone()[0]

    collections = [dict(r) for r in rows]
    if include_sample_svg and collections:
        sample_refs: list[tuple[int, int, int]] = []
        col_to_icon: dict[int, int] = {}
        for col in collections:
            srow = conn.execute(
                "SELECT id, svg_offset, svg_len FROM icons WHERE collection_id = ? LIMIT 1",
                (col["collection_id"],),
            ).fetchone()
            if srow:
                col_to_icon[col["collection_id"]] = srow["id"]
                sample_refs.append((srow["id"], srow["svg_offset"], srow["svg_len"]))
        svg_map = fetch_svgs_for_items(sample_refs)
        for col in collections:
            iid = col_to_icon.get(col["collection_id"])
            col["sample_svg"] = svg_map.get(iid, "") if iid else ""

    return {
        "collections": collections,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(collections)) < total,
    }


# ── MCP JSON-RPC 2.0 Dispatcher ───────────────────────────────────────────────


def dispatch_mcp(msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}
    if req_id is None:
        return None

    try:
        if method == "initialize":
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": params.get("protocolVersion") or PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                },
            }
        if method == "ping":
            return {"jsonrpc": "2.0", "id": req_id, "result": {}}
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SPEC}}

        if method == "tools/call":
            name = params.get("name")
            args = params.get("arguments") or {}

            if name == "search_icons":
                res = query_icons(
                    q=str(args.get("query", "")),
                    style_filter=str(args.get("style") or ""),
                    license_filter=str(args.get("license") or ""),
                    collection=str(args.get("collection") or ""),
                    limit=max(1, min(50, int(args.get("limit", 15)))),
                    offset=0,
                    include_svg=False,
                )
                out: dict[str, Any] = {
                    "query": str(args.get("query", "")),
                    "count": len(res["icons"]),
                    "total_matches": res["total"],
                    "icons": res["icons"],
                }
            elif name == "get_icon":
                icon = query_icon_by_id(
                    icon_id=int(args["id"]),
                    width=args.get("width"),
                    height=args.get("height"),
                    current_color=bool(args.get("current_color", False)),
                    color=args.get("color"),
                )
                out = icon if icon is not None else {"error": f"Icon #{args['id']} not found"}
            elif name == "list_collections":
                out = query_collections(
                    q=str(args.get("query", "")),
                    limit=max(1, min(100, int(args.get("limit", 25)))),
                    offset=max(0, int(args.get("offset", 0))),
                    include_sample_svg=False,
                )
            elif name == "get_collection_icons":
                cid = int(args["collection_id"])
                conn = _get_conn()
                col = conn.execute(
                    "SELECT collection_id, slug, name, icon_count FROM collections WHERE collection_id = ?",
                    (cid,),
                ).fetchone()
                if not col:
                    out = {"error": f"Collection #{cid} not found"}
                else:
                    res = query_icons(
                        collection_id=cid,
                        limit=max(1, min(100, int(args.get("limit", 40)))),
                        offset=max(0, int(args.get("offset", 0))),
                        include_svg=False,
                    )
                    out = {"collection": dict(col), "offset": res["offset"], "icons": res["icons"]}
            elif name == "library_status":
                out = query_stats(sync_now=bool(args.get("sync_now", False)))
            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {name}"},
                }

            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False, indent=2)}],
                    "isError": "error" in out and len(out) == 1,
                },
            }

        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    except Exception as exc:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "content": [{"type": "text", "text": json.dumps({"error": str(exc)})}],
                "isError": True,
            },
        }


# ── Vercel Python BaseHTTPRequestHandler Entrypoint ───────────────────────────


class handler(BaseHTTPRequestHandler):
    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-ID",
        )
        self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")

    def _send_json(
        self,
        data: Any,
        status: int = 200,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_text(
        self,
        text: str,
        status: int = 200,
        content_type: str = "text/plain; charset=utf-8",
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_DELETE(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        if path in ("/mcp", "/api/mcp", "/api/index"):
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b""
                payload = json.loads(raw.decode("utf-8"))
            except Exception:
                self._send_json(
                    {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}},
                    status=400,
                )
                return

            sid = self.headers.get("Mcp-Session-Id") or str(uuid.uuid4())
            hdrs = {"Mcp-Session-Id": sid}

            if isinstance(payload, list):
                responses = [r for item in payload if (r := dispatch_mcp(item)) is not None]
                if not responses:
                    self.send_response(202)
                    self._send_cors_headers()
                    self.send_header("Mcp-Session-Id", sid)
                    self.end_headers()
                    return
                self._send_json(responses, status=200, extra_headers=hdrs)
                return

            resp = dispatch_mcp(payload)
            if resp is None:
                self.send_response(202)
                self._send_cors_headers()
                self.send_header("Mcp-Session-Id", sid)
                self.end_headers()
                return
            self._send_json(resp, status=200, extra_headers=hdrs)
            return

        self._send_json({"error": "Not found"}, status=404)

    def do_PUT(self) -> None:
        self._send_json(
            {"error": "Hosted Vercel studio is read-only; download edited SVG locally."},
            status=403,
        )

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = parse_qs(parsed.query)

        def qstr(k: str, default: str = "") -> str:
            vals = qs.get(k)
            return vals[0] if vals else default

        try:
            if path in ("/health", "/api/health"):
                stats = query_stats()
                self._send_json({"status": "ready", **stats})
                return

            if path in ("/mcp", "/api/mcp"):
                self._send_json(
                    {
                        "name": SERVER_INFO["name"],
                        "version": SERVER_INFO["version"],
                        "transport": "streamable-http",
                        "endpoint": "/mcp",
                        "tools": [t["name"] for t in TOOLS_SPEC],
                    }
                )
                return

            if path == "/api/stats":
                self._send_json(
                    query_stats(),
                    extra_headers={"Cache-Control": "s-maxage=300, stale-while-revalidate=600"},
                )
                return

            if path == "/api/licenses":
                conn = _get_conn()
                rows = conn.execute(
                    """
                    SELECT license, COUNT(*) AS count
                    FROM icons
                    WHERE license IS NOT NULL AND license != ''
                    GROUP BY license
                    ORDER BY count DESC
                    """
                ).fetchall()
                self._send_json(
                    {"licenses": [{"name": r["license"], "count": r["count"]} for r in rows]},
                    extra_headers={"Cache-Control": "s-maxage=3600"},
                )
                return

            if path == "/api/icons":
                q = qstr("q")
                lic = qstr("license")
                style = qstr("style")
                col_raw = qstr("collection_id")
                include_svg = qstr("include_svg", "1") != "0"
                limit = min(max(int(qstr("limit", "48")), 1), 100)
                offset = max(int(qstr("offset", "0")), 0)
                cid = int(col_raw) if col_raw.isdigit() else None
                res = query_icons(
                    q=q,
                    license_filter=lic,
                    style_filter=style,
                    collection_id=cid,
                    limit=limit,
                    offset=offset,
                    include_svg=include_svg,
                )
                self._send_json(
                    res,
                    extra_headers={"Cache-Control": "s-maxage=120, stale-while-revalidate=600"},
                )
                return

            if path == "/api/icons/random":
                conn = _get_conn()
                row = conn.execute(
                    "SELECT id FROM icons WHERE id >= (ABS(RANDOM()) % (SELECT MAX(id) FROM icons)) LIMIT 1"
                ).fetchone()
                if not row:
                    self._send_json({"error": "No icons"}, status=404)
                    return
                icon = query_icon_by_id(row["id"])
                self._send_json({"icon": icon})
                return

            m_svg = re.match(r"^/api/icons/(\d+)/svg$", path)
            if m_svg:
                icon = query_icon_by_id(int(m_svg.group(1)))
                if not icon:
                    self._send_text("Icon not found", status=404)
                    return
                self._send_text(
                    icon.get("svg", ""),
                    content_type="image/svg+xml; charset=utf-8",
                    extra_headers={"Cache-Control": "public, max-age=86400, s-maxage=86400"},
                )
                return

            m_icon = re.match(r"^/api/icons/(\d+)$", path)
            if m_icon:
                icon = query_icon_by_id(int(m_icon.group(1)))
                if not icon:
                    self._send_json({"error": "Icon not found"}, status=404)
                    return
                self._send_json(
                    {"icon": icon},
                    extra_headers={"Cache-Control": "s-maxage=3600, stale-while-revalidate=86400"},
                )
                return

            if path == "/api/collections":
                q = qstr("q")
                limit = min(max(int(qstr("limit", "40")), 1), 100)
                offset = max(int(qstr("offset", "0")), 0)
                self._send_json(
                    query_collections(q=q, limit=limit, offset=offset, include_sample_svg=True),
                    extra_headers={"Cache-Control": "s-maxage=300"},
                )
                return

            m_col = re.match(r"^/api/collections/(\d+)$", path)
            if m_col:
                conn = _get_conn()
                col = conn.execute(
                    "SELECT collection_id, slug, name, icon_count FROM collections WHERE collection_id = ?",
                    (int(m_col.group(1)),),
                ).fetchone()
                if not col:
                    self._send_json({"error": "Collection not found"}, status=404)
                    return
                self._send_json({"collection": dict(col)})
                return

            self._send_json({"error": f"Unknown route: {path}"}, status=404)
        except Exception as exc:
            self._send_json({"error": str(exc)}, status=500)
