#!/usr/bin/env python3
"""
AllSVGIcons.com Category-Wise & Pack-Wise Scraper (Resumable & Incremental)

Architecture discovered on https://allsvgicons.com/collections/:
  - 36 Site-wide Categories (/collections/<category>/) grouped under:
      By topic, By style, Brands and code, For your stack
  - 289 Icon Packs (/pack/<pack-slug>/) totaling ~598,676 SVG icons
  - Each /pack/<slug>/ page embeds:
      * IconPackViewer Astro island JSON with `iconNamesByCategory` (sub-categories -> icon names)
      * JSON-LD metadata with exact Pack Name, License, and Author
  - Raw SVGs are served from: https://i.allsvgicons.com/<pack-slug>/<icon-name>.svg

Storage & Catalog Integration:
  - Saves SVGs into category-wise + pack-wise folders:
      library/icons/allsvgicons/<primary_category>/<pack_slug>/<icon_slug>__<id>.svg
  - Inserts into the unified `library/catalog.db` (collections + icons + icons_fts)
    using IDs >= 1,000,000 (icons) and >= 100,000 (collections) so they merge
    cleanly with existing icons and are immediately searchable by our MCP & Studio.

Commands:
    discover   Inspect & list all 36 categories and 289 packs (no SVG downloads)
    scrape     Scrape all (or selected) packs with resume & incremental skip
    verify     Verify allsvgicons.com coverage in catalog.db and on disk
"""

from __future__ import annotations

import argparse
import asyncio
import html as html_lib
import json
import re
import signal
import sys
import time
from pathlib import Path
from typing import Any

import aiohttp
from rich.console import Console
from rich.progress import (
    BarColumn,
    MofNCompleteColumn,
    Progress,
    SpinnerColumn,
    TaskProgressColumn,
    TextColumn,
    TimeElapsedColumn,
    TimeRemainingColumn,
)
from rich.table import Table

from scraper.config import DEFAULT_HEADERS, DEFAULT_OUTPUT_DIR, sanitize_slug, slug_to_title
from scraper.database import CatalogDB, utc_now
from scraper.storage import export_manifests, write_svg_batch
from scraper.svg_analyzer import analyze_svg, build_keywords

console = Console()

ALLSVG_BASE = "https://allsvgicons.com"
ALLSVG_CDN = "https://i.allsvgicons.com"
COLLECTION_ID_BASE = 100_000
ICON_ID_BASE = 1_000_000

_SIDEBAR_PACK_LIST_RE = re.compile(r'<ul id="sidebar-pack-list">.*?</ul>', re.DOTALL)
_ISLAND_RE = re.compile(
    r'<astro-island[^>]*component-url="/_astro/IconPackViewer[^"]*"[^>]*props="([^"]*)"',
    re.DOTALL,
)
_JSON_LD_RE = re.compile(r'<script type="application/ld\+json">(.*?)</script>', re.DOTALL)


def _install_sigint_handler(loop: asyncio.AbstractEventLoop, stop_event: asyncio.Event) -> None:
    state = {"triggered": False}

    def _on_sigint(_signum: int, _frame: Any) -> None:
        if not state["triggered"]:
            state["triggered"] = True
            console.print(
                "\n[bold yellow]Ctrl+C received — finishing current pack batch and saving checkpoint...[/]"
            )
            loop.call_soon_threadsafe(stop_event.set)
        else:
            console.print("\n[bold red]Force exiting immediately.[/]")
            raise KeyboardInterrupt

    signal.signal(signal.SIGINT, _on_sigint)


async def _fetch_text(
    session: aiohttp.ClientSession,
    url: str,
    retries: int = 4,
) -> tuple[int, str]:
    last_err = ""
    for attempt in range(1, retries + 1):
        try:
            async with session.get(url, timeout=aiohttp.ClientTimeout(total=25)) as resp:
                text = await resp.text(errors="replace")
                if resp.status == 200:
                    return 200, text
                if resp.status == 404:
                    return 404, ""
                if resp.status in (429, 500, 502, 503, 504):
                    last_err = f"HTTP {resp.status}"
                    await asyncio.sleep(min(1.5 * (2 ** (attempt - 1)), 20.0))
                    continue
                return resp.status, text
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            last_err = f"{type(exc).__name__}: {exc}"
            if attempt < retries:
                await asyncio.sleep(min(1.0 * (2 ** (attempt - 1)), 15.0))
    raise RuntimeError(f"Failed {url}: {last_err}")


def parse_pack_metadata(pack_slug: str, html_text: str) -> dict[str, Any]:
    """Extract pack display name, license, author, and iconNamesByCategory from /pack/<slug>/."""
    pack_name = slug_to_title(pack_slug)
    license_val: str | None = None
    author: str | None = None

    for ld_raw in _JSON_LD_RE.findall(html_text):
        try:
            ld = json.loads(ld_raw)
        except Exception:
            continue
        graph = ld.get("@graph") if isinstance(ld, dict) else None
        if isinstance(graph, list):
            for node in graph:
                if not isinstance(node, dict):
                    continue
                if node.get("@type") == "CollectionPage" and node.get("name"):
                    pack_name = str(node["name"]).strip()
                desc = str(node.get("description") or "")
                if desc:
                    m_lic = re.search(r"(?:^|\.\s+)([^.]+?)\s+licensed\.", desc)
                    if m_lic and not license_val:
                        license_val = m_lic.group(1).strip()
                    m_auth = re.search(r"Designed by ([^.]+)\.", desc)
                    if m_auth and not author:
                        author = m_auth.group(1).strip()

    categories_map: dict[str, list[str]] = {}
    m_isl = _ISLAND_RE.search(html_text)
    if m_isl:
        props = json.loads(html_lib.unescape(m_isl.group(1)))
        raw_by_cat = props.get("iconNamesByCategory", [0, {}])
        cat_dict = raw_by_cat[1] if isinstance(raw_by_cat, list) and len(raw_by_cat) > 1 else {}
        if isinstance(cat_dict, dict):
            for subcat, packed_val in cat_dict.items():
                names_csv = (
                    packed_val[1]
                    if isinstance(packed_val, list) and len(packed_val) > 1
                    else packed_val
                )
                if isinstance(names_csv, str) and names_csv.strip():
                    names = [n.strip() for n in names_csv.split(",") if n.strip()]
                    if names:
                        categories_map[str(subcat).strip()] = names

    return {
        "slug": pack_slug,
        "name": pack_name,
        "license": license_val,
        "author": author,
        "icons_by_subcat": categories_map,
    }


async def discover_site_architecture(
    session: aiohttp.ClientSession,
) -> tuple[list[str], dict[str, list[str]], list[str]]:
    """Fetch /collections/ and all /collections/<cat>/ pages to map categories <-> packs."""
    st, col_html = await _fetch_text(session, f"{ALLSVG_BASE}/collections/")
    if st != 200:
        raise RuntimeError(f"Failed to load /collections/ (HTTP {st})")

    no_sb = _SIDEBAR_PACK_LIST_RE.sub("", col_html)
    categories = sorted(set(re.findall(r'href="/collections/([^/"]+)/"', no_sb)))
    packs = sorted(set(re.findall(r'href="/pack/([^/"]+)/"', col_html)))

    pack_to_cats: dict[str, list[str]] = {p: [] for p in packs}
    sem = asyncio.Semaphore(12)

    async def _fetch_cat(cat: str) -> None:
        async with sem:
            c_st, c_html = await _fetch_text(session, f"{ALLSVG_BASE}/collections/{cat}/")
            if c_st != 200:
                return
            c_no_sb = _SIDEBAR_PACK_LIST_RE.sub("", c_html)
            c_packs = sorted(set(re.findall(r'href="/pack/([^/"]+)/"', c_no_sb)))
            for p in c_packs:
                if p in pack_to_cats and cat not in pack_to_cats[p]:
                    pack_to_cats[p].append(cat)

    await asyncio.gather(*[_fetch_cat(c) for c in categories])
    return categories, pack_to_cats, packs


def _ensure_allsvg_collection_ids(
    db: CatalogDB,
    packs: list[str],
    pack_to_cats: dict[str, list[str]],
) -> dict[str, int]:
    """Return stable {pack_slug: collection_id} mapping, allocating IDs >= 100,000 for new packs."""
    existing_rows = db.conn.execute(
        "SELECT collection_id, slug FROM collections WHERE collection_id >= ?",
        (COLLECTION_ID_BASE,),
    ).fetchall()
    slug_to_cid: dict[str, int] = {
        str(r["slug"]): int(r["collection_id"]) for r in existing_rows if r["slug"]
    }
    max_cid = max([COLLECTION_ID_BASE - 1, *slug_to_cid.values()])

    now = utc_now()
    for p in packs:
        if p not in slug_to_cid:
            max_cid += 1
            cid = max_cid
            slug_to_cid[p] = cid
            cats = pack_to_cats.get(p, [])
            primary_cat = sanitize_slug(cats[0], fallback="general", max_len=40) if cats else "general"
            folder_rel = f"icons/allsvgicons/{primary_cat}/{sanitize_slug(p, fallback='pack', max_len=60)}"
            db.conn.execute(
                """
                INSERT OR IGNORE INTO collections(
                    collection_id, slug, name, folder_relpath,
                    sample_icon_id, sample_icon_slug, icon_count, enriched, updated_at
                )
                VALUES(?, ?, ?, ?, NULL, NULL, 0, 1, ?)
                """,
                (cid, p, slug_to_title(p), folder_rel, now),
            )
    db.conn.commit()
    return slug_to_cid


async def cmd_discover(args: argparse.Namespace) -> int:
    async with aiohttp.ClientSession(headers=DEFAULT_HEADERS) as session:
        console.print("[cyan]Discovering allsvgicons.com categories & packs...[/]")
        cats, pack_to_cats, packs = await discover_site_architecture(session)

        table = Table(title=f"AllSVGIcons.com Architecture ({len(cats)} Categories, {len(packs)} Packs)")
        table.add_column("Category", style="bold cyan")
        table.add_column("Mapped Packs", style="green", justify="right")
        table.add_column("Sample Packs", style="dim")

        for c in cats:
            c_packs = [p for p, pcats in pack_to_cats.items() if c in pcats]
            table.add_row(c, str(len(c_packs)), ", ".join(c_packs[:6]))
        console.print(table)
    return 0


async def cmd_scrape(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    db = CatalogDB(output_dir / "catalog.db")

    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    _install_sigint_handler(loop, stop_event)

    try:
        connector = aiohttp.TCPConnector(
            limit=args.concurrency * 2,
            limit_per_host=args.concurrency * 2,
            ttl_dns_cache=300,
        )
        async with aiohttp.ClientSession(headers=DEFAULT_HEADERS, connector=connector) as session:
            console.print("[cyan]Mapping allsvgicons.com categories & packs...[/]")
            cats, pack_to_cats, all_packs = await discover_site_architecture(session)
            slug_to_cid = _ensure_allsvg_collection_ids(db, all_packs, pack_to_cats)

            # Filter packs if requested
            target_packs = all_packs
            if args.packs:
                wanted = {p.strip().lower() for p in args.packs.split(",") if p.strip()}
                target_packs = [p for p in all_packs if p.lower() in wanted]
            elif args.category:
                wanted_cat = args.category.strip().lower()
                target_packs = [p for p in all_packs if wanted_cat in pack_to_cats.get(p, [])]

            if args.max_packs:
                target_packs = target_packs[: args.max_packs]

            console.print(
                f"[bold green]Found {len(cats)} categories & {len(all_packs)} packs; "
                f"processing {len(target_packs)} pack(s) with concurrency={args.concurrency}...[/]"
            )

            # Next available icon ID >= 1,000,000
            max_id_row = db.conn.execute(
                "SELECT COALESCE(MAX(id), ?) FROM icons WHERE id >= ?",
                (ICON_ID_BASE - 1, ICON_ID_BASE),
            ).fetchone()
            next_icon_id = int(max_id_row[0]) + 1

            total_saved = 0
            total_skipped_existing = 0
            total_failed = 0
            is_tty = sys.stdout.isatty()

            for idx, pack_slug in enumerate(target_packs, 1):
                if stop_event.is_set():
                    break

                cid = slug_to_cid[pack_slug]
                st, pack_html = await _fetch_text(session, f"{ALLSVG_BASE}/pack/{pack_slug}/")
                if st != 200:
                    console.print(f"[red]Skipping pack {pack_slug}: HTTP {st}[/]")
                    continue

                meta = parse_pack_metadata(pack_slug, pack_html)
                site_cats = pack_to_cats.get(pack_slug, [])
                primary_cat = (
                    sanitize_slug(site_cats[0], fallback="general", max_len=40)
                    if site_cats
                    else "general"
                )
                folder_rel = (
                    f"icons/allsvgicons/{primary_cat}/"
                    f"{sanitize_slug(pack_slug, fallback='pack', max_len=60)}"
                )

                # Update collection metadata with real name & folder
                db.conn.execute(
                    """
                    UPDATE collections
                    SET name = ?, folder_relpath = ?, updated_at = ?
                    WHERE collection_id = ?
                    """,
                    (meta["name"], folder_rel, utc_now(), cid),
                )
                db.conn.commit()

                # Check already-scraped icon slugs in this pack for instant resume
                existing_slugs = {
                    str(r[0])
                    for r in db.conn.execute(
                        "SELECT slug FROM icons WHERE collection_id = ?", (cid,)
                    ).fetchall()
                }

                # Flatten (subcat, icon_name) pairs skipping already-saved icons
                todo_items: list[tuple[str, str]] = []
                for subcat, names in meta["icons_by_subcat"].items():
                    for name in names:
                        if name in existing_slugs:
                            total_skipped_existing += 1
                            continue
                        todo_items.append((subcat, name))

                if not todo_items:
                    if idx % 25 == 0 or len(target_packs) <= 20:
                        print(
                            f"[ALLSVG] ({idx}/{len(target_packs)}) {pack_slug}: already up-to-date",
                            flush=True,
                        )
                    continue

                if args.max_icons_per_pack:
                    todo_items = todo_items[: args.max_icons_per_pack]

                print(
                    f"[ALLSVG] ({idx}/{len(target_packs)}) {meta['name']} ({pack_slug}) "
                    f"| cats={site_cats or ['general']} | downloading {len(todo_items):,} new icons...",
                    flush=True,
                )

                sem = asyncio.Semaphore(args.concurrency)
                pack_saved = 0
                pack_failed = 0
                batch_rows: list[dict[str, Any]] = []
                batch_files: list[tuple[str, str]] = []
                now = utc_now()

                progress = Progress(
                    SpinnerColumn(),
                    TextColumn("[bold cyan]{task.description}"),
                    BarColumn(),
                    MofNCompleteColumn(),
                    TaskProgressColumn(),
                    TimeElapsedColumn(),
                    console=console,
                    disable=not is_tty,
                )

                async def fetch_and_prepare(subcat: str, icon_name: str) -> None:
                    nonlocal next_icon_id, pack_saved, pack_failed, total_saved, total_failed
                    if stop_event.is_set():
                        return
                    async with sem:
                        url = f"{ALLSVG_CDN}/{pack_slug}/{icon_name}.svg"
                        try:
                            svg_st, svg_text = await _fetch_text(session, url, retries=3)
                            if svg_st != 200 or not svg_text.strip():
                                pack_failed += 1
                                total_failed += 1
                                return
                            metrics = analyze_svg(svg_text)
                            if not metrics.is_valid:
                                pack_failed += 1
                                total_failed += 1
                                return

                            icon_id = next_icon_id
                            next_icon_id += 1

                            clean_slug = sanitize_slug(icon_name, fallback=f"icon-{icon_id}", max_len=70)
                            title = slug_to_title(icon_name) or f"Icon {icon_id}"

                            tags_list = list(dict.fromkeys(
                                [*site_cats] + ([subcat] if subcat and subcat != "uncategorized" else [])
                            ))
                            keywords = build_keywords(
                                title, icon_name, meta["name"], tags_list, meta["author"]
                            )
                            filename = f"{clean_slug}__{icon_id}.svg"
                            rel_path = f"{folder_rel}/{filename}"

                            batch_files.append((rel_path, svg_text))
                            batch_rows.append(
                                {
                                    "id": icon_id,
                                    "title": title,
                                    "slug": icon_name,
                                    "author": meta["author"],
                                    "license": meta["license"],
                                    "collection_id": cid,
                                    "collection_slug": pack_slug,
                                    "collection_name": meta["name"],
                                    "tags": json.dumps(tags_list, ensure_ascii=False),
                                    "keywords": keywords,
                                    "view_box": metrics.view_box,
                                    "width": metrics.width,
                                    "height": metrics.height,
                                    "element_count": metrics.element_count,
                                    "colors": json.dumps(metrics.colors),
                                    "color_count": metrics.color_count,
                                    "is_multicolor": 1 if metrics.is_multicolor else 0,
                                    "style": metrics.style,
                                    "byte_size": metrics.byte_size,
                                    "sha256": metrics.sha256,
                                    "file_path": rel_path,
                                    "source_url": url,
                                    "page_number": 0,
                                    "scraped_at": now,
                                }
                            )
                            pack_saved += 1
                            total_saved += 1
                        except Exception:
                            pack_failed += 1
                            total_failed += 1

                def flush_batch() -> None:
                    if not batch_rows:
                        return
                    write_svg_batch(output_dir, batch_files)
                    with db.conn:
                        db.conn.executemany(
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
                            """,
                            batch_rows,
                        )
                        db.mark_fts_dirty()
                    batch_rows.clear()
                    batch_files.clear()

                with progress:
                    tid = progress.add_task(f"Pack {pack_slug}", total=len(todo_items))
                    # Process in chunks of 500 so checkpoints commit frequently
                    for c_start in range(0, len(todo_items), 500):
                        if stop_event.is_set():
                            break
                        chunk = todo_items[c_start : c_start + 500]
                        await asyncio.gather(*[fetch_and_prepare(sc, nm) for sc, nm in chunk])
                        flush_batch()
                        progress.update(tid, advance=len(chunk))

                print(
                    f"[ALLSVG] ({idx}/{len(target_packs)}) {pack_slug}: "
                    f"+{pack_saved:,} saved, {pack_failed} fail",
                    flush=True,
                )

            db.refresh_collection_counts()
            db.conn.commit()
            console.print(
                f"\n[bold green]AllSVGIcons run complete:[/] +{total_saved:,} new icons saved, "
                f"{total_skipped_existing:,} already existed, {total_failed:,} failed."
            )

            if total_saved > 0 and not args.no_export:
                console.print("[cyan]Rebuilding FTS5 index & updating manifests...[/]")
                export_manifests(db, output_dir)
                console.print("[bold green]FTS5 & manifests updated![/]")

            return 0 if total_failed == 0 else 1
    finally:
        db.close()


def cmd_verify(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}[/]")
        return 1
    db = CatalogDB(db_path)
    try:
        cols = db.conn.execute(
            "SELECT COUNT(*) FROM collections WHERE collection_id >= ? AND icon_count > 0",
            (COLLECTION_ID_BASE,),
        ).fetchone()[0]
        icons = db.conn.execute(
            "SELECT COUNT(*) FROM icons WHERE id >= ?", (ICON_ID_BASE,)
        ).fetchone()[0]
        console.print(
            f"[bold green]AllSVGIcons.com in catalog.db:[/] {icons:,} icons across {cols:,} packs."
        )
        return 0
    finally:
        db.close()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="scrape_allsvgicons.py",
        description="Scrape & organize allsvgicons.com categories and packs into our unified MCP library.",
    )
    p.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("discover", help="List all 36 categories and 289 packs on allsvgicons.com")

    p_scr = sub.add_parser("scrape", help="Scrape all or selected packs with resume & incremental skip")
    p_scr.add_argument("-c", "--concurrency", type=int, default=24, help="Concurrent CDN requests (default: 24)")
    p_scr.add_argument("--packs", type=str, default=None, help="Comma-separated pack slugs (e.g. 'akar-icons,lucide')")
    p_scr.add_argument("--category", type=str, default=None, help="Only scrape packs in this category (e.g. 'brands')")
    p_scr.add_argument("--max-packs", type=int, default=None, help="Optional cap on packs to process")
    p_scr.add_argument("--max-icons-per-pack", type=int, default=None, help="Optional cap on icons per pack (for testing)")
    p_scr.add_argument("--no-export", action="store_true", help="Skip FTS5 rebuild & manifest export")

    sub.add_parser("verify", help="Verify allsvgicons.com counts in catalog.db")
    return p


def main() -> int:
    args = build_parser().parse_args()
    if args.command == "discover":
        return asyncio.run(cmd_discover(args))
    if args.command == "scrape":
        return asyncio.run(cmd_scrape(args))
    if args.command == "verify":
        return cmd_verify(args)
    return 1


if __name__ == "__main__":
    sys.exit(main())
