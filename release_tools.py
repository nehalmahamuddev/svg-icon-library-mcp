#!/usr/bin/env python3
"""
Release Packager & Incremental Daily Sync Engine for SVG Icon Library (GitHub Releases).

Commands:
    pack   Build self-contained icons-library.db.gz + release-manifest.json from local library/
    sync   Incrementally scrape new icons from svgviewer.dev directly into icons-library.db
           and repackage icons-library.db.gz + release-manifest.json (used by GitHub Actions)
"""

from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import shutil
import sqlite3
import sys
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from scraper.client import SvgViewerClient
from scraper.config import ICON_DETAIL_URL_TEMPLATE, sanitize_slug, slug_to_title
from scraper.svg_analyzer import analyze_svg

RELEASE_SCHEMA_SQL = """
PRAGMA page_size = 4096;
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -128000;

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
    collection_id INTEGER PRIMARY KEY,
    slug TEXT,
    name TEXT,
    icon_count INTEGER NOT NULL DEFAULT 0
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
    view_box TEXT,
    width TEXT,
    height TEXT,
    element_count INTEGER NOT NULL DEFAULT 0,
    colors TEXT NOT NULL DEFAULT '[]',
    color_count INTEGER NOT NULL DEFAULT 0,
    is_multicolor INTEGER NOT NULL DEFAULT 0,
    style TEXT NOT NULL DEFAULT 'unknown',
    byte_size INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    svg_gz BLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_r_icons_collection_id ON icons(collection_id);
CREATE INDEX IF NOT EXISTS idx_r_icons_collection_slug ON icons(collection_slug);
CREATE INDEX IF NOT EXISTS idx_r_icons_license ON icons(license);
CREATE INDEX IF NOT EXISTS idx_r_icons_style ON icons(style);

CREATE VIRTUAL TABLE IF NOT EXISTS icons_fts USING fts5(
    title,
    slug,
    collection_name,
    tags,
    author,
    content='icons',
    content_rowid='id',
    tokenize='porter unicode61'
);
"""


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def compress_db_to_gz(db_path: Path, gz_path: Path, level: int = 6) -> tuple[int, str]:
    gz_path.parent.mkdir(parents=True, exist_ok=True)
    with db_path.open("rb") as src, gzip.open(gz_path, "wb", compresslevel=level) as dst:
        shutil.copyfileobj(src, dst, length=1024 * 1024)
    size = gz_path.stat().st_size
    digest = sha256_file(gz_path)
    return size, digest


def decompress_gz_to_db(gz_path: Path, db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(gz_path, "rb") as src, db_path.open("wb") as dst:
        shutil.copyfileobj(src, dst, length=1024 * 1024)


def finalize_release_db(
    conn: sqlite3.Connection,
    repo: str,
    release_tag: str,
    new_icons_added: int = 0,
) -> dict[str, Any]:
    """Rebuild FTS5, refresh counts, VACUUM, and return release stats dict."""
    print("[PACK] Refreshing collection counts...", flush=True)
    conn.execute(
        """
        UPDATE collections
        SET icon_count = (
            SELECT COUNT(*) FROM icons WHERE icons.collection_id = collections.collection_id
        )
        """
    )
    print("[PACK] Rebuilding FTS5 full-text search index...", flush=True)
    conn.execute("INSERT INTO icons_fts(icons_fts) VALUES('rebuild')")

    total_icons = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    total_collections = conn.execute(
        "SELECT COUNT(*) FROM collections WHERE icon_count > 0"
    ).fetchone()[0]
    max_icon_id = conn.execute("SELECT COALESCE(MAX(id), 0) FROM icons").fetchone()[0]
    total_raw_bytes = conn.execute("SELECT COALESCE(SUM(byte_size), 0) FROM icons").fetchone()[0]
    styles = {
        r[0]: r[1]
        for r in conn.execute("SELECT style, COUNT(*) FROM icons GROUP BY style").fetchall()
    }
    now = utc_now()

    meta_pairs = [
        ("schema_version", "1"),
        ("release_tag", release_tag),
        ("repo", repo),
        ("built_at", now),
        ("total_icons", str(total_icons)),
        ("total_collections", str(total_collections)),
        ("max_icon_id", str(max_icon_id)),
        ("total_raw_svg_bytes", str(total_raw_bytes)),
    ]
    conn.executemany(
        "INSERT INTO meta(key, value) VALUES(?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        meta_pairs,
    )
    conn.commit()
    print("[PACK] Running VACUUM for minimal database footprint...", flush=True)
    conn.execute("VACUUM")
    conn.commit()

    return {
        "schema_version": 1,
        "release_tag": release_tag,
        "repo": repo,
        "updated_at": now,
        "total_icons": total_icons,
        "total_collections": total_collections,
        "max_icon_id": max_icon_id,
        "new_icons_added": new_icons_added,
        "total_raw_svg_bytes": total_raw_bytes,
        "styles": styles,
    }


EDGE_SCHEMA_SQL = """
PRAGMA page_size = 4096;
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -128000;

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
    collection_id INTEGER PRIMARY KEY,
    slug TEXT,
    name TEXT,
    icon_count INTEGER NOT NULL DEFAULT 0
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
    view_box TEXT,
    width TEXT,
    height TEXT,
    element_count INTEGER NOT NULL DEFAULT 0,
    colors TEXT NOT NULL DEFAULT '[]',
    color_count INTEGER NOT NULL DEFAULT 0,
    is_multicolor INTEGER NOT NULL DEFAULT 0,
    style TEXT NOT NULL DEFAULT 'unknown',
    byte_size INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    svg_offset INTEGER NOT NULL,
    svg_len INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS icons_fts USING fts5(
    title,
    slug,
    collection_name,
    tags,
    author,
    content='icons',
    content_rowid='id',
    tokenize='porter unicode61'
);
"""


def build_edge_assets(
    full_db_path: Path,
    out_dir: Path,
    gz_level: int = 6,
) -> dict[str, Any]:
    """Build compact search-index.db.gz (<50 MB) + svgs.bin (HTTP Range-addressable blob)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    edge_db = out_dir / "search-index.db"
    edge_gz = out_dir / "search-index.db.gz"
    svgs_bin = out_dir / "svgs.bin"
    if edge_db.exists():
        edge_db.unlink()

    t0 = time.perf_counter()
    print("[EDGE] Building compact search-index.db + svgs.bin (ORDER BY id DESC)...", flush=True)

    src = sqlite3.connect(str(full_db_path))
    dst = sqlite3.connect(str(edge_db))
    dst.executescript(EDGE_SCHEMA_SQL)

    dst.executemany(
        "INSERT INTO meta(key, value) VALUES(?, ?)",
        src.execute("SELECT key, value FROM meta").fetchall(),
    )
    dst.executemany(
        "INSERT INTO collections(collection_id, slug, name, icon_count) VALUES(?, ?, ?, ?)",
        src.execute("SELECT collection_id, slug, name, icon_count FROM collections").fetchall(),
    )
    dst.commit()

    cur = src.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, source_url, svg_gz
        FROM icons
        ORDER BY id DESC
        """
    )

    offset = 0
    count = 0
    try:
        with svgs_bin.open("wb") as bin_f:
            while True:
                rows = cur.fetchmany(5000)
                if not rows:
                    break
                batch = []
                for r in rows:
                    blob = bytes(r[19])
                    blen = len(blob)
                    bin_f.write(blob)
                    batch.append((*r[:19], offset, blen))
                    offset += blen
                    count += 1
                dst.executemany(
                    """
                    INSERT INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, source_url, svg_offset, svg_len
                    )
                    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    batch,
                )
        dst.commit()
    finally:
        src.close()

    print(f"[EDGE] Wrote {count:,} SVGs -> svgs.bin ({offset / (1024*1024):.1f} MB). Indexing...", flush=True)
    dst.executescript(
        """
        CREATE INDEX IF NOT EXISTS idx_e_icons_collection_id ON icons(collection_id);
        CREATE INDEX IF NOT EXISTS idx_e_icons_collection_slug ON icons(collection_slug);
        CREATE INDEX IF NOT EXISTS idx_e_icons_license ON icons(license);
        CREATE INDEX IF NOT EXISTS idx_e_icons_style ON icons(style);
        INSERT INTO icons_fts(icons_fts) VALUES('rebuild');
        VACUUM;
        """
    )
    dst.commit()
    dst.close()

    edge_db_bytes = edge_db.stat().st_size
    edge_gz_bytes, edge_gz_sha = compress_db_to_gz(edge_db, edge_gz, level=gz_level)
    edge_db.unlink(missing_ok=True)
    svgs_bin_bytes = svgs_bin.stat().st_size
    svgs_bin_sha = sha256_file(svgs_bin)
    dt = time.perf_counter() - t0
    print(
        f"[EDGE] Done in {dt:.1f}s | search-index.db: {edge_db_bytes/(1024*1024):.1f} MB -> "
        f"GZ: {edge_gz_bytes/(1024*1024):.1f} MB | svgs.bin: {svgs_bin_bytes/(1024*1024):.1f} MB",
        flush=True,
    )
    return {
        "search_index_db_bytes": edge_db_bytes,
        "search_index_gz_bytes": edge_gz_bytes,
        "search_index_sha256": edge_gz_sha,
        "svgs_bin_bytes": svgs_bin_bytes,
        "svgs_bin_sha256": svgs_bin_sha,
    }


def write_release_artifacts(
    db_path: Path,
    out_dir: Path,
    stats: dict[str, Any],
    gz_level: int = 6,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    gz_path = out_dir / "icons-library.db.gz"
    manifest_path = out_dir / "release-manifest.json"
    notes_path = out_dir / "release-notes.md"

    edge_info = build_edge_assets(db_path, out_dir, gz_level=gz_level)

    t0 = time.perf_counter()
    print(f"[PACK] Compressing {db_path.name} -> {gz_path.name} (gzip level {gz_level})...", flush=True)
    gz_size, gz_sha256 = compress_db_to_gz(db_path, gz_path, level=gz_level)
    raw_db_size = db_path.stat().st_size
    dt = time.perf_counter() - t0
    print(
        f"[PACK] Done in {dt:.1f}s | DB: {raw_db_size / (1024*1024):.1f} MB -> "
        f"GZ: {gz_size / (1024*1024):.1f} MB | SHA256: {gz_sha256[:16]}...",
        flush=True,
    )

    repo = stats["repo"]
    tag = stats["release_tag"]
    base_dl = f"https://github.com/{repo}/releases/download/{tag}"

    manifest = {
        **stats,
        "asset_name": "icons-library.db.gz",
        "db_bytes": raw_db_size,
        "gz_bytes": gz_size,
        "gz_sha256": gz_sha256,
        "download_url": f"{base_dl}/icons-library.db.gz",
        "manifest_url": f"{base_dl}/release-manifest.json",
        "search_index_url": f"{base_dl}/search-index.db.gz",
        "svgs_bin_url": f"{base_dl}/svgs.bin",
        **edge_info,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8", newline="\n")

    notes = f"""# SVG Icon Library Release (`{tag}`)

Automated self-contained SQLite + FTS5 icon catalog packaged for instant Local & Remote Vercel MCP + Studio access.

| Metric | Value |
|---|---|
| **Total SVG Icons** | `{stats['total_icons']:,}` |
| **Total Collections** | `{stats['total_collections']:,}` |
| **New Icons Added** | `+{stats['new_icons_added']:,}` |
| **Latest Icon ID** | `#{stats['max_icon_id']}` |
| **Full Package (`icons-library.db.gz`)** | `{gz_size / (1024 * 1024):.1f} MB` |
| **Edge Search Index (`search-index.db.gz`)** | `{edge_info['search_index_gz_bytes'] / (1024 * 1024):.1f} MB` (`{edge_info['search_index_db_bytes'] / (1024 * 1024):.1f} MB` raw) |
| **Range-Addressable SVGs (`svgs.bin`)** | `{edge_info['svgs_bin_bytes'] / (1024 * 1024):.1f} MB` |
| **Updated At (UTC)** | `{stats['updated_at']}` |
"""
    notes_path.write_text(notes, encoding="utf-8", newline="\n")
    return manifest


# ──────────────────────────────────────────────────────────────────────────────
# COMMAND 1: PACK FROM LOCAL SCRAPED LIBRARY
# ──────────────────────────────────────────────────────────────────────────────


def cmd_pack(args: argparse.Namespace) -> int:
    lib_dir: Path = args.library_dir.resolve()
    src_db_path = lib_dir / "catalog.db"
    if not src_db_path.exists():
        print(f"ERROR: Source catalog.db not found at {src_db_path}", file=sys.stderr)
        return 1

    out_dir: Path = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    work_db = out_dir / "icons-library.db"
    if work_db.exists():
        work_db.unlink()

    t0 = time.perf_counter()
    src = sqlite3.connect(str(src_db_path))
    src.row_factory = sqlite3.Row

    dst = sqlite3.connect(str(work_db))
    dst.executescript(RELEASE_SCHEMA_SQL)

    # Copy collections
    print("[PACK] Copying collections...", flush=True)
    col_rows = src.execute(
        "SELECT collection_id, slug, name, icon_count FROM collections"
    ).fetchall()
    dst.executemany(
        "INSERT INTO collections(collection_id, slug, name, icon_count) VALUES(?, ?, ?, ?)",
        [(r["collection_id"], r["slug"], r["name"], r["icon_count"]) for r in col_rows],
    )
    dst.commit()

    total_expected = src.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    print(f"[PACK] Packing {total_expected:,} icons (reading & compressing SVGs)...", flush=True)

    cur = src.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, collection_slug, collection_name,
            tags, view_box, width, height, element_count,
            colors, color_count, is_multicolor, style,
            byte_size, file_path, source_url
        FROM icons
        ORDER BY collection_id ASC
        """
    )

    # Drop secondary indexes during bulk load, recreate after (much faster)
    dst.executescript(
        """
        DROP INDEX IF EXISTS idx_r_icons_collection_id;
        DROP INDEX IF EXISTS idx_r_icons_collection_slug;
        DROP INDEX IF EXISTS idx_r_icons_license;
        DROP INDEX IF EXISTS idx_r_icons_style;
        """
    )

    def _read_and_compress(row_tuple: tuple[Any, ...]) -> tuple[Any, ...] | None:
        fp = lib_dir / Path(row_tuple[18])
        try:
            raw_bytes = fp.read_bytes()
        except OSError:
            return None
        svg_gz = zlib.compress(raw_bytes, level=6)
        return (
            row_tuple[0],
            row_tuple[1],
            row_tuple[2],
            row_tuple[3],
            row_tuple[4],
            row_tuple[5],
            row_tuple[6],
            row_tuple[7],
            row_tuple[8] or "[]",
            row_tuple[9],
            row_tuple[10],
            row_tuple[11],
            row_tuple[12],
            row_tuple[13] or "[]",
            row_tuple[14],
            row_tuple[15],
            row_tuple[16],
            len(raw_bytes),
            row_tuple[19],
            sqlite3.Binary(svg_gz),
        )

    packed = 0
    missing = 0
    last_logged = 0

    dst.execute("BEGIN")
    with ThreadPoolExecutor(max_workers=8) as pool:
        while True:
            rows = cur.fetchmany(4000)
            if not rows:
                break
            raw_tuples = [tuple(r) for r in rows]
            results = list(pool.map(_read_and_compress, raw_tuples))
            batch = [x for x in results if x is not None]
            missing += len(results) - len(batch)

            if batch:
                dst.executemany(
                    """
                    INSERT INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, source_url, svg_gz
                    )
                    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    batch,
                )
                packed += len(batch)

            if packed - last_logged >= 20000 or packed + missing >= total_expected:
                last_logged = packed
                dt = max(0.1, time.perf_counter() - t0)
                print(
                    f"[PACK] {packed:,}/{total_expected:,} icons ({packed/total_expected*100:.1f}%) "
                    f"| {packed/dt:,.0f} icons/s | missing={missing}",
                    flush=True,
                )

    dst.commit()
    print("[PACK] Recreating indexes...", flush=True)
    dst.executescript(
        """
        CREATE INDEX IF NOT EXISTS idx_r_icons_collection_id ON icons(collection_id);
        CREATE INDEX IF NOT EXISTS idx_r_icons_collection_slug ON icons(collection_slug);
        CREATE INDEX IF NOT EXISTS idx_r_icons_license ON icons(license);
        CREATE INDEX IF NOT EXISTS idx_r_icons_style ON icons(style);
        """
    )

    src.close()
    stats = finalize_release_db(dst, args.repo, args.tag, new_icons_added=packed)
    dst.close()

    manifest = write_release_artifacts(work_db, out_dir, stats, gz_level=args.gzip_level)
    if not args.keep_db and work_db.exists():
        work_db.unlink()

    print(
        f"[PACK] Complete! {manifest['total_icons']:,} icons packed -> "
        f"{out_dir / 'icons-library.db.gz'} ({manifest['gz_bytes'] / (1024*1024):.1f} MB)",
        flush=True,
    )
    return 0


# ──────────────────────────────────────────────────────────────────────────────
# COMMAND 2: INCREMENTAL DAILY SYNC (FOR GITHUB ACTIONS)
# ──────────────────────────────────────────────────────────────────────────────


async def cmd_sync(args: argparse.Namespace) -> int:
    work_dir: Path = args.work_dir.resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    db_path = work_dir / "icons-library.db"

    if args.input_gz:
        in_gz = Path(args.input_gz).resolve()
        if not in_gz.exists():
            print(f"ERROR: Input archive not found: {in_gz}", file=sys.stderr)
            return 1
        print(f"[SYNC] Decompressing {in_gz.name} -> {db_path.name}...", flush=True)
        decompress_gz_to_db(in_gz, db_path)

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.executescript(RELEASE_SCHEMA_SQL)

    existing_cols: dict[int, tuple[str | None, str | None]] = {
        int(r["collection_id"]): (r["slug"], r["name"])
        for r in conn.execute("SELECT collection_id, slug, name FROM collections").fetchall()
    }
    prev_total = conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0]
    print(f"[SYNC] Loaded existing DB: {prev_total:,} icons, {len(existing_cols):,} collections", flush=True)

    new_icons_added = 0
    new_col_samples: dict[int, tuple[int, str]] = {}
    consecutive_empty_pages = 0

    async with SvgViewerClient(concurrency=4, delay=0.1, timeout=25.0, max_retries=5) as client:
        for page in range(1, args.max_pages + 1):
            res = await client.fetch_directory_page(page)
            svgs = res.svgs
            if not svgs:
                break

            page_ids = [int(item["id"]) for item in svgs if item.get("id") is not None]
            if not page_ids:
                break

            placeholders = ",".join("?" for _ in page_ids)
            known_ids = {
                int(r[0])
                for r in conn.execute(
                    f"SELECT id FROM icons WHERE id IN ({placeholders})", page_ids
                ).fetchall()
            }

            page_new_rows: list[tuple[Any, ...]] = []
            for item in svgs:
                raw_id = item.get("id")
                svg_text = item.get("text")
                if raw_id is None or not isinstance(svg_text, str) or not svg_text.strip():
                    continue
                icon_id = int(raw_id)
                if icon_id in known_ids:
                    continue

                metrics = analyze_svg(svg_text)
                if not metrics.is_valid:
                    continue

                raw_title = (item.get("title") or "").strip()
                raw_slug = (item.get("slug") or "").strip()
                slug = sanitize_slug(raw_slug or raw_title, fallback=f"icon-{icon_id}", max_len=70)
                title = raw_title or slug_to_title(slug) or f"Icon {icon_id}"
                author = (item.get("author") or "").strip() or None
                license_val = (item.get("license") or "").strip() or None
                raw_cid = item.get("collectionId")
                cid = int(raw_cid) if raw_cid is not None else None

                col_slug, col_name = existing_cols.get(cid, (None, None)) if cid is not None else (None, None)
                if cid is not None and cid not in existing_cols and cid not in new_col_samples:
                    new_col_samples[cid] = (icon_id, raw_slug or slug)

                raw_bytes = svg_text.encode("utf-8")
                svg_gz = zlib.compress(raw_bytes, level=6)
                source_url = ICON_DETAIL_URL_TEMPLATE.format(icon_id=icon_id, slug=raw_slug or slug)

                page_new_rows.append(
                    (
                        icon_id,
                        title,
                        raw_slug or slug,
                        author,
                        license_val,
                        cid,
                        col_slug,
                        col_name,
                        "[]",
                        metrics.view_box,
                        metrics.width,
                        metrics.height,
                        metrics.element_count,
                        json.dumps(metrics.colors),
                        metrics.color_count,
                        1 if metrics.is_multicolor else 0,
                        metrics.style,
                        len(raw_bytes),
                        source_url,
                        sqlite3.Binary(svg_gz),
                    )
                )

            if page_new_rows:
                consecutive_empty_pages = 0
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, source_url, svg_gz
                    )
                    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    page_new_rows,
                )
                conn.commit()
                new_icons_added += len(page_new_rows)
                print(
                    f"[SYNC] Page {page}: +{len(page_new_rows)} new icons (total new: {new_icons_added})",
                    flush=True,
                )
            else:
                consecutive_empty_pages += 1
                print(
                    f"[SYNC] Page {page}: 0 new icons ({consecutive_empty_pages}/{args.stop_after_empty} empty)",
                    flush=True,
                )
                if consecutive_empty_pages >= args.stop_after_empty:
                    break

        # Enrich any newly discovered collections (1 detail request per new collection)
        if new_col_samples:
            print(f"[SYNC] Enriching {len(new_col_samples)} newly discovered collections...", flush=True)
            for cid, (sample_id, sample_slug) in new_col_samples.items():
                try:
                    detail = await client.fetch_icon_detail(sample_id, sample_slug)
                    col_slug = (detail.svg.get("collection") or "").strip() or None
                    col_name = slug_to_title(col_slug) if col_slug else f"Collection {cid}"
                except Exception:
                    col_slug = None
                    col_name = f"Collection {cid}"
                conn.execute(
                    """
                    INSERT INTO collections(collection_id, slug, name, icon_count)
                    VALUES(?, ?, ?, 0)
                    ON CONFLICT(collection_id) DO UPDATE SET
                        slug = COALESCE(excluded.slug, collections.slug),
                        name = COALESCE(excluded.name, collections.name)
                    """,
                    (cid, col_slug, col_name),
                )
                conn.execute(
                    "UPDATE icons SET collection_slug = ?, collection_name = ? WHERE collection_id = ?",
                    (col_slug, col_name, cid),
                )
            conn.commit()

    print(f"[SYNC] Finished incremental crawl: +{new_icons_added} new icons.", flush=True)

    # Emit GitHub Actions output variable if requested
    if args.github_output:
        with Path(args.github_output).open("a", encoding="utf-8") as gh_out:
            gh_out.write(f"new_icons={new_icons_added}\n")
            gh_out.write(f"has_changes={'true' if (new_icons_added > 0 or args.force_repack) else 'false'}\n")

    if new_icons_added == 0 and not args.force_repack:
        print("[SYNC] No new icons found — skipping repack.", flush=True)
        conn.close()
        return 0

    stats = finalize_release_db(conn, args.repo, args.tag, new_icons_added=new_icons_added)
    conn.close()
    write_release_artifacts(db_path, args.out_dir.resolve(), stats, gz_level=args.gzip_level)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Package & incrementally sync SVG Icon Library releases")
    sub = p.add_subparsers(dest="command", required=True)

    p_pack = sub.add_parser("pack", help="Pack local library/ into icons-library.db.gz")
    p_pack.add_argument("--library-dir", type=Path, default=Path("library"))
    p_pack.add_argument("--out-dir", type=Path, default=Path("release_artifacts"))
    p_pack.add_argument("--repo", type=str, required=True, help="GitHub owner/repo")
    p_pack.add_argument("--tag", type=str, default="latest", help="Release tag (default: latest)")
    p_pack.add_argument("--gzip-level", type=int, default=6)
    p_pack.add_argument("--keep-db", action="store_true", help="Keep uncompressed icons-library.db")

    p_sync = sub.add_parser("sync", help="Incrementally sync new icons into release DB")
    p_sync.add_argument("--input-gz", type=Path, default=None, help="Existing icons-library.db.gz")
    p_sync.add_argument("--work-dir", type=Path, default=Path("release_work"))
    p_sync.add_argument("--out-dir", type=Path, default=Path("release_artifacts"))
    p_sync.add_argument("--repo", type=str, required=True, help="GitHub owner/repo")
    p_sync.add_argument("--tag", type=str, default="latest")
    p_sync.add_argument("--max-pages", type=int, default=40, help="Safety cap on pages per daily run")
    p_sync.add_argument("--stop-after-empty", type=int, default=2, help="Stop after N pages with 0 new icons")
    p_sync.add_argument("--force-repack", action="store_true")
    p_sync.add_argument("--gzip-level", type=int, default=6)
    p_sync.add_argument("--github-output", type=str, default=None)

    p_edge = sub.add_parser("edge", help="Build search-index.db.gz + svgs.bin from existing icons-library.db.gz")
    p_edge.add_argument("--input-gz", type=Path, required=True)
    p_edge.add_argument("--out-dir", type=Path, default=Path("release_artifacts"))
    p_edge.add_argument("--repo", type=str, required=True)
    p_edge.add_argument("--tag", type=str, default="latest")
    p_edge.add_argument("--gzip-level", type=int, default=6)

    p_asvg = sub.add_parser("sync-allsvgicons", help="Incrementally sync allsvgicons.com packs into release DB")
    p_asvg.add_argument("--input-gz", type=Path, default=None)
    p_asvg.add_argument("--work-dir", type=Path, default=Path("release_work"))
    p_asvg.add_argument("--out-dir", type=Path, default=Path("release_artifacts"))
    p_asvg.add_argument("--repo", type=str, required=True)
    p_asvg.add_argument("--tag", type=str, default="latest")
    p_asvg.add_argument("--max-new-icons", type=int, default=3000)
    p_asvg.add_argument("--concurrency", type=int, default=20)
    p_asvg.add_argument("--force-repack", action="store_true")
    p_asvg.add_argument("--gzip-level", type=int, default=6)
    p_asvg.add_argument("--github-output", type=str, default=None)

    return p


def cmd_edge(args: argparse.Namespace) -> int:
    in_gz: Path = args.input_gz.resolve()
    out_dir: Path = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_db = out_dir / "_tmp_full.db"
    print(f"[EDGE] Decompressing {in_gz.name}...", flush=True)
    decompress_gz_to_db(in_gz, tmp_db)
    try:
        edge_info = build_edge_assets(tmp_db, out_dir, gz_level=args.gzip_level)
        manifest_path = out_dir / "release-manifest.json"
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        else:
            manifest = {"repo": args.repo, "release_tag": args.tag}
        base_dl = f"https://github.com/{args.repo}/releases/download/{args.tag}"
        manifest.update(
            {
                "search_index_url": f"{base_dl}/search-index.db.gz",
                "svgs_bin_url": f"{base_dl}/svgs.bin",
                **edge_info,
            }
        )
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8", newline="\n")
        print("[EDGE] Updated release-manifest.json!", flush=True)
    finally:
        tmp_db.unlink(missing_ok=True)
    return 0


async def cmd_sync_allsvgicons(args: argparse.Namespace) -> int:
    import aiohttp
    from scrape_allsvgicons import (
        ALLSVG_BASE,
        ALLSVG_CDN,
        COLLECTION_ID_BASE,
        ICON_ID_BASE,
        _fetch_text,
        discover_site_architecture,
        parse_pack_metadata,
    )
    from scraper.config import DEFAULT_HEADERS

    work_dir: Path = args.work_dir.resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    db_path = work_dir / "icons-library.db"

    if not db_path.exists() and args.input_gz:
        in_gz = Path(args.input_gz).resolve()
        if in_gz.exists():
            print(f"[ALLSVG-SYNC] Decompressing {in_gz.name} -> {db_path.name}...", flush=True)
            decompress_gz_to_db(in_gz, db_path)

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.executescript(RELEASE_SCHEMA_SQL)

    existing_cols = {
        str(r["slug"]): int(r["collection_id"])
        for r in conn.execute(
            "SELECT collection_id, slug FROM collections WHERE collection_id >= ?",
            (COLLECTION_ID_BASE,),
        ).fetchall()
        if r["slug"]
    }
    max_cid = max([COLLECTION_ID_BASE - 1, *existing_cols.values()])
    max_id_row = conn.execute(
        "SELECT COALESCE(MAX(id), ?) FROM icons WHERE id >= ?",
        (ICON_ID_BASE - 1, ICON_ID_BASE),
    ).fetchone()
    next_icon_id = int(max_id_row[0]) + 1

    new_added = 0
    async with aiohttp.ClientSession(headers=DEFAULT_HEADERS) as session:
        cats, pack_to_cats, all_packs = await discover_site_architecture(session)
        print(f"[ALLSVG-SYNC] Discovered {len(cats)} categories & {len(all_packs)} packs.", flush=True)

        for pack_slug in all_packs:
            if new_added >= args.max_new_icons:
                break

            if pack_slug not in existing_cols:
                max_cid += 1
                existing_cols[pack_slug] = max_cid
                conn.execute(
                    "INSERT OR IGNORE INTO collections(collection_id, slug, name, icon_count) VALUES(?, ?, ?, 0)",
                    (max_cid, pack_slug, slug_to_title(pack_slug)),
                )
                conn.commit()
            cid = existing_cols[pack_slug]

            st, pack_html = await _fetch_text(session, f"{ALLSVG_BASE}/pack/{pack_slug}/")
            if st != 200:
                continue
            meta = parse_pack_metadata(pack_slug, pack_html)
            conn.execute("UPDATE collections SET name = ? WHERE collection_id = ?", (meta["name"], cid))

            existing_slugs = {
                str(r[0])
                for r in conn.execute("SELECT slug FROM icons WHERE collection_id = ?", (cid,)).fetchall()
            }
            site_cats = pack_to_cats.get(pack_slug, [])
            todo = [
                (sc, nm)
                for sc, names in meta["icons_by_subcat"].items()
                for nm in names
                if nm not in existing_slugs
            ]
            if not todo:
                continue

            remaining_budget = max(0, args.max_new_icons - new_added)
            todo = todo[:remaining_budget]
            sem = asyncio.Semaphore(args.concurrency)
            rows_to_insert: list[tuple[Any, ...]] = []

            async def _fetch_one(subcat: str, icon_name: str) -> None:
                nonlocal next_icon_id
                async with sem:
                    url = f"{ALLSVG_CDN}/{pack_slug}/{icon_name}.svg"
                    try:
                        s_st, svg_text = await _fetch_text(session, url, retries=3)
                        if s_st != 200 or not svg_text.strip():
                            return
                        metrics = analyze_svg(svg_text)
                        if not metrics.is_valid:
                            return
                        iid = next_icon_id
                        next_icon_id += 1
                        tags_list = list(
                            dict.fromkeys([*site_cats] + ([subcat] if subcat and subcat != "uncategorized" else []))
                        )
                        raw_bytes = svg_text.encode("utf-8")
                        svg_gz = zlib.compress(raw_bytes, level=6)
                        rows_to_insert.append(
                            (
                                iid,
                                slug_to_title(icon_name) or f"Icon {iid}",
                                icon_name,
                                meta["author"],
                                meta["license"],
                                cid,
                                pack_slug,
                                meta["name"],
                                json.dumps(tags_list, ensure_ascii=False),
                                metrics.view_box,
                                metrics.width,
                                metrics.height,
                                metrics.element_count,
                                json.dumps(metrics.colors),
                                metrics.color_count,
                                1 if metrics.is_multicolor else 0,
                                metrics.style,
                                len(raw_bytes),
                                url,
                                sqlite3.Binary(svg_gz),
                            )
                        )
                    except Exception:
                        pass

            await asyncio.gather(*[_fetch_one(sc, nm) for sc, nm in todo])
            if rows_to_insert:
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, source_url, svg_gz
                    )
                    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows_to_insert,
                )
                conn.commit()
                new_added += len(rows_to_insert)
                print(f"[ALLSVG-SYNC] {pack_slug}: +{len(rows_to_insert)} new icons", flush=True)

    print(f"[ALLSVG-SYNC] Total new allsvgicons added: +{new_added}", flush=True)
    if args.github_output:
        with Path(args.github_output).open("a", encoding="utf-8") as gh_out:
            gh_out.write(f"allsvg_new_icons={new_added}\n")
            if new_added > 0 or args.force_repack:
                gh_out.write("has_changes=true\n")

    if new_added == 0 and not args.force_repack:
        conn.close()
        return 0

    stats = finalize_release_db(conn, args.repo, args.tag, new_icons_added=new_added)
    conn.close()
    write_release_artifacts(db_path, args.out_dir.resolve(), stats, gz_level=args.gzip_level)
    return 0


def main() -> int:
    args = build_parser().parse_args()
    if args.command == "pack":
        return cmd_pack(args)
    if args.command == "sync":
        return asyncio.run(cmd_sync(args))
    if args.command == "edge":
        return cmd_edge(args)
    if args.command == "sync-allsvgicons":
        return asyncio.run(cmd_sync_allsvgicons(args))
    return 1


if __name__ == "__main__":
    sys.exit(main())
