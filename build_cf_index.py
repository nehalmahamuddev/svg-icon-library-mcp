#!/usr/bin/env python3
"""
Build ultra-fast, HTTP-Range-addressable Cloudflare Workers Edge Index (`cf-index.bin` + `cf-dir.json`)
from `search-index.db.gz` (or `search-index.db`).

Why this format:
  - Works on Cloudflare Workers Free Plan (10 ms CPU, 128 MB RAM, 100k req/day) with ZERO D1 write limits
    and ZERO R2 credit card requirement!
  - Packs 512 inverted search token shards + ~627 metadata shards (1000 icons/shard) +
    collections index + 256 collection-to-icon shards + stats into ONE binary file (`cf-index.bin`),
    each shard zlib-compressed (<30 KB) and indexed by `[offset, length]` in `cf-dir.json` (~30 KB).
  - Worker fetches only the exact 10-40 KB shard needed via HTTP 206 Range and caches it in Cloudflare Edge Cache!
"""

from __future__ import annotations

import argparse
from collections import defaultdict
import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import sys
import time
import zlib
from pathlib import Path
from typing import Any

TOKEN_BUCKETS = 512
COL_BUCKETS = 256
META_SHARD_SIZE = 1000
MAX_POSTINGS_PER_TOKEN = 1500
TOKEN_RE = re.compile(r"[a-z0-9]+")


def fnv1a_32(text: str) -> int:
    """Exact same 32-bit FNV-1a hash implemented in Cloudflare Worker JS."""
    h = 0x811C9DC5
    for b in text.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def tokenize(text: str) -> list[str]:
    return [tok for tok in TOKEN_RE.findall(text.lower()) if len(tok) >= 2]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def build_cloudflare_index(
    search_db_path: Path,
    out_dir: Path,
    repo: str,
    tag: str = "latest",
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    bin_path = out_dir / "cf-index.bin"
    dir_path = out_dir / "cf-dir.json"

    t0 = time.perf_counter()
    conn = sqlite3.connect(str(search_db_path))
    conn.row_factory = sqlite3.Row

    # 1. Load metadata & collections
    meta_map = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM meta").fetchall()}
    col_rows = conn.execute(
        "SELECT collection_id, slug, name, icon_count FROM collections WHERE icon_count > 0 ORDER BY icon_count DESC"
    ).fetchall()
    collections_list = [
        [int(r["collection_id"]), r["slug"] or "", r["name"] or f"Collection {r['collection_id']}", int(r["icon_count"])]
        for r in col_rows
    ]
    col_name_map = {c[0]: (c[1], c[2]) for c in collections_list}

    lic_rows = conn.execute(
        """
        SELECT license, COUNT(*) AS count
        FROM icons
        WHERE license IS NOT NULL AND license != ''
        GROUP BY license
        ORDER BY count DESC
        """
    ).fetchall()
    licenses_list = [{"name": r["license"], "count": int(r["count"])} for r in lic_rows]

    style_rows = conn.execute("SELECT style, COUNT(*) AS c FROM icons GROUP BY style").fetchall()
    styles_map = {r["style"]: int(r["c"]) for r in style_rows}

    # 2. Stream all 532,494 icons (ORDER BY id DESC so newest icons are always first!)
    print("[CF-IDX] Scanning icons to build sharded metadata & inverted token index...", flush=True)
    meta_shards: dict[int, list[list[Any]]] = defaultdict(list)
    col_icons: dict[int, list[int]] = defaultdict(list)
    # token -> [title_exact_ids, other_ids]
    token_title: dict[str, list[int]] = defaultdict(list)
    token_other: dict[str, list[int]] = defaultdict(list)

    total_icons = 0
    max_icon_id = 0
    latest_ids: list[int] = []

    cur = conn.execute(
        """
        SELECT
            id, title, slug, author, license,
            collection_id, tags, style, view_box, color_count,
            byte_size, svg_offset, svg_len
        FROM icons
        ORDER BY id DESC
        """
    )

    while True:
        rows = cur.fetchmany(10000)
        if not rows:
            break
        for r in rows:
            iid = int(r["id"])
            if total_icons == 0:
                max_icon_id = iid
            total_icons += 1
            if len(latest_ids) < 2000:
                latest_ids.append(iid)

            title = r["title"] or ""
            slug = r["slug"] or ""
            author = r["author"] or ""
            lic = r["license"] or ""
            cid = int(r["collection_id"]) if r["collection_id"] is not None else 0
            tags_raw = r["tags"] or "[]"
            style = r["style"] or "unknown"
            vb = r["view_box"] or ""
            cc = int(r["color_count"] or 0)
            bsz = int(r["byte_size"] or 0)
            off = int(r["svg_offset"])
            slen = int(r["svg_len"])

            shard_id = iid // META_SHARD_SIZE
            # Compact tuple: [id, title, slug, author, license, cid, style, vb, color_count, byte_size, off, slen]
            meta_shards[shard_id].append(
                [iid, title, slug, author, lic, cid, style, vb, cc, bsz, off, slen]
            )

            if cid:
                col_icons[cid].append(iid)

            # Index tokens: prioritize title tokens, then slug/collection/tags/author tokens
            t_seen: set[str] = set()
            for tok in tokenize(title):
                if tok not in t_seen:
                    t_seen.add(tok)
                    lst = token_title[tok]
                    if len(lst) < MAX_POSTINGS_PER_TOKEN:
                        lst.append(iid)

            col_slug, col_name = col_name_map.get(cid, ("", "")) if cid else ("", "")
            extra_text = f"{slug} {col_name} {tags_raw} {author}"
            for tok in tokenize(extra_text):
                if tok not in t_seen:
                    t_seen.add(tok)
                    lst = token_other[tok]
                    if len(lst) < MAX_POSTINGS_PER_TOKEN:
                        lst.append(iid)

    conn.close()
    print(
        f"[CF-IDX] Scanned {total_icons:,} icons | {len(meta_shards)} meta shards | "
        f"{len(token_title) + len(token_other):,} raw token lists. Packing cf-index.bin...",
        flush=True,
    )

    # 3. Group token postings into 512 FNV-1a buckets
    token_buckets: list[dict[str, list[int]]] = [{} for _ in range(TOKEN_BUCKETS)]
    all_tokens = set(token_title.keys()) | set(token_other.keys())
    for tok in all_tokens:
        merged = token_title.get(tok, [])
        if len(merged) < MAX_POSTINGS_PER_TOKEN:
            other = token_other.get(tok, [])
            if other:
                merged = merged + other[: MAX_POSTINGS_PER_TOKEN - len(merged)]
        b = fnv1a_32(tok) % TOKEN_BUCKETS
        token_buckets[b][tok] = merged

    # 4. Group collection icon IDs into 256 buckets
    col_buckets: list[dict[str, list[int]]] = [{} for _ in range(COL_BUCKETS)]
    for cid, ids in col_icons.items():
        b = cid % COL_BUCKETS
        col_buckets[b][str(cid)] = ids

    # 5. Write every shard zlib-compressed sequentially into cf-index.bin and record [offset, length]
    entries: dict[str, list[int]] = {}
    offset = 0

    def write_shard(bin_f: Any, key: str, obj: Any) -> None:
        nonlocal offset
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        comp = zlib.compress(raw, level=6)
        bin_f.write(comp)
        entries[key] = [offset, len(comp)]
        offset += len(comp)

    stats_obj = {
        "mode": "cloudflare-edge-range",
        "repo": repo,
        "release_tag": tag,
        "total_icons": total_icons,
        "total_collections": len(collections_list),
        "max_icon_id": max_icon_id,
        "styles": styles_map,
        "built_at": meta_map.get("built_at"),
    }

    with bin_path.open("wb") as bin_f:
        write_shard(bin_f, "stats", stats_obj)
        write_shard(bin_f, "licenses", licenses_list)
        write_shard(bin_f, "collections", collections_list)
        write_shard(bin_f, "latest_ids", latest_ids)

        for shard_id in sorted(meta_shards.keys()):
            write_shard(bin_f, f"m/{shard_id}", meta_shards[shard_id])

        for b in range(TOKEN_BUCKETS):
            if token_buckets[b]:
                write_shard(bin_f, f"t/{b}", token_buckets[b])

        for b in range(COL_BUCKETS):
            if col_buckets[b]:
                write_shard(bin_f, f"c/{b}", col_buckets[b])

    bin_size = bin_path.stat().st_size
    bin_sha = sha256_file(bin_path)

    directory = {
        "v": 1,
        "repo": repo,
        "tag": tag,
        "token_buckets": TOKEN_BUCKETS,
        "col_buckets": COL_BUCKETS,
        "meta_shard_size": META_SHARD_SIZE,
        "meta_shard_ids": sorted(meta_shards.keys(), reverse=True),
        "total_icons": total_icons,
        "total_collections": len(collections_list),
        "max_icon_id": max_icon_id,
        "built_at": meta_map.get("built_at"),
        "bin_bytes": bin_size,
        "bin_sha256": bin_sha,
        "entries": entries,
    }
    dir_raw = json.dumps(directory, separators=(",", ":")).encode("utf-8")
    dir_path.write_bytes(dir_raw)

    dt = time.perf_counter() - t0
    max_shard = max(v[1] for v in entries.values())
    print(
        f"[CF-IDX] Done in {dt:.1f}s | cf-index.bin: {bin_size/(1024*1024):.2f} MB "
        f"| cf-dir.json: {len(dir_raw)/1024:.1f} KB | shards={len(entries)} | max_shard={max_shard/1024:.1f} KB",
        flush=True,
    )
    return {
        "cf_index_bin_bytes": bin_size,
        "cf_index_bin_sha256": bin_sha,
        "cf_dir_bytes": len(dir_raw),
    }


def main() -> int:
    p = argparse.ArgumentParser(description="Build Cloudflare Edge Range Index from search-index.db.gz")
    p.add_argument("--search-db-gz", type=Path, default=Path("release_artifacts/search-index.db.gz"))
    p.add_argument("--out-dir", type=Path, default=Path("release_artifacts"))
    p.add_argument("--repo", type=str, default="nehalmahamuddev/svg-icon-library-mcp")
    p.add_argument("--tag", type=str, default="latest")
    args = p.parse_args()

    out_dir = args.out_dir.resolve()
    tmp_db = out_dir / "_tmp_search.db"
    print(f"[CF-IDX] Decompressing {args.search_db_gz}...", flush=True)
    with gzip.open(args.search_db_gz, "rb") as src, tmp_db.open("wb") as dst:
        shutil.copyfileobj(src, dst, length=1024 * 1024)
    try:
        info = build_cloudflare_index(tmp_db, out_dir, args.repo, args.tag)
        # Update release-manifest.json if present
        mpath = out_dir / "release-manifest.json"
        if mpath.exists():
            m = json.loads(mpath.read_text(encoding="utf-8"))
            base_dl = f"https://github.com/{args.repo}/releases/download/{args.tag}"
            m.update(
                {
                    "cf_index_bin_url": f"{base_dl}/cf-index.bin",
                    "cf_dir_url": f"{base_dl}/cf-dir.json",
                    **info,
                }
            )
            mpath.write_text(json.dumps(m, indent=2), encoding="utf-8", newline="\n")
    finally:
        tmp_db.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
