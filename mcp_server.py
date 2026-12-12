#!/usr/bin/env python3
"""
Zero-Dependency MCP Server for the 532,000+ SVG Icon Library (GitHub Releases Backed).

Works with Antigravity, Claude Desktop, Cursor, Windsurf, and any MCP stdio client.
Automatically downloads, verifies (SHA-256), and caches `icons-library.db.gz` from
GitHub Releases on first run, then serves sub-2ms FTS5 full-text search & SVG retrieval.

Environment variables (all optional):
    ICON_LIBRARY_REPO       GitHub owner/repo (default: nehalmahamuddev/svg-icon-library-mcp)
    ICON_LIBRARY_TAG        Release tag (default: latest)
    ICON_LIBRARY_CACHE_DIR  Local cache dir (default: ~/.cache/svg-icon-library-mcp)
    ICON_LIBRARY_DB         Optional direct path to a local icons-library.db or catalog.db
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import urllib.request
import zlib
from pathlib import Path
from typing import Any

DEFAULT_REPO = os.environ.get("ICON_LIBRARY_REPO", "nehalmahamuddev/svg-icon-library-mcp")
DEFAULT_TAG = os.environ.get("ICON_LIBRARY_TAG", "latest")
DEFAULT_CACHE_DIR = Path(
    os.environ.get(
        "ICON_LIBRARY_CACHE_DIR",
        str(Path.home() / ".cache" / "svg-icon-library-mcp"),
    )
)
SCRIPT_DIR = Path(__file__).resolve().parent

SERVER_INFO = {
    "name": "svg-icon-library-mcp",
    "version": "1.0.0",
}

PROTOCOL_VERSION = "2024-11-05"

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
            "Optionally override width, height, or recolor monochrome/all fills on the fly."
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
                "limit": {
                    "type": "integer",
                    "default": 25,
                    "minimum": 1,
                    "maximum": 100,
                },
                "offset": {
                    "type": "integer",
                    "default": 0,
                    "minimum": 0,
                },
            },
        },
    },
    {
        "name": "get_collection_icons",
        "description": "List icons belonging to a specific collection_id for visual consistency across a UI.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "collection_id": {
                    "type": "integer",
                    "description": "Collection ID from list_collections or search_icons",
                },
                "limit": {
                    "type": "integer",
                    "default": 40,
                    "minimum": 1,
                    "maximum": 100,
                },
                "offset": {
                    "type": "integer",
                    "default": 0,
                    "minimum": 0,
                },
            },
            "required": ["collection_id"],
        },
    },
    {
        "name": "library_status",
        "description": (
            "Return local icon library statistics (total icons, collections, release version, cache path) "
            "and optionally check GitHub Releases for a newer daily update."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "sync_now": {
                    "type": "boolean",
                    "default": False,
                    "description": "If true, check GitHub Releases and download an updated DB if available",
                },
            },
        },
    },
]


def _log(msg: str) -> None:
    print(f"[svg-icon-mcp] {msg}", file=sys.stderr, flush=True)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


class IconLibraryStore:
    """Manages local SQLite cache + automatic GitHub Release sync."""

    def __init__(self) -> None:
        self.repo = DEFAULT_REPO
        self.tag = DEFAULT_TAG
        self.cache_dir = DEFAULT_CACHE_DIR
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._conn: sqlite3.Connection | None = None
        self._mode: str = "release"  # 'release' (svg_gz in DB) or 'local' (files on disk)
        self._local_library_dir: Path | None = None
        self._db_path: Path | None = None

    def _download_file(self, url: str, dest: Path) -> None:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "svg-icon-library-mcp/1.0"},
        )
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        with urllib.request.urlopen(req, timeout=120) as resp, tmp.open("wb") as out:
            shutil.copyfileobj(resp, out, length=1024 * 1024)
        tmp.replace(dest)

    def _fetch_remote_manifest(self) -> dict[str, Any]:
        url = f"https://github.com/{self.repo}/releases/download/{self.tag}/release-manifest.json"
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "svg-icon-library-mcp/1.0"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def sync_from_github(self, force: bool = False) -> dict[str, Any]:
        """Download latest icons-library.db.gz from GitHub Releases if newer or missing."""
        cached_db = self.cache_dir / "icons-library.db"
        local_manifest_path = self.cache_dir / "release-manifest.json"

        remote = self._fetch_remote_manifest()
        remote_sha = remote.get("gz_sha256", "")

        local_sha = ""
        if local_manifest_path.exists():
            try:
                local_sha = json.loads(local_manifest_path.read_text(encoding="utf-8")).get("gz_sha256", "")
            except Exception:
                local_sha = ""

        if not force and cached_db.exists() and remote_sha and remote_sha == local_sha:
            return {
                "updated": False,
                "message": "Already on latest GitHub Release",
                "total_icons": remote.get("total_icons"),
                "updated_at": remote.get("updated_at"),
            }

        download_url = remote.get(
            "download_url",
            f"https://github.com/{self.repo}/releases/download/{self.tag}/icons-library.db.gz",
        )
        gz_path = self.cache_dir / "icons-library.db.gz"
        _log(f"Downloading icon library from {download_url} ...")
        self._download_file(download_url, gz_path)

        if remote_sha:
            actual_sha = _sha256(gz_path)
            if actual_sha != remote_sha:
                gz_path.unlink(missing_ok=True)
                raise RuntimeError(f"SHA-256 mismatch: expected {remote_sha}, got {actual_sha}")

        # Close current connection before replacing DB
        if self._conn is not None:
            self._conn.close()
            self._conn = None

        tmp_db = self.cache_dir / "icons-library.db.tmp"
        _log("Decompressing icons-library.db.gz ...")
        with gzip.open(gz_path, "rb") as src, tmp_db.open("wb") as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)
        tmp_db.replace(cached_db)
        gz_path.unlink(missing_ok=True)
        local_manifest_path.write_text(json.dumps(remote, indent=2), encoding="utf-8")

        self._db_path = cached_db
        self._mode = "release"
        _log(f"Synced {remote.get('total_icons', '?')} icons cleanly to {cached_db}")
        return {
            "updated": True,
            "total_icons": remote.get("total_icons"),
            "total_collections": remote.get("total_collections"),
            "updated_at": remote.get("updated_at"),
            "db_path": str(cached_db),
        }

    def _open(self) -> sqlite3.Connection:
        if self._conn is not None:
            return self._conn

        # Priority 1: Explicit ICON_LIBRARY_DB env var
        explicit = os.environ.get("ICON_LIBRARY_DB")
        if explicit:
            p = Path(explicit).expanduser().resolve()
            if p.exists():
                self._db_path = p
                self._conn = self._connect(p)
                self._detect_mode(self._conn, p)
                return self._conn

        # Priority 2: Cached GitHub Release DB
        cached_db = self.cache_dir / "icons-library.db"
        if cached_db.exists():
            self._db_path = cached_db
            self._conn = self._connect(cached_db)
            self._detect_mode(self._conn, cached_db)
            return self._conn

        # Priority 3: Local workspace library/catalog.db (if running right inside cloned repo)
        local_catalog = SCRIPT_DIR / "library" / "catalog.db"
        if local_catalog.exists():
            self._db_path = local_catalog
            self._local_library_dir = SCRIPT_DIR / "library"
            self._conn = self._connect(local_catalog)
            self._detect_mode(self._conn, local_catalog)
            return self._conn

        # Priority 4: Auto-download from GitHub Releases!
        self.sync_from_github(force=True)
        assert self._db_path is not None
        self._conn = self._connect(self._db_path)
        self._detect_mode(self._conn, self._db_path)
        return self._conn

    @staticmethod
    def _connect(path: Path) -> sqlite3.Connection:
        conn = sqlite3.connect(str(path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON")
        conn.execute("PRAGMA cache_size = -32000")
        return conn

    def _detect_mode(self, conn: sqlite3.Connection, db_path: Path) -> None:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(icons)").fetchall()}
        if "svg_gz" in cols:
            self._mode = "release"
        else:
            self._mode = "local"
            self._local_library_dir = db_path.parent

    # ── Query Methods ─────────────────────────────────────────────────────────

    def search_icons(
        self,
        query: str,
        style: str | None = None,
        license_filter: str | None = None,
        collection: str | None = None,
        limit: int = 15,
    ) -> dict[str, Any]:
        conn = self._open()
        tokens = [t.strip() for t in query.strip().split() if t.strip()]
        if not tokens:
            return {"query": query, "count": 0, "icons": []}

        fts_expr = " AND ".join('"' + t.replace('"', '""') + '"*' for t in tokens)
        where = ["icons_fts MATCH ?"]
        params: list[Any] = [fts_expr]

        if style:
            where.append("i.style = ?")
            params.append(style)
        if license_filter:
            where.append("i.license = ?")
            params.append(license_filter)
        if collection:
            where.append("(i.collection_slug = ? OR i.collection_name LIKE ?)")
            params.extend([collection, f"%{collection}%"])

        limit = max(1, min(50, int(limit)))
        sql = f"""
            SELECT
                i.id, i.title, i.slug, i.author, i.license,
                i.collection_id, i.collection_slug, i.collection_name,
                i.style, i.view_box, i.color_count, i.is_multicolor,
                i.byte_size, i.source_url
            FROM icons_fts
            JOIN icons i ON i.id = icons_fts.rowid
            WHERE {' AND '.join(where)}
            ORDER BY bm25(icons_fts) ASC
            LIMIT ?
        """
        rows = conn.execute(sql, [*params, limit]).fetchall()
        items = [dict(r) for r in rows]
        for it in items:
            it["is_multicolor"] = bool(it["is_multicolor"])
        return {"query": query, "count": len(items), "icons": items}

    def get_icon(
        self,
        icon_id: int,
        width: str | None = None,
        height: str | None = None,
        current_color: bool = False,
        color: str | None = None,
    ) -> dict[str, Any]:
        conn = self._open()
        if self._mode == "release":
            row = conn.execute(
                """
                SELECT
                    id, title, slug, author, license,
                    collection_id, collection_slug, collection_name,
                    tags, view_box, width, height, element_count,
                    colors, color_count, is_multicolor, style,
                    byte_size, source_url, svg_gz
                FROM icons WHERE id = ?
                """,
                (int(icon_id),),
            ).fetchone()
            if not row:
                return {"error": f"Icon #{icon_id} not found"}
            svg_text = zlib.decompress(row["svg_gz"]).decode("utf-8", errors="replace")
            data = {k: row[k] for k in row.keys() if k != "svg_gz"}
        else:
            row = conn.execute(
                """
                SELECT
                    id, title, slug, author, license,
                    collection_id, collection_slug, collection_name,
                    tags, view_box, width, height, element_count,
                    colors, color_count, is_multicolor, style,
                    byte_size, source_url, file_path
                FROM icons WHERE id = ?
                """,
                (int(icon_id),),
            ).fetchone()
            if not row:
                return {"error": f"Icon #{icon_id} not found"}
            assert self._local_library_dir is not None
            fp = self._local_library_dir / Path(row["file_path"])
            svg_text = fp.read_text(encoding="utf-8", errors="replace") if fp.exists() else ""
            data = dict(row)

        # Apply optional on-the-fly SVG overrides for the agent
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

        for jf in ("tags", "colors"):
            if isinstance(data.get(jf), str):
                try:
                    data[jf] = json.loads(data[jf])
                except Exception:
                    data[jf] = []
        data["is_multicolor"] = bool(data.get("is_multicolor"))
        data["svg"] = svg_text
        return data

    def list_collections(self, query: str = "", limit: int = 25, offset: int = 0) -> dict[str, Any]:
        conn = self._open()
        limit = max(1, min(100, int(limit)))
        offset = max(0, int(offset))
        q = query.strip()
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
        return {
            "total": total,
            "offset": offset,
            "collections": [dict(r) for r in rows],
        }

    def get_collection_icons(
        self, collection_id: int, limit: int = 40, offset: int = 0
    ) -> dict[str, Any]:
        conn = self._open()
        limit = max(1, min(100, int(limit)))
        offset = max(0, int(offset))
        col = conn.execute(
            "SELECT collection_id, slug, name, icon_count FROM collections WHERE collection_id = ?",
            (int(collection_id),),
        ).fetchone()
        if not col:
            return {"error": f"Collection #{collection_id} not found"}
        rows = conn.execute(
            """
            SELECT id, title, slug, author, license, style, view_box, color_count, byte_size
            FROM icons
            WHERE collection_id = ?
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            (int(collection_id), limit, offset),
        ).fetchall()
        return {
            "collection": dict(col),
            "offset": offset,
            "icons": [dict(r) for r in rows],
        }

    def library_status(self, sync_now: bool = False) -> dict[str, Any]:
        sync_result = None
        if sync_now:
            try:
                sync_result = self.sync_from_github(force=False)
            except Exception as exc:
                sync_result = {"updated": False, "error": str(exc)}

        conn = self._open()
        total_icons = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
        total_collections = conn.execute(
            "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
        ).fetchone()[0]
        max_id = conn.execute("SELECT COALESCE(MAX(id), 0) FROM icons").fetchone()[0]

        meta: dict[str, str] = {}
        try:
            tbl = "meta" if self._mode == "release" else "metadata"
            meta = {r[0]: r[1] for r in conn.execute(f"SELECT key, value FROM {tbl}").fetchall()}
        except Exception:
            pass

        return {
            "mode": self._mode,
            "repo": self.repo,
            "release_tag": self.tag,
            "db_path": str(self._db_path),
            "total_icons": total_icons,
            "total_collections": total_collections,
            "max_icon_id": max_id,
            "built_at": meta.get("built_at") or meta.get("fts_rebuilt_at"),
            "sync_result": sync_result,
        }


# ── Minimal, Spec-Compliant MCP JSON-RPC 2.0 Stdio Server ────────────────────


def _write_message(payload: dict[str, Any], framed: bool) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if framed:
        header = f"Content-Length: {len(body)}\r\n\r\n".encode("ascii")
        sys.stdout.buffer.write(header + body)
    else:
        sys.stdout.buffer.write(body + b"\n")
    sys.stdout.buffer.flush()


def _read_message() -> tuple[dict[str, Any] | None, bool]:
    """Read either newline-delimited JSON-RPC or Content-Length framed JSON-RPC."""
    stdin = sys.stdin.buffer
    while True:
        line = stdin.readline()
        if not line:
            return None, False
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith(b"{"):
            return json.loads(stripped.decode("utf-8")), False
        # Parse LSP/MCP Content-Length headers
        headers: dict[str, str] = {}
        cur = line
        while cur and cur.strip():
            decoded = cur.decode("ascii", errors="ignore")
            if ":" in decoded:
                k, v = decoded.split(":", 1)
                headers[k.strip().lower()] = v.strip()
            cur = stdin.readline()
        length = int(headers.get("content-length", "0"))
        if length <= 0:
            return None, True
        raw = stdin.read(length)
        return json.loads(raw.decode("utf-8")), True


def handle_request(store: IconLibraryStore, msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    # Notifications have no id -> no response
    if req_id is None:
        return None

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
            name = params.get("name")
            args = params.get("arguments") or {}

            if name == "search_icons":
                out = store.search_icons(
                    query=str(args.get("query", "")),
                    style=args.get("style"),
                    license_filter=args.get("license"),
                    collection=args.get("collection"),
                    limit=int(args.get("limit", 15)),
                )
            elif name == "get_icon":
                out = store.get_icon(
                    icon_id=int(args["id"]),
                    width=args.get("width"),
                    height=args.get("height"),
                    current_color=bool(args.get("current_color", False)),
                    color=args.get("color"),
                )
            elif name == "list_collections":
                out = store.list_collections(
                    query=str(args.get("query", "")),
                    limit=int(args.get("limit", 25)),
                    offset=int(args.get("offset", 0)),
                )
            elif name == "get_collection_icons":
                out = store.get_collection_icons(
                    collection_id=int(args["collection_id"]),
                    limit=int(args.get("limit", 40)),
                    offset=int(args.get("offset", 0)),
                )
            elif name == "library_status":
                out = store.library_status(sync_now=bool(args.get("sync_now", False)))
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
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(out, ensure_ascii=False, indent=2),
                        }
                    ],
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


def main() -> int:
    store = IconLibraryStore()
    while True:
        try:
            msg, framed = _read_message()
        except Exception as exc:
            _log(f"Read error: {exc}")
            break
        if msg is None:
            break
        resp = handle_request(store, msg)
        if resp is not None:
            _write_message(resp, framed=framed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
