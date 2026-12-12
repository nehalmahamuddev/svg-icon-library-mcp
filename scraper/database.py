"""SQLite + FTS5 catalog database for resumable scraping and fast MCP search."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .config import build_collection_relpath, slug_to_title
from .svg_analyzer import build_keywords

SCHEMA_VERSION = "1"

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -64000;
PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scraped_pages (
    page INTEGER PRIMARY KEY,
    status TEXT NOT NULL,          -- 'ok', 'failed', 'empty'
    icon_count INTEGER NOT NULL DEFAULT 0,
    http_status INTEGER,
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 1,
    scraped_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
    collection_id INTEGER PRIMARY KEY,
    slug TEXT,
    name TEXT,
    folder_relpath TEXT NOT NULL,
    sample_icon_id INTEGER,
    sample_icon_slug TEXT,
    icon_count INTEGER NOT NULL DEFAULT 0,
    enriched INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS icons (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    slug TEXT NOT NULL,
    author TEXT,
    license TEXT,
    collection_id INTEGER,
    collection_slug TEXT,
    collection_name TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    keywords TEXT NOT NULL DEFAULT '',
    view_box TEXT,
    width TEXT,
    height TEXT,
    element_count INTEGER NOT NULL DEFAULT 0,
    colors TEXT NOT NULL DEFAULT '[]',
    color_count INTEGER NOT NULL DEFAULT 0,
    is_multicolor INTEGER NOT NULL DEFAULT 0,
    style TEXT NOT NULL DEFAULT 'unknown',
    byte_size INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT,
    file_path TEXT NOT NULL,
    source_url TEXT NOT NULL,
    original_url TEXT,
    svg_url TEXT,
    created_at TEXT,
    page_number INTEGER,
    details_enriched INTEGER NOT NULL DEFAULT 0,
    scraped_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_icons_collection_id ON icons(collection_id);
CREATE INDEX IF NOT EXISTS idx_icons_collection_slug ON icons(collection_slug);
CREATE INDEX IF NOT EXISTS idx_icons_slug ON icons(slug);
CREATE INDEX IF NOT EXISTS idx_icons_author ON icons(author);
CREATE INDEX IF NOT EXISTS idx_icons_license ON icons(license);
CREATE INDEX IF NOT EXISTS idx_icons_style ON icons(style);
CREATE INDEX IF NOT EXISTS idx_icons_sha256 ON icons(sha256);
CREATE INDEX IF NOT EXISTS idx_icons_details_enriched ON icons(details_enriched);
CREATE INDEX IF NOT EXISTS idx_scraped_pages_status ON scraped_pages(status);

CREATE VIRTUAL TABLE IF NOT EXISTS icons_fts USING fts5(
    title,
    slug,
    collection_name,
    tags,
    author,
    keywords,
    content='icons',
    content_rowid='id',
    tokenize='porter unicode61'
);
"""


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class CatalogDB:
    """Thread-safe-when-used-on-main-loop SQLite wrapper for the icon catalog."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(db_path), timeout=60.0)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA_SQL)
        self.set_meta("schema_version", SCHEMA_VERSION)
        self.conn.commit()

    def close(self) -> None:
        try:
            self.conn.commit()
        finally:
            self.conn.close()

    # ── Metadata ──────────────────────────────────────────────────────────────

    def set_meta(self, key: str, value: str) -> None:
        self.conn.execute(
            "INSERT INTO metadata(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, str(value)),
        )

    def get_meta(self, key: str, default: str | None = None) -> str | None:
        row = self.conn.execute("SELECT value FROM metadata WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default

    def mark_fts_dirty(self) -> None:
        self.set_meta("fts_dirty", "1")

    def rebuild_fts(self) -> None:
        """Rebuild the FTS5 index from the icons table (takes ~2-4s for 500k rows)."""
        self.conn.execute("INSERT INTO icons_fts(icons_fts) VALUES('rebuild')")
        self.set_meta("fts_dirty", "0")
        self.set_meta("fts_rebuilt_at", utc_now())
        self.conn.commit()

    # ── Page checkpointing ────────────────────────────────────────────────────

    def get_completed_pages(self) -> set[int]:
        rows = self.conn.execute(
            "SELECT page FROM scraped_pages WHERE status = 'ok'"
        ).fetchall()
        return {int(r["page"]) for r in rows}

    def get_failed_pages(self) -> list[int]:
        rows = self.conn.execute(
            "SELECT page FROM scraped_pages WHERE status != 'ok' ORDER BY page ASC"
        ).fetchall()
        return [int(r["page"]) for r in rows]

    def record_page_failure(self, page: int, http_status: int | None, error: str) -> None:
        self.conn.execute(
            """
            INSERT INTO scraped_pages(page, status, icon_count, http_status, error, attempts, scraped_at)
            VALUES(?, 'failed', 0, ?, ?, 1, ?)
            ON CONFLICT(page) DO UPDATE SET
                status = CASE WHEN scraped_pages.status = 'ok' THEN 'ok' ELSE 'failed' END,
                http_status = excluded.http_status,
                error = excluded.error,
                attempts = scraped_pages.attempts + 1,
                scraped_at = excluded.scraped_at
            """,
            (page, http_status, error[:500], utc_now()),
        )
        self.conn.commit()

    # ── Collection folder lookup & caching ────────────────────────────────────

    def load_collection_folder_map(self) -> dict[int, tuple[str | None, str | None, str]]:
        """Return {collection_id: (slug, name, folder_relpath)} for fast in-memory lookup."""
        rows = self.conn.execute(
            "SELECT collection_id, slug, name, folder_relpath FROM collections"
        ).fetchall()
        return {
            int(r["collection_id"]): (r["slug"], r["name"], r["folder_relpath"])
            for r in rows
        }

    # ── Atomic page commit ────────────────────────────────────────────────────

    def commit_page(
        self,
        page: int,
        http_status: int,
        icon_rows: list[dict[str, Any]],
        collection_samples: dict[int, tuple[int, str, str]],
    ) -> None:
        """Atomically upsert a page's icons, register collections, and mark page done."""
        now = utc_now()
        with self.conn:
            for cid, (sample_id, sample_slug, folder_relpath) in collection_samples.items():
                self.conn.execute(
                    """
                    INSERT INTO collections(
                        collection_id, slug, name, folder_relpath,
                        sample_icon_id, sample_icon_slug, icon_count, enriched, updated_at
                    )
                    VALUES(?, NULL, NULL, ?, ?, ?, 0, 0, ?)
                    ON CONFLICT(collection_id) DO UPDATE SET
                        sample_icon_id = COALESCE(collections.sample_icon_id, excluded.sample_icon_id),
                        sample_icon_slug = COALESCE(collections.sample_icon_slug, excluded.sample_icon_slug),
                        updated_at = excluded.updated_at
                    """,
                    (cid, folder_relpath, sample_id, sample_slug, now),
                )

            if icon_rows:
                self.conn.executemany(
                    """
                    INSERT INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, keywords,
                        view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, sha256, file_path, source_url,
                        page_number, scraped_at
                    )
                    VALUES(
                        :id, :title, :slug, :author, :license,
                        :collection_id, :collection_slug, :collection_name,
                        :tags, :keywords,
                        :view_box, :width, :height, :element_count,
                        :colors, :color_count, :is_multicolor, :style,
                        :byte_size, :sha256, :file_path, :source_url,
                        :page_number, :scraped_at
                    )
                    ON CONFLICT(id) DO UPDATE SET
                        title = excluded.title,
                        slug = excluded.slug,
                        author = COALESCE(excluded.author, icons.author),
                        license = COALESCE(excluded.license, icons.license),
                        collection_id = COALESCE(excluded.collection_id, icons.collection_id),
                        collection_slug = COALESCE(icons.collection_slug, excluded.collection_slug),
                        collection_name = COALESCE(icons.collection_name, excluded.collection_name),
                        view_box = excluded.view_box,
                        width = excluded.width,
                        height = excluded.height,
                        element_count = excluded.element_count,
                        colors = excluded.colors,
                        color_count = excluded.color_count,
                        is_multicolor = excluded.is_multicolor,
                        style = excluded.style,
                        byte_size = excluded.byte_size,
                        sha256 = excluded.sha256,
                        file_path = excluded.file_path,
                        source_url = excluded.source_url,
                        page_number = excluded.page_number,
                        scraped_at = excluded.scraped_at
                    """,
                    icon_rows,
                )

            status = "ok" if icon_rows else "empty"
            self.conn.execute(
                """
                INSERT INTO scraped_pages(page, status, icon_count, http_status, error, attempts, scraped_at)
                VALUES(?, ?, ?, ?, NULL, 1, ?)
                ON CONFLICT(page) DO UPDATE SET
                    status = excluded.status,
                    icon_count = excluded.icon_count,
                    http_status = excluded.http_status,
                    error = NULL,
                    attempts = scraped_pages.attempts + 1,
                    scraped_at = excluded.scraped_at
                """,
                (page, status, len(icon_rows), http_status, now),
            )
            self.mark_fts_dirty()

    # ── Collection enrichment ─────────────────────────────────────────────────

    def get_unenriched_collections(self, limit: int | None = None) -> list[sqlite3.Row]:
        sql = (
            "SELECT collection_id, folder_relpath, sample_icon_id, sample_icon_slug "
            "FROM collections WHERE enriched = 0 AND sample_icon_id IS NOT NULL "
            "ORDER BY collection_id ASC"
        )
        if limit is not None:
            sql += f" LIMIT {int(limit)}"
        return self.conn.execute(sql).fetchall()

    def update_collection_enrichment(
        self,
        collection_id: int,
        collection_slug: str | None,
        new_folder_relpath: str,
        old_folder_relpath: str,
    ) -> None:
        now = utc_now()
        collection_name = slug_to_title(collection_slug) if collection_slug else None
        with self.conn:
            self.conn.execute(
                """
                UPDATE collections
                SET slug = ?, name = ?, folder_relpath = ?, enriched = 1, updated_at = ?
                WHERE collection_id = ?
                """,
                (collection_slug, collection_name, new_folder_relpath, now, collection_id),
            )
            # Update all icons belonging to this collection
            rows = self.conn.execute(
                "SELECT id, title, slug, tags, author, file_path FROM icons WHERE collection_id = ?",
                (collection_id,),
            ).fetchall()
            updates = []
            old_prefix = old_folder_relpath.rstrip("/") + "/"
            new_prefix = new_folder_relpath.rstrip("/") + "/"
            for r in rows:
                fp = r["file_path"]
                if old_folder_relpath != new_folder_relpath and fp.startswith(old_prefix):
                    fp = new_prefix + fp[len(old_prefix):]
                try:
                    tags_list = json.loads(r["tags"]) if r["tags"] else []
                except Exception:
                    tags_list = []
                kw = build_keywords(r["title"], r["slug"], collection_name, tags_list, r["author"])
                updates.append((collection_slug, collection_name, kw, fp, r["id"]))
            if updates:
                self.conn.executemany(
                    """
                    UPDATE icons
                    SET collection_slug = ?, collection_name = ?, keywords = ?, file_path = ?
                    WHERE id = ?
                    """,
                    updates,
                )
            self.mark_fts_dirty()

    # ── Per-icon detail enrichment ────────────────────────────────────────────

    def get_unenriched_icons(self, limit: int | None = None) -> list[sqlite3.Row]:
        sql = (
            "SELECT id, slug, title, author, collection_name "
            "FROM icons WHERE details_enriched = 0 ORDER BY id DESC"
        )
        if limit is not None:
            sql += f" LIMIT {int(limit)}"
        return self.conn.execute(sql).fetchall()

    def update_icon_details_batch(self, items: list[dict[str, Any]]) -> None:
        if not items:
            return
        with self.conn:
            self.conn.executemany(
                """
                UPDATE icons
                SET
                    tags = :tags,
                    license = COALESCE(:license, license),
                    collection_slug = COALESCE(:collection_slug, collection_slug),
                    collection_name = COALESCE(:collection_name, collection_name),
                    original_url = COALESCE(:original_url, original_url),
                    svg_url = COALESCE(:svg_url, svg_url),
                    created_at = COALESCE(:created_at, created_at),
                    keywords = :keywords,
                    details_enriched = 1
                WHERE id = :id
                """,
                items,
            )
            self.mark_fts_dirty()

    # ── Recalculate collection counts & stats ─────────────────────────────────

    def refresh_collection_counts(self) -> None:
        with self.conn:
            self.conn.execute(
                """
                UPDATE collections
                SET icon_count = (
                    SELECT COUNT(*) FROM icons WHERE icons.collection_id = collections.collection_id
                )
                """
            )

    def get_stats(self) -> dict[str, Any]:
        total_icons = self.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
        total_collections = self.conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0]
        enriched_collections = self.conn.execute(
            "SELECT COUNT(*) FROM collections WHERE enriched = 1"
        ).fetchone()[0]
        enriched_icons = self.conn.execute(
            "SELECT COUNT(*) FROM icons WHERE details_enriched = 1"
        ).fetchone()[0]
        pages_ok = self.conn.execute(
            "SELECT COUNT(*) FROM scraped_pages WHERE status = 'ok'"
        ).fetchone()[0]
        pages_failed = self.conn.execute(
            "SELECT COUNT(*) FROM scraped_pages WHERE status = 'failed'"
        ).fetchone()[0]
        total_bytes = self.conn.execute(
            "SELECT COALESCE(SUM(byte_size), 0) FROM icons"
        ).fetchone()[0]
        styles = {
            r["style"]: r["c"]
            for r in self.conn.execute("SELECT style, COUNT(*) AS c FROM icons GROUP BY style")
        }
        licenses = {
            (r["license"] or "Unspecified"): r["c"]
            for r in self.conn.execute(
                "SELECT license, COUNT(*) AS c FROM icons GROUP BY license ORDER BY c DESC LIMIT 15"
            )
        }
        total_pages_meta = self.get_meta("total_pages")
        return {
            "total_icons": total_icons,
            "total_collections": total_collections,
            "enriched_collections": enriched_collections,
            "enriched_icons": enriched_icons,
            "pages_scraped_ok": pages_ok,
            "pages_failed": pages_failed,
            "total_pages_detected": int(total_pages_meta) if total_pages_meta else None,
            "total_svg_bytes": total_bytes,
            "styles": styles,
            "top_licenses": licenses,
            "fts_dirty": self.get_meta("fts_dirty", "0") == "1",
            "updated_at": utc_now(),
        }

    # ── MCP-ready Search ──────────────────────────────────────────────────────

    def search_icons(
        self,
        query: str,
        limit: int = 20,
        style: str | None = None,
        license_filter: str | None = None,
        collection: str | None = None,
    ) -> list[dict[str, Any]]:
        """Full-text BM25 search over the icon catalog (rebuilds FTS5 automatically if dirty)."""
        if self.get_meta("fts_dirty", "0") == "1":
            self.rebuild_fts()

        # Build safe FTS5 prefix query tokens
        tokens = [t for t in query.strip().split() if t]
        if not tokens:
            return []
        fts_expr = " AND ".join(
            '"' + t.replace('"', '""') + '"*' for t in tokens
        )

        where_clauses = ["icons_fts MATCH ?"]
        params: list[Any] = [fts_expr]
        if style:
            where_clauses.append("i.style = ?")
            params.append(style)
        if license_filter:
            where_clauses.append("i.license = ?")
            params.append(license_filter)
        if collection:
            where_clauses.append("(i.collection_slug = ? OR i.collection_name LIKE ?)")
            params.extend([collection, f"%{collection}%"])

        sql = f"""
            SELECT
                i.id, i.title, i.slug, i.author, i.license,
                i.collection_id, i.collection_slug, i.collection_name,
                i.tags, i.style, i.view_box, i.color_count, i.is_multicolor,
                i.byte_size, i.file_path, i.source_url,
                bm25(icons_fts, 10.0, 8.0, 4.0, 6.0, 2.0, 3.0) AS rank
            FROM icons_fts
            JOIN icons i ON i.id = icons_fts.rowid
            WHERE {' AND '.join(where_clauses)}
            ORDER BY rank ASC
            LIMIT ?
        """
        params.append(int(limit))
        rows = self.conn.execute(sql, params).fetchall()
        results: list[dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            try:
                d["tags"] = json.loads(d["tags"]) if d["tags"] else []
            except Exception:
                d["tags"] = []
            results.append(d)
        return results

    def iter_all_icons_for_verify(self) -> Iterable[sqlite3.Row]:
        cur = self.conn.execute("SELECT id, file_path, byte_size FROM icons ORDER BY id ASC")
        while True:
            batch = cur.fetchmany(5000)
            if not batch:
                break
            yield from batch
