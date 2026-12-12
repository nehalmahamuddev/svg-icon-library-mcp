"""Fast SVG parser and metadata extractor for MCP search & filtering."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Any

_SVG_OPEN_TAG_RE = re.compile(r"<svg\b([^>]*)>", re.IGNORECASE | re.DOTALL)
_ATTR_RE_CACHE: dict[str, re.Pattern[str]] = {}
_ELEMENT_TAG_RE = re.compile(
    r"<(path|circle|rect|ellipse|line|polyline|polygon|g|text|use|defs|linearGradient|radialGradient)\b",
    re.IGNORECASE,
)
_COLOR_ATTR_RE = re.compile(
    r'\b(?:fill|stroke)\s*=\s*["\']([^"\']+)["\']', re.IGNORECASE
)
_STYLE_COLOR_RE = re.compile(
    r'(?:^|[;\s])(?:fill|stroke)\s*:\s*([^;"\']+)', re.IGNORECASE
)
_HEX_RE = re.compile(r"^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$", re.IGNORECASE)
_HAS_STROKE_RE = re.compile(
    r'(?:\bstroke\s*=\s*["\'](?!none|transparent)[^"\']+["\'])|(?:stroke\s*:\s*(?!none|transparent)[^;"\']+)',
    re.IGNORECASE,
)
_HAS_FILL_RE = re.compile(
    r'(?:\bfill\s*=\s*["\'](?!none|transparent)[^"\']+["\'])|(?:fill\s*:\s*(?!none|transparent)[^;"\']+)',
    re.IGNORECASE,
)
_IGNORE_COLORS = frozenset({"none", "transparent", "inherit", "initial", "unset", "currentcolor"})


@dataclass(slots=True)
class SvgMetrics:
    is_valid: bool
    view_box: str | None
    width: str | None
    height: str | None
    element_count: int
    colors: list[str]
    color_count: int
    is_multicolor: bool
    style: str
    byte_size: int
    sha256: str


def _get_attr(tag_attrs: str, name: str) -> str | None:
    pat = _ATTR_RE_CACHE.get(name)
    if pat is None:
        pat = re.compile(rf'\b{re.escape(name)}\s*=\s*["\']([^"\']+)["\']', re.IGNORECASE)
        _ATTR_RE_CACHE[name] = pat
    m = pat.search(tag_attrs)
    return m.group(1).strip() if m else None


def _normalize_color(raw: str) -> str | None:
    c = raw.strip().lower()
    if not c or c in _IGNORE_COLORS or c.startswith("url("):
        return None
    if _HEX_RE.match(c):
        if len(c) == 4:  # #rgb -> #rrggbb
            c = f"#{c[1]*2}{c[2]*2}{c[3]*2}"
        return c
    if c.startswith(("rgb(", "rgba(", "hsl(", "hsla(")) or c.isalpha():
        return c
    return None


def analyze_svg(svg_text: str) -> SvgMetrics:
    """Extract structural and visual metadata from raw SVG text."""
    encoded = svg_text.encode("utf-8", errors="replace")
    byte_size = len(encoded)
    sha256 = hashlib.sha256(encoded).hexdigest()

    open_match = _SVG_OPEN_TAG_RE.search(svg_text)
    if not open_match:
        return SvgMetrics(
            is_valid=False,
            view_box=None,
            width=None,
            height=None,
            element_count=0,
            colors=[],
            color_count=0,
            is_multicolor=False,
            style="unknown",
            byte_size=byte_size,
            sha256=sha256,
        )

    tag_attrs = open_match.group(1)
    view_box = _get_attr(tag_attrs, "viewBox")
    width = _get_attr(tag_attrs, "width")
    height = _get_attr(tag_attrs, "height")

    elements = _ELEMENT_TAG_RE.findall(svg_text)
    element_count = len(elements)

    colors_seen: dict[str, None] = {}
    for m in _COLOR_ATTR_RE.finditer(svg_text):
        nc = _normalize_color(m.group(1))
        if nc is not None:
            colors_seen[nc] = None
    for m in _STYLE_COLOR_RE.finditer(svg_text):
        nc = _normalize_color(m.group(1))
        if nc is not None:
            colors_seen[nc] = None

    colors = list(colors_seen.keys())[:32]
    color_count = len(colors_seen)
    is_multicolor = color_count > 1

    has_stroke = bool(_HAS_STROKE_RE.search(svg_text))
    has_fill = bool(_HAS_FILL_RE.search(svg_text))

    if color_count >= 3:
        style = "multicolor"
    elif color_count == 2:
        style = "duotone"
    elif has_stroke and not has_fill:
        style = "outline"
    elif has_stroke and has_fill:
        # Often outline icons explicitly set fill="none" on root or child
        if 'fill="none"' in svg_text.lower() or "fill:none" in svg_text.lower():
            style = "outline"
        else:
            style = "filled"
    else:
        style = "filled"

    return SvgMetrics(
        is_valid=True,
        view_box=view_box,
        width=width,
        height=height,
        element_count=element_count,
        colors=colors,
        color_count=color_count,
        is_multicolor=is_multicolor,
        style=style,
        byte_size=byte_size,
        sha256=sha256,
    )


def build_keywords(
    title: str | None,
    slug: str | None,
    collection_name: str | None = None,
    tags: list[str] | None = None,
    author: str | None = None,
) -> str:
    """Build a normalized keyword string for FTS5 full-text search."""
    parts: list[str] = []
    if title:
        parts.append(title)
    if slug:
        parts.append(slug.replace("-", " "))
    if collection_name:
        parts.append(collection_name)
    if tags:
        parts.extend(str(t) for t in tags if t)
    if author:
        parts.append(author)
    tokens: dict[str, None] = {}
    for p in parts:
        for tok in re.split(r"[\s_\-/,:;.|()]+", p.lower()):
            tok = tok.strip()
            if tok and len(tok) > 1:
                tokens[tok] = None
    return " ".join(tokens.keys())


def metrics_to_dict(m: SvgMetrics) -> dict[str, Any]:
    return {
        "view_box": m.view_box,
        "width": m.width,
        "height": m.height,
        "element_count": m.element_count,
        "colors": m.colors,
        "color_count": m.color_count,
        "is_multicolor": m.is_multicolor,
        "style": m.style,
        "byte_size": m.byte_size,
        "sha256": m.sha256,
    }
