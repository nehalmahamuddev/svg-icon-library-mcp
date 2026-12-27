#!/usr/bin/env python3
"""
Iconsax.io Complete Category-Wise Scraper & Organizer (MCP-Ready)

Architecture discovered on https://app.iconsax.io:
  - Category metadata: https://cdn.iconsax.io/categories.json?v=1.1.0
  - Full icon index split across 10 files:
      https://cdn.iconsax.io/icons_parts/icons_part_1.json ... icons_part_10.json
  - 50,964 icon records across 95 categories, 7,260 free + 43,704 pro,
    terms rounded/straight, styles bold/broken/bulk/linear/outline/twotone.
    50,960 are downloadable; 4 pro/straight/ai CDN objects return HTTP 404
    and are listed in UPSTREAM_UNAVAILABLE_URLS.
  - Every SVG at https://cdn.iconsax.io<url> is CryptoJS AES-CBC encrypted
    (OpenSSL "Salted__" format, passphrase "123qwe"). Both free and pro tier
    payloads are publicly fetchable through the same client-side path.
  - Raw decrypted SVGs paint shapes "white"; like the Iconsax frontend, we
    rewrite those paints to currentColor so standalone files render correctly
    and remain recolorable in Studio/MCP.

Storage & Catalog Integration:
  - One collection per Iconsax category:
      slug   iconsax-<category>
      name   Iconsax <Category> Icons
      folder icons/iconsax/<category>/<slug>__<id>.svg
  - Icon IDs start at 3,000,000 and collection IDs start at 100,300, disjoint
    from existing svgviewer / allsvgicons / itshover ranges.
  - Rows are written into library/catalog.db (collections + icons + icons_fts)
    and exported to collections.json, stats.json & per-collection manifests.

Commands:
    discover   Fetch & summarize all Iconsax categories / index parts (no writes)
    scrape     Download, decrypt & normalize all (or filtered) icons into library/
    verify     Verify files, DB rows, manifests, FTS & full category coverage
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import binascii
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import aiohttp
from lxml import etree
from rich.console import Console
from rich.progress import (
    BarColumn,
    MofNCompleteColumn,
    Progress,
    SpinnerColumn,
    TextColumn,
    TimeElapsedColumn,
    TimeRemainingColumn,
)
from rich.table import Table

try:
    from Crypto.Cipher import AES
except Exception:  # pragma: no cover - validated at runtime with a clear message
    AES = None

from scraper.config import DEFAULT_HEADERS, DEFAULT_OUTPUT_DIR, sanitize_slug, slug_to_title
from scraper.database import CatalogDB, utc_now
from scraper.storage import export_manifests, write_svg_batch
from scraper.svg_analyzer import analyze_svg, build_keywords

console = Console()

ICONSAX_CDN = "https://cdn.iconsax.io"
ICONSAX_APP = "https://app.iconsax.io"
CATEGORIES_URL = f"{ICONSAX_CDN}/categories.json?v=1.1.0"
ICON_INDEX_PART_URL = f"{ICONSAX_CDN}/icons_parts/icons_part_{{part}}.json"
ICON_INDEX_PARTS = 10
AES_PASSPHRASE = "123qwe"

COLLECTION_SLUG_PREFIX = "iconsax-"
COLLECTION_ID_BASE = 100_300
ICON_ID_BASE = 3_000_000
AUTHOR = "Iconsax"
LICENSE = "Iconsax"

EXPECTED_ICON_COUNT = 50_964
EXPECTED_CATEGORY_COUNT = 95
EXPECTED_FREE_COUNT = 7_260
EXPECTED_PRO_COUNT = 43_704
EXPECTED_TERM_COUNTS = {"rounded": 30_522, "straight": 20_442}
EXPECTED_VARIANT_STYLES = ("bold", "broken", "bulk", "linear", "outline", "twotone")

# Records present in Iconsax's live index whose CDN objects currently return
# HTTP 404 (verified directly against https://cdn.iconsax.io). They are the only
# four index entries unavailable upstream, so the expected verified total is
# 50,964 - 4 = 50,960 (all with tier=pro, term=straight).
UPSTREAM_UNAVAILABLE_URLS: frozenset[str] = frozenset(
    {
        "/icons/pro/straight/ai/broken/ai-3d_machine-learning-3d-modeling-artificial-intelligence-design.svg",
        "/icons/pro/straight/ai/linear/ai-3d-box_rendering-visualization-model-3d-graphics-design.svg",
        "/icons/pro/straight/ai/linear/ai-3d_visualization-modeling-3d-graphics-design.svg",
        "/icons/pro/straight/ai/outline/ai-ui_user-interface-design-artificial-intelligence-machine-learning-ux.svg",
    }
)
EXPECTED_VERIFIED_ICON_COUNT = EXPECTED_ICON_COUNT - len(UPSTREAM_UNAVAILABLE_URLS)
EXPECTED_PRESENT_TIER_COUNTS = {"free": EXPECTED_FREE_COUNT, "pro": EXPECTED_PRO_COUNT - 4}
EXPECTED_PRESENT_TERM_COUNTS = {"rounded": 30_522, "straight": 20_442 - 4}
EXPECTED_PRESENT_VARIANT_STYLE_COUNTS = {
    "bold": 8_494,
    "broken": 8_493,
    "bulk": 8_494,
    "linear": 8_492,
    "outline": 8_493,
    "twotone": 8_494,
}

EXPECTED_CATEGORIES: tuple[str, ...] = (
    "ai",
    "ai2",
    "alphabet-numbers",
    "animals",
    "archive",
    "arrow",
    "arrow2",
    "astrology",
    "astrology2",
    "baby",
    "beauty",
    "blockchain",
    "booking",
    "building",
    "business",
    "call",
    "car",
    "car-service",
    "casino",
    "chart",
    "christmas",
    "clothes",
    "clothes2",
    "coffe",
    "computers-devices-electronics",
    "content-edit",
    "copyright",
    "crypto",
    "cryptocurrency",
    "delivery",
    "design",
    "design-tools",
    "device",
    "devices",
    "ecology",
    "email",
    "emails-messages",
    "emoji",
    "energy",
    "essential",
    "files",
    "fitness",
    "food",
    "food2",
    "furniture",
    "game",
    "grid",
    "halloween",
    "hand",
    "health",
    "home",
    "kitchen",
    "landmarks",
    "location",
    "love",
    "medical",
    "military",
    "mobile",
    "money",
    "nature",
    "network",
    "notifications",
    "pet",
    "programming",
    "programming2",
    "real-state",
    "school-learning",
    "search",
    "security",
    "settings",
    "sex",
    "shop",
    "social",
    "space",
    "space2",
    "sports",
    "sports2",
    "stationery",
    "support-like-question",
    "telephone",
    "time",
    "tools",
    "travel",
    "type-paragraph-character",
    "ui-design",
    "user",
    "users",
    "video",
    "video-audio-image",
    "video-games",
    "vr",
    "weapons",
    "weather",
    "web",
    "wedding",
)

ICONSAX_HEADERS = {
    **DEFAULT_HEADERS,
    "Accept": "*/*",
    "Referer": f"{ICONSAX_APP}/",
    "Origin": ICONSAX_APP,
}

_SHAPE_TAGS = frozenset({"path", "circle", "rect", "ellipse", "polygon", "polyline", "line"})
_SKIP_PAINT_ANCESTORS = frozenset(
    {"mask", "clipPath", "defs", "pattern", "linearGradient", "radialGradient"}
)
_WHITE_PAINT_VALUES = frozenset(
    {"white", "#fff", "#ffffff", "rgb(255,255,255)", "rgb(255, 255, 255)"}
)
_SLUG_ALLOWED_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")

_UPSERT_ICON_SQL = """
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
        page_number = excluded.page_number,
        scraped_at = excluded.scraped_at
"""


# ---------------------------------------------------------------------------
# Naming helpers
# ---------------------------------------------------------------------------

def collection_slug(category: str) -> str:
    return f"{COLLECTION_SLUG_PREFIX}{category}"


def collection_name(category: str) -> str:
    return f"Iconsax {slug_to_title(category)} Icons"


def collection_folder(category: str) -> str:
    return f"icons/iconsax/{category}"


def cdn_icon_url(icon: dict[str, Any]) -> str:
    return f"{ICONSAX_CDN}{icon['url']}"


def browse_url(category: str) -> str:
    return f"{ICONSAX_APP}/?category={category}"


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
                    await asyncio.sleep(min(1.2 * (2 ** (attempt - 1)), 15.0))
                    continue
                return resp.status, text
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            last_err = f"{type(exc).__name__}: {exc}"
            if attempt < retries:
                await asyncio.sleep(min(1.0 * (2 ** (attempt - 1)), 12.0))
    raise RuntimeError(f"Failed {url}: {last_err}")


async def fetch_categories_meta(session: aiohttp.ClientSession) -> list[dict[str, Any]]:
    st, text = await _fetch_text(session, CATEGORIES_URL)
    if st != 200:
        raise RuntimeError(f"Failed to load Iconsax categories (HTTP {st})")
    data = json.loads(text)
    if not isinstance(data, list):
        raise RuntimeError("Unexpected Iconsax categories payload (expected list)")
    return [c for c in data if isinstance(c, dict) and c.get("name")]


async def fetch_icon_index(session: aiohttp.ClientSession) -> list[dict[str, Any]]:
    async def _part(n: int) -> tuple[int, int, str]:
        st, text = await _fetch_text(session, ICON_INDEX_PART_URL.format(part=n))
        return n, st, text

    parts = await asyncio.gather(*[_part(i) for i in range(1, ICON_INDEX_PARTS + 1)])
    records: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for n, st, text in parts:
        if st != 200:
            raise RuntimeError(f"Failed to load Iconsax index part {n} (HTTP {st})")
        data = json.loads(text)
        if not isinstance(data, list):
            raise RuntimeError(f"Unexpected payload in index part {n} (expected list)")
        for raw in data:
            if not isinstance(raw, dict):
                continue
            required = ("url", "name", "tier", "term", "category", "style", "id")
            if any(not isinstance(raw.get(k), str) or not raw[k] for k in required):
                raise RuntimeError(f"Malformed record in index part {n}: {raw!r}")
            if raw["url"] in seen_urls:
                continue
            seen_urls.add(raw["url"])
            records.append({k: raw[k] for k in required})
    records.sort(key=lambda r: r["url"])
    return records


# ---------------------------------------------------------------------------
# SVG decryption, normalization & metadata
# ---------------------------------------------------------------------------

def decrypt_iconsax_svg(encrypted_text: str) -> str:
    """Decrypt a CryptoJS/OpenSSL salted AES-CBC Iconsax SVG payload."""
    text = (encrypted_text or "").strip()
    if not text:
        raise ValueError("empty SVG payload")
    if text.startswith("<svg") or text.startswith("<?xml"):
        return text
    if AES is None:
        raise RuntimeError("pycryptodome is required: pip install pycryptodome")
    try:
        raw = base64.b64decode(text)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"invalid base64 payload: {exc}") from exc
    if len(raw) < 32 or raw[:8] != b"Salted__":
        raise ValueError("payload is not an OpenSSL Salted__ AES stream")
    salt = raw[8:16]
    ciphertext = raw[16:]
    if len(ciphertext) == 0 or len(ciphertext) % 16 != 0:
        raise ValueError("invalid AES-CBC ciphertext length")

    # OpenSSL EVP_BytesToKey(MD5, 1 iteration): key=32 bytes + iv=16 bytes.
    derived = b""
    prev = b""
    password = AES_PASSPHRASE.encode("utf-8")
    while len(derived) < 48:
        prev = hashlib.md5(prev + password + salt).digest()
        derived += prev
    key, iv = derived[:32], derived[32:48]
    plain = AES.new(key, AES.MODE_CBC, iv).decrypt(ciphertext)
    pad = plain[-1]
    if pad < 1 or pad > 16 or plain[-pad:] != bytes([pad]) * pad:
        raise ValueError("invalid PKCS7 padding after AES decrypt")
    svg = plain[:-pad].decode("utf-8")
    if "<svg" not in svg:
        raise ValueError("decrypted payload does not contain <svg>")
    return svg


def _local_name(tag: Any) -> str:
    if not isinstance(tag, str):
        return ""
    return tag.rsplit("}", 1)[-1]


def _rebuild_svg_namespace(el: etree._Element, ns: str) -> etree._Element:
    new_el = etree.Element(f"{{{ns}}}{_local_name(el.tag)}", nsmap={None: ns})
    new_el.attrib.update(el.attrib)
    new_el.text = el.text
    for child in el:
        if isinstance(child.tag, str):
            new_el.append(_rebuild_svg_namespace(child, ns))
        new_el.tail = child.tail
    return new_el


def normalize_iconsax_svg(raw_svg: str) -> str:
    """Normalize a decrypted Iconsax SVG into a clean standalone SVG document."""
    parser = etree.XMLParser(
        resolve_entities=False,
        no_network=True,
        recover=False,
        remove_blank_text=False,
    )
    try:
        root = etree.fromstring(raw_svg.strip().encode("utf-8"), parser=parser)
    except etree.XMLSyntaxError as exc:
        raise ValueError(f"invalid SVG XML: {exc}") from exc
    if _local_name(root.tag) != "svg":
        raise ValueError("decrypted document root is not <svg>")

    # Strip active/external content (Iconsax payloads are clean today, but keep
    # stored standalone SVGs safe for inline rendering in Studio/MCP clients).
    for el in list(root.iter()):
        if not isinstance(el.tag, str):
            continue
        if _local_name(el.tag) in {"script", "foreignObject"}:
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)

    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        for attr in list(el.attrib.keys()):
            lk = attr.lower()
            if lk.startswith("on") or lk in {"tabindex", "data-slot"}:
                del el.attrib[attr]
                continue
            if lk.endswith("href"):
                val = str(el.attrib.get(attr) or "").strip()
                if not val.startswith("#"):
                    del el.attrib[attr]

        if _local_name(el.tag) not in _SHAPE_TAGS:
            continue
        skip = False
        parent = el.getparent()
        while parent is not None:
            if _local_name(parent.tag) in _SKIP_PAINT_ANCESTORS:
                skip = True
                break
            parent = parent.getparent()
        if skip:
            continue

        for attr in ("fill", "stroke"):
            val = el.attrib.get(attr)
            if val is not None and val.strip().lower() in _WHITE_PAINT_VALUES:
                el.attrib[attr] = "currentColor"
        style = el.attrib.get("style")
        if style:
            def _style_sub(match: re.Match[str]) -> str:
                prop, val = match.group(1), match.group(2).strip()
                if val.lower() in _WHITE_PAINT_VALUES:
                    return f"{prop}:currentColor"
                return match.group(0)

            el.attrib["style"] = re.sub(
                r"(fill|stroke)\s*:\s*([^;]+)", _style_sub, style, flags=re.IGNORECASE
            )

    ns = "http://www.w3.org/2000/svg"
    if etree.QName(root).namespace != ns or root.nsmap.get(None) != ns:
        root = _rebuild_svg_namespace(root, ns)

    out = etree.tostring(root, encoding="unicode")
    if not out.lstrip().startswith("<svg"):
        raise ValueError("normalized SVG does not serialize with <svg> root")
    return out.strip() + "\n"


def build_tags(icon: dict[str, Any]) -> list[str]:
    tags = ["iconsax", icon["category"], icon["tier"], icon["term"], icon["style"]]
    basename = icon["url"].rsplit("/", 1)[-1]
    if basename.lower().endswith(".svg"):
        basename = basename[:-4]
    descriptors = basename.split("_", 1)[1] if "_" in basename else ""
    for tok in re.split(r"[^a-z0-9]+", descriptors.lower()):
        if len(tok) > 1 and tok != "temp" and tok not in tags:
            tags.append(tok)
    return tags


def build_record_slugs(records: list[dict[str, Any]]) -> dict[str, str]:
    """Build unique-per-collection slugs for every record (keyed by source url)."""
    max_len = 90
    slugs: dict[str, str] = {}
    for rec in records:
        variant = f"-{rec['style']}-{rec['term']}-{rec['tier']}"
        base = sanitize_slug(rec["name"], fallback="icon", max_len=200)
        if len(base) + len(variant) > max_len:
            base = base[: max_len - len(variant)].rstrip("-") or "icon"
        slugs[rec["url"]] = sanitize_slug(
            base + variant, fallback=f"icon-{rec['id']}", max_len=max_len
        )

    def _resolve(groups: dict[tuple[str, str], list[dict[str, Any]]], width: int) -> None:
        for (_, slug), items in groups.items():
            if len(items) <= 1:
                continue
            for rec in items:
                suffix = f"-{rec['id'][:width]}"
                base = slug[: max_len - len(suffix)].rstrip("-") or "icon"
                slugs[rec["url"]] = f"{base}{suffix}"

    def _grouped() -> dict[tuple[str, str], list[dict[str, Any]]]:
        grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for rec in records:
            grouped[(rec["category"], slugs[rec["url"]])].append(rec)
        return grouped

    grouped = _grouped()
    _resolve(grouped, 6)
    grouped = _grouped()
    _resolve(grouped, 12)
    grouped = _grouped()
    for (category, slug), items in grouped.items():
        if len(items) > 1:
            raise RuntimeError(f"Could not disambiguate slug {category}/{slug}: {len(items)}")
    return slugs


# ---------------------------------------------------------------------------
# DB allocators
# ---------------------------------------------------------------------------

class CollectionAllocator:
    """Return stable collection IDs and lazily insert new collections."""

    def __init__(self, db: CatalogDB) -> None:
        rows = db.conn.execute("SELECT collection_id, slug FROM collections").fetchall()
        self.db = db
        self.by_slug: dict[str, int] = {
            str(r["slug"]): int(r["collection_id"]) for r in rows if r["slug"]
        }
        self.used_ids: set[int] = {int(r["collection_id"]) for r in rows}
        self.next_cid = COLLECTION_ID_BASE

    def ensure(self, category: str) -> int:
        slug = collection_slug(category)
        existing = self.by_slug.get(slug)
        if existing is not None:
            return existing
        while self.next_cid in self.used_ids:
            self.next_cid += 1
        cid = self.next_cid
        self.used_ids.add(cid)
        self.by_slug[slug] = cid
        self.next_cid += 1
        now = utc_now()
        self.db.conn.execute(
            """
            INSERT INTO collections(
                collection_id, slug, name, folder_relpath,
                sample_icon_id, sample_icon_slug, icon_count, enriched, updated_at
            )
            VALUES(?, ?, ?, ?, NULL, NULL, 0, 1, ?)
            """,
            (cid, slug, collection_name(category), collection_folder(category), now),
        )
        return cid


class IconIdAllocator:
    """Reuse IDs for already-scraped source URLs; allocate stable new IDs."""

    def __init__(self, db: CatalogDB, all_records: list[dict[str, Any]]) -> None:
        self.existing_by_url: dict[str, dict[str, Any]] = {}
        rows = db.conn.execute(
            """
            SELECT id, source_url, collection_id, slug, file_path, sha256
            FROM icons
            WHERE id >= ? OR collection_id >= ?
            """,
            (ICON_ID_BASE, COLLECTION_ID_BASE),
        ).fetchall()
        for r in rows:
            if r["source_url"]:
                self.existing_by_url[str(r["source_url"])] = dict(r)

        self.used_ids: set[int] = {
            int(r[0])
            for r in db.conn.execute(
                "SELECT id FROM icons WHERE id >= ?", (ICON_ID_BASE,)
            ).fetchall()
        }
        self.rank_by_url = {rec["url"]: idx for idx, rec in enumerate(all_records)}
        self.next_overflow = max(
            [ICON_ID_BASE + len(all_records), *(self.used_ids or {ICON_ID_BASE})]
        ) + 1

    def allocate(self, rec: dict[str, Any]) -> tuple[int, dict[str, Any] | None]:
        src = cdn_icon_url(rec)
        existing = self.existing_by_url.get(src)
        if existing is not None:
            return int(existing["id"]), existing
        planned = ICON_ID_BASE + self.rank_by_url[rec["url"]]
        if planned in self.used_ids:
            while self.next_overflow in self.used_ids:
                self.next_overflow += 1
            planned = self.next_overflow
            self.next_overflow += 1
        self.used_ids.add(planned)
        return planned, None


# ---------------------------------------------------------------------------
# Discover command
# ---------------------------------------------------------------------------

def _record_counts(records: list[dict[str, Any]]) -> dict[str, Any]:
    by_cat: dict[str, Counter[str]] = defaultdict(Counter)
    for rec in records:
        by_cat[rec["category"]][rec["tier"]] += 1
        by_cat[rec["category"]][rec["term"]] += 1
        by_cat[rec["category"]][rec["style"]] += 1
        by_cat[rec["category"]]["total"] += 1
    return {
        "total": len(records),
        "tiers": Counter(r["tier"] for r in records),
        "terms": Counter(r["term"] for r in records),
        "styles": Counter(r["style"] for r in records),
        "by_category": by_cat,
    }


async def cmd_discover(args: argparse.Namespace) -> int:
    async with aiohttp.ClientSession(headers=ICONSAX_HEADERS) as session:
        console.print("[cyan]Fetching Iconsax categories & 10-part icon index...[/]")
        meta, records = await asyncio.gather(
            fetch_categories_meta(session), fetch_icon_index(session)
        )

    counts = _record_counts(records)
    meta_cats = [c for c in meta if c.get("name") != "All"]
    meta_names = {str(c["name"]) for c in meta_cats}
    index_cats = set(counts["by_category"])

    console.print(
        f"[bold green]Indexed {counts['total']:,} Iconsax icons across "
        f"{len(index_cats)} categories[/] "
        f"(free={counts['tiers'].get('free', 0):,}, pro={counts['tiers'].get('pro', 0):,}; "
        f"rounded={counts['terms'].get('rounded', 0):,}, straight={counts['terms'].get('straight', 0):,})"
    )
    console.print(
        "Styles: "
        + ", ".join(f"{k}={counts['styles'].get(k, 0):,}" for k in EXPECTED_VARIANT_STYLES)
    )
    if meta_names - index_cats:
        console.print(f"[yellow]Metadata categories with no icons: {sorted(meta_names - index_cats)}[/]")
    if index_cats - meta_names:
        console.print(f"[yellow]Index categories missing from metadata: {sorted(index_cats - meta_names)}[/]")

    table = Table(title="Iconsax categories")
    table.add_column("Category", style="bold")
    table.add_column("Total", justify="right")
    table.add_column("Free", justify="right")
    table.add_column("Pro", justify="right")
    table.add_column("Rounded", justify="right")
    table.add_column("Straight", justify="right")
    for cat in sorted(index_cats):
        c = counts["by_category"][cat]
        table.add_row(
            cat,
            f"{c['total']:,}",
            f"{c.get('free', 0):,}",
            f"{c.get('pro', 0):,}",
            f"{c.get('rounded', 0):,}",
            f"{c.get('straight', 0):,}",
        )
    console.print(table)
    return 0


# ---------------------------------------------------------------------------
# Scrape command
# ---------------------------------------------------------------------------

def _parse_category_filter(values: list[str] | None, all_categories: set[str]) -> set[str] | None:
    if not values:
        return None
    selected: set[str] = set()
    for raw in values:
        for part in str(raw).split(","):
            cat = part.strip()
            if not cat:
                continue
            if cat not in all_categories:
                raise SystemExit(f"Unknown Iconsax category: {cat!r}")
            selected.add(cat)
    return selected or None


async def cmd_scrape(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    async with aiohttp.ClientSession(headers=ICONSAX_HEADERS) as session:
        console.print("[cyan]Fetching Iconsax icon index (10 parts)...[/]")
        all_records = await fetch_icon_index(session)
        console.print(
            f"[bold]Index records:[/] {len(all_records):,} across "
            f"{len({r['category'] for r in all_records})} categories"
        )

        all_categories = {r["category"] for r in all_records}
        cat_filter = _parse_category_filter(args.category, all_categories)

        targets = all_records
        if cat_filter is not None:
            targets = [r for r in targets if r["category"] in cat_filter]
        if args.tier != "both":
            targets = [r for r in targets if r["tier"] == args.tier]
        if args.term != "both":
            targets = [r for r in targets if r["term"] == args.term]
        if args.style != "both":
            targets = [r for r in targets if r["style"] == args.style]
        if args.limit is not None:
            targets = targets[: max(0, args.limit)]
        if not targets:
            console.print("[red]No icons matched the selected filters[/]")
            return 1

        slugs = build_record_slugs(all_records)

        db: CatalogDB | None = None
        if not args.dry_run:
            db = CatalogDB(output_dir / "catalog.db")
        assert db is not None or args.dry_run

        try:
            col_alloc: CollectionAllocator | None = None
            id_alloc: IconIdAllocator | None = None
            if db is not None:
                col_alloc = CollectionAllocator(db)
                id_alloc = IconIdAllocator(db, all_records)

            # Resume: skip icons already stored & present on disk unless --force.
            pending: list[dict[str, Any]] = []
            skipped = 0
            for rec in targets:
                if id_alloc is not None and not args.force:
                    existing = id_alloc.existing_by_url.get(cdn_icon_url(rec))
                    if existing is not None:
                        fp = output_dir / Path(str(existing["file_path"]))
                        if fp.exists():
                            skipped += 1
                            continue
                pending.append(rec)

            console.print(
                f"[bold]Targets:[/] {len(targets):,} | [green]resume-skipped:[/] {skipped:,} | "
                f"[cyan]to fetch:[/] {len(pending):,}"
            )
            if not pending:
                console.print("[green]All selected Iconsax icons are already present.[/]")
                if db is not None and not args.no_export:
                    console.print("[cyan]Rebuilding FTS5 & manifests...[/]")
                    export_manifests(db, output_dir)
                    console.print("[bold green]FTS5 & manifests updated![/]")
                return 0

            sem = asyncio.Semaphore(max(1, args.concurrency))
            delay = max(0.0, args.delay)

            async def fetch_one(rec: dict[str, Any]) -> dict[str, Any]:
                async with sem:
                    try:
                        st, encrypted = await _fetch_text(session, cdn_icon_url(rec))
                        if st != 200:
                            return {"ok": False, "rec": rec, "error": f"HTTP {st}"}
                        raw_svg = decrypt_iconsax_svg(encrypted)
                        svg_text = normalize_iconsax_svg(raw_svg)
                        metrics = analyze_svg(svg_text)
                        if not metrics.is_valid or not metrics.view_box:
                            return {
                                "ok": False,
                                "rec": rec,
                                "error": "invalid SVG metrics/viewBox",
                            }
                        return {
                            "ok": True,
                            "rec": rec,
                            "svg_text": svg_text,
                            "metrics": metrics,
                        }
                    except Exception as exc:
                        return {
                            "ok": False,
                            "rec": rec,
                            "error": f"{type(exc).__name__}: {exc}",
                        }
                    finally:
                        if delay:
                            await asyncio.sleep(delay)

            batch_size = max(1, args.batch_size)
            progress = Progress(
                SpinnerColumn(),
                TextColumn("[progress.description]{task.description}"),
                BarColumn(),
                MofNCompleteColumn(),
                TextColumn("|"),
                TimeElapsedColumn(),
                TextColumn("ETA"),
                TimeRemainingColumn(),
                console=console,
            )

            total_ok = 0
            total_failed = 0
            written_files = 0
            written_bytes = 0
            failures: list[dict[str, Any]] = []
            dry_styles: Counter[str] = Counter()
            dry_terms: Counter[str] = Counter()
            dry_tiers: Counter[str] = Counter()
            sample_svg = ""

            with progress:
                task = progress.add_task("Fetching Iconsax SVGs", total=len(pending))
                for start in range(0, len(pending), batch_size):
                    batch = pending[start : start + batch_size]
                    results = await asyncio.gather(*[fetch_one(rec) for rec in batch])
                    ok_results = [r for r in results if r.get("ok")]
                    bad_results = [r for r in results if not r.get("ok")]
                    total_failed += len(bad_results)
                    for bad in bad_results:
                        failures.append(
                            {
                                "url": bad["rec"]["url"],
                                "category": bad["rec"]["category"],
                                "tier": bad["rec"]["tier"],
                                "error": bad["error"],
                            }
                        )

                    if args.dry_run or args.no_write:
                        for res in ok_results:
                            rec = res["rec"]
                            dry_styles[res["metrics"].style] += 1
                            dry_terms[rec["term"]] += 1
                            dry_tiers[rec["tier"]] += 1
                            if not sample_svg:
                                sample_svg = f"{rec['url']}\n{res['svg_text'][:400]}"
                        total_ok += len(ok_results)
                        progress.advance(task, len(batch))
                        continue

                    assert db is not None and col_alloc is not None and id_alloc is not None
                    now = utc_now()
                    rows: list[dict[str, Any]] = []
                    files_batch: list[tuple[str, str]] = []
                    for res in ok_results:
                        rec = res["rec"]
                        metrics = res["metrics"]
                        icon_id, _existing = id_alloc.allocate(rec)
                        cid = col_alloc.ensure(rec["category"])
                        col_slug = collection_slug(rec["category"])
                        col_name = collection_name(rec["category"])
                        slug = slugs.get(rec["url"]) or sanitize_slug(
                            rec["name"], fallback=f"icon-{icon_id}", max_len=90
                        )
                        rel_path = f"{collection_folder(rec['category'])}/{slug}__{icon_id}.svg"
                        title = slug_to_title(rec["name"]) or f"Icon {icon_id}"
                        tags = build_tags(rec)
                        rows.append(
                            {
                                "id": icon_id,
                                "title": title,
                                "slug": slug,
                                "author": AUTHOR,
                                "license": LICENSE,
                                "collection_id": cid,
                                "collection_slug": col_slug,
                                "collection_name": col_name,
                                "tags": json.dumps(tags, ensure_ascii=False),
                                "keywords": build_keywords(
                                    title, slug, col_name, tags, AUTHOR
                                ),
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
                                "source_url": cdn_icon_url(rec),
                                "original_url": browse_url(rec["category"]),
                                "page_number": 0,
                                "scraped_at": now,
                            }
                        )
                        files_batch.append((rel_path, res["svg_text"]))

                    if rows:
                        written_files += write_svg_batch(output_dir, files_batch)
                        with db.conn:
                            db.conn.executemany(_UPSERT_ICON_SQL, rows)
                            db.mark_fts_dirty()
                        written_bytes += sum(int(r["byte_size"]) for r in rows)
                    total_ok += len(ok_results)
                    progress.advance(task, len(batch))

            if failures:
                fail_path = output_dir / "iconsax_failures.json"
                fail_path.write_text(
                    json.dumps(failures, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                    newline="\n",
                )
            elif (output_dir / "iconsax_failures.json").exists():
                (output_dir / "iconsax_failures.json").unlink()

            if args.dry_run or args.no_write:
                console.print(
                    f"[bold green]Dry-run OK:[/] {total_ok:,}/{len(pending):,} fetched & validated | "
                    f"[red]failed:[/] {total_failed:,}"
                )
                if total_ok:
                    console.print(
                        f"[cyan]Tiers:[/] {dict(dry_tiers)} | [cyan]Terms:[/] {dict(dry_terms)} | "
                        f"[cyan]Visual styles:[/] {dict(dry_styles)}"
                    )
                    console.print(f"[dim]Sample:[/] {sample_svg[:500]}")
                return 0 if total_failed == 0 else 1

            assert db is not None
            if total_ok == 0 and skipped == 0:
                console.print("[red]No icons were written[/]")
                return 1

            # Update collection metadata + samples for all iconsax collections.
            now = utc_now()
            touched_rows = db.conn.execute(
                "SELECT DISTINCT collection_id FROM icons WHERE collection_id >= ? AND collection_slug LIKE ?",
                (COLLECTION_ID_BASE, f"{COLLECTION_SLUG_PREFIX}%"),
            ).fetchall()
            for row in touched_rows:
                cid = int(row["collection_id"])
                col = db.conn.execute(
                    "SELECT slug FROM collections WHERE collection_id = ?", (cid,)
                ).fetchone()
                if not col or not col["slug"]:
                    continue
                cslug = str(col["slug"])
                cat = cslug[len(COLLECTION_SLUG_PREFIX):] if cslug.startswith(COLLECTION_SLUG_PREFIX) else cslug
                db.conn.execute(
                    """
                    UPDATE collections
                    SET name = ?, folder_relpath = ?, enriched = 1, updated_at = ?
                    WHERE collection_id = ?
                    """,
                    (collection_name(cat), collection_folder(cat), now, cid),
                )
                sample = db.conn.execute(
                    "SELECT id, slug FROM icons WHERE collection_id = ? ORDER BY id ASC LIMIT 1",
                    (cid,),
                ).fetchone()
                if sample:
                    db.conn.execute(
                        "UPDATE collections SET sample_icon_id = ?, sample_icon_slug = ? WHERE collection_id = ?",
                        (int(sample["id"]), sample["slug"], cid),
                    )
            db.conn.commit()
            db.refresh_collection_counts()
            db.conn.commit()

            table = Table(title="Iconsax scrape summary")
            table.add_column("Metric")
            table.add_column("Value")
            table.add_row(
                "Categories touched",
                str(
                    db.conn.execute(
                        "SELECT COUNT(*) FROM collections WHERE collection_id >= ? AND slug LIKE ? AND icon_count > 0",
                        (COLLECTION_ID_BASE, f"{COLLECTION_SLUG_PREFIX}%"),
                    ).fetchone()[0]
                ),
            )
            table.add_row("Targets selected", f"{len(targets):,}")
            table.add_row("Resume skipped", f"{skipped:,}")
            table.add_row("Fetched & written", f"{total_ok:,}")
            table.add_row("Files written", f"{written_files:,}")
            table.add_row("SVG bytes written", f"{written_bytes:,}")
            table.add_row("Failed", f"{total_failed:,}")
            console.print(table)

            if not args.no_export:
                console.print("[cyan]Rebuilding FTS5 index & updating manifests...[/]")
                export_manifests(db, output_dir)
                console.print("[bold green]FTS5 & manifests updated![/]")

            return 0 if total_failed == 0 else 1
        finally:
            if db is not None:
                db.close()


# ---------------------------------------------------------------------------
# Verify command
# ---------------------------------------------------------------------------

def cmd_verify(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}[/]")
        return 1
    db = CatalogDB(db_path)
    errors: list[str] = []
    try:
        col_rows = db.conn.execute(
            "SELECT * FROM collections WHERE collection_id >= ? AND slug LIKE ? ORDER BY slug ASC",
            (COLLECTION_ID_BASE, f"{COLLECTION_SLUG_PREFIX}%"),
        ).fetchall()
        cols_by_cat: dict[str, Any] = {}
        cid_to_cat: dict[int, str] = {}
        for col in col_rows:
            slug = str(col["slug"] or "")
            cat = slug[len(COLLECTION_SLUG_PREFIX):]
            if not slug.startswith(COLLECTION_SLUG_PREFIX) or not cat:
                errors.append(f"unexpected collection slug: {slug}")
                continue
            if cat in cols_by_cat:
                errors.append(f"duplicate categories collection: {cat}")
            cols_by_cat[cat] = col
            cid_to_cat[int(col["collection_id"])] = cat
            if str(col["folder_relpath"]).strip("/") != collection_folder(cat):
                errors.append(
                    f"unexpected folder for {slug}: {col['folder_relpath']} != {collection_folder(cat)}"
                )
            if int(col["enriched"] or 0) != 1:
                errors.append(f"collection not enriched: {slug}")

        missing_cats = sorted(set(EXPECTED_CATEGORIES) - set(cols_by_cat))
        extra_cats = sorted(set(cols_by_cat) - set(EXPECTED_CATEGORIES))
        if missing_cats:
            errors.append(f"missing categories ({len(missing_cats)}): {missing_cats[:10]}")
        if extra_cats:
            errors.append(f"unexpected categories ({len(extra_cats)}): {extra_cats[:10]}")
        if len(cols_by_cat) != EXPECTED_CATEGORY_COUNT:
            errors.append(
                f"category collection count {len(cols_by_cat)} != {EXPECTED_CATEGORY_COUNT}"
            )

        if not cid_to_cat:
            console.print("[red]No Iconsax collections found in catalog.db[/]")
            return 1

        cids = sorted(cid_to_cat)
        placeholders = ",".join("?" for _ in cids)
        rows = db.conn.execute(
            f"SELECT * FROM icons WHERE collection_id IN ({placeholders}) ORDER BY id ASC",
            cids,
        ).fetchall()

        console.print(
            f"[bold]Verifying Iconsax library:[/] {len(cols_by_cat)} categories, {len(rows):,} icons"
        )
        if len(rows) < args.expected:
            errors.append(f"expected at least {args.expected:,} icons, found {len(rows):,}")
        elif len(rows) > args.expected:
            console.print(f"[yellow]Note: found {len(rows):,} icons (> expected {args.expected:,})[/]")

        seen_ids: set[int] = set()
        seen_paths: set[str] = set()
        per_col_slugs: dict[int, set[str]] = defaultdict(set)
        per_col_counts: Counter[int] = Counter()
        tiers: Counter[str] = Counter()
        terms: Counter[str] = Counter()
        variant_styles: Counter[str] = Counter()
        visual_styles: Counter[str] = Counter()
        categories_with_icons: Counter[str] = Counter()
        total_bytes = 0
        current_color_count = 0

        for r in rows:
            icon_id = int(r["id"])
            if icon_id in seen_ids:
                errors.append(f"duplicate icon id: {icon_id}")
            seen_ids.add(icon_id)
            if icon_id < ICON_ID_BASE:
                errors.append(f"icon id below Iconsax range: {icon_id}")
            cid = int(r["collection_id"]) if r["collection_id"] is not None else -1
            cat = cid_to_cat.get(cid)
            if cat is None:
                errors.append(f"icon {icon_id} belongs to unknown collection_id {r['collection_id']}")
                continue
            per_col_counts[cid] += 1
            categories_with_icons[cat] += 1

            slug = str(r["slug"] or "")
            if not slug or not _SLUG_ALLOWED_RE.match(slug):
                errors.append(f"invalid slug on {icon_id}: {slug!r}")
            if slug in per_col_slugs[cid]:
                errors.append(f"duplicate slug in collection {cat}: {slug}")
            per_col_slugs[cid].add(slug)

            expected_col_slug = collection_slug(cat)
            if r["collection_slug"] != expected_col_slug:
                errors.append(f"unexpected collection_slug on {icon_id}: {r['collection_slug']}")
            if r["collection_name"] != collection_name(cat):
                errors.append(f"unexpected collection_name on {icon_id}: {r['collection_name']}")
            if r["author"] != AUTHOR:
                errors.append(f"unexpected author on {icon_id}: {r['author']!r}")
            if r["license"] != LICENSE:
                errors.append(f"unexpected license on {icon_id}: {r['license']!r}")

            file_path = str(r["file_path"] or "")
            if file_path in seen_paths:
                errors.append(f"duplicate file_path: {file_path}")
            seen_paths.add(file_path)
            expected_folder_prefix = collection_folder(cat) + "/"
            if not file_path.startswith(expected_folder_prefix):
                errors.append(f"unexpected file_path on {icon_id}: {file_path}")
            if Path(file_path).name != f"{slug}__{icon_id}.svg":
                errors.append(f"unexpected filename on {icon_id}: {Path(file_path).name}")

            try:
                tags = json.loads(r["tags"]) if r["tags"] else []
            except Exception:
                tags = []
            if not isinstance(tags, list) or "iconsax" not in tags:
                errors.append(f"missing iconsax tag on {icon_id}")
                tags = []
            tag_set = {str(t) for t in tags}
            if cat not in tag_set:
                errors.append(f"missing category tag {cat!r} on {icon_id}")

            src = str(r["source_url"] or "")
            src_prefix = f"{ICONSAX_CDN}/icons/"
            tier = term = vstyle = None
            if src.startswith(src_prefix) and src.endswith(".svg"):
                segs = src[len(src_prefix) : -4].split("/")
                if len(segs) == 5:
                    src_tier, src_term, src_cat, src_vstyle, _base = segs
                    if src_tier in ("free", "pro"):
                        tier = src_tier
                    if src_term in ("rounded", "straight"):
                        term = src_term
                    if src_vstyle in EXPECTED_VARIANT_STYLES:
                        vstyle = src_vstyle
                    if src_cat != cat:
                        errors.append(
                            f"source_url category {src_cat!r} != collection category {cat!r} on {icon_id}"
                        )
            if tier is None:
                errors.append(f"missing/invalid tier in source_url on {icon_id}: {src}")
            else:
                tiers[tier] += 1
                if tier not in tag_set:
                    errors.append(f"missing tier tag {tier!r} on {icon_id}")
            if term is None:
                errors.append(f"missing/invalid term in source_url on {icon_id}: {src}")
            else:
                terms[term] += 1
                if term not in tag_set:
                    errors.append(f"missing term tag {term!r} on {icon_id}")
            if vstyle is None:
                errors.append(f"missing/invalid variant style in source_url on {icon_id}: {src}")
            else:
                variant_styles[vstyle] += 1
                if vstyle not in tag_set:
                    errors.append(f"missing variant style tag {vstyle!r} on {icon_id}")
            if tier and term and vstyle:
                prefix = f"{ICONSAX_CDN}/icons/{tier}/{term}/{cat}/{vstyle}/"
                if not src.startswith(prefix):
                    errors.append(f"unexpected source_url on {icon_id}: {src}")
            if r["original_url"] and not str(r["original_url"]).startswith(ICONSAX_APP):
                errors.append(f"unexpected original_url on {icon_id}: {r['original_url']}")

            fp = output_dir / Path(file_path)
            if not fp.exists():
                errors.append(f"missing file: {file_path}")
                continue
            try:
                raw = fp.read_bytes()
                text = raw.decode("utf-8")
                checked_root = etree.fromstring(
                    raw, parser=etree.XMLParser(resolve_entities=False, no_network=True)
                )
            except Exception as exc:
                errors.append(f"invalid XML/SVG {file_path}: {exc}")
                continue
            if not text.lstrip().startswith("<svg"):
                errors.append(f"file does not start with <svg: {file_path}")
            low = text.lower()
            if "<script" in low or "<foreignobject" in low:
                errors.append(f"unsafe element in {file_path}")
            if "salted__" in text or text.lstrip().startswith("U2FsdGVk"):
                errors.append(f"encrypted payload was not decrypted: {file_path}")
            leftover_white = False
            for el in checked_root.iter():
                if not isinstance(el.tag, str):
                    continue
                skip_paint = False
                parent = el.getparent()
                while parent is not None:
                    if _local_name(parent.tag) in _SKIP_PAINT_ANCESTORS:
                        skip_paint = True
                        break
                    parent = parent.getparent()
                if skip_paint:
                    continue
                for attr in ("fill", "stroke"):
                    val = el.attrib.get(attr)
                    if val is not None and val.strip().lower() in _WHITE_PAINT_VALUES:
                        leftover_white = True
                style_val = el.attrib.get("style")
                if style_val and re.search(
                    r"(?:fill|stroke)\s*:\s*(?:white|#fff(?:fff)?|rgb\(255,\s*255,\s*255\))\b",
                    style_val,
                    re.IGNORECASE,
                ):
                    leftover_white = True
            if leftover_white:
                errors.append(f"white paint left in normalized SVG: {file_path}")
            if "currentColor" in text:
                current_color_count += 1
            else:
                errors.append(f"missing currentColor paint in {file_path}")

            metrics = analyze_svg(text)
            if not metrics.is_valid or not metrics.view_box:
                errors.append(f"invalid svg metrics: {file_path}")
            if metrics.sha256 != r["sha256"]:
                errors.append(f"sha256 mismatch: {file_path}")
            if metrics.byte_size != int(r["byte_size"]):
                errors.append(f"byte_size mismatch: {file_path}")
            total_bytes += int(r["byte_size"])
            visual_styles[metrics.style] += 1

        # Expected aggregate counts when the complete downloadable dataset is present.
        if len(rows) == EXPECTED_VERIFIED_ICON_COUNT:
            if dict(tiers) != EXPECTED_PRESENT_TIER_COUNTS:
                errors.append(f"tier counts mismatch: {dict(tiers)}")
            if dict(terms) != EXPECTED_PRESENT_TERM_COUNTS:
                errors.append(f"term counts mismatch: {dict(terms)}")
            if dict(variant_styles) != EXPECTED_PRESENT_VARIANT_STYLE_COUNTS:
                errors.append(f"variant style counts mismatch: {dict(variant_styles)}")

        disk_files_total = 0
        manifests_checked = 0
        for cat, col in sorted(cols_by_cat.items()):
            cid = int(col["collection_id"])
            count = int(per_col_counts.get(cid, 0))
            if count <= 0:
                errors.append(f"category has no icons: {cat}")
            if int(col["icon_count"] or 0) != count:
                errors.append(f"collections.icon_count mismatch for {cat}: {col['icon_count']} != {count}")
            if not col["sample_icon_id"] or not col["sample_icon_slug"]:
                errors.append(f"missing sample icon metadata for {cat}")

            folder = output_dir / Path(collection_folder(cat))
            if not folder.exists():
                errors.append(f"missing collection folder: {collection_folder(cat)}")
                disk_files = []
            else:
                disk_files = list(folder.glob("*.svg"))
            if len(disk_files) != count:
                errors.append(
                    f"folder {collection_folder(cat)} has {len(disk_files)} svg files but DB has {count}"
                )
            disk_files_total += len(disk_files)

            mf_path = folder / "_collection.json"
            if not mf_path.exists():
                errors.append(f"missing collection manifest: {collection_folder(cat)}/_collection.json")
            else:
                try:
                    mf = json.loads(mf_path.read_text(encoding="utf-8"))
                    icons_list = mf.get("icons") or []
                    if len(icons_list) != count:
                        errors.append(f"manifest icon count mismatch for {cat}: {len(icons_list)} != {count}")
                    if mf.get("slug") != collection_slug(cat):
                        errors.append(f"manifest slug mismatch for {cat}")
                    if int(mf.get("icon_count", -1)) != count:
                        errors.append(f"manifest icon_count mismatch for {cat}")
                    manifests_checked += 1
                except Exception as exc:
                    errors.append(f"invalid manifest for {cat}: {exc}")

        stats_path = output_dir / "stats.json"
        cols_path = output_dir / "collections.json"
        total_db = int(db.conn.execute("SELECT COUNT(*) FROM icons").fetchone()[0])
        total_cols = int(db.conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0])
        if stats_path.exists():
            try:
                stats = json.loads(stats_path.read_text(encoding="utf-8"))
                if int(stats.get("total_icons", -1)) != total_db:
                    errors.append(f"stats.json total_icons={stats.get('total_icons')} != db {total_db}")
                if int(stats.get("total_collections", -1)) != total_cols:
                    errors.append(f"stats.json total_collections={stats.get('total_collections')} != db {total_cols}")
            except Exception as exc:
                errors.append(f"invalid stats.json: {exc}")
        else:
            errors.append("stats.json missing")

        if cols_path.exists():
            try:
                cols_data = json.loads(cols_path.read_text(encoding="utf-8"))
                iconsax_entries = [
                    c
                    for c in cols_data.get("collections", [])
                    if str(c.get("slug", "")).startswith(COLLECTION_SLUG_PREFIX)
                    and int(c.get("collection_id", 0)) >= COLLECTION_ID_BASE
                ]
                if len(iconsax_entries) != len(cols_by_cat):
                    errors.append(
                        f"collections.json has {len(iconsax_entries)} iconsax collections != {len(cols_by_cat)}"
                    )
                if sum(int(c.get("icon_count", 0)) for c in iconsax_entries) != len(rows):
                    errors.append("collections.json iconsax icon_count sum mismatch")
                if int(cols_data.get("total_icons", -1)) != total_db:
                    errors.append("collections.json total_icons mismatch")
            except Exception as exc:
                errors.append(f"invalid collections.json: {exc}")
        else:
            errors.append("collections.json missing")

        try:
            if db.get_meta("fts_dirty", "0") == "1":
                errors.append("FTS5 index is dirty (run export_manifests / re-run scrape)")
            fts_count = db.conn.execute(
                "SELECT COUNT(*) FROM icons_fts WHERE icons_fts MATCH 'iconsax'"
            ).fetchone()[0]
            if fts_count < len(rows):
                errors.append(f"FTS 'iconsax' matches {fts_count} < {len(rows)}")
        except Exception as exc:
            errors.append(f"FTS query failed: {exc}")

        table = Table(title="Iconsax verification")
        table.add_column("Check")
        table.add_column("Result")
        table.add_row("Category collections", str(len(cols_by_cat)))
        table.add_row("Icon rows", f"{len(rows):,}")
        table.add_row("Files on disk", f"{disk_files_total:,}")
        table.add_row("Manifests checked", f"{manifests_checked:,}")
        table.add_row("Tiers", json.dumps(dict(tiers)))
        table.add_row("Terms", json.dumps(dict(terms)))
        table.add_row("Iconsax variant styles", json.dumps(dict(sorted(variant_styles.items()))))
        table.add_row("Visual styles", json.dumps(dict(sorted(visual_styles.items()))))
        table.add_row("currentColor SVGs", f"{current_color_count:,}/{len(rows):,}")
        table.add_row("Total bytes", f"{total_bytes:,}")
        table.add_row("Errors", str(len(errors)))
        console.print(table)

        if errors:
            for err in errors[:60]:
                console.print(f"  [red]ERROR[/] {err}")
            if len(errors) > 60:
                console.print(f"  ... and {len(errors) - 60} more errors")
            console.print(f"[bold red]VERIFICATION FAILED ({len(errors)} errors)[/]")
            return 1
        console.print("[bold green]VERIFICATION PASSED[/]")
        return 0
    finally:
        db.close()


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="scrape_iconsax.py",
        description=(
            "Scrape all Iconsax categories (free + pro, rounded + straight) as SVGs "
            "into our unified MCP/Studio icon library."
        ),
    )
    p.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT_DIR)
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("discover", help="List all Iconsax categories & index totals (no writes)")

    ps = sub.add_parser("scrape", help="Download & integrate Iconsax icons into library/")
    ps.add_argument("-c", "--concurrency", type=int, default=24, help="Concurrent requests (default: 24)")
    ps.add_argument("--delay", type=float, default=0.0, help="Per-request delay seconds (default: 0)")
    ps.add_argument("--batch-size", type=int, default=500, help="Files/DB commit batch size (default: 500)")
    ps.add_argument("--limit", type=int, default=None, help="Optional cap after filtering (testing)")
    ps.add_argument(
        "--category",
        action="append",
        default=None,
        help="Category slug(s); repeat flag or comma-separate (default: all 95)",
    )
    ps.add_argument("--tier", choices=["both", "free", "pro"], default="both")
    ps.add_argument("--term", choices=["both", "rounded", "straight"], default="both")
    ps.add_argument(
        "--style",
        choices=["both", *EXPECTED_VARIANT_STYLES],
        default="both",
    )
    ps.add_argument("--force", action="store_true", help="Re-fetch/update icons even if already present")
    ps.add_argument("--dry-run", action="store_true", help="Fetch & validate only; no DB/file writes")
    ps.add_argument("--no-write", action="store_true", help="Alias for dry-run style no writes")
    ps.add_argument("--no-export", action="store_true", help="Skip FTS5 rebuild & manifest export")

    pv = sub.add_parser("verify", help="Verify Iconsax files, DB rows, manifests, FTS & coverage")
    pv.add_argument(
        "--expected",
        type=int,
        default=EXPECTED_VERIFIED_ICON_COUNT,
        help=(
            "Expected minimum icon count "
            f"(default: {EXPECTED_VERIFIED_ICON_COUNT}; 50,964 indexed minus 4 upstream CDN 404s)"
        ),
    )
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
