#!/usr/bin/env python3
"""
ItsHover.com animated icon pack scraper & organizer (MCP-ready).

ItsHover (https://www.itshover.com) is an Apache-2.0 React/Motion animated icon
library. The public detail pages SSR-render each icon's initial-state SVG, which
we extract, normalize into clean standalone SVG files, and store into the unified
`library/` catalog as a new collection (`itshover`).

Commands:
    discover    List all icon slugs found on itshover.com (no writes)
    scrape      Download all icons into library/ (files + catalog.db + manifests)
    verify      Verify files, DB rows, manifests & XML integrity for itshover
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path
from typing import Any

import aiohttp
from lxml import etree
from rich.console import Console
from rich.table import Table

from scraper.config import DEFAULT_HEADERS, DEFAULT_OUTPUT_DIR, sanitize_slug, slug_to_title
from scraper.database import CatalogDB, utc_now
from scraper.storage import export_manifests, write_svg_batch
from scraper.svg_analyzer import analyze_svg, build_keywords
from scraper.itshover_animation import animate_svg

console = Console()

ITSHOVER_BASE = "https://www.itshover.com"
ITSHOVER_INDEX_URL = f"{ITSHOVER_BASE}/icons"
ITSHOVER_MD_URL = f"{ITSHOVER_BASE}/icons.md"
ITSHOVER_DETAIL_URL = f"{ITSHOVER_BASE}/icons/{{slug}}"
ITSHOVER_REGISTRY_URL = f"{ITSHOVER_BASE}/r/{{slug}}.json"

COLLECTION_SLUG = "itshover"
COLLECTION_NAME = "Its Hover Icons"
COLLECTION_FOLDER = "icons/itshover/itshover"
COLLECTION_ID_BASE = 100_000
COLLECTION_ID_PREFERRED = 100_289
ICON_ID_BASE = 2_000_000
AUTHOR = "itshover"
LICENSE = "Apache"
EXPECTED_ICON_COUNT = 263

_JSON_LD_RE = re.compile(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', re.DOTALL)
_SVG_OPEN_RE = re.compile(r"<svg\b", re.IGNORECASE)
_SVG_TOKEN_RE = re.compile(r"<svg\b[^>]*>|</svg\s*>", re.IGNORECASE)
_HREF_SLUG_RE = re.compile(r'href="/icons/([a-z0-9][a-z0-9-]*)"')
_MD_CATEGORY_RE = re.compile(r"/icons/category/([a-z0-9][a-z0-9-]*)")
_ID_SAFE_RE = re.compile(r"[^A-Za-z0-9_-]+")


# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------

async def _fetch_text(
    session: aiohttp.ClientSession,
    url: str,
    retries: int = 4,
) -> tuple[int, str]:
    last_err = ""
    for attempt in range(1, retries + 1):
        try:
            async with session.get(url, timeout=aiohttp.ClientTimeout(total=30)) as resp:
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


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------

def parse_icon_slugs_from_index(html_text: str) -> list[str]:
    """Extract all icon slugs from the /icons page JSON-LD ItemList."""
    slugs: list[str] = []
    seen: set[str] = set()

    for ld_raw in _JSON_LD_RE.findall(html_text):
        try:
            data = json.loads(ld_raw)
        except Exception:
            continue
        nodes = data if isinstance(data, list) else [data]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            main = node.get("mainEntity")
            if isinstance(main, dict):
                items = main.get("itemListElement") or []
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    url = str(item.get("url") or item.get("item") or "")
                    m = re.search(r"/icons/([a-z0-9][a-z0-9-]*)/?$", url)
                    if m:
                        slug = m.group(1)
                        if slug not in seen:
                            seen.add(slug)
                            slugs.append(slug)

    if not slugs:
        # Fallback: raw href scan, filtering out site routes.
        bad = {"categories", "category"}
        for m in _HREF_SLUG_RE.finditer(html_text):
            slug = m.group(1)
            if slug not in bad and slug not in seen:
                seen.add(slug)
                slugs.append(slug)

    return sorted(slugs)


async def discover_categories(
    session: aiohttp.ClientSession,
    slugs: list[str],
) -> dict[str, list[str]]:
    """Return {icon_slug: [category_label, ...]} using /icons.md + category pages."""
    slug_set = set(slugs)
    icon_cats: dict[str, list[str]] = {s: [] for s in slugs}
    try:
        st, md = await _fetch_text(session, ITSHOVER_MD_URL)
        if st != 200:
            return icon_cats
    except Exception:
        return icon_cats

    cat_slugs = sorted(set(_MD_CATEGORY_RE.findall(md)))
    for cat in cat_slugs:
        try:
            st, html_text = await _fetch_text(session, f"{ITSHOVER_BASE}/icons/category/{cat}")
            if st != 200:
                continue
            label = slug_to_title(cat)
            for s in sorted(set(_HREF_SLUG_RE.findall(html_text)) & slug_set):
                if label not in icon_cats[s]:
                    icon_cats[s].append(label)
        except Exception as exc:
            console.print(f"[yellow]category {cat} skipped: {exc}[/]")
    return icon_cats


# ---------------------------------------------------------------------------
# SVG extraction & normalization
# ---------------------------------------------------------------------------

def _extract_balanced_svg(html_text: str, start: int) -> str | None:
    """Extract substring from `<svg` at start through its matching `</svg>`."""
    depth = 0
    for m in _SVG_TOKEN_RE.finditer(html_text, start):
        token = m.group(0)
        if token.startswith("</"):
            depth -= 1
        else:
            if token.endswith("/>"):
                # Self-closing root svg (unlikely)
                if depth == 0:
                    return html_text[start:m.end()]
                continue
            depth += 1
        if depth == 0:
            return html_text[start:m.end()]
    return None


def extract_hero_svg(html_text: str) -> str | None:
    """Locate and extract the SSR-rendered hero icon SVG from a detail page.

    The hero preview is rendered at width="120" (and height="120") immediately
    before the page's <h1> title. Falls back to the nearest cursor-pointer svg.
    """
    h1_pos = html_text.find("<h1")
    limit = h1_pos if h1_pos > 0 else len(html_text)

    candidates = [m.start() for m in _SVG_OPEN_RE.finditer(html_text, 0, limit)]
    chosen: int | None = None
    for pos in reversed(candidates):
        tag_end = html_text.find(">", pos)
        if tag_end < 0:
            continue
        open_tag = html_text[pos : tag_end + 1]
        if 'width="120"' in open_tag or "width='120'" in open_tag:
            chosen = pos
            break

    if chosen is None:
        for pos in reversed(candidates):
            tag_end = html_text.find(">", pos)
            if tag_end < 0:
                continue
            open_tag = html_text[pos : tag_end + 1]
            if re.search(r'\bwidth\s*=\s*"(1[0-9]{2}|[2-9][0-9]{2})"', open_tag) and "cursor-pointer" in open_tag:
                chosen = pos
                break

    if chosen is None:
        return None
    return _extract_balanced_svg(html_text, chosen)


def normalize_svg(raw_svg: str) -> str:
    """Normalize SSR-rendered SVG into a clean standalone SVG document."""
    parser = etree.XMLParser(recover=False, remove_blank_text=True, resolve_entities=False)
    try:
        root = etree.fromstring(raw_svg.strip().encode("utf-8"), parser=parser)
    except etree.XMLSyntaxError as exc:
        # Fallback: tolerant parse (some SSR output can contain HTML entities)
        parser = etree.XMLParser(recover=True, remove_blank_text=True, resolve_entities=False)
        root = etree.fromstring(raw_svg.strip().encode("utf-8"), parser=parser)
        if root is None:
            raise ValueError(f"Unparseable SVG: {exc}") from exc

    # If the parsed root is not <svg> (unexpected wrapper), find the first svg.
    if etree.QName(root).localname != "svg":
        svg_el = root.find(".//{http://www.w3.org/2000/svg}svg")
        if svg_el is None:
            raise ValueError("No <svg> element in extracted markup")
        root = svg_el

    # Keep classes, inline styles and transform-origin: they carry authored
    # animation geometry and animation selectors rely on class names.
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        attrib = el.attrib
        # Drop HTML-only attributes that don't belong in standalone SVG.
        for junk in ("tabindex", "data-slot"):
            attrib.pop(junk, None)

    # Sanitize ids (e.g. React useId values) and rewrite url(#id)/href refs.
    ns = "http://www.w3.org/2000/svg"
    id_map: dict[str, str] = {}
    used: set[str] = set()
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        old_id = el.attrib.get("id")
        if old_id is not None:
            cleaned = _ID_SAFE_RE.sub("-", old_id).strip("-") or "id"
            if not re.match(r"^[A-Za-z_]", cleaned):
                cleaned = f"id-{cleaned}"
            candidate = cleaned
            n = 2
            while candidate in used:
                candidate = f"{cleaned}-{n}"
                n += 1
            used.add(candidate)
            id_map[old_id] = candidate
            el.attrib["id"] = candidate

    if id_map:
        url_ref_re = re.compile(r"url\(\s*#([^)\s]+)\s*\)")
        for el in root.iter():
            if not isinstance(el.tag, str):
                continue
            for k, v in list(el.attrib.items()):
                if not isinstance(v, str):
                    continue
                if "url(#" in v:
                    el.attrib[k] = url_ref_re.sub(
                        lambda m: f"url(#{id_map.get(m.group(1), m.group(1))})", v
                    )
                if k.endswith("href") and v.startswith("#"):
                    target = v[1:]
                    if target in id_map:
                        el.attrib[k] = f"#{id_map[target]}"

    # Ensure the root element lives in the SVG namespace with a default xmlns.
    if etree.QName(root).namespace != ns or root.nsmap.get(None) != ns:
        def _rebuild_with_ns(src: etree._Element) -> etree._Element:
            new_el = etree.Element(
                f"{{{ns}}}{etree.QName(src).localname}",
                nsmap={None: ns},
            )
            new_el.attrib.update(src.attrib)
            new_el.text = src.text
            for child in src:
                if isinstance(child.tag, str):
                    new_el.append(_rebuild_with_ns(child))
            new_el.tail = src.tail
            return new_el

        root = _rebuild_with_ns(root)

    # Root attributes: consistent 24x24 sizing, keep viewBox.
    root.attrib["width"] = "24"
    root.attrib["height"] = "24"
    if "viewBox" not in root.attrib:
        vb = root.attrib.get("viewbox")
        if vb:
            root.attrib.pop("viewbox", None)
            root.attrib["viewBox"] = vb
        else:
            root.attrib["viewBox"] = "0 0 24 24"

    out = etree.tostring(root, encoding="unicode")
    return out.strip() + "\n" if not out.endswith("\n") else out


# ---------------------------------------------------------------------------
# Discovery command
# ---------------------------------------------------------------------------

async def cmd_discover(args: argparse.Namespace) -> int:
    async with aiohttp.ClientSession(headers=DEFAULT_HEADERS) as session:
        st, html_text = await _fetch_text(session, ITSHOVER_INDEX_URL)
        if st != 200:
            console.print(f"[red]Failed to load index (HTTP {st})[/]")
            return 1
        slugs = parse_icon_slugs_from_index(html_text)
        console.print(f"[bold green]Discovered {len(slugs)} itshover icons[/]")
        for s in slugs:
            console.print(s)
    return 0


# ---------------------------------------------------------------------------
# Scrape command
# ---------------------------------------------------------------------------

def _ensure_collection(db: CatalogDB) -> tuple[int, str]:
    """Return (collection_id, folder_relpath), creating or reusing the itshover collection."""
    row = db.conn.execute(
        "SELECT collection_id, folder_relpath FROM collections WHERE slug = ? ORDER BY collection_id LIMIT 1",
        (COLLECTION_SLUG,),
    ).fetchone()
    if row:
        return int(row["collection_id"]), str(row["folder_relpath"])

    preferred_row = db.conn.execute(
        "SELECT collection_id, slug FROM collections WHERE collection_id = ?",
        (COLLECTION_ID_PREFERRED,),
    ).fetchone()
    if preferred_row and preferred_row["slug"] != COLLECTION_SLUG:
        max_cid = db.conn.execute(
            "SELECT COALESCE(MAX(collection_id), ?) FROM collections WHERE collection_id >= ?",
            (COLLECTION_ID_BASE - 1, COLLECTION_ID_BASE),
        ).fetchone()[0]
        cid = max(int(max_cid) + 1, COLLECTION_ID_BASE)
    else:
        cid = COLLECTION_ID_PREFERRED
        if preferred_row:
            db.conn.execute(
                "UPDATE collections SET name = ?, folder_relpath = ?, enriched = 1, updated_at = ? WHERE collection_id = ?",
                (COLLECTION_NAME, COLLECTION_FOLDER, utc_now(), cid),
            )
            db.conn.commit()
            return cid, COLLECTION_FOLDER

    now = utc_now()
    db.conn.execute(
        """
        INSERT INTO collections(
            collection_id, slug, name, folder_relpath,
            sample_icon_id, sample_icon_slug, icon_count, enriched, updated_at
        )
        VALUES(?, ?, ?, ?, NULL, NULL, 0, 1, ?)
        """,
        (cid, COLLECTION_SLUG, COLLECTION_NAME, COLLECTION_FOLDER, now),
    )
    db.conn.commit()
    return cid, COLLECTION_FOLDER


async def cmd_scrape(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    db = CatalogDB(output_dir / "catalog.db")

    try:
        async with aiohttp.ClientSession(headers=DEFAULT_HEADERS) as session:
            console.print("[cyan]Fetching itshover.com icon index...[/]")
            st, index_html = await _fetch_text(session, ITSHOVER_INDEX_URL)
            if st != 200:
                console.print(f"[red]Failed to load index (HTTP {st})[/]")
                return 1
            slugs = parse_icon_slugs_from_index(index_html)
            if not slugs:
                console.print("[red]No icon slugs discovered from index page[/]")
                return 1
            if args.limit:
                slugs = slugs[: args.limit]
            console.print(f"[bold]Icons to process:[/] {len(slugs)}")

            icon_cats: dict[str, list[str]] = {}
            if not args.no_categories:
                console.print("[cyan]Resolving category mappings...[/]")
                icon_cats = await discover_categories(session, slugs)
                mapped = sum(1 for v in icon_cats.values() if v)
                console.print(f"[cyan]Categorized {mapped}/{len(slugs)} icons[/]")

            sem = asyncio.Semaphore(max(1, args.concurrency))
            delay = max(0.0, args.delay)

            async def fetch_one(slug: str) -> dict[str, Any]:
                async with sem:
                    try:
                        detail_url = ITSHOVER_DETAIL_URL.format(slug=slug)
                        registry_url = ITSHOVER_REGISTRY_URL.format(slug=slug)
                        st_d, detail_html = await _fetch_text(session, detail_url)
                        if st_d != 200:
                            return {"slug": slug, "ok": False, "error": f"detail HTTP {st_d}"}

                        registry: dict[str, Any] = {}
                        try:
                            st_r, reg_text = await _fetch_text(session, registry_url)
                            if st_r == 200 and reg_text.strip():
                                registry = json.loads(reg_text)
                        except Exception:
                            registry = {}

                        raw_svg = extract_hero_svg(detail_html)
                        if not raw_svg:
                            return {"slug": slug, "ok": False, "error": "hero svg not found"}
                        try:
                            svg_text = normalize_svg(raw_svg)
                            svg_text = animate_svg(svg_text, slug)
                        except Exception as exc:
                            return {"slug": slug, "ok": False, "error": f"normalize: {exc}"}

                        metrics = analyze_svg(svg_text)
                        if not metrics.is_valid:
                            return {"slug": slug, "ok": False, "error": "invalid svg metrics"}
                        if not metrics.view_box:
                            return {"slug": slug, "ok": False, "error": "missing viewBox"}

                        title = str(registry.get("title") or "").strip() or slug_to_title(slug)
                        meta = registry.get("meta") if isinstance(registry.get("meta"), dict) else {}
                        raw_keywords = meta.get("keywords") if isinstance(meta, dict) else []
                        keywords_list = [str(k).strip() for k in (raw_keywords or []) if str(k).strip()]
                        cats = icon_cats.get(slug, [])
                        tags = list(dict.fromkeys([*cats, *keywords_list]))
                        return {
                            "slug": slug,
                            "ok": True,
                            "title": title,
                            "tags": tags,
                            "svg_text": svg_text,
                            "metrics": metrics,
                            "detail_url": detail_url,
                            "registry_url": registry_url,
                            "registry_description": str(registry.get("description") or "").strip(),
                        }
                    except Exception as exc:
                        return {"slug": slug, "ok": False, "error": f"{type(exc).__name__}: {exc}"}
                    finally:
                        if delay:
                            await asyncio.sleep(delay)

            results = await asyncio.gather(*[fetch_one(s) for s in slugs])
            ok_items = [r for r in results if r.get("ok")]
            failed = [r for r in results if not r.get("ok")]
            console.print(f"[green]Fetched & normalized:[/] {len(ok_items)}/{len(results)}  [red]failed:[/] {len(failed)}")
            for f in failed[:20]:
                console.print(f"  [red]FAIL[/] {f['slug']}: {f['error']}")

            if args.dry_run:
                if ok_items:
                    avg = sum(i["metrics"].byte_size for i in ok_items) // len(ok_items)
                    styles: dict[str, int] = {}
                    for it in ok_items:
                        styles[it["metrics"].style] = styles.get(it["metrics"].style, 0) + 1
                    console.print(f"[cyan]Dry-run summary:[/] avg_bytes={avg}, styles={styles}")
                    sample = ok_items[0]
                    console.print(f"[dim]Sample ({sample['slug']}): {sample['svg_text'][:300]}...[/]")
                return 0 if not failed else 1

            if not ok_items:
                return 1

            cid, folder_rel = _ensure_collection(db)
            existing_rows = db.conn.execute(
                "SELECT id, slug, file_path FROM icons WHERE collection_id = ?",
                (cid,),
            ).fetchall()
            existing_by_slug = {str(r["slug"]): r for r in existing_rows if r["slug"]}

            max_id = db.conn.execute("SELECT COALESCE(MAX(id), 0) FROM icons").fetchone()[0]
            next_id = max(ICON_ID_BASE, int(max_id) + 1)

            now = utc_now()
            files_batch: list[tuple[str, str]] = []
            rows: list[dict[str, Any]] = []
            for item in sorted(ok_items, key=lambda x: x["slug"]):
                slug = item["slug"]
                existing = existing_by_slug.get(slug)
                if existing is not None:
                    icon_id = int(existing["id"])
                else:
                    icon_id = next_id
                    next_id += 1
                clean_slug = sanitize_slug(slug, fallback=f"icon-{icon_id}", max_len=70)
                rel_path = f"{folder_rel}/{clean_slug}__{icon_id}.svg"
                metrics = item["metrics"]
                tags = item["tags"]
                title = item["title"]
                rows.append(
                    {
                        "id": icon_id,
                        "title": title,
                        "slug": slug,
                        "author": AUTHOR,
                        "license": LICENSE,
                        "collection_id": cid,
                        "collection_slug": COLLECTION_SLUG,
                        "collection_name": COLLECTION_NAME,
                        "tags": json.dumps(tags, ensure_ascii=False),
                        "keywords": build_keywords(title, slug, COLLECTION_NAME, tags, AUTHOR),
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
                        "source_url": item["detail_url"],
                        "original_url": item["registry_url"],
                        "page_number": 0,
                        "scraped_at": now,
                    }
                )
                files_batch.append((rel_path, item["svg_text"]))

            if args.no_write:
                console.print(f"[yellow]--no-write: would write {len(rows)} files into {folder_rel} (collection {cid})[/]")
                return 0 if not failed else 1

            write_svg_batch(output_dir, files_batch)
            with db.conn:
                db.conn.executemany(
                    """
                    INSERT INTO icons(
                        id, title, slug, author, license,
                        collection_id, collection_slug, collection_name,
                        tags, keywords,
                        view_box, width, height, element_count,
                        colors, color_count, is_multicolor, style,
                        byte_size, sha256, file_path, source_url, original_url,
                        page_number, scraped_at
                    )
                    VALUES(
                        :id, :title, :slug, :author, :license,
                        :collection_id, :collection_slug, :collection_name,
                        :tags, :keywords,
                        :view_box, :width, :height, :element_count,
                        :colors, :color_count, :is_multicolor, :style,
                        :byte_size, :sha256, :file_path, :source_url, :original_url,
                        :page_number, :scraped_at
                    )
                    ON CONFLICT(id) DO UPDATE SET
                        title = excluded.title,
                        slug = excluded.slug,
                        author = excluded.author,
                        license = excluded.license,
                        collection_id = excluded.collection_id,
                        collection_slug = excluded.collection_slug,
                        collection_name = excluded.collection_name,
                        tags = excluded.tags,
                        keywords = excluded.keywords,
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
                        original_url = excluded.original_url,
                        scraped_at = excluded.scraped_at
                    """,
                    rows,
                )
                db.mark_fts_dirty()

            db.refresh_collection_counts()
            db.conn.execute(
                "UPDATE collections SET name = ?, folder_relpath = ?, enriched = 1, updated_at = ? WHERE collection_id = ?",
                (COLLECTION_NAME, folder_rel, now, cid),
            )
            sample_row = db.conn.execute(
                "SELECT id, slug FROM icons WHERE collection_id = ? ORDER BY id ASC LIMIT 1",
                (cid,),
            ).fetchone()
            if sample_row:
                db.conn.execute(
                    "UPDATE collections SET sample_icon_id = ?, sample_icon_slug = ? WHERE collection_id = ?",
                    (int(sample_row["id"]), sample_row["slug"], cid),
                )
            db.conn.commit()

            table = Table(title="ItsHover scrape summary")
            table.add_column("Metric")
            table.add_column("Value")
            table.add_row("Collection", f"{cid} / {COLLECTION_SLUG} ({COLLECTION_NAME})")
            table.add_row("Folder", folder_rel)
            table.add_row("Icons written/updated", str(len(rows)))
            table.add_row("Failed", str(len(failed)))
            console.print(table)

            if not args.no_export:
                console.print("[cyan]Rebuilding FTS5 index & updating manifests...[/]")
                export_manifests(db, output_dir)
                console.print("[bold green]FTS5 & manifests updated![/]")

            return 0 if not failed else 1
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Verify command
# ---------------------------------------------------------------------------


def _split_css_list(value: str) -> list[str]:
    """Split a comma-separated CSS value list (keeping commas inside parens)."""
    parts: list[str] = []
    depth = 0
    cur: list[str] = []
    for ch in value:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            part = "".join(cur).strip()
            if part:
                parts.append(part)
            cur = []
        else:
            cur.append(ch)
    part = "".join(cur).strip()
    if part:
        parts.append(part)
    return parts


def cmd_verify(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}[/]")
        return 1
    db = CatalogDB(db_path)
    errors: list[str] = []
    try:
        col = db.conn.execute(
            "SELECT * FROM collections WHERE slug = ? ORDER BY collection_id LIMIT 1",
            (COLLECTION_SLUG,),
        ).fetchone()
        if not col:
            console.print("[red]Collection 'itshover' not found in catalog.db[/]")
            return 1
        cid = int(col["collection_id"])
        folder_rel = str(col["folder_relpath"])
        rows = db.conn.execute(
            "SELECT * FROM icons WHERE collection_id = ? ORDER BY id ASC", (cid,)
        ).fetchall()
        console.print(
            f"[bold]Verifying collection[/] {cid} ({col['name']}) folder={folder_rel}: "
            f"{len(rows)} icons"
        )
        expected = args.expected
        if expected and len(rows) != expected:
            if len(rows) < expected:
                errors.append(f"expected {expected} icons, found {len(rows)}")
            else:
                console.print(f"[yellow]Note: found {len(rows)} icons (>= expected {expected})[/]")

        styles: dict[str, int] = {}
        total_bytes = 0
        animated_count = 0
        smil_count = 0
        seen_slugs: set[str] = set()
        seen_paths: set[str] = set()
        for r in rows:
            slug = str(r["slug"])
            if slug in seen_slugs:
                errors.append(f"duplicate slug in collection: {slug}")
            seen_slugs.add(slug)
            fp = output_dir / Path(r["file_path"])
            if str(r["file_path"]) in seen_paths:
                errors.append(f"duplicate file_path: {r['file_path']}")
            seen_paths.add(str(r["file_path"]))
            if not fp.exists():
                errors.append(f"missing file: {r['file_path']}")
                continue
            try:
                raw = fp.read_bytes()
                text = raw.decode("utf-8")
                etree.fromstring(raw, parser=etree.XMLParser(resolve_entities=False))
            except Exception as exc:
                errors.append(f"invalid XML/SVG {r['file_path']}: {exc}")
                continue
            metrics = analyze_svg(text)
            if not metrics.is_valid or not metrics.view_box:
                errors.append(f"invalid svg metrics: {r['file_path']}")
            if metrics.sha256 != r["sha256"]:
                errors.append(f"sha256 mismatch: {r['file_path']}")
            if metrics.byte_size != int(r["byte_size"]):
                errors.append(f"byte_size mismatch: {r['file_path']}")
            if int(r["collection_id"]) != cid:
                errors.append(f"collection_id mismatch: {r['id']}")
            if r["license"] != LICENSE:
                errors.append(f"unexpected license on {r['id']}: {r['license']}")
            if r["author"] != AUTHOR:
                errors.append(f"unexpected author on {r['id']}: {r['author']}")
            if not str(r["source_url"]).startswith(ITSHOVER_BASE):
                errors.append(f"unexpected source_url on {r['id']}: {r['source_url']}")
            if not text.lstrip().startswith("<svg"):
                errors.append(f"file does not start with <svg: {r['file_path']}")
            if "<script" in text.lower():
                errors.append(f"unexpected <script> in {r['file_path']}")
            kf_names = set(re.findall(r"@keyframes\s+([A-Za-z0-9_-]+)\s*\{", text))
            anim_names: set[str] = set()
            for style_val in re.findall(r'animation\s*:\s*([^;"]+)', text):
                for part in _split_css_list(style_val):
                    toks = part.split()
                    if toks:
                        anim_names.add(toks[0])
            if anim_names:
                missing_kf = sorted(anim_names - kf_names)
                if missing_kf:
                    errors.append(
                        f"animation references undefined @keyframes {missing_kf[:3]} in {r['file_path']}"
                    )
            has_smil = "<animate" in text
            if not anim_names and not has_smil:
                errors.append(f"missing embedded animation: {r['file_path']}")
            else:
                animated_count += 1
            if has_smil:
                smil_count += 1
            styles[metrics.style] = styles.get(metrics.style, 0) + 1
            total_bytes += int(r["byte_size"])

        # File count on disk for this folder (excluding manifest)
        folder = output_dir / Path(folder_rel)
        disk_files = [p for p in folder.glob("*.svg")] if folder.exists() else []
        if len(disk_files) < len(rows):
            errors.append(f"folder has {len(disk_files)} svg files but DB has {len(rows)}")

        # Counts & manifests
        col_count = int(col["icon_count"])
        if col_count != len(rows):
            errors.append(f"collections.icon_count={col_count} != {len(rows)}")

        stats_path = output_dir / "stats.json"
        cols_path = output_dir / "collections.json"
        manifest_path = output_dir / "icons" / "itshover" / "itshover" / "_collection.json"
        if stats_path.exists():
            stats = json.loads(stats_path.read_text(encoding="utf-8"))
            total_db = int(db.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0])
            if int(stats.get("total_icons", -1)) != total_db:
                errors.append(f"stats.json total_icons={stats.get('total_icons')} != db {total_db}")
        else:
            errors.append("stats.json missing")
        if cols_path.exists():
            cols_data = json.loads(cols_path.read_text(encoding="utf-8"))
            match = [c for c in cols_data.get("collections", []) if c.get("slug") == COLLECTION_SLUG]
            if not match:
                errors.append("collections.json missing itshover entry")
            elif int(match[0].get("icon_count", -1)) != len(rows):
                errors.append("collections.json itshover icon_count mismatch")
        else:
            errors.append("collections.json missing")
        if not manifest_path.exists():
            errors.append(f"missing collection manifest: {manifest_path}")
        else:
            mf = json.loads(manifest_path.read_text(encoding="utf-8"))
            if len(mf.get("icons", [])) != len(rows):
                errors.append("_collection.json icon list count mismatch")

        # FTS check
        try:
            fts_count = db.conn.execute(
                "SELECT COUNT(*) FROM icons_fts WHERE icons_fts MATCH 'itshover'"
            ).fetchone()[0]
            if fts_count < len(rows):
                errors.append(f"FTS 'itshover' matches {fts_count} < {len(rows)}")
        except Exception as exc:
            errors.append(f"FTS query failed: {exc}")

        table = Table(title="ItsHover verification")
        table.add_column("Check")
        table.add_column("Result")
        table.add_row("Collection", f"{cid} / {col['slug']}")
        table.add_row("Icon rows", str(len(rows)))
        table.add_row("Files on disk", str(len(disk_files)))
        table.add_row("Animated SVGs", f"{animated_count}/{len(rows)} (SMIL: {smil_count})")
        table.add_row("Total bytes", f"{total_bytes:,}")
        table.add_row("Styles", json.dumps(styles))
        table.add_row("Errors", str(len(errors)))
        console.print(table)

        if errors:
            for e in errors[:50]:
                console.print(f"  [red]ERROR[/] {e}")
            console.print(f"[bold red]VERIFICATION FAILED ({len(errors)} errors)[/]")
            return 1
        console.print("[bold green]VERIFICATION PASSED[/]")
        return 0
    finally:
        db.close()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="scrape_itshover.py",
        description="Scrape & organize itshover.com animated icons (as static SVG) into our unified MCP library.",
    )
    p.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("discover", help="List all itshover icon slugs from the site index")

    p_scr = sub.add_parser("scrape", help="Download icons into library/ (files + catalog.db + manifests)")
    p_scr.add_argument("-c", "--concurrency", type=int, default=6, help="Concurrent requests (default: 6)")
    p_scr.add_argument("--delay", type=float, default=0.05, help="Per-request polite delay seconds")
    p_scr.add_argument("--limit", type=int, default=None, help="Optional cap on icons (testing)")
    p_scr.add_argument("--dry-run", action="store_true", help="Fetch & validate only, no DB/file writes")
    p_scr.add_argument("--no-write", action="store_true", help="Skip file/DB writes but show plan")
    p_scr.add_argument("--no-categories", action="store_true", help="Skip category mapping requests")
    p_scr.add_argument("--no-export", action="store_true", help="Skip FTS5 rebuild & manifest export")

    p_ver = sub.add_parser("verify", help="Verify itshover files, DB rows, manifests & XML integrity")
    p_ver.add_argument("--expected", type=int, default=EXPECTED_ICON_COUNT, help="Expected minimum icon count")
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
