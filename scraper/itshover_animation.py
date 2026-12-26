"""
Convert recorded Motion (motion/react) animation calls from ItsHover icons into
self-contained, autoplaying CSS / SMIL animations embedded in standalone SVGs.

The ItsHover reference site uses React + Motion hover handlers.  For our SVG
library (served raw, through MCP, and inside <img> tags) hover events do not
reach the SVG, so we bake the start/stop timelines into looping CSS keyframes.
"""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from lxml import etree

# ---------------------------------------------------------------------------
# Constants & easing
# ---------------------------------------------------------------------------

TRANSFORM_PROPS = (
    "x",
    "y",
    "scale",
    "scaleX",
    "scaleY",
    "rotate",
    "rotateX",
    "rotateY",
    "skewX",
    "skewY",
)
TRANSFORM_DEFAULTS = {
    "x": 0.0,
    "y": 0.0,
    "scale": 1.0,
    "scaleX": 1.0,
    "scaleY": 1.0,
    "rotate": 0.0,
    "rotateX": 0.0,
    "rotateY": 0.0,
    "skewX": 0.0,
    "skewY": 0.0,
}

EASE_IN = (0.42, 0.0, 1.0, 1.0)
EASE_OUT = (0.0, 0.0, 0.58, 1.0)
EASE_IN_OUT = (0.42, 0.0, 0.58, 1.0)
EASE_SPRING = (0.22, 1.0, 0.36, 1.0)

EASING_MAP: dict[str, tuple[float, float, float, float] | None] = {
    "linear": None,
    "easeIn": EASE_IN,
    "easeOut": EASE_OUT,
    "easeInOut": EASE_IN_OUT,
    "backOut": (0.33, 1.53, 0.69, 0.99),
    "backIn": (0.36, 0.0, 0.66, -0.56),
    "anticipate": (0.36, 0.0, 0.66, -0.56),
    "ease": (0.25, 0.1, 0.25, 1.0),
}

HOLD_AFTER_START = 0.7
HOLD_AFTER_STOP = 0.35
TIME_EPS = 1e-6
JUMP_EPS = 0.001

_ANIMATIONS_FILE = Path(__file__).with_name("itshover_animations.json")
_ANIMATION_CACHE: dict[str, dict[str, Any]] | None = None


def load_animations(path: Path | None = None) -> dict[str, dict[str, Any]]:
    global _ANIMATION_CACHE
    if path is None:
        if _ANIMATION_CACHE is None:
            fp = _ANIMATIONS_FILE
            if not fp.exists():
                _ANIMATION_CACHE = {}
            else:
                _ANIMATION_CACHE = json.loads(fp.read_text(encoding="utf-8"))
        return _ANIMATION_CACHE
    return json.loads(Path(path).read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# Track model
# ---------------------------------------------------------------------------


@dataclass
class Track:
    el: Any
    prop: str  # logical property (transform subprop or CSS channel input)
    start: float
    duration: float
    cycles: Optional[int]  # None == infinite
    repeat_delay: float
    ease: Optional[tuple[float, float, float, float]]
    times: Optional[list[float]]
    values: Optional[list[Any]]
    seq: int
    explicit: bool
    scalar_target: Any = None


# ---------------------------------------------------------------------------
# Easing math
# ---------------------------------------------------------------------------


def _cubic_bezier(p1: float, p2: float, t: float) -> float:
    mt = 1.0 - t
    return 3.0 * mt * mt * t * p1 + 3.0 * mt * t * t * p2 + t * t * t


def apply_ease(ease: Optional[tuple[float, float, float, float]], x: float) -> float:
    if ease is None:
        return x
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    a, b, c, d = ease
    lo, hi = 0.0, 1.0
    for _ in range(26):
        mid = (lo + hi) * 0.5
        if _cubic_bezier(a, c, mid) < x:
            lo = mid
        else:
            hi = mid
    t = (lo + hi) * 0.5
    return _cubic_bezier(b, d, t)


def parse_ease(value: Any, opt: dict[str, Any] | None = None) -> Optional[tuple[float, float, float, float]] | None:
    if opt and opt.get("type") == "spring":
        return EASE_SPRING
    if value is None:
        # Motion's default tween easing for animate() is easeOut.
        return EASE_OUT
    if isinstance(value, (list, tuple)) and len(value) == 4 and all(
        isinstance(x, (int, float)) for x in value
    ):
        return (float(value[0]), float(value[1]), float(value[2]), float(value[3]))
    if isinstance(value, str):
        if value in EASING_MAP:
            return EASING_MAP[value]
        # Fallback for uncommon named easings
        return EASE_IN_OUT
    return EASE_IN_OUT


def ease_to_css(ease: Optional[tuple[float, float, float, float]]) -> str:
    if ease is None:
        return "linear"
    a, b, c, d = ease
    return f"cubic-bezier({_fmt(a)},{_fmt(b)},{_fmt(c)},{_fmt(d)})"


# ---------------------------------------------------------------------------
# Number formatting
# ---------------------------------------------------------------------------


def _fmt(v: float) -> str:
    if not isinstance(v, (int, float)):
        return str(v)
    if not math.isfinite(v):
        return "0"
    r = round(float(v), 4)
    if r == 0:
        return "0"
    s = f"{r:.4f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


def _fmt_pct(p: float) -> str:
    r = round(float(p), 3)
    if r == 0:
        return "0"
    if r == 100:
        return "100"
    s = f"{r:.3f}".rstrip("0").rstrip(".")
    return s


def _fmt_sec(v: float) -> str:
    s = f"{round(float(v), 4):.4f}".rstrip("0").rstrip(".")
    return (s if s else "0") + "s"


# ---------------------------------------------------------------------------
# Selector resolution (matches the recorded Motion selectors)
# ---------------------------------------------------------------------------

_SELECTOR_PART_RE = re.compile(
    r"^(?:([a-zA-Z][\w-]*))?"
    r"(?:\.([\w-]+))?"
    r"(?::nth-of-type\((\d+)\))?"
    r"(?:\[class\^=['\"]([^'\"]+)['\"]\])?$"
)


def _parse_selector_part(part: str):
    return _SELECTOR_PART_RE.match(part.strip())


def resolve_elements(root: Any, selector: str) -> list[Any]:
    if selector == "__root__":
        return [root]
    if selector == "svg":
        return [root]
    if not selector or any(ch in selector for ch in ("\\", ">", "+", "~", ":")):
        # Only simple selectors (plus :nth-of-type handled below) were recorded
        if "nth-of-type" not in selector:
            return []
    parts = [p.strip() for p in selector.split(",") if p.strip()]
    parsed_parts = []
    for part in parts:
        m = _parse_selector_part(part)
        if m:
            parsed_parts.append(m.groups())
    if not parsed_parts:
        return []
    out: list[Any] = []
    seen: set[int] = set()
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        name = etree.QName(el).localname
        cls_attr = el.get("class") or ""
        cls = cls_attr.split()
        for tag, cls_name, nth, prefix in parsed_parts:
            if tag and name != tag:
                continue
            if cls_name and cls_name not in cls:
                continue
            if prefix and not cls_attr.startswith(prefix):
                continue
            if nth:
                parent = el.getparent()
                if parent is None:
                    continue
                sibs = [
                    x
                    for x in parent
                    if isinstance(x.tag, str) and etree.QName(x).localname == name
                ]
                try:
                    if sibs.index(el) + 1 != int(nth):
                        continue
                except ValueError:
                    continue
            if id(el) not in seen:
                seen.add(id(el))
                out.append(el)
            break
    return out


# ---------------------------------------------------------------------------
# DOM / style helpers
# ---------------------------------------------------------------------------


def _parse_style(style: str | None) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    if not style:
        return pairs
    for chunk in style.split(";"):
        chunk = chunk.strip()
        if not chunk or ":" not in chunk:
            continue
        k, v = chunk.split(":", 1)
        k = k.strip()
        if k:
            pairs.append((k, v.strip()))
    return pairs


def _style_map(el: Any) -> dict[str, str]:
    d: dict[str, str] = {}
    for k, v in _parse_style(el.get("style")):
        d[k.lower()] = v
    return d


def _style_number(el: Any, prop: str) -> Optional[float]:
    style = _style_map(el)
    raw = style.get(prop)
    if raw is None:
        raw = el.get(prop)
    if raw is None:
        return None
    m = re.search(r"-?\d*\.?\d+(?:e[-+]?\d+)?", str(raw))
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def _parse_color_attr(raw: str | None) -> Optional[str]:
    if raw is None:
        return None
    raw = raw.strip()
    return raw or None


def _parse_transform_components(el: Any) -> dict[str, float]:
    base = dict(TRANSFORM_DEFAULTS)
    style = _style_map(el)
    raw = style.get("transform")
    if raw is None:
        attr = el.get("transform")
        if attr:
            raw = attr
    if not raw or raw.strip().lower() in ("none", "initial"):
        return base
    for name, args in re.findall(r"([a-zA-Z]+)\(([^)]*)\)", raw):
        nums = []
        for tok in re.findall(r"-?\d*\.?\d+(?:e[-+]?\d+)?", args):
            try:
                nums.append(float(tok))
            except ValueError:
                pass
        if not nums:
            continue
        if name == "translateX":
            base["x"] = nums[0]
        elif name == "translateY":
            base["y"] = nums[0]
        elif name == "translate":
            base["x"] = nums[0]
            if len(nums) > 1:
                base["y"] = nums[1]
        elif name == "scale":
            if len(nums) > 1:
                base["scaleX"] = nums[0]
                base["scaleY"] = nums[1]
            else:
                base["scale"] = nums[0]
        elif name == "scaleX":
            base["scaleX"] = nums[0]
        elif name == "scaleY":
            base["scaleY"] = nums[0]
        elif name in ("rotate", "rotateX", "rotateY", "skewX", "skewY"):
            base[name] = nums[0]
    return base


def _inherit_attr_number(el: Any, prop: str, default: float) -> float:
    cur: Any = el
    while cur is not None:
        style = _style_map(cur)
        if prop in style:
            m = re.search(r"-?\d*\.?\d+(?:e[-+]?\d+)?", style[prop])
            if m:
                return float(m.group(0))
        val = cur.get(prop)
        if val is not None:
            m = re.search(r"-?\d*\.?\d+(?:e[-+]?\d+)?", str(val))
            if m:
                return float(m.group(0))
        cur = cur.getparent()
    return default


def _baseline(el: Any, prop: str) -> Any:
    style = _style_map(el)
    if prop == "opacity":
        if "opacity" in style:
            try:
                return float(re.search(r"-?\d*\.?\d+", style["opacity"]).group(0))  # type: ignore[union-attr]
            except Exception:
                pass
        raw = el.get("opacity")
        if raw is not None:
            try:
                return float(raw)
            except ValueError:
                pass
        return 1.0
    if prop == "stroke-width":
        return _inherit_attr_number(el, "stroke-width", 2.0)
    if prop == "dasharray":
        raw = style.get("stroke-dasharray") or el.get("stroke-dasharray")
        if raw:
            m = re.search(r"-?\d*\.?\d+(?:e[-+]?\d+)?", raw)
            if m:
                try:
                    return float(m.group(0))
                except ValueError:
                    pass
        return 1.0
    if prop == "dashoffset":
        raw = style.get("stroke-dashoffset") or el.get("stroke-dashoffset")
        if raw:
            m = re.search(r"-?\d*\.?\d+(?:e[-+]?\d+)?", raw)
            if m:
                try:
                    return float(m.group(0))
                except ValueError:
                    pass
        return 0.0
    if prop == "color":
        return _parse_color_attr(style.get("color")) or _parse_color_attr(el.get("color")) or "currentColor"
    if prop == "stroke":
        return _parse_color_attr(style.get("stroke")) or _parse_color_attr(el.get("stroke")) or "currentColor"
    if prop == "fill":
        return _parse_color_attr(style.get("fill")) or _parse_color_attr(el.get("fill")) or "none"
    if prop in ("x1", "x2"):
        try:
            return float(el.get(prop, 0) or 0)
        except ValueError:
            return 0.0
    return 0.0


def _wrap_element(el: Any) -> Any:
    parent = el.getparent()
    if parent is None:
        raise ValueError("Cannot wrap root element")
    ns = etree.QName(el).namespace
    wrapper = etree.Element(f"{{{ns}}}g" if ns else "g")
    idx = parent.index(el)
    wrapper.tail = el.tail
    el.tail = None
    parent.insert(idx, wrapper)
    wrapper.append(el)
    return wrapper


# ---------------------------------------------------------------------------
# Track simulation
# ---------------------------------------------------------------------------


def _parse_rgba(raw: str):
    s = raw.strip().lower()
    m = re.fullmatch(r"#([0-9a-f]{3,8})", s)
    if m:
        h = m.group(1)
        if len(h) in (3, 4):
            h = "".join(ch * 2 for ch in h)
        if len(h) == 6:
            h += "ff"
        if len(h) != 8:
            return None
        return (
            int(h[0:2], 16),
            int(h[2:4], 16),
            int(h[4:6], 16),
            int(h[6:8], 16) / 255.0,
        )
    m = re.fullmatch(r"rgba?\(([^)]+)\)", s)
    if m:
        parts = [p.strip() for p in re.split(r"[,\s/]+", m.group(1)) if p.strip()]
        if len(parts) in (3, 4):
            try:
                rgb = []
                for p in parts[:3]:
                    if p.endswith("%"):
                        rgb.append(max(0.0, min(255.0, float(p[:-1]) * 2.55)))
                    else:
                        rgb.append(max(0.0, min(255.0, float(p))))
                a = float(parts[3]) if len(parts) == 4 else 1.0
                return (rgb[0], rgb[1], rgb[2], max(0.0, min(1.0, a)))
            except ValueError:
                return None
    return None


def _interp(v0: Any, v1: Any, p: float) -> Any:
    if isinstance(v0, (int, float)) and isinstance(v1, (int, float)):
        return v0 + (v1 - v0) * p
    if isinstance(v0, str) and isinstance(v1, str):
        c0 = _parse_rgba(v0)
        c1 = _parse_rgba(v1)
        if c0 and c1:
            r = c0[0] + (c1[0] - c0[0]) * p
            g = c0[1] + (c1[1] - c0[1]) * p
            b = c0[2] + (c1[2] - c0[2]) * p
            a = c0[3] + (c1[3] - c0[3]) * p
            if a >= 0.9995:
                return f"#{int(round(r)):02x}{int(round(g)):02x}{int(round(b)):02x}"
            return f"rgba({_fmt(r)},{_fmt(g)},{_fmt(b)},{_fmt(a)})"
    return v1 if p >= 0.5 else v0


def _sample_track(tr: Track, p: float) -> Any:
    vals = tr.values or []
    times = tr.times or []
    if not vals:
        return 0.0
    if len(vals) == 1:
        return vals[0]
    if p <= times[0]:
        return vals[0]
    if p >= times[-1]:
        return vals[-1]
    for i in range(len(times) - 1):
        if times[i] <= p <= times[i + 1] + 1e-12:
            span = times[i + 1] - times[i]
            lp = 0.0 if span <= 1e-12 else (p - times[i]) / span
            lp = apply_ease(tr.ease, max(0.0, min(1.0, lp)))
            return _interp(vals[i], vals[i + 1], lp)
    return vals[-1]


def _track_value_local(tr: Track, local: float) -> Any:
    """Value of a track ``local`` seconds after a given occurrence start."""
    if tr.duration <= 0:
        return (tr.values or [0.0])[-1]
    if local <= 0:
        return _sample_track(tr, 0.0)
    if local >= tr.duration - 1e-9:
        return (tr.values or [0.0])[-1]
    return _sample_track(tr, local / tr.duration)


def _track_value_at(tr: Track, tau: float) -> Any:
    local = tau - tr.start
    if local < -1e-9:
        return None
    if tr.duration <= 0:
        return (tr.values or [0.0])[-1]
    if tr.cycles is None:
        period = tr.duration + tr.repeat_delay
        if period <= 1e-9:
            period = tr.duration
        m = local % period if period > 0 else 0.0
        if m >= tr.duration - 1e-9:
            return (tr.values or [0.0])[-1]
        return _sample_track(tr, m / tr.duration)
    total = tr.cycles * tr.duration + max(0, tr.cycles - 1) * tr.repeat_delay
    if local >= total - 1e-9:
        return (tr.values or [0.0])[-1]
    per = tr.duration + tr.repeat_delay
    k = int(local // per) if per > 0 else 0
    if k >= tr.cycles:
        k = tr.cycles - 1
    m = local - k * per
    if m >= tr.duration - 1e-9:
        return (tr.values or [0.0])[-1]
    return _sample_track(tr, m / tr.duration)


def _winner_finite(tracks: list[Track], tau: float) -> Optional[Track]:
    winner = None
    for tr in tracks:
        if tr.start <= tau + 1e-7:
            winner = tr
        else:
            break
    return winner


def _value_finite(tracks: list[Track], base: Any, tau: float) -> Any:
    w = _winner_finite(tracks, tau)
    if w is None:
        return base
    v = _track_value_at(w, tau)
    return base if v is None else v


def _ease_finite(tracks: list[Track], tau: float) -> Optional[tuple[float, float, float, float]]:
    w = _winner_finite(tracks, tau)
    if w is None or w.duration <= 0:
        return None
    local = tau - w.start
    if local < 0:
        return None
    if w.cycles is None:
        per = w.duration + w.repeat_delay
        if per <= 0:
            per = w.duration
        m = local % per
    else:
        total = w.cycles * w.duration + max(0, w.cycles - 1) * w.repeat_delay
        if local >= total - 1e-9:
            return None
        per = w.duration + w.repeat_delay
        k = int(local // per) if per > 0 else 0
        if k >= w.cycles:
            k = w.cycles - 1
        m = local - k * per
    if m >= w.duration - 1e-9:
        return None
    # mid-segment: same ease across segments in our model
    if w.values and len(w.times or []) > 1:
        p = m / w.duration
        times = w.times or [0.0, 1.0]
        for i in range(len(times) - 1):
            if times[i] <= p <= times[i + 1] + 1e-12:
                return w.ease
    return w.ease


def _winner_occ(
    tracks: list[Track], tau: float, start_resolver: Callable[[Track], float], period_resolver: Callable[[Track], float]
) -> Optional[tuple[Track, float]]:
    best: Optional[tuple[Track, float]] = None
    best_key: Optional[tuple[float, int]] = None
    for tr in tracks:
        s = start_resolver(tr)
        per = period_resolver(tr)
        if per <= 1e-9:
            per = 1e-9
        k = math.floor((tau - s) / per + 1e-9)
        occ = s + k * per
        local = tau - occ
        if local < -1e-6:
            k -= 1
            occ = s + k * per
            local = tau - occ
        key = (occ, tr.seq)
        if best_key is None or key > best_key:
            best_key = key
            best = (tr, local)
    return best


def _value_cycle(tracks: list[Track], base: Any, tau: float, P: float) -> Any:
    occ = _winner_occ(tracks, tau, lambda tr: tr.start, lambda tr: P)
    if occ is None:
        return base
    tr, local = occ
    v = _track_value_local(tr, local)
    return base if v is None else v


def _ease_cycle(tracks: list[Track], tau: float, P: float) -> Optional[tuple[float, float, float, float]]:
    occ = _winner_occ(tracks, tau, lambda tr: tr.start, lambda tr: P)
    if occ is None:
        return None
    tr, local = occ
    if tr.duration <= 0 or local < 0 or local >= tr.duration - 1e-9:
        return None
    return tr.ease


def _value_inf(tracks: list[Track], base: Any, tau: float, D: float) -> Any:
    occ = _winner_occ(
        tracks,
        tau,
        lambda tr: tr.start - D,
        lambda tr: max(tr.duration + tr.repeat_delay, 1e-6),
    )
    if occ is None:
        return base
    tr, local = occ
    v = _track_value_local(tr, local)
    return base if v is None else v


def _ease_inf(tracks: list[Track], tau: float, D: float) -> Optional[tuple[float, float, float, float]]:
    occ = _winner_occ(
        tracks,
        tau,
        lambda tr: tr.start - D,
        lambda tr: max(tr.duration + tr.repeat_delay, 1e-6),
    )
    if occ is None:
        return None
    tr, local = occ
    if tr.duration <= 0 or local < 0 or local >= tr.duration - 1e-9:
        return None
    return tr.ease


def _track_active_end(tr: Track) -> float:
    if tr.duration <= 0:
        return tr.start
    if tr.cycles is None:
        return float("inf")
    total = tr.cycles * tr.duration + max(0, tr.cycles - 1) * tr.repeat_delay
    return tr.start + total


def _max_end(tracks: Iterable[Track]) -> float:
    end = 0.0
    for tr in tracks:
        e = _track_active_end(tr)
        if e != float("inf") and e > end:
            end = e
    return end


# ---------------------------------------------------------------------------
# Recording expansion
# ---------------------------------------------------------------------------


def _prop_options(opts: dict[str, Any], prop: str) -> dict[str, Any]:
    base: dict[str, Any] = {}
    for k, v in (opts or {}).items():
        if isinstance(v, dict) and not (v.get("__delayFn") or v.get("__fn")):
            continue
        base[k] = v
    specific = opts.get(prop) if isinstance(opts or {}, dict) else None
    if isinstance(specific, dict) and not (specific.get("__delayFn") or specific.get("__fn")):
        merged = dict(base)
        for k, v in specific.items():
            merged[k] = v
        return merged
    return base


def _resolve_delay(raw: Any, el_index: int) -> float:
    if isinstance(raw, dict) and raw.get("__delayFn"):
        vals = raw.get("values") or []
        if el_index < len(vals):
            try:
                return float(vals[el_index])
            except (TypeError, ValueError):
                return 0.0
        return 0.0
    try:
        return float(raw or 0.0)
    except (TypeError, ValueError):
        return 0.0


def _has_infinite_option(opt: dict[str, Any]) -> bool:
    rep = opt.get("repeat")
    if rep == "__INF__":
        return True
    if isinstance(rep, float) and math.isinf(rep):
        return True
    return False


def _call_has_infinite(call: dict[str, Any]) -> bool:
    opts = call.get("options") or {}
    if _has_infinite_option(opts):
        return True
    for v in opts.values():
        if isinstance(v, dict) and _has_infinite_option(v):
            return True
    return False


def _call_signature(call: dict[str, Any]) -> str:
    return json.dumps(
        [call.get("selector"), call.get("keyframes"), call.get("options")],
        sort_keys=True,
    )


def detect_mode(spec: dict[str, Any]) -> tuple[str, Optional[float]]:
    """Return (mode, loop_period_s).

    mode is one of: 'finite', 'infinite', 'cycle'.
    """
    calls = spec.get("calls") or []
    if calls:
        s0 = _call_signature(calls[0])
        repeats = sorted(
            float(c.get("t", 0.0)) / 1000.0
            for c in calls[1:]
            if _call_signature(c) == s0 and float(c.get("t", 0.0)) > 0
        )
        if repeats:
            return "cycle", repeats[0]
    if any(_call_has_infinite(c) for c in calls):
        return "infinite", None
    return "finite", None


def _logical_prop(prop: str) -> Optional[str]:
    if prop in TRANSFORM_PROPS:
        return prop
    if prop == "pathLength":
        return "dasharray"
    if prop == "pathOffset":
        return "dashoffset"
    if prop == "strokeWidth":
        return "stroke-width"
    if prop in ("opacity", "color", "stroke", "fill"):
        return prop
    return None


@dataclass
class ExpandResult:
    tracks: list[Track] = field(default_factory=list)
    smil: list[dict[str, Any]] = field(default_factory=list)
    origin_overrides: dict[Any, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)


def _expand_calls(
    root: Any,
    calls: list[dict[str, Any]],
    phase_offset: float,
    seq_start: int,
    warnings: list[str],
    origin_overrides: dict[Any, str],
    smil: list[dict[str, Any]],
) -> tuple[list[Track], int]:
    tracks: list[Track] = []
    seq = seq_start
    for call in calls:
        selector = call.get("selector") or ""
        els = resolve_elements(root, selector)
        if not els:
            warnings.append(f"selector matched nothing: {selector}")
            seq += 1
            continue
        kfs = call.get("keyframes") or {}
        opts_all = call.get("options") or {}
        t_call = float(call.get("t", 0.0)) / 1000.0
        call_seq = seq
        seq += 1
        for pi, el in enumerate(els):
            for prop, rawval in kfs.items():
                if prop == "transformOrigin":
                    if isinstance(rawval, str):
                        origin_overrides[el] = rawval
                    continue
                if prop in ("x1", "x2"):
                    opt = _prop_options(opts_all, prop)
                    delay = _resolve_delay(opt.get("delay"), pi)
                    vals = rawval if isinstance(rawval, list) else [rawval]
                    times = opt.get("times")
                    n = len(vals)
                    if isinstance(times, list) and len(times) == n:
                        tlist = [float(x) for x in times]
                    elif n > 1:
                        tlist = [i / (n - 1) for i in range(n)]
                    else:
                        tlist = [0.0, 1.0]
                    smil.append(
                        {
                            "el": el,
                            "prop": prop,
                            "values": [float(v) for v in vals if isinstance(v, (int, float))],
                            "times": tlist,
                            "duration": float(opt.get("duration", 0.3) if opt.get("duration") is not None else 0.3),
                            "delay": delay + phase_offset + t_call,
                            "ease": parse_ease(opt.get("ease"), opt),
                            "repeat": opt.get("repeat"),
                        }
                    )
                    continue
                lprop = _logical_prop(prop)
                if lprop is None:
                    warnings.append(f"unsupported property: {prop}")
                    continue
                opt = _prop_options(opts_all, prop)
                delay = _resolve_delay(opt.get("delay"), pi)
                start = phase_offset + t_call + delay
                dur_raw = opt.get("duration", 0.3)
                duration = float(dur_raw) if dur_raw is not None else 0.3
                ease = parse_ease(opt.get("ease"), opt)
                rep_raw = opt.get("repeat", 0)
                if rep_raw == "__INF__" or (isinstance(rep_raw, float) and math.isinf(rep_raw)):
                    cycles: Optional[int] = None
                else:
                    try:
                        rep_n = int(rep_raw or 0)
                    except (TypeError, ValueError):
                        rep_n = 0
                    cycles = max(0, rep_n) + 1
                try:
                    repeat_delay = float(opt.get("repeatDelay", 0.0) or 0.0)
                except (TypeError, ValueError):
                    repeat_delay = 0.0
                if lprop == "dasharray" and rawval is not None and isinstance(rawval, str):
                    # string pathLength values are unexpected; skip
                    warnings.append(f"string pathLength on {prop}")
                    continue
                if isinstance(rawval, list):
                    vals = list(rawval)
                    if lprop == "dashoffset":
                        vals = [(-float(v)) if isinstance(v, (int, float)) else v for v in vals]
                    explicit = True
                    n = len(vals)
                    times_opt = opt.get("times")
                    if isinstance(times_opt, list) and len(times_opt) == n:
                        times = [float(x) for x in times_opt]
                    elif n > 1:
                        times = [i / (n - 1) for i in range(n)]
                    else:
                        times = [0.0, 1.0]
                    tracks.append(
                        Track(
                            el=el,
                            prop=lprop,
                            start=start,
                            duration=duration,
                            cycles=cycles,
                            repeat_delay=repeat_delay,
                            ease=ease,
                            times=times,
                            values=vals,
                            seq=call_seq,
                            explicit=explicit,
                        )
                    )
                else:
                    target = rawval
                    if lprop == "dashoffset" and isinstance(target, (int, float)):
                        target = -float(target)
                    tracks.append(
                        Track(
                            el=el,
                            prop=lprop,
                            start=start,
                            duration=duration,
                            cycles=cycles,
                            repeat_delay=repeat_delay,
                            ease=ease,
                            times=None,
                            values=None,
                            seq=call_seq,
                            explicit=False,
                            scalar_target=target,
                        )
                    )
    return tracks, seq


def _resolve_scalars(tracks: list[Track]) -> None:
    groups: dict[tuple[int, str], list[Track]] = defaultdict(list)
    for tr in tracks:
        groups[(id(tr.el), tr.prop)].append(tr)
    for (_, prop), lst in groups.items():
        lst.sort(key=lambda t: (round(t.start, 6), t.seq))
        base = (
            _parse_transform_components(lst[0].el)[prop]
            if prop in TRANSFORM_PROPS
            else _baseline(lst[0].el, prop)
        )
        resolved: list[Track] = []
        for tr in lst:
            if not tr.explicit:
                cur = _value_finite(resolved, base, tr.start)
                tr.values = [cur, tr.scalar_target]
                tr.times = [0.0, 1.0]
                tr.explicit = True
            resolved.append(tr)


# ---------------------------------------------------------------------------
# Channel generation
# ---------------------------------------------------------------------------

CHANNEL_CSS_PROP = {
    "transform": "transform",
    "opacity": "opacity",
    "dasharray": "stroke-dasharray",
    "dashoffset": "stroke-dashoffset",
    "stroke-width": "stroke-width",
    "color": "color",
    "stroke": "stroke",
    "fill": "fill",
}


def _channel_of(prop: str) -> str:
    if prop in TRANSFORM_PROPS:
        return "transform"
    return prop


def _format_scalar(prop: str, v: Any) -> str:
    if prop == "dasharray":
        return f"{_fmt(float(v))}px 1px"
    if prop == "dashoffset":
        return f"{_fmt(float(v))}px"
    if prop in ("opacity", "stroke-width"):
        return _fmt(float(v))
    return str(v)


def _compose_transform(
    state: dict[str, float], active: set[str], perspective: Optional[float]
) -> str:
    parts: list[str] = []
    if perspective is not None and ("rotateX" in active or "rotateY" in active):
        parts.append(f"perspective({_fmt(perspective)}px)")
    if "x" in active or "y" in active:
        parts.append(f"translateX({_fmt(state['x'])}px)")
        parts.append(f"translateY({_fmt(state['y'])}px)")
    if any(k in active for k in ("scale", "scaleX", "scaleY")):
        if "scaleX" in active or "scaleY" in active:
            sx = state["scale"] * state["scaleX"]
            sy = state["scale"] * state["scaleY"]
            parts.append(f"scale({_fmt(sx)},{_fmt(sy)})")
        else:
            parts.append(f"scale({_fmt(state['scale'])})")
    for k in ("rotate", "rotateX", "rotateY", "skewX", "skewY"):
        if k in active:
            parts.append(f"{k}({_fmt(state[k])}deg)")
    return " ".join(parts) if parts else "none"


class ChannelBuilder:
    def __init__(self, slug: str, name_counter: list[int]):
        self.slug = slug
        self.counter = name_counter
        self.keyframes_css: list[str] = []

    def _new_name(self) -> str:
        self.counter[0] += 1
        safe = re.sub(r"[^A-Za-z0-9_-]", "-", self.slug)
        return f"ih-{safe}-{self.counter[0]}"

    def generate(
        self,
        el: Any,
        channel: str,
        kind: str,
        tracks: list[Track],
        T: Optional[float] = None,
        delay: float = 0.0,
        P: Optional[float] = None,
    ) -> Optional[dict[str, Any]]:
        """Generate a CSS animation for ``channel`` on ``el``.

        kind: 'finite' | 'cycle' | 'infinite' | 'oneshot'
        Returns dict with keys: kind, name, shorthand, period, delay, constant_value, css_prop, keyframes_css
        or None when no animation is needed.
        """
        if not tracks:
            return None
        by_prop: dict[str, list[Track]] = defaultdict(list)
        for tr in tracks:
            by_prop[tr.prop].append(tr)
        for lst in by_prop.values():
            lst.sort(key=lambda t: (round(t.start, 6), t.seq))
        props = list(by_prop.keys())

        is_transform = channel == "transform"
        if is_transform:
            base_state = _parse_transform_components(el)
            base_persp = _style_map(el).get("perspective")
            perspective = None
            if base_persp:
                m = re.search(r"-?\d*\.?\d+", str(base_persp))
                if m:
                    perspective = float(m.group(0))
            non_default = {
                k for k, v in base_state.items() if abs(v - TRANSFORM_DEFAULTS[k]) > 1e-9
            }
            active_props = set(props) | non_default

            def base_for(prop: str) -> Any:
                return base_state[prop]
        else:
            single_prop = props[0]
            base_val = _baseline(el, single_prop)

            def base_for(prop: str) -> Any:
                return base_val

        # --- evaluator -----------------------------------------------------
        if kind in ("finite", "oneshot"):
            assert T is not None and T > 0

            def eval_prop(prop: str, tau: float) -> Any:
                return _value_finite(by_prop[prop], base_for(prop), tau)

            def eval_ease(prop: str, tau: float):
                return _ease_finite(by_prop[prop], tau)

        elif kind == "cycle":
            assert P is not None and P > 0

            def eval_prop(prop: str, tau: float) -> Any:
                return _value_cycle(by_prop[prop], base_for(prop), tau, P)

            def eval_ease(prop: str, tau: float):
                return _ease_cycle(by_prop[prop], tau, P)

        else:  # infinite
            assert P is not None and P > 0

            def eval_prop(prop: str, tau: float) -> Any:
                return _value_inf(by_prop[prop], base_for(prop), tau, delay)

            def eval_ease(prop: str, tau: float):
                return _ease_inf(by_prop[prop], tau, delay)

        def channel_value(tau: float) -> str:
            if is_transform:
                state = dict(base_state)
                for prop in props:
                    v = eval_prop(prop, tau)
                    if isinstance(v, (int, float)):
                        state[prop] = float(v)
                return _compose_transform(state, active_props, perspective)
            v = eval_prop(props[0], tau)
            return _format_scalar(props[0], v)

        def prop_values_at(tau: float) -> dict[str, Any]:
            return {prop: eval_prop(prop, tau) for prop in props}

        def channel_signature(tau: float) -> tuple:
            vals = prop_values_at(tau)
            return tuple(
                round(v, 6) if isinstance(v, (int, float)) else str(v)
                for v in (vals[p] for p in props)
            )

        # --- breakpoints ---------------------------------------------------
        bps: set[float] = {0.0}
        if kind in ("finite", "oneshot"):
            assert T is not None
            bps.add(T)
            for tr in tracks:
                if tr.duration <= 0:
                    s = tr.start
                    if 0 < s < T:
                        bps.add(s)
                        bps.add(max(0.0, s - JUMP_EPS))
                    continue
                cycles = tr.cycles if tr.cycles is not None else 1
                for k in range(cycles):
                    cs = tr.start + k * (tr.duration + tr.repeat_delay)
                    if cs > T + 1e-9:
                        break
                    if cs < 0:
                        continue
                    if cs > 0:
                        bps.add(cs)
                        bps.add(max(0.0, cs - JUMP_EPS))
                    for frac in tr.times or [0.0, 1.0]:
                        tt = cs + frac * tr.duration
                        if -1e-9 <= tt <= T + 1e-9:
                            bps.add(min(T, max(0.0, tt)))
                    ce = cs + tr.duration
                    if -1e-9 <= ce <= T + 1e-9:
                        bps.add(min(T, max(0.0, ce)))
        elif kind == "cycle":
            assert P is not None
            bps.add(P)
            for tr in tracks:
                if tr.duration <= 0:
                    if 0 < tr.start < P:
                        bps.add(tr.start)
                        bps.add(max(0.0, tr.start - JUMP_EPS))
                    continue
                if tr.start > 0:
                    bps.add(tr.start)
                    bps.add(max(0.0, tr.start - JUMP_EPS))
                for frac in tr.times or [0.0, 1.0]:
                    tt = tr.start + frac * tr.duration
                    if -1e-9 <= tt <= P + 1e-9:
                        bps.add(min(P, max(0.0, tt)))
                ce = tr.start + tr.duration
                if -1e-9 <= ce <= P + 1e-9:
                    bps.add(min(P, max(0.0, ce)))
        else:  # infinite
            assert P is not None
            bps.add(P)
            for tr in tracks:
                pt = tr.duration + tr.repeat_delay
                if pt <= 1e-9:
                    pt = tr.duration if tr.duration > 0 else P
                s_off = tr.start - delay
                n_cycles = max(1, int(round(P / pt))) if pt > 0 else 1
                for k in range(n_cycles + 1):
                    cs = s_off + k * pt
                    if cs < -1e-9 or cs >= P - 1e-9:
                        continue
                    cs = max(0.0, cs)
                    if cs > 0:
                        bps.add(cs)
                        bps.add(max(0.0, cs - JUMP_EPS))
                    for frac in tr.times or [0.0, 1.0]:
                        tt = cs + frac * tr.duration
                        if -1e-9 <= tt <= P + 1e-9:
                            bps.add(min(P, max(0.0, tt)))
                    ce = cs + tr.duration
                    if -1e-9 <= ce <= P + 1e-9:
                        bps.add(min(P, max(0.0, ce)))

        end_T = float(T if kind in ("finite", "oneshot") else P)
        bps_list = sorted({min(max(b, 0.0), end_T) for b in bps})
        bps_list = [b for b in bps_list if 0.0 <= b <= end_T + 1e-9]
        if not bps_list or bps_list[0] > 1e-9:
            bps_list.insert(0, 0.0)
        else:
            bps_list[0] = 0.0
        if bps_list[-1] < end_T - 1e-9:
            bps_list.append(end_T)
        else:
            bps_list[-1] = end_T
        # Remove too-close duplicates (keep the later breakpoint for right-limit at jumps)
        cleaned: list[float] = []
        for b in bps_list:
            if cleaned and abs(b - cleaned[-1]) < 1e-7:
                continue
            if cleaned and (b - cleaned[-1]) < (JUMP_EPS * 0.4):
                continue
            cleaned.append(b)
        bps_list = cleaned

        end_T = float(T if kind in ("finite", "oneshot") else P)
        periodic = kind in ("cycle", "infinite")
        left_eps = 1e-7

        def raw_props_at(tau: float) -> dict[str, Any]:
            return {prop: eval_prop(prop, tau) for prop in props}

        def left_props_at(tau: float) -> dict[str, Any]:
            if periodic and tau >= end_T - 1e-12:
                return raw_props_at(max(0.0, end_T - left_eps))
            return raw_props_at(tau)

        def channel_value_from(vals: dict[str, Any]) -> str:
            if is_transform:
                state = dict(base_state)
                for prop in props:
                    v = vals.get(prop)
                    if isinstance(v, (int, float)):
                        state[prop] = float(v)
                return _compose_transform(state, active_props, perspective)
            return _format_scalar(props[0], vals[props[0]])

        def channel_value(tau: float) -> str:
            return channel_value_from(raw_props_at(tau))

        def channel_value_left_end() -> str:
            return channel_value_from(left_props_at(end_T))

        # --- build keyframe entries ---------------------------------------
        entries: list[tuple[float, str, Optional[tuple[float, float, float, float]]]] = []

        def vals_equal(a: Any, b: Any) -> bool:
            if isinstance(a, (int, float)) and isinstance(b, (int, float)):
                return abs(float(a) - float(b)) < 1e-9
            return str(a) == str(b)

        def color_close(c0, c1, tol: float) -> bool:
            return (
                abs(c0[0] - c1[0]) <= tol
                and abs(c0[1] - c1[1]) <= tol
                and abs(c0[2] - c1[2]) <= tol
                and abs(c0[3] - c1[3]) <= 0.01
            )

        def color_lerp(c0, c1, w: float):
            return (
                c0[0] + (c1[0] - c0[0]) * w,
                c0[1] + (c1[1] - c0[1]) * w,
                c0[2] + (c1[2] - c0[2]) * w,
                c0[3] + (c1[3] - c0[3]) * w,
            )

        def interval_needs_split(
            v0: dict[str, Any],
            vm: dict[str, Any],
            v1: dict[str, Any],
            changed: list[str],
            tol_scale: float = 0.0025,
        ) -> bool:
            for prop in changed:
                a0, am, a1 = v0[prop], vm[prop], v1[prop]
                if all(isinstance(x, (int, float)) for x in (a0, am, a1)):
                    span = abs(float(a1) - float(a0))
                    tol = max(1e-4, tol_scale * max(1.0, span))
                    pred = (float(a0) + float(a1)) * 0.5
                    if abs(pred - float(am)) > tol:
                        return True
                    continue
                c0 = _parse_rgba(str(a0))
                c1 = _parse_rgba(str(a1))
                cm = _parse_rgba(str(am))
                if c0 and c1 and cm:
                    if not color_close(cm, color_lerp(c0, c1, 0.5), 2.0):
                        return True
                    continue
                # Non-interpolatable strings (e.g. currentColor): force refinement
                # so jumps aren't spread over a long interval.
                if str(a0) != str(a1):
                    if str(am) != str(a0) and str(am) != str(a1):
                        return True
                    if str(am) == str(a0) or str(am) == str(a1):
                        # step behaviour: force splits until reasonably short
                        return tol_scale > 0
            return False

        def build_dense_times(
            a: float,
            b: float,
            va_props: dict[str, Any],
            vb_props: dict[str, Any],
            changed: list[str],
        ) -> list[float]:
            if b - a <= 0.0025:
                return []
            out: list[float] = []

            def rec(
                t0: float,
                t1: float,
                v0: dict[str, Any],
                v1: dict[str, Any],
                depth: int,
            ) -> None:
                if t1 - t0 <= 0.0002:
                    return
                mid = (t0 + t1) * 0.5
                vm = raw_props_at(mid)
                if interval_needs_split(v0, vm, v1, changed) and depth < 5:
                    rec(t0, mid, v0, vm, depth + 1)
                    out.append(mid)
                    rec(mid, t1, vm, v1, depth + 1)

            rec(a, b, va_props, vb_props, 0)
            return sorted(out)

        n_bps = len(bps_list)
        for i in range(n_bps - 1):
            a = bps_list[i]
            b = bps_list[i + 1]
            if b - a <= 1e-9:
                continue
            is_last = i == n_bps - 2
            va_props = raw_props_at(a)
            if is_last:
                vb_props = left_props_at(b)
            else:
                vb_props = raw_props_at(b)
            changed = [
                p for p in props if not vals_equal(va_props[p], vb_props[p])
            ]
            if not changed:
                entries.append((a, channel_value_from(va_props), None))
                continue

            mid = (a + b) * 0.5
            ease_mixed = False
            shared_ease: Any = "UNSET"
            for prop in changed:
                ep = eval_ease(prop, mid)
                if shared_ease == "UNSET":
                    shared_ease = ep
                elif shared_ease != ep:
                    ease_mixed = True
                    break
            smooth = not ease_mixed
            if smooth:
                # Validate that one CSS timing function over [a,b] reproduces
                # the track's per-property values (source may be sub-segment).
                e_check = None if shared_ease == "UNSET" else shared_ease
                for prop in changed:
                    a0, a1 = va_props[prop], vb_props[prop]
                    if isinstance(a0, (int, float)) and isinstance(a1, (int, float)):
                        span = abs(float(a1) - float(a0))
                        tol = max(1e-4, 0.0025 * max(1.0, span))
                        for q in (0.25, 0.5, 0.75):
                            true_v = raw_props_at(a + (b - a) * q)[prop]
                            w = apply_ease(e_check, q) if e_check is not None else q
                            pred_v = float(a0) + (float(a1) - float(a0)) * w
                            if abs(pred_v - float(true_v)) > tol:
                                smooth = False
                                break
                    else:
                        c0 = _parse_rgba(str(a0))
                        c1 = _parse_rgba(str(a1))
                        if c0 and c1:
                            for q in (0.25, 0.5, 0.75):
                                true_v = raw_props_at(a + (b - a) * q)[prop]
                                ct = _parse_rgba(str(true_v))
                                if ct is None:
                                    continue
                                w = apply_ease(e_check, q) if e_check is not None else q
                                if not color_close(
                                    ct, color_lerp(c0, c1, w), 3.0
                                ):
                                    smooth = False
                                    break
                        # Non-parseable CSS colors (e.g. currentColor) rely on
                        # browser interpolation between the two endpoints.
                    if not smooth:
                        break

            if smooth:
                entries.append(
                    (
                        a,
                        channel_value_from(va_props),
                        None if shared_ease == "UNSET" else shared_ease,
                    )
                )
            else:
                entries.append((a, channel_value_from(va_props), None))
                for t in build_dense_times(a, b, va_props, vb_props, changed):
                    if a + 1e-6 < t < b - 1e-6:
                        entries.append((t, channel_value(t), None))

        entries.append((end_T, channel_value_left_end(), None))

        # Deduplicate same time (keep last)
        dedup: list[tuple[float, str, Optional[tuple[float, float, float, float]]]] = []
        for ent in entries:
            if dedup and abs(ent[0] - dedup[-1][0]) < 1e-6:
                dedup[-1] = ent
            else:
                dedup.append(ent)
        entries = dedup

        # Prune triples of equal values with linear holds in middle
        changed_prune = True
        while changed_prune and len(entries) > 2:
            changed_prune = False
            out = [entries[0]]
            for idx in range(1, len(entries) - 1):
                prev = out[-1]
                cur = entries[idx]
                nxt = entries[idx + 1]
                if prev[1] == cur[1] == nxt[1]:
                    changed_prune = True
                    continue
                out.append(cur)
            out.append(entries[-1])
            entries = out

        all_same = all(e[1] == entries[0][1] for e in entries)
        if all_same:
            if channel in ("dasharray", "dashoffset"):
                return {"kind": kind, "constant": entries[0][1], "css_prop": CHANNEL_CSS_PROP[channel]}
            # compare against baseline visualization
            if is_transform:
                base_visual = _compose_transform(dict(base_state), active_props, perspective)
            else:
                base_visual = _format_scalar(props[0], base_val)
            if entries[0][1] == base_visual:
                return None
            # else keep animation (fill forwards / infinite) so the constant takes effect
        if len(entries) == 1:
            return None

        # --- emit CSS ------------------------------------------------------
        css_prop = CHANNEL_CSS_PROP[channel]
        name = self._new_name()
        blocks: list[str] = []
        for idx, (t, val, ease) in enumerate(entries):
            if kind in ("finite", "oneshot") or kind in ("cycle", "infinite"):
                pct = _fmt_pct(t / end_T * 100.0) if end_T > 0 else "0"
            else:
                pct = "0"
            decl = f"{css_prop}:{val}"
            if idx < len(entries) - 1 and ease is not None:
                decl += f";animation-timing-function:{ease_to_css(ease)}"
            blocks.append(f"{pct}%{{{decl}}}")
        kf_css = f"@keyframes {name}{{{''.join(blocks)}}}"
        self.keyframes_css.append(kf_css)

        if kind == "oneshot":
            shorthand = f"{name} {_fmt_sec(end_T)} linear 1 both"
        elif kind == "infinite":
            shorthand = f"{name} {_fmt_sec(end_T)} linear {_fmt_sec(delay)} infinite both"
        else:  # finite / cycle
            shorthand = f"{name} {_fmt_sec(end_T)} linear infinite both"
        return {
            "kind": kind,
            "name": name,
            "shorthand": shorthand,
            "period": end_T,
            "delay": delay,
            "css_prop": css_prop,
        }


# ---------------------------------------------------------------------------
# Main animation builder
# ---------------------------------------------------------------------------


def _set_style_updates(el: Any, updates: dict[str, str], append_animations: list[str] | None = None) -> None:
    pairs = _parse_style(el.get("style"))
    lower_updates = {k.lower(): k for k in updates}
    new_pairs: list[tuple[str, str]] = []
    existing_anim: list[str] = []
    for k, v in pairs:
        lk = k.lower()
        if lk == "animation":
            if v.strip():
                existing_anim.append(v.strip())
            continue
        if lk in lower_updates:
            continue
        new_pairs.append((k, v))
    for k, v in updates.items():
        new_pairs.append((k, v))
    anims = existing_anim + (append_animations or [])
    if anims:
        new_pairs.append(("animation", ", ".join(anims)))
    style_str = ";".join(f"{k}:{v}" for k, v in new_pairs)
    if style_str:
        el.set("style", style_str)
    else:
        el.attrib.pop("style", None)


def animate_svg(raw_svg: str, slug: str, spec: dict[str, Any] | None = None) -> str:
    """Inject self-contained autoplaying animations into a raw SSR SVG."""
    if spec is None:
        spec = load_animations().get(slug)
    if not spec:
        return raw_svg
    parser = etree.XMLParser(recover=True, remove_blank_text=False, resolve_entities=False)
    root = etree.fromstring(raw_svg.strip().encode("utf-8"), parser=parser)
    if root is None:
        return raw_svg
    if etree.QName(root).localname != "svg":
        svg_el = root.find(".//{http://www.w3.org/2000/svg}svg")
        if svg_el is None:
            return raw_svg
        root = svg_el

    # Add a per-icon scope class on the root while preserving source classes.
    scope_cls = "ih-" + re.sub(r"[^A-Za-z0-9_-]", "-", slug)
    root_classes = (root.get("class") or "").split()
    if scope_cls not in root_classes:
        root_classes.append(scope_cls)
        root.set("class", " ".join(root_classes))

    calls = list(spec.get("calls") or [])
    stop_calls = list(spec.get("stopCalls") or [])
    warnings: list[str] = []
    origin_overrides: dict[Any, str] = {}
    smil_records: list[dict[str, Any]] = []

    mode, loop_period = detect_mode(spec)

    if mode == "finite":
        start_tracks, seq = _expand_calls(
            root, calls, 0.0, 0, warnings, origin_overrides, smil_records
        )
        start_end = _max_end(start_tracks)
        stop_shift = start_end + HOLD_AFTER_START
        stop_tracks, seq = _expand_calls(
            root, stop_calls, stop_shift, seq, warnings, origin_overrides, smil_records
        )
        stop_end = max(0.0, _max_end(stop_tracks) - stop_shift) if stop_tracks else 0.0
        T = start_end + HOLD_AFTER_START + stop_end + HOLD_AFTER_STOP
        tracks = start_tracks + stop_tracks
        _resolve_scalars(tracks)
    elif mode == "cycle":
        assert loop_period and loop_period > 0
        cycle_calls = [
            c for c in calls if float(c.get("t", 0.0)) / 1000.0 < loop_period - 1e-6
        ]
        tracks, seq = _expand_calls(
            root, cycle_calls, 0.0, 0, warnings, origin_overrides, smil_records
        )
        for tr in tracks:
            tr.cycles = 1
        _resolve_scalars(tracks)
    else:  # infinite
        tracks, seq = _expand_calls(
            root, calls, 0.0, 0, warnings, origin_overrides, smil_records
        )
        _resolve_scalars(tracks)

    # Group by element => channel
    elements: list[Any] = []
    seen_els: set[int] = set()
    for tr in tracks:
        if id(tr.el) not in seen_els:
            seen_els.add(id(tr.el))
            elements.append(tr.el)

    el_channel_tracks: dict[tuple[int, str], list[Track]] = defaultdict(list)
    el_ref: dict[int, Any] = {}
    for tr in tracks:
        ch = _channel_of(tr.prop)
        el_channel_tracks[(id(tr.el), ch)].append(tr)
        el_ref[id(tr.el)] = tr.el

    builder = ChannelBuilder(slug, [0])
    anim_decls: dict[Any, list[str]] = defaultdict(list)
    style_updates: dict[Any, dict[str, str]] = defaultdict(dict)
    extra_attrs: dict[Any, dict[str, str]] = defaultdict(dict)

    def add_transform_origin(el: Any, wrapper: bool = False) -> None:
        cur = _style_map(el)
        upd = style_updates[el]
        # Motion automatically sets transform-box: fill-box on SVG elements it
        # animates with transforms, unless the icon explicitly sets it.
        if "transform-box" not in cur and "transform-box" not in upd:
            upd["transform-box"] = "fill-box"
        origin = origin_overrides.get(el) if not wrapper else None
        if origin:
            # Keyframe-level transformOrigin overrides the inline style, as in Motion.
            upd["transform-origin"] = origin
        elif "transform-origin" not in cur and "transform-origin" not in upd:
            upd["transform-origin"] = "50% 50%"

    def add_anim(el: Any, result: Optional[dict[str, Any]]) -> None:
        if not result or "shorthand" not in result:
            return
        anim_decls[el].append(result["shorthand"])

    def handle_channel(el: Any, channel: str, ch_tracks: list[Track], kind: str, **kw) -> None:
        if not ch_tracks:
            return
        result = builder.generate(el, channel, kind, ch_tracks, **kw)
        if result is None:
            return
        if result.get("constant") is not None:
            # constant dasharray/dashoffset: set attribute so pathLength works
            if channel == "dasharray":
                extra_attrs[el]["stroke-dasharray"] = result["constant"]
            elif channel == "dashoffset":
                extra_attrs[el]["stroke-dashoffset"] = result["constant"]
            return
        add_anim(el, result)
        if channel == "transform":
            add_transform_origin(el)

    # Track elements that need pathLength="1"
    for tr in tracks:
        if tr.prop in ("dasharray", "dashoffset"):
            extra_attrs[tr.el]["pathLength"] = "1"

    if mode == "finite":
        for (eid, ch), lst in el_channel_tracks.items():
            el = el_ref[eid]
            handle_channel(el, ch, lst, "finite", T=T)
    elif mode == "cycle":
        assert loop_period is not None
        for (eid, ch), lst in el_channel_tracks.items():
            el = el_ref[eid]
            handle_channel(el, ch, lst, "cycle", P=loop_period)
    else:
        # infinite mode: separate finite vs infinite tracks per channel.
        # group channels per element
        per_el: dict[int, dict[str, list[Track]]] = defaultdict(dict)
        for (eid, ch), lst in el_channel_tracks.items():
            per_el[eid][ch] = lst
        for eid, ch_map in per_el.items():
            el = el_ref[eid]
            for ch, lst in ch_map.items():
                inf_tracks = [t for t in lst if t.cycles is None]
                fin_tracks = [t for t in lst if t.cycles is not None]
                if ch == "transform":
                    inf_props = {t.prop for t in inf_tracks}
                    fin_filtered = [t for t in fin_tracks if t.prop not in inf_props]
                    if inf_tracks and fin_filtered:
                        # Split finite transforms onto a wrapper <g> so the
                        # infinite channel keeps its own keyframes/period.
                        wrapper = _wrap_element(el)
                        wrapper_kind_tracks = fin_filtered
                        T_fin = _max_end(wrapper_kind_tracks)
                        if T_fin > 0:
                            handle_channel(wrapper, "transform", wrapper_kind_tracks, "oneshot", T=T_fin)
                        if inf_tracks:
                            P_vals = sorted(
                                {max(round(t.duration + t.repeat_delay, 6), 1e-6) for t in inf_tracks}
                            )
                            P = P_vals[-1]
                            delay = min(t.start for t in inf_tracks)
                            # ensure equal delays among tracks (otherwise offsets handled in eval)
                            handle_channel(el, "transform", inf_tracks, "infinite", P=P, delay=delay)
                    elif inf_tracks:
                        P = max(max(t.duration + t.repeat_delay, 1e-6) for t in inf_tracks)
                        delay = min(t.start for t in inf_tracks)
                        handle_channel(el, "transform", inf_tracks, "infinite", P=P, delay=delay)
                        # finite tracks on same props as infinite are dropped
                    elif fin_tracks:
                        T_fin = _max_end(fin_tracks)
                        if T_fin > 0:
                            handle_channel(el, "transform", fin_tracks, "oneshot", T=T_fin)
                else:
                    if inf_tracks:
                        earliest_inf = min(t.start for t in inf_tracks)
                        remaining = []
                        for t in fin_tracks:
                            if t.duration <= 0 and t.start <= earliest_inf + 1e-6:
                                continue
                            remaining.append(t)
                        if remaining:
                            warnings.append(
                                f"mixed finite/infinite on non-transform channel {ch}: "
                                f"{[(t.prop, round(t.start, 2)) for t in remaining]}"
                            )
                        P = max(max(t.duration + t.repeat_delay, 1e-6) for t in inf_tracks)
                        delay = min(t.start for t in inf_tracks)
                        handle_channel(el, ch, inf_tracks, "infinite", P=P, delay=delay)
                    elif fin_tracks:
                        T_fin = _max_end(fin_tracks)
                        if T_fin > 0:
                            handle_channel(el, ch, fin_tracks, "oneshot", T=T_fin)

    # Apply transform-origin styles for inner transform-animated elements
    # (already recorded during handle_channel via add_transform_origin)

    # Apply style updates & animations
    all_style_els: set[int] = set()
    style_ref: dict[int, Any] = {}
    for el in list(style_updates.keys()) + list(anim_decls.keys()) + list(extra_attrs.keys()):
        style_ref[id(el)] = el
        all_style_els.add(id(el))
    for eid in all_style_els:
        el = style_ref[eid]
        updates = dict(style_updates.get(el, {}))
        anims = anim_decls.get(el, [])
        for k, v in extra_attrs.get(el, {}).items():
            el.set(k, v)
        if updates or anims:
            _set_style_updates(el, updates, anims)

    # SMIL for x1/x2 attribute animations (only meaningful for infinite icons)
    if mode == "infinite":
        ns = etree.QName(root).namespace
        tag = f"{{{ns}}}animate" if ns else "animate"
        for rec in smil_records:
            el = rec["el"]
            prop = rec["prop"]
            vals = rec["values"]
            if len(vals) < 2:
                continue
            ease = rec["ease"]
            times = rec["times"]
            attrs = {
                "attributeName": prop,
                "values": ";".join(_fmt(v) for v in vals),
                "keyTimes": ";".join(_fmt(float(t)) for t in times),
                "dur": _fmt_sec(rec["duration"]),
                "repeatCount": "indefinite",
            }
            if rec.get("delay", 0) > 1e-6:
                attrs["begin"] = _fmt_sec(rec["delay"])
            if ease is not None:
                attrs["calcMode"] = "spline"
                a, b, c, d = ease
                spline = f"{_fmt(a)} {_fmt(b)} {_fmt(c)} {_fmt(d)}"
                attrs["keySplines"] = ";".join(
                    spline for _ in range(max(1, len(times) - 1))
                )
            else:
                attrs["calcMode"] = "linear"
            anim_el = etree.SubElement(el, tag, **attrs)

    # Insert <style> with keyframes at beginning of root
    if builder.keyframes_css:
        ns = etree.QName(root).namespace
        style_tag = f"{{{ns}}}style" if ns else "style"
        style_el = etree.Element(style_tag)
        style_el.text = "".join(builder.keyframes_css)
        root.insert(0, style_el)

    if warnings:
        # Print only when debugging env flag is set to avoid noisy scraping
        import os

        if os.environ.get("ITSHOVER_ANIM_DEBUG"):
            print(f"[itshover_animation] {slug}: {'; '.join(sorted(set(warnings)))}")
    return etree.tostring(root, encoding="unicode")


__all__ = [
    "animate_svg",
    "load_animations",
    "detect_mode",
    "resolve_elements",
]
