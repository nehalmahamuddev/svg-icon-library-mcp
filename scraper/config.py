"""Configuration, constants, and Windows-safe path helpers."""

from __future__ import annotations

import re
from pathlib import Path

BASE_URL = "https://www.svgviewer.dev"
DIRECTORY_URL_TEMPLATE = f"{BASE_URL}/directory/all/{{page}}"
ICON_DETAIL_URL_TEMPLATE = f"{BASE_URL}/s/{{icon_id}}/{{slug}}"

DEFAULT_OUTPUT_DIR = Path("library")
DEFAULT_CONCURRENCY = 8
DEFAULT_ENRICH_CONCURRENCY = 6
DEFAULT_DELAY = 0.05
DEFAULT_TIMEOUT = 25.0
DEFAULT_MAX_RETRIES = 5

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate",
}

_WINDOWS_RESERVED = frozenset(
    {
        "con", "prn", "aux", "nul",
        "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
        "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    }
)
_UNSAFE_CHARS_RE = re.compile(r'[^a-zA-Z0-9\-]+')
_MULTI_DASH_RE = re.compile(r"-{2,}")


def sanitize_slug(value: str | None, fallback: str = "icon", max_len: int = 70) -> str:
    """Return a clean, lowercase, Windows-safe slug suitable for files and folders."""
    raw = (value or "").strip().lower()
    cleaned = _UNSAFE_CHARS_RE.sub("-", raw)
    cleaned = _MULTI_DASH_RE.sub("-", cleaned).strip("-")
    if not cleaned:
        cleaned = fallback
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip("-") or fallback
    if cleaned in _WINDOWS_RESERVED:
        cleaned = f"{cleaned}-icon"
    return cleaned


def slug_to_title(slug: str | None) -> str:
    """Convert a kebab-case slug into a human-readable title."""
    if not slug:
        return ""
    words = [w for w in re.split(r"[-_\s]+", slug.strip()) if w]
    return " ".join(w.capitalize() for w in words)


def build_collection_relpath(collection_id: int | None, collection_slug: str | None = None) -> str:
    """Compute a NTFS-friendly bucketed relative folder path (POSIX separators).

    Groups collections into buckets of 100 (e.g. icons/b088/08874_retro-dining-line-icons)
    so no single directory ever holds thousands of entries on Windows NTFS.
    """
    if collection_id is None:
        return "icons/uncategorized"
    bucket = f"b{collection_id // 100:03d}"
    cid_str = f"{collection_id:05d}"
    if collection_slug:
        safe_col = sanitize_slug(collection_slug, fallback="collection", max_len=60)
        folder = f"{cid_str}_{safe_col}"
    else:
        folder = cid_str
    return f"icons/{bucket}/{folder}"


def build_icon_filename(icon_id: int, slug: str | None, title: str | None = None) -> str:
    """Build a deterministic, unique, human-readable SVG filename."""
    safe = sanitize_slug(slug or title, fallback="icon", max_len=70)
    return f"{safe}__{icon_id}.svg"
