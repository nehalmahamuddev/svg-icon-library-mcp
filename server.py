#!/usr/bin/env python3
"""
SVGViewer Studio + Remote HTTP/SSE MCP Server (Cloud & Local Ready)

Serves:
  1. Remote Streamable HTTP MCP endpoint : POST/GET/DELETE /mcp
  2. Legacy Remote SSE MCP endpoints     : GET /sse  +  POST /messages
  3. REST API for SVGViewer Studio UI    : /api/icons, /api/collections, /api/stats, ...
  4. Built React SVGViewer Studio UI     : / , /s/{id}/{slug}, ...
  5. Health endpoint                     : GET /health

Data source priority:
  - Local scraped workspace (`library/catalog.db` + `library/icons/`) if present
    (unless `USE_GITHUB_RELEASE=1` is set)
  - Otherwise automatically downloads, verifies (SHA-256), and caches
    `icons-library.db.gz` from GitHub Releases and checks for daily updates every 6 hours!

Usage:
    python server.py --host 0.0.0.0 --port 7860
"""

from __future__ import annotations

import argparse
import asyncio
import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import urllib.request
import uuid
import zlib
from pathlib import Path
from typing import Any

from aiohttp import web

from mcp_server import PROTOCOL_VERSION, SERVER_INFO, TOOLS_SPEC
from scraper.svg_analyzer import analyze_svg, build_keywords

ROOT_DIR = Path(__file__).resolve().parent
LIBRARY_DIR = ROOT_DIR / "library"
LOCAL_CATALOG_PATH = LIBRARY_DIR / "catalog.db"
DIST_DIR = ROOT_DIR / "app" / "dist"

DEFAULT_REPO = os.environ.get("ICON_LIBRARY_REPO", "nehalmahamuddev/svg-icon-library-mcp")
DEFAULT_TAG = os.environ.get("ICON_LIBRARY_TAG", "latest")
DATA_DIR = Path(os.environ.get("ICON_LIBRARY_CACHE_DIR", str(Path("/tmp/svg-icon-library-mcp") if os.name != "nt" else Path.home() / ".cache" / "svg-icon-library-mcp")))
SYNC_INTERVAL_SECONDS = int(os.environ.get("ICON_LIBRARY_SYNC_INTERVAL", str(6 * 3600)))


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


class UnifiedIconStore:
    """Thread-safe dual-mode store supporting both local workspace & GitHub Release DB."""

    def __init__(self) -> None:
        self.repo = DEFAULT_REPO
        self.tag = DEFAULT_TAG
        self.data_dir = DATA_DIR
        self.data_dir.mkdir(parents=True, exist_ok=True)

        self.mode: str = "uninitialized"  # 'local' | 'release'
        self.db_path: Path | None = None
        self.conn: sqlite3.Connection | None = None
        self.ready_event = asyncio.Event()
        self.sync_status: str = "initializing"
        self.last_error: str | None = None
        self._sync_lock = asyncio.Lock()

    def _connect(self, path: Path, read_only: bool) -> sqlite3.Connection:
        conn = sqlite3.connect(str(path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA query_only = {'ON' if read_only else 'OFF'}")
        conn.execute("PRAGMA cache_size = -64000")
        conn.execute("PRAGMA temp_store = MEMORY")
        return conn

    def _detect_mode(self, conn: sqlite3.Connection) -> str:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(icons)").fetchall()}
        return "release" if "svg_gz" in cols else "local"

    def _open_db(self, path: Path) -> None:
        # Check schema first
        tmp_conn = self._connect(path, read_only=True)
        detected = self._detect_mode(tmp_conn)
        tmp_conn.close()

        new_conn = self._connect(path, read_only=(detected == "release"))
        old_conn = self.conn
        self.conn = new_conn
        self.db_path = path
        self.mode = detected
        self.sync_status = "ready"
        self.last_error = None
        self.ready_event.set()
        if old_conn is not None:
            try:
                old_conn.close()
            except Exception:
                pass

    def _download_sync_blocking(self, force: bool = False) -> dict[str, Any]:
        cached_db = self.data_dir / "icons-library.db"
        manifest_file = self.data_dir / "release-manifest.json"
        manifest_url = f"https://github.com/{self.repo}/releases/download/{self.tag}/release-manifest.json"

        req = urllib.request.Request(manifest_url, headers={"User-Agent": "svg-icon-library-remote-mcp/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            remote = json.loads(resp.read().decode("utf-8"))

        remote_sha = remote.get("gz_sha256", "")
        local_sha = ""
        if manifest_file.exists():
            try:
                local_sha = json.loads(manifest_file.read_text(encoding="utf-8")).get("gz_sha256", "")
            except Exception:
                local_sha = ""

        if not force and cached_db.exists() and remote_sha and remote_sha == local_sha:
            if self.conn is None:
                self._open_db(cached_db)
            return {
                "updated": False,
                "message": "Already on latest GitHub Release",
                "total_icons": remote.get("total_icons"),
                "updated_at": remote.get("updated_at"),
            }

        dl_url = remote.get(
            "download_url",
            f"https://github.com/{self.repo}/releases/download/{self.tag}/icons-library.db.gz",
        )
        gz_tmp = self.data_dir / "icons-library.db.gz.tmp"
        db_tmp = self.data_dir / "icons-library.db.tmp"

        print(f"[SYNC] Downloading {dl_url} ...", flush=True)
        dl_req = urllib.request.Request(dl_url, headers={"User-Agent": "svg-icon-library-remote-mcp/1.0"})
        with urllib.request.urlopen(dl_req, timeout=300) as resp, gz_tmp.open("wb") as out:
            shutil.copyfileobj(resp, out, length=1024 * 1024)

        if remote_sha:
            actual_sha = _sha256_file(gz_tmp)
            if actual_sha != remote_sha:
                gz_tmp.unlink(missing_ok=True)
                raise RuntimeError(f"SHA-256 mismatch: expected {remote_sha}, got {actual_sha}")

        print("[SYNC] Decompressing icons-library.db.gz ...", flush=True)
        with gzip.open(gz_tmp, "rb") as src, db_tmp.open("wb") as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)
        gz_tmp.unlink(missing_ok=True)

        # Hot-swap connection cleanly (close old handle before replacing on Windows)
        if self.conn is not None and self.db_path == cached_db:
            try:
                self.conn.close()
            except Exception:
                pass
            self.conn = None

        db_tmp.replace(cached_db)
        manifest_file.write_text(json.dumps(remote, indent=2), encoding="utf-8")
        self._open_db(cached_db)
        print(f"[SYNC] Ready with {remote.get('total_icons', '?'):,} icons!", flush=True)
        return {
            "updated": True,
            "total_icons": remote.get("total_icons"),
            "total_collections": remote.get("total_collections"),
            "updated_at": remote.get("updated_at"),
        }

    async def initialize(self) -> None:
        """Initialize DB immediately from local disk if available, else sync from GitHub Releases."""
        use_release = os.environ.get("USE_GITHUB_RELEASE", "0") == "1"
        explicit_db = os.environ.get("ICON_LIBRARY_DB")

        if explicit_db and Path(explicit_db).expanduser().exists():
            self._open_db(Path(explicit_db).expanduser().resolve())
            print(f"[INIT] Using explicit DB: {self.db_path} ({self.mode} mode)", flush=True)
            return

        if not use_release and LOCAL_CATALOG_PATH.exists():
            self._open_db(LOCAL_CATALOG_PATH)
            print(f"[INIT] Using local workspace DB: {self.db_path} ({self.mode} mode)", flush=True)
            return

        cached_db = self.data_dir / "icons-library.db"
        if cached_db.exists():
            self._open_db(cached_db)
            print(f"[INIT] Using cached release DB: {self.db_path}", flush=True)
            return

        await self.sync_from_github(force=True)

    async def sync_from_github(self, force: bool = False) -> dict[str, Any]:
        async with self._sync_lock:
            self.sync_status = "syncing"
            try:
                res = await asyncio.to_thread(self._download_sync_blocking, force)
                self.sync_status = "ready"
                return res
            except Exception as exc:
                self.last_error = str(exc)
                self.sync_status = "error" if self.conn is None else "ready"
                print(f"[SYNC] Error: {exc}", flush=True)
                raise

    async def ensure_ready(self) -> sqlite3.Connection:
        if not self.ready_event.is_set():
            await asyncio.wait_for(self.ready_event.wait(), timeout=300.0)
        assert self.conn is not None
        return self.conn

    def close(self) -> None:
        if self.conn is not None:
            try:
                self.conn.close()
            except Exception:
                pass
            self.conn = None

    # ── Helpers for reading SVG across both 'local' and 'release' modes ───────

    def extract_svg(self, row: sqlite3.Row) -> str:
        if self.mode == "release":
            blob = row["svg_gz"]
            return zlib.decompress(blob).decode("utf-8", errors="replace") if blob else ""
        fp = LIBRARY_DIR / Path(row["file_path"])
        return fp.read_text(encoding="utf-8", errors="replace") if fp.exists() else ""

    def row_to_icon_dict(self, row: sqlite3.Row, include_svg: bool = False) -> dict[str, Any]:
        d = {k: row[k] for k in row.keys() if k != "svg_gz"}
        for jf in ("tags", "colors"):
            if jf in d and isinstance(d[jf], str):
                try:
                    d[jf] = json.loads(d[jf])
                except Exception:
                    d[jf] = []
        if "is_multicolor" in d:
            d["is_multicolor"] = bool(d["is_multicolor"])
        if include_svg:
            d["svg"] = self.extract_svg(row)
        return d

    def _svg_select_col(self) -> str:
        return "i.svg_gz" if self.mode == "release" else "i.file_path"

    # ── Shared Query Operations (used by BOTH REST API & Remote MCP!) ─────────

    @staticmethod
    def build_fts_expr(query: str) -> str:
        tokens = [t.strip() for t in query.strip().split() if t.strip()]
        if not tokens:
            return ""
        return " AND ".join('"' + t.replace('"', '""') + '"*' for t in tokens)

    def query_stats(self) -> dict[str, Any]:
        assert self.conn is not None
        total_icons = self.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
        total_collections = self.conn.execute(
            "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
        ).fetchone()[0]
        max_id = self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM icons").fetchone()[0]
        styles = {
            r[0]: r[1]
            for r in self.conn.execute("SELECT style, COUNT(*) FROM icons GROUP BY style").fetchall()
        }
        meta: dict[str, str] = {}
        try:
            tbl = "meta" if self.mode == "release" else "metadata"
            meta = {r[0]: r[1] for r in self.conn.execute(f"SELECT key, value FROM {tbl}").fetchall()}
        except Exception:
            pass
        return {
            "mode": self.mode,
            "repo": self.repo,
            "release_tag": self.tag,
            "total_icons": total_icons,
            "total_collections": total_collections,
            "max_icon_id": max_id,
            "styles": styles,
            "built_at": meta.get("built_at") or meta.get("fts_rebuilt_at"),
        }

    def query_icons(
        self,
        q: str = "",
        license_filter: str = "",
        style_filter: str = "",
        collection: str = "",
        collection_id: int | None = None,
        limit: int = 48,
        offset: int = 0,
        include_svg: bool = True,
    ) -> dict[str, Any]:
        assert self.conn is not None
        where: list[str] = []
        params: list[Any] = []
        use_fts = bool(q.strip())

        if use_fts:
            fts_expr = self.build_fts_expr(q)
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
        extra_col = f", {self._svg_select_col()}" if include_svg else ""

        base_cols = f"""
            i.id, i.title, i.slug, i.author, i.license,
            i.collection_id, i.collection_slug, i.collection_name,
            i.tags, i.view_box, i.width, i.height, i.element_count,
            i.colors, i.color_count, i.is_multicolor, i.style,
            i.byte_size, i.source_url{extra_col}
        """

        if use_fts:
            sql = f"""
                SELECT {base_cols}
                FROM icons_fts
                JOIN icons i ON i.id = icons_fts.rowid
                {where_sql}
                ORDER BY bm25(icons_fts) ASC
                LIMIT ? OFFSET ?
            """
            count_sql = f"SELECT COUNT(*) FROM icons_fts JOIN icons i ON i.id = icons_fts.rowid {where_sql}"
        else:
            sql = f"""
                SELECT {base_cols}
                FROM icons i
                {where_sql}
                ORDER BY i.id DESC
                LIMIT ? OFFSET ?
            """
            count_sql = f"SELECT COUNT(*) FROM icons i {where_sql}"

        rows = self.conn.execute(sql, [*params, limit, offset]).fetchall()
        total = (
            self.conn.execute(count_sql, params).fetchone()[0]
            if where
            else self.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
        )
        icons = [self.row_to_icon_dict(r, include_svg=include_svg) for r in rows]
        return {
            "icons": icons,
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": (offset + len(icons)) < total,
        }

    def query_icon_by_id(
        self,
        icon_id: int,
        width: str | None = None,
        height: str | None = None,
        current_color: bool = False,
        color: str | None = None,
    ) -> dict[str, Any] | None:
        assert self.conn is not None
        extra_col = "svg_gz" if self.mode == "release" else "file_path"
        row = self.conn.execute(
            f"""
            SELECT
                id, title, slug, author, license,
                collection_id, collection_slug, collection_name,
                tags, view_box, width, height, element_count,
                colors, color_count, is_multicolor, style,
                byte_size, source_url, {extra_col}
            FROM icons WHERE id = ?
            """,
            (int(icon_id),),
        ).fetchone()
        if not row:
            return None

        data = self.row_to_icon_dict(row, include_svg=True)
        svg_text = data.get("svg", "")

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

        data["svg"] = svg_text
        return data

    def query_collections(
        self, q: str = "", limit: int = 40, offset: int = 0, include_sample_svg: bool = False
    ) -> dict[str, Any]:
        assert self.conn is not None
        q = q.strip()
        if q:
            like = f"%{q}%"
            rows = self.conn.execute(
                """
                SELECT collection_id, slug, name, icon_count
                FROM collections
                WHERE icon_count > 0 AND (name LIKE ? OR slug LIKE ?)
                ORDER BY icon_count DESC
                LIMIT ? OFFSET ?
                """,
                (like, like, limit, offset),
            ).fetchall()
            total = self.conn.execute(
                "SELECT COUNT(*) FROM collections WHERE icon_count > 0 AND (name LIKE ? OR slug LIKE ?)",
                (like, like),
            ).fetchone()[0]
        else:
            rows = self.conn.execute(
                """
                SELECT collection_id, slug, name, icon_count
                FROM collections
                WHERE icon_count > 0
                ORDER BY icon_count DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            ).fetchall()
            total = self.conn.execute(
                "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
            ).fetchone()[0]

        collections: list[dict[str, Any]] = []
        sample_col = "svg_gz" if self.mode == "release" else "file_path"
        for r in rows:
            d = dict(r)
            if include_sample_svg:
                srow = self.conn.execute(
                    f"SELECT {sample_col} FROM icons WHERE collection_id = ? LIMIT 1",
                    (d["collection_id"],),
                ).fetchone()
                d["sample_svg"] = self.extract_svg(srow) if srow else ""
            collections.append(d)

        return {
            "collections": collections,
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": (offset + len(collections)) < total,
        }


# ── CORS Middleware ───────────────────────────────────────────────────────────


@web.middleware
async def cors_middleware(request: web.Request, handler: Any) -> web.StreamResponse:
    if request.method == "OPTIONS":
        resp: web.StreamResponse = web.Response(status=204)
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = (
        "Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-ID"
    )
    resp.headers["Access-Control-Expose-Headers"] = "Mcp-Session-Id"
    return resp


# ── MCP JSON-RPC Dispatcher (Shared by Streamable HTTP /mcp and SSE /sse) ────


async def dispatch_mcp_jsonrpc(store: UnifiedIconStore, msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    if req_id is None:
        return None  # notification

    try:
        if method == "initialize":
            client_ver = params.get("protocolVersion") or PROTOCOL_VERSION
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": client_ver,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                },
            }

        if method == "ping":
            return {"jsonrpc": "2.0", "id": req_id, "result": {}}

        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SPEC}}

        if method == "tools/call":
            await store.ensure_ready()
            name = params.get("name")
            args = params.get("arguments") or {}

            if name == "search_icons":
                res = store.query_icons(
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
                icon = store.query_icon_by_id(
                    icon_id=int(args["id"]),
                    width=args.get("width"),
                    height=args.get("height"),
                    current_color=bool(args.get("current_color", False)),
                    color=args.get("color"),
                )
                out = icon if icon is not None else {"error": f"Icon #{args['id']} not found"}
            elif name == "list_collections":
                out = store.query_collections(
                    q=str(args.get("query", "")),
                    limit=max(1, min(100, int(args.get("limit", 25)))),
                    offset=max(0, int(args.get("offset", 0))),
                    include_sample_svg=False,
                )
            elif name == "get_collection_icons":
                cid = int(args["collection_id"])
                assert store.conn is not None
                col = store.conn.execute(
                    "SELECT collection_id, slug, name, icon_count FROM collections WHERE collection_id = ?",
                    (cid,),
                ).fetchone()
                if not col:
                    out = {"error": f"Collection #{cid} not found"}
                else:
                    res = store.query_icons(
                        collection_id=cid,
                        limit=max(1, min(100, int(args.get("limit", 40)))),
                        offset=max(0, int(args.get("offset", 0))),
                        include_svg=False,
                    )
                    out = {"collection": dict(col), "offset": res["offset"], "icons": res["icons"]}
            elif name == "library_status":
                sync_res = None
                if bool(args.get("sync_now", False)) and store.mode == "release":
                    try:
                        sync_res = await store.sync_from_github(force=False)
                    except Exception as exc:
                        sync_res = {"updated": False, "error": str(exc)}
                out = {**store.query_stats(), "sync_result": sync_res}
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


# ── Streamable HTTP MCP Endpoint (/mcp) ───────────────────────────────────────


async def handle_mcp_post(request: web.Request) -> web.StreamResponse:
    store: UnifiedIconStore = request.app["store"]
    try:
        payload = await request.json()
    except Exception:
        return web.json_response(
            {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}},
            status=400,
        )

    session_id = request.headers.get("Mcp-Session-Id") or str(uuid.uuid4())
    headers = {"Mcp-Session-Id": session_id}

    if isinstance(payload, list):
        responses = []
        for item in payload:
            r = await dispatch_mcp_jsonrpc(store, item)
            if r is not None:
                responses.append(r)
        if not responses:
            return web.Response(status=202, headers=headers)
        return web.json_response(responses, headers=headers)

    resp = await dispatch_mcp_jsonrpc(store, payload)
    if resp is None:
        return web.Response(status=202, headers=headers)
    return web.json_response(resp, headers=headers)


async def handle_mcp_get(request: web.Request) -> web.StreamResponse:
    """Support Streamable HTTP GET /mcp (SSE notification stream or info response)."""
    accept = request.headers.get("Accept", "")
    if "text/event-stream" in accept:
        resp = web.StreamResponse(
            status=200,
            headers={
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )
        await resp.prepare(request)
        try:
            while True:
                await asyncio.sleep(20)
                await resp.write(b": keepalive\n\n")
        except (asyncio.CancelledError, ConnectionResetError):
            pass
        return resp

    store: UnifiedIconStore = request.app["store"]
    return web.json_response(
        {
            "name": SERVER_INFO["name"],
            "version": SERVER_INFO["version"],
            "transport": "streamable-http",
            "endpoints": {"mcp": "/mcp", "sse": "/sse", "health": "/health", "studio": "/"},
            "status": store.sync_status,
            "tools": [t["name"] for t in TOOLS_SPEC],
        }
    )


async def handle_mcp_delete(request: web.Request) -> web.Response:
    return web.Response(status=204)


# ── Legacy SSE MCP Endpoints (/sse + /messages) ───────────────────────────────


async def handle_sse_connect(request: web.Request) -> web.StreamResponse:
    sessions: dict[str, asyncio.Queue[str]] = request.app["sse_sessions"]
    session_id = str(uuid.uuid4())
    queue: asyncio.Queue[str] = asyncio.Queue()
    sessions[session_id] = queue

    resp = web.StreamResponse(
        status=200,
        headers={
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
    await resp.prepare(request)

    endpoint_url = f"/messages?sessionId={session_id}"
    await resp.write(f"event: endpoint\ndata: {endpoint_url}\n\n".encode("utf-8"))

    try:
        while True:
            try:
                data = await asyncio.wait_for(queue.get(), timeout=20.0)
                await resp.write(f"event: message\ndata: {data}\n\n".encode("utf-8"))
            except asyncio.TimeoutError:
                await resp.write(b": keepalive\n\n")
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        sessions.pop(session_id, None)
    return resp


async def handle_sse_messages(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    sessions: dict[str, asyncio.Queue[str]] = request.app["sse_sessions"]
    session_id = request.query.get("sessionId", "")
    queue = sessions.get(session_id)
    if queue is None:
        return web.json_response({"error": "Unknown or expired SSE sessionId"}, status=404)

    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON"}, status=400)

    resp = await dispatch_mcp_jsonrpc(store, payload)
    if resp is not None:
        await queue.put(json.dumps(resp, ensure_ascii=False))
    return web.Response(status=202, text="Accepted")


# ── Health & REST API Endpoints (for SVGViewer Studio UI) ─────────────────────


async def handle_health(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    payload: dict[str, Any] = {
        "status": store.sync_status,
        "mode": store.mode,
        "repo": store.repo,
        "last_error": store.last_error,
    }
    if store.ready_event.is_set() and store.conn is not None:
        payload["total_icons"] = store.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    return web.json_response(payload)


async def handle_stats(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    await store.ensure_ready()
    return web.json_response(store.query_stats())


async def handle_licenses(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    conn = await store.ensure_ready()
    rows = conn.execute(
        """
        SELECT license, COUNT(*) AS count
        FROM icons
        WHERE license IS NOT NULL AND license != ''
        GROUP BY license
        ORDER BY count DESC
        """
    ).fetchall()
    return web.json_response({"licenses": [{"name": r["license"], "count": r["count"]} for r in rows]})


async def handle_list_icons(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    await store.ensure_ready()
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
    col_id = int(col_id_raw) if col_id_raw.isdigit() else None

    try:
        res = store.query_icons(
            q=q,
            license_filter=license_filter,
            style_filter=style_filter,
            collection_id=col_id,
            limit=limit,
            offset=offset,
            include_svg=include_svg,
        )
        return web.json_response(res)
    except sqlite3.OperationalError as exc:
        return web.json_response({"error": str(exc), "icons": [], "total": 0}, status=400)


async def handle_random_icon(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    conn = await store.ensure_ready()
    extra_col = "svg_gz" if store.mode == "release" else "file_path"
    row = conn.execute(
        f"""
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, source_url, {extra_col}
        FROM icons
        WHERE id >= (ABS(RANDOM()) % (SELECT MAX(id) FROM icons))
        LIMIT 1
        """
    ).fetchone()
    if not row:
        return web.json_response({"error": "No icons found"}, status=404)
    return web.json_response({"icon": store.row_to_icon_dict(row, include_svg=True)})


async def handle_get_icon(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    await store.ensure_ready()
    try:
        icon_id = int(request.match_info["id"])
    except ValueError:
        return web.json_response({"error": "Invalid icon ID"}, status=400)
    icon = store.query_icon_by_id(icon_id)
    if not icon:
        return web.json_response({"error": "Icon not found"}, status=404)
    return web.json_response({"icon": icon})


async def handle_get_icon_svg(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    await store.ensure_ready()
    try:
        icon_id = int(request.match_info["id"])
    except ValueError:
        return web.Response(status=400, text="Invalid icon ID")
    icon = store.query_icon_by_id(icon_id)
    if not icon:
        return web.Response(status=404, text="Icon not found")
    return web.Response(
        text=icon.get("svg", ""),
        content_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


async def handle_update_icon(request: web.Request) -> web.Response:
    """Persist an edited SVG back to local library (only available in local writable mode)."""
    store: UnifiedIconStore = request.app["store"]
    conn = await store.ensure_ready()
    if store.mode != "local":
        return web.json_response(
            {"error": "Remote hosted instance is read-only; download SVG locally to save changes."},
            status=403,
        )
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
    store: UnifiedIconStore = request.app["store"]
    await store.ensure_ready()
    q = (request.query.get("q") or "").strip()
    try:
        limit = min(max(int(request.query.get("limit", "40")), 1), 100)
    except ValueError:
        limit = 40
    try:
        offset = max(int(request.query.get("offset", "0")), 0)
    except ValueError:
        offset = 0
    return web.json_response(
        store.query_collections(q=q, limit=limit, offset=offset, include_sample_svg=True)
    )


async def handle_get_collection(request: web.Request) -> web.Response:
    store: UnifiedIconStore = request.app["store"]
    conn = await store.ensure_ready()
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
            text="Frontend not built yet. Run 'npm run build' inside app/.",
        )
    return web.FileResponse(index_file)


# ── Background Lifecycle Tasks ────────────────────────────────────────────────


async def _background_boot_and_sync(app: web.Application) -> None:
    store: UnifiedIconStore = app["store"]
    try:
        await store.initialize()
    except Exception as exc:
        print(f"[BOOT] Initial sync failed: {exc}", flush=True)

    # Periodically check GitHub Releases for daily updates in release mode
    while True:
        await asyncio.sleep(SYNC_INTERVAL_SECONDS)
        if store.mode == "release":
            try:
                await store.sync_from_github(force=False)
            except Exception as exc:
                print(f"[BG-SYNC] Periodic sync error: {exc}", flush=True)


def create_app() -> web.Application:
    app = web.Application(middlewares=[cors_middleware], client_max_size=10 * 1024 * 1024)
    app["store"] = UnifiedIconStore()
    app["sse_sessions"] = {}

    # Health & Remote MCP endpoints
    app.router.add_get("/health", handle_health)
    app.router.add_post("/mcp", handle_mcp_post)
    app.router.add_get("/mcp", handle_mcp_get)
    app.router.add_delete("/mcp", handle_mcp_delete)
    app.router.add_get("/sse", handle_sse_connect)
    app.router.add_post("/messages", handle_sse_messages)

    # Studio REST API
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

    # SPA routes
    for spa_route in (
        "/",
        "/studio",
        "/studio/",
        "/search",
        "/search/",
        "/pack",
        "/pack/",
        "/pack/{slug}",
        "/pack/{slug}/",
        "/collections",
        "/collections/",
        "/collections/{slug}",
        "/collections/{slug}/",
        "/icons",
        "/icons/",
        "/icons/{keyword}",
        "/icons/{keyword}/",
        "/mcp-server",
        "/mcp-server/",
        "/tools",
        "/tools/",
        "/s/{id}",
        "/s/{id}/{slug}",
        "/svg-viewer",
        "/svg-viewer/",
        "/svg-optimizer",
        "/svg-optimizer/",
        "/svg-to-component",
        "/svg-to-component/",
        "/svg-to-base64",
        "/svg-to-base64/",
        "/svg-to-react-jsx",
        "/svg-to-react-native-jsx",
        "/svg-to-png",
        "/svg-to-data-uri",
    ):
        app.router.add_get(spa_route, handle_spa_fallback)

    async def on_startup(a: web.Application) -> None:
        a["bg_task"] = asyncio.create_task(_background_boot_and_sync(a))

    async def on_cleanup(a: web.Application) -> None:
        bg = a.get("bg_task")
        if bg:
            bg.cancel()
            try:
                await bg
            except asyncio.CancelledError:
                pass
        a["store"].close()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="SVGViewer Studio + Remote HTTP/SSE MCP Server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3456")))
    args = parser.parse_args()

    app = create_app()
    print(f"SVGViewer Studio + Remote MCP running at http://{args.host}:{args.port}", flush=True)
    print(f"  - Web Studio : http://{args.host}:{args.port}/", flush=True)
    print(f"  - HTTP MCP   : http://{args.host}:{args.port}/mcp", flush=True)
    print(f"  - SSE MCP    : http://{args.host}:{args.port}/sse", flush=True)
    web.run_app(app, host=args.host, port=args.port, print=None)


if __name__ == "__main__":
    main()
