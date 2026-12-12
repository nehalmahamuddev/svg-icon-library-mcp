"""Async HTTP client for svgviewer.dev with retries, rate-limit backoff, and challenge detection."""

from __future__ import annotations

import asyncio
import json
import random
import re
from dataclasses import dataclass
from typing import Any

import aiohttp

from .config import DEFAULT_HEADERS, DIRECTORY_URL_TEMPLATE, ICON_DETAIL_URL_TEMPLATE

_NEXT_DATA_RE = re.compile(
    r'<script\s+id="__NEXT_DATA__"\s+type="application/json">(.*?)</script>',
    re.DOTALL,
)
_CHALLENGE_MARKERS = (
    "cf-turnstile",
    "challenges.cloudflare.com",
    "just a moment...",
    "verify you are human",
    "attention required! | cloudflare",
)


class ChallengeBlockedError(RuntimeError):
    """Raised when the remote site responds with a CAPTCHA or anti-bot challenge."""


class FetchError(RuntimeError):
    """Raised when a page fails after all retry attempts."""

    def __init__(self, message: str, http_status: int | None = None) -> None:
        super().__init__(message)
        self.http_status = http_status


@dataclass(slots=True)
class DirectoryPageResult:
    page: int
    total_pages: int
    http_status: int
    svgs: list[dict[str, Any]]


@dataclass(slots=True)
class IconDetailResult:
    icon_id: int
    http_status: int
    svg: dict[str, Any]


def _looks_like_challenge(status: int, html: str) -> bool:
    if status in (403, 503):
        lower = html[:8000].lower()
        return any(marker in lower for marker in _CHALLENGE_MARKERS)
    return False


def extract_next_data(html: str) -> dict[str, Any]:
    m = _NEXT_DATA_RE.search(html)
    if not m:
        raise ValueError("__NEXT_DATA__ script block not found in HTML")
    return json.loads(m.group(1))


class SvgViewerClient:
    """Resilient async HTTP client backed by aiohttp with shared backoff coordination."""

    def __init__(
        self,
        concurrency: int = 8,
        delay: float = 0.05,
        timeout: float = 25.0,
        max_retries: int = 5,
    ) -> None:
        self.concurrency = max(1, concurrency)
        self.delay = max(0.0, delay)
        self.timeout = aiohttp.ClientTimeout(total=timeout, connect=10.0)
        self.max_retries = max(1, max_retries)
        self._session: aiohttp.ClientSession | None = None
        self._backoff_until: float = 0.0
        self.retry_count: int = 0

    async def __aenter__(self) -> "SvgViewerClient":
        connector = aiohttp.TCPConnector(
            limit=self.concurrency * 2,
            limit_per_host=self.concurrency * 2,
            ttl_dns_cache=300,
            enable_cleanup_closed=True,
        )
        self._session = aiohttp.ClientSession(
            headers=DEFAULT_HEADERS,
            connector=connector,
            timeout=self.timeout,
        )
        return self

    async def __aexit__(self, *exc: Any) -> None:
        if self._session is not None:
            await self._session.close()
            self._session = None

    async def _respect_backoff(self) -> None:
        loop = asyncio.get_running_loop()
        now = loop.time()
        if self._backoff_until > now:
            await asyncio.sleep(self._backoff_until - now)
        if self.delay > 0:
            await asyncio.sleep(self.delay * random.uniform(0.7, 1.3))

    def _trigger_global_backoff(self, seconds: float) -> None:
        loop = asyncio.get_running_loop()
        until = loop.time() + seconds
        if until > self._backoff_until:
            self._backoff_until = until

    async def _fetch_next_page_props(self, url: str) -> tuple[int, dict[str, Any]]:
        assert self._session is not None, "Client must be used inside async with"
        last_status: int | None = None
        last_err: str = "Unknown error"

        for attempt in range(1, self.max_retries + 1):
            await self._respect_backoff()
            try:
                async with self._session.get(url) as resp:
                    last_status = resp.status
                    html = await resp.text(errors="replace")

                    if _looks_like_challenge(resp.status, html):
                        raise ChallengeBlockedError(
                            f"Remote host returned a bot/CAPTCHA challenge (HTTP {resp.status}) for {url}"
                        )

                    if resp.status == 429:
                        self.retry_count += 1
                        retry_after = resp.headers.get("Retry-After")
                        try:
                            wait = float(retry_after) if retry_after else (2.5 * (2 ** (attempt - 1)))
                        except ValueError:
                            wait = 5.0 * attempt
                        wait = min(wait + random.uniform(0.5, 2.0), 60.0)
                        self._trigger_global_backoff(wait)
                        last_err = f"HTTP 429 Too Many Requests (waited {wait:.1f}s)"
                        continue

                    if resp.status in (500, 502, 503, 504, 520, 522, 524):
                        self.retry_count += 1
                        wait = min(1.5 * (2 ** (attempt - 1)) + random.uniform(0.2, 1.0), 30.0)
                        self._trigger_global_backoff(wait / 2)
                        last_err = f"HTTP {resp.status}"
                        await asyncio.sleep(wait)
                        continue

                    if resp.status == 404:
                        raise FetchError(f"HTTP 404 Not Found for {url}", http_status=404)

                    if resp.status != 200:
                        last_err = f"Unexpected HTTP {resp.status}"
                        self.retry_count += 1
                        await asyncio.sleep(min(2.0 * attempt, 15.0))
                        continue

                    data = extract_next_data(html)
                    page_props = data.get("props", {}).get("pageProps")
                    if not isinstance(page_props, dict):
                        raise ValueError("Missing props.pageProps in __NEXT_DATA__")
                    return resp.status, page_props

            except ChallengeBlockedError:
                raise
            except FetchError:
                raise
            except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, json.JSONDecodeError) as exc:
                self.retry_count += 1
                last_err = f"{type(exc).__name__}: {exc}"
                if attempt < self.max_retries:
                    wait = min(1.5 * (2 ** (attempt - 1)) + random.uniform(0.2, 0.8), 25.0)
                    await asyncio.sleep(wait)

        raise FetchError(f"Failed {url} after {self.max_retries} attempts: {last_err}", http_status=last_status)

    async def fetch_directory_page(self, page: int) -> DirectoryPageResult:
        url = DIRECTORY_URL_TEMPLATE.format(page=page)
        status, props = await self._fetch_next_page_props(url)
        svgs = props.get("svgs")
        if not isinstance(svgs, list):
            raise FetchError(f"Page {page}: pageProps.svgs is not a list", http_status=status)
        total_pages = int(props.get("totalPages") or 0)
        return DirectoryPageResult(
            page=page,
            total_pages=total_pages,
            http_status=status,
            svgs=svgs,
        )

    async def fetch_icon_detail(self, icon_id: int, slug: str) -> IconDetailResult:
        url = ICON_DETAIL_URL_TEMPLATE.format(icon_id=icon_id, slug=slug or "icon")
        status, props = await self._fetch_next_page_props(url)
        svg_obj = props.get("svg")
        if not isinstance(svg_obj, dict):
            raise FetchError(f"Icon {icon_id}: pageProps.svg missing", http_status=status)
        return IconDetailResult(
            icon_id=icon_id,
            http_status=status,
            svg=svg_obj,
        )
