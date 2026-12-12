#!/usr/bin/env python3
"""
SVGViewer.dev Full Icon Library Scraper & Organizer (MCP-Ready)

Commands:
    scrape              Scrape directory pages (1..totalPages) with resume & crash safety
    enrich-collections  Resolve human-readable collection names & organize folders (1 req/collection)
    enrich-details      Optional: fetch per-icon tags, original_url, created_at from detail pages
    export              Rebuild FTS5 search index & export JSON manifests
    verify              Verify page coverage and SVG file integrity on disk
    search              Test instant MCP-ready full-text search over catalog.db
"""

from __future__ import annotations

import argparse
import asyncio
import json
import signal
import sys
import time
from pathlib import Path
from typing import Any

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

from scraper.client import ChallengeBlockedError, FetchError, SvgViewerClient
from scraper.config import (
    DEFAULT_CONCURRENCY,
    DEFAULT_DELAY,
    DEFAULT_ENRICH_CONCURRENCY,
    DEFAULT_MAX_RETRIES,
    DEFAULT_OUTPUT_DIR,
    DEFAULT_TIMEOUT,
    ICON_DETAIL_URL_TEMPLATE,
    build_collection_relpath,
    build_icon_filename,
    sanitize_slug,
    slug_to_title,
)
from scraper.database import CatalogDB, utc_now
from scraper.storage import export_manifests, move_collection_folder, write_svg_batch
from scraper.svg_analyzer import analyze_svg, build_keywords

console = Console()


def _install_sigint_handler(loop: asyncio.AbstractEventLoop, stop_event: asyncio.Event) -> None:
    """Windows-safe Ctrl+C handler that stops new work and flushes in-flight saves."""
    state = {"triggered": False}

    def _on_sigint(_signum: int, _frame: Any) -> None:
        if not state["triggered"]:
            state["triggered"] = True
            console.print(
                "\n[bold yellow]Ctrl+C received — finishing in-flight tasks and saving checkpoint...[/]"
            )
            loop.call_soon_threadsafe(stop_event.set)
        else:
            console.print("\n[bold red]Force exiting immediately.[/]")
            raise KeyboardInterrupt

    signal.signal(signal.SIGINT, _on_sigint)


# ──────────────────────────────────────────────────────────────────────────────
# 1. SCRAPE DIRECTORY PAGES
# ──────────────────────────────────────────────────────────────────────────────


def _prepare_page_payload(
    page: int,
    svgs: list[dict[str, Any]],
    col_map: dict[int, tuple[str | None, str | None, str]],
) -> tuple[list[tuple[str, str]], list[dict[str, Any]], dict[int, tuple[int, str, str]], int]:
    """Analyze SVGs from one directory page and prepare disk writes + DB rows."""
    files_to_write: list[tuple[str, str]] = []
    icon_rows: list[dict[str, Any]] = []
    collection_samples: dict[int, tuple[int, str, str]] = {}
    skipped_invalid = 0
    now = utc_now()

    for item in svgs:
        raw_id = item.get("id")
        svg_text = item.get("text")
        if raw_id is None or not isinstance(svg_text, str) or not svg_text.strip():
            skipped_invalid += 1
            continue

        icon_id = int(raw_id)
        raw_title = (item.get("title") or "").strip()
        raw_slug = (item.get("slug") or "").strip()
        slug = sanitize_slug(raw_slug or raw_title, fallback=f"icon-{icon_id}", max_len=70)
        title = raw_title or slug_to_title(slug) or f"Icon {icon_id}"
        author = (item.get("author") or "").strip() or None
        license_val = (item.get("license") or "").strip() or None

        raw_cid = item.get("collectionId")
        collection_id = int(raw_cid) if raw_cid is not None else None

        if collection_id is not None:
            cached = col_map.get(collection_id)
            if cached is not None:
                col_slug, col_name, folder_rel = cached
            else:
                col_slug, col_name = None, None
                folder_rel = build_collection_relpath(collection_id, None)
                col_map[collection_id] = (col_slug, col_name, folder_rel)
            if collection_id not in collection_samples:
                collection_samples[collection_id] = (icon_id, raw_slug or slug, folder_rel)
        else:
            col_slug, col_name = None, None
            bucket = f"id_{icon_id // 1000:04d}"
            folder_rel = f"icons/uncategorized/{bucket}"

        filename = build_icon_filename(icon_id, raw_slug or slug, title)
        rel_file_path = f"{folder_rel}/{filename}"

        metrics = analyze_svg(svg_text)
        if not metrics.is_valid:
            skipped_invalid += 1
            continue

        keywords = build_keywords(title, slug, col_name, None, author)
        source_url = ICON_DETAIL_URL_TEMPLATE.format(icon_id=icon_id, slug=raw_slug or slug)

        files_to_write.append((rel_file_path, svg_text))
        icon_rows.append(
            {
                "id": icon_id,
                "title": title,
                "slug": raw_slug or slug,
                "author": author,
                "license": license_val,
                "collection_id": collection_id,
                "collection_slug": col_slug,
                "collection_name": col_name,
                "tags": "[]",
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
                "file_path": rel_file_path,
                "source_url": source_url,
                "page_number": page,
                "scraped_at": now,
            }
        )

    return files_to_write, icon_rows, collection_samples, skipped_invalid


async def cmd_scrape(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    db = CatalogDB(output_dir / "catalog.db")

    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    _install_sigint_handler(loop, stop_event)

    col_map = db.load_collection_folder_map()
    challenge_hit = False

    try:
        async with SvgViewerClient(
            concurrency=args.concurrency,
            delay=args.delay,
            timeout=args.timeout,
            max_retries=args.max_retries,
        ) as client:
            # Determine total pages if end_page is not explicitly set
            detected_total = db.get_meta("total_pages")
            total_pages = int(detected_total) if detected_total else None

            if args.retry_failed:
                target_pages = db.get_failed_pages()
                if not target_pages:
                    console.print("[green]No failed pages to retry![/]")
                    return 0
                console.print(f"[cyan]Retrying {len(target_pages):,} failed pages...[/]")
            else:
                if args.end_page is None:
                    console.print("[cyan]Probing page 1 to detect total page count...[/]")
                    probe = await client.fetch_directory_page(1)
                    total_pages = probe.total_pages
                    db.set_meta("total_pages", str(total_pages))
                    db.conn.commit()
                    console.print(
                        f"[bold green]Detected {total_pages:,} total pages "
                        f"(~{total_pages * 50:,} icons).[/]"
                    )
                    # Save page 1 right away if it falls in range and isn't already scraped
                    completed = db.get_completed_pages()
                    if args.start_page <= 1 and (args.force or 1 not in completed):
                        files_to_write, icon_rows, col_samples, _ = _prepare_page_payload(
                            1, probe.svgs, col_map
                        )
                        await asyncio.to_thread(write_svg_batch, output_dir, files_to_write)
                        db.commit_page(1, probe.http_status, icon_rows, col_samples)
                        completed.add(1)
                else:
                    total_pages = args.end_page
                    completed = db.get_completed_pages()

                start_p = max(1, args.start_page)
                end_p = args.end_page if args.end_page is not None else (total_pages or 1)
                if args.force:
                    target_pages = list(range(start_p, end_p + 1))
                else:
                    target_pages = [p for p in range(start_p, end_p + 1) if p not in completed]

                if not target_pages:
                    console.print(
                        f"[bold green]All pages in range {start_p}..{end_p} are already scraped![/]"
                    )
                    if not args.no_export:
                        _run_export(db, output_dir)
                    return 0

                console.print(
                    f"[cyan]Queued {len(target_pages):,} pages "
                    f"(range {start_p}..{end_p}, concurrency={args.concurrency}, delay={args.delay}s)[/]"
                )

            queue: asyncio.Queue[int] = asyncio.Queue()
            for p in target_pages:
                queue.put_nowait(p)

            icons_saved = 0
            pages_ok = 0
            pages_failed = 0
            invalid_svgs = 0
            pages_done = 0
            started_at = time.perf_counter()
            last_log_at = started_at
            is_tty = sys.stdout.isatty()

            progress = Progress(
                SpinnerColumn(),
                TextColumn("[bold blue]{task.description}"),
                BarColumn(),
                MofNCompleteColumn(),
                TaskProgressColumn(),
                TextColumn("[green]{task.fields[icons]:,} icons"),
                TextColumn("[red]{task.fields[failed]} fail"),
                TextColumn("[yellow]{task.fields[retries]} retry"),
                TimeElapsedColumn(),
                TimeRemainingColumn(),
                console=console,
                refresh_per_second=4,
                disable=not is_tty,
            )

            with progress:
                task_id = progress.add_task(
                    "Scraping pages",
                    total=len(target_pages),
                    icons=0,
                    failed=0,
                    retries=0,
                )

                async def worker() -> None:
                    nonlocal icons_saved, pages_ok, pages_failed, invalid_svgs, challenge_hit, pages_done, last_log_at
                    while not stop_event.is_set():
                        try:
                            page = queue.get_nowait()
                        except asyncio.QueueEmpty:
                            return

                        try:
                            res = await client.fetch_directory_page(page)
                            if res.total_pages and (
                                not db.get_meta("total_pages")
                                or res.total_pages > int(db.get_meta("total_pages") or "0")
                            ):
                                db.set_meta("total_pages", str(res.total_pages))

                            files_to_write, icon_rows, col_samples, skipped = _prepare_page_payload(
                                page, res.svgs, col_map
                            )
                            await asyncio.to_thread(write_svg_batch, output_dir, files_to_write)
                            db.commit_page(page, res.http_status, icon_rows, col_samples)

                            pages_ok += 1
                            icons_saved += len(icon_rows)
                            invalid_svgs += skipped

                        except ChallengeBlockedError as exc:
                            challenge_hit = True
                            db.record_page_failure(page, 403, str(exc))
                            pages_failed += 1
                            stop_event.set()
                            console.print(f"\n[bold red]BLOCKED:[/] {exc}")
                            console.print(
                                "[yellow]Stopping cleanly without bypassing challenge. "
                                "All completed pages are safely saved — resume later with the same command.[/]"
                            )
                        except FetchError as exc:
                            db.record_page_failure(page, exc.http_status, str(exc))
                            pages_failed += 1
                        except Exception as exc:
                            db.record_page_failure(page, None, f"{type(exc).__name__}: {exc}")
                            pages_failed += 1
                        finally:
                            pages_done += 1
                            progress.update(
                                task_id,
                                advance=1,
                                icons=icons_saved,
                                failed=pages_failed,
                                retries=client.retry_count,
                            )
                            if not is_tty:
                                now_t = time.perf_counter()
                                if (
                                    pages_done % 100 == 0
                                    or pages_done == len(target_pages)
                                    or (now_t - last_log_at) >= 30.0
                                ):
                                    last_log_at = now_t
                                    dt = max(0.01, now_t - started_at)
                                    rate = pages_done / dt
                                    rem_s = (len(target_pages) - pages_done) / rate if rate > 0 else 0
                                    pct = (pages_done / len(target_pages)) * 100.0
                                    print(
                                        f"[PROGRESS] {pages_done:,}/{len(target_pages):,} pages ({pct:.1f}%) | "
                                        f"{icons_saved:,} icons | {pages_failed} fail | {client.retry_count} retry | "
                                        f"{rate:.2f} pages/s | ETA {rem_s / 60:.1f}m",
                                        flush=True,
                                    )
                            queue.task_done()

                workers = [
                    asyncio.create_task(worker())
                    for _ in range(min(args.concurrency, len(target_pages)))
                ]
                await asyncio.gather(*workers)

            elapsed = max(0.01, time.perf_counter() - started_at)
            db.refresh_collection_counts()
            db.conn.commit()

            console.print(
                f"\n[bold green]Run summary:[/] {pages_ok:,} pages OK, {pages_failed:,} failed, "
                f"{icons_saved:,} icons saved ({invalid_svgs} invalid skipped) "
                f"in {elapsed:.1f}s ({pages_ok / elapsed:.2f} pages/s, {icons_saved / elapsed:.0f} icons/s)."
            )

            if not args.no_export and pages_ok > 0:
                _run_export(db, output_dir)

            if challenge_hit:
                return 2
            return 0 if pages_failed == 0 else 1

    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# 2. ENRICH COLLECTIONS (1 request per unique collectionId!)
# ──────────────────────────────────────────────────────────────────────────────


async def cmd_enrich_collections(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}. Run 'scrape' first.[/]")
        return 1

    db = CatalogDB(db_path)
    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    _install_sigint_handler(loop, stop_event)

    try:
        rows = db.get_unenriched_collections(limit=args.limit)
        if not rows:
            console.print("[bold green]All collections are already enriched![/]")
            if not args.no_export:
                _run_export(db, output_dir)
            return 0

        console.print(
            f"[cyan]Enriching {len(rows):,} collections "
            f"(1 detail request per collection, concurrency={args.concurrency})...[/]"
        )

        queue: asyncio.Queue[Any] = asyncio.Queue()
        for r in rows:
            queue.put_nowait(dict(r))

        enriched_ok = 0
        failed = 0
        done_count = 0
        challenge_hit = False
        started_at = time.perf_counter()
        last_log_at = started_at
        is_tty = sys.stdout.isatty()

        async with SvgViewerClient(
            concurrency=args.concurrency,
            delay=args.delay,
            timeout=args.timeout,
            max_retries=args.max_retries,
        ) as client:
            progress = Progress(
                SpinnerColumn(),
                TextColumn("[bold magenta]{task.description}"),
                BarColumn(),
                MofNCompleteColumn(),
                TaskProgressColumn(),
                TextColumn("[red]{task.fields[failed]} fail"),
                TimeElapsedColumn(),
                TimeRemainingColumn(),
                console=console,
                refresh_per_second=4,
                disable=not is_tty,
            )

            with progress:
                task_id = progress.add_task("Enriching collections", total=len(rows), failed=0)

                async def worker() -> None:
                    nonlocal enriched_ok, failed, challenge_hit, done_count, last_log_at
                    while not stop_event.is_set():
                        try:
                            col = queue.get_nowait()
                        except asyncio.QueueEmpty:
                            return

                        cid = int(col["collection_id"])
                        old_rel = col["folder_relpath"]
                        sample_id = int(col["sample_icon_id"])
                        sample_slug = col["sample_icon_slug"] or "icon"

                        try:
                            detail = await client.fetch_icon_detail(sample_id, sample_slug)
                            col_slug = (detail.svg.get("collection") or "").strip() or None
                            new_rel = (
                                build_collection_relpath(cid, col_slug)
                                if args.rename_folders and col_slug
                                else old_rel
                            )
                            if new_rel != old_rel:
                                new_rel = await asyncio.to_thread(
                                    move_collection_folder, output_dir, old_rel, new_rel
                                )
                            db.update_collection_enrichment(cid, col_slug, new_rel, old_rel)
                            enriched_ok += 1
                        except ChallengeBlockedError as exc:
                            challenge_hit = True
                            failed += 1
                            stop_event.set()
                            console.print(f"\n[bold red]BLOCKED:[/] {exc}")
                        except Exception:
                            failed += 1
                        finally:
                            done_count += 1
                            progress.update(task_id, advance=1, failed=failed)
                            if not is_tty:
                                now_t = time.perf_counter()
                                if (
                                    done_count % 100 == 0
                                    or done_count == len(rows)
                                    or (now_t - last_log_at) >= 30.0
                                ):
                                    last_log_at = now_t
                                    dt = max(0.01, now_t - started_at)
                                    rate = done_count / dt
                                    rem_s = (len(rows) - done_count) / rate if rate > 0 else 0
                                    pct = (done_count / len(rows)) * 100.0
                                    print(
                                        f"[COLLECTIONS] {done_count:,}/{len(rows):,} ({pct:.1f}%) | "
                                        f"{enriched_ok:,} OK | {failed} fail | {rate:.2f}/s | ETA {rem_s / 60:.1f}m",
                                        flush=True,
                                    )
                            queue.task_done()

                workers = [
                    asyncio.create_task(worker())
                    for _ in range(min(args.concurrency, len(rows)))
                ]
                await asyncio.gather(*workers)

        console.print(
            f"\n[bold green]Collections enriched:[/] {enriched_ok:,} OK, {failed:,} failed."
        )
        if not args.no_export and enriched_ok > 0:
            _run_export(db, output_dir)
        return 2 if challenge_hit else (0 if failed == 0 else 1)
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# 3. OPTIONAL PER-ICON DETAIL ENRICHMENT (tags, original_url, created_at)
# ──────────────────────────────────────────────────────────────────────────────


async def cmd_enrich_details(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}. Run 'scrape' first.[/]")
        return 1

    db = CatalogDB(db_path)
    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    _install_sigint_handler(loop, stop_event)

    try:
        rows = db.get_unenriched_icons(limit=args.limit)
        if not rows:
            console.print("[bold green]All icons already have enriched details![/]")
            return 0

        console.print(
            f"[cyan]Enriching per-icon details (tags, original_url, created_at) "
            f"for {len(rows):,} icons...[/]"
        )

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        for r in rows:
            queue.put_nowait(dict(r))

        batch: list[dict[str, Any]] = []
        enriched_ok = 0
        failed = 0
        challenge_hit = False

        async with SvgViewerClient(
            concurrency=args.concurrency,
            delay=args.delay,
            timeout=args.timeout,
            max_retries=args.max_retries,
        ) as client:
            progress = Progress(
                SpinnerColumn(),
                TextColumn("[bold cyan]{task.description}"),
                BarColumn(),
                MofNCompleteColumn(),
                TaskProgressColumn(),
                TextColumn("[red]{task.fields[failed]} fail"),
                TimeElapsedColumn(),
                TimeRemainingColumn(),
                console=console,
                refresh_per_second=4,
            )

            with progress:
                task_id = progress.add_task("Enriching icon details", total=len(rows), failed=0)

                async def worker() -> None:
                    nonlocal enriched_ok, failed, challenge_hit
                    while not stop_event.is_set():
                        try:
                            row = queue.get_nowait()
                        except asyncio.QueueEmpty:
                            return

                        icon_id = int(row["id"])
                        slug = row["slug"] or "icon"
                        try:
                            detail = await client.fetch_icon_detail(icon_id, slug)
                            svg = detail.svg
                            tags = svg.get("tags") or []
                            if not isinstance(tags, list):
                                tags = []
                            col_slug = (svg.get("collection") or "").strip() or None
                            col_name = slug_to_title(col_slug) if col_slug else row["collection_name"]
                            kw = build_keywords(
                                row["title"], slug, col_name, tags, row["author"]
                            )
                            batch.append(
                                {
                                    "id": icon_id,
                                    "tags": json.dumps(tags, ensure_ascii=False),
                                    "license": (svg.get("license") or "").strip() or None,
                                    "collection_slug": col_slug,
                                    "collection_name": col_name,
                                    "original_url": svg.get("original_url"),
                                    "svg_url": svg.get("svg_url"),
                                    "created_at": svg.get("created_at"),
                                    "keywords": kw,
                                }
                            )
                            enriched_ok += 1
                            if len(batch) >= 50:
                                to_flush = batch.copy()
                                batch.clear()
                                db.update_icon_details_batch(to_flush)
                        except ChallengeBlockedError as exc:
                            challenge_hit = True
                            failed += 1
                            stop_event.set()
                            console.print(f"\n[bold red]BLOCKED:[/] {exc}")
                        except Exception:
                            failed += 1
                        finally:
                            done_count += 1
                            progress.update(task_id, advance=1, failed=failed)
                            if not is_tty:
                                now_t = time.perf_counter()
                                if (
                                    done_count % 100 == 0
                                    or done_count == len(rows)
                                    or (now_t - last_log_at) >= 30.0
                                ):
                                    last_log_at = now_t
                                    dt = max(0.01, now_t - started_at)
                                    rate = done_count / dt
                                    rem_s = (len(rows) - done_count) / rate if rate > 0 else 0
                                    pct = (done_count / len(rows)) * 100.0
                                    print(
                                        f"[COLLECTIONS] {done_count:,}/{len(rows):,} ({pct:.1f}%) | "
                                        f"{enriched_ok:,} OK | {failed} fail | {rate:.2f}/s | ETA {rem_s / 60:.1f}m",
                                        flush=True,
                                    )
                            queue.task_done()

                workers = [
                    asyncio.create_task(worker())
                    for _ in range(min(args.concurrency, len(rows)))
                ]
                await asyncio.gather(*workers)

        if batch:
            db.update_icon_details_batch(batch)
            batch.clear()

        console.print(f"\n[bold green]Icon details enriched:[/] {enriched_ok:,} OK, {failed:,} failed.")
        if not args.no_export and enriched_ok > 0:
            _run_export(db, output_dir)
        return 2 if challenge_hit else (0 if failed == 0 else 1)
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# 4. EXPORT MANIFESTS & REBUILD FTS5
# ──────────────────────────────────────────────────────────────────────────────


def _run_export(db: CatalogDB, output_dir: Path) -> None:
    t0 = time.perf_counter()
    console.print("[cyan]Rebuilding FTS5 search index & exporting JSON manifests...[/]")
    res = export_manifests(db, output_dir)
    dt = time.perf_counter() - t0
    console.print(
        f"[bold green]Export complete in {dt:.1f}s:[/] "
        f"{res['stats']['total_icons']:,} icons across {res['collections_exported']:,} collections "
        f"({res['manifests_written']:,} _collection.json manifests written)."
    )


def cmd_export(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}.[/]")
        return 1
    db = CatalogDB(db_path)
    try:
        if args.rebuild_fts:
            db.mark_fts_dirty()
        _run_export(db, output_dir)
        return 0
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# 5. VERIFY INTEGRITY
# ──────────────────────────────────────────────────────────────────────────────


def cmd_verify(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}.[/]")
        return 1

    db = CatalogDB(db_path)
    try:
        stats = db.get_stats()
        completed = db.get_completed_pages()
        failed = db.get_failed_pages()
        total_pages = stats["total_pages_detected"] or (max(completed) if completed else 0)
        missing_pages = [p for p in range(1, total_pages + 1) if p not in completed]

        missing_files = 0
        empty_files = 0
        checked_files = 0

        if not args.skip_disk_check:
            for row in db.iter_all_icons_for_verify():
                checked_files += 1
                fp = output_dir / Path(row["file_path"])
                if not fp.exists():
                    missing_files += 1
                elif fp.stat().st_size == 0:
                    empty_files += 1

        table = Table(title=f"Icon Library Verification ({output_dir})")
        table.add_column("Metric", style="bold cyan")
        table.add_column("Value", style="bold white")
        table.add_row("Total icons in catalog.db", f"{stats['total_icons']:,}")
        table.add_row("Total collections", f"{stats['total_collections']:,} ({stats['enriched_collections']:,} named)")
        table.add_row("Pages scraped (OK)", f"{stats['pages_scraped_ok']:,} / {total_pages:,}")
        table.add_row("Failed pages", f"{len(failed):,}")
        table.add_row("Missing pages (1..total)", f"{len(missing_pages):,}")
        table.add_row("Total SVG size", f"{stats['total_svg_bytes'] / (1024 * 1024):.2f} MB")
        if not args.skip_disk_check:
            table.add_row("SVG files checked on disk", f"{checked_files:,}")
            table.add_row("Missing SVG files", f"[{'green' if missing_files == 0 else 'red'}]{missing_files:,}[/]")
            table.add_row("Empty SVG files", f"[{'green' if empty_files == 0 else 'red'}]{empty_files:,}[/]")
        table.add_row("Styles breakdown", json.dumps(stats["styles"]))
        table.add_row("FTS5 index up-to-date", "No (run export)" if stats["fts_dirty"] else "Yes")
        console.print(table)

        if failed:
            console.print(f"[yellow]Sample failed pages (first 20):[/] {failed[:20]}")
            console.print("[cyan]Tip: Re-try failed pages with:[/] python scrape_svgviewer.py scrape --retry-failed")
        if missing_pages and len(missing_pages) <= 30:
            console.print(f"[yellow]Missing pages:[/] {missing_pages}")
        elif missing_pages:
            console.print(f"[yellow]First 20 missing pages:[/] {missing_pages[:20]} ...")
            console.print("[cyan]Tip: Resume scraping with:[/] python scrape_svgviewer.py scrape")

        ok = (len(failed) == 0 and missing_files == 0 and empty_files == 0)
        return 0 if ok else 1
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# 6. SEARCH (TEST MCP QUERY ENGINE)
# ──────────────────────────────────────────────────────────────────────────────


def cmd_search(args: argparse.Namespace) -> int:
    output_dir: Path = args.output.resolve()
    db_path = output_dir / "catalog.db"
    if not db_path.exists():
        console.print(f"[red]Database not found at {db_path}.[/]")
        return 1

    db = CatalogDB(db_path)
    try:
        t0 = time.perf_counter()
        results = db.search_icons(
            query=args.query,
            limit=args.limit,
            style=args.style,
            license_filter=args.license,
            collection=args.collection,
        )
        ms = (time.perf_counter() - t0) * 1000.0

        if args.json:
            print(json.dumps(results, ensure_ascii=False, indent=2))
            return 0

        table = Table(title=f"Search '{args.query}' ({len(results)} results in {ms:.1f} ms)")
        table.add_column("ID", style="cyan", no_wrap=True)
        table.add_column("Title", style="bold white")
        table.add_column("Collection", style="magenta")
        table.add_column("Style", style="green")
        table.add_column("License", style="yellow")
        table.add_column("File Path", style="dim")

        for r in results:
            col_label = r["collection_slug"] or (
                f"#{r['collection_id']}" if r["collection_id"] is not None else "-"
            )
            table.add_row(
                str(r["id"]),
                r["title"],
                col_label,
                r["style"],
                r["license"] or "-",
                r["file_path"],
            )
        console.print(table)
        return 0
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────────────────────
# CLI PARSER
# ──────────────────────────────────────────────────────────────────────────────


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="scrape_svgviewer.py",
        description="Scrape, organize, index, and verify all icons from svgviewer.dev for MCP use.",
    )
    parser.add_argument(
        "-o", "--output",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"Output library directory (default: {DEFAULT_OUTPUT_DIR})",
    )

    sub = parser.add_subparsers(dest="command", required=True)

    # scrape
    p_scrape = sub.add_parser("scrape", help="Scrape directory pages (1..totalPages) with auto-resume")
    p_scrape.add_argument("--start-page", type=int, default=1, help="First page to scrape (default: 1)")
    p_scrape.add_argument("--end-page", type=int, default=None, help="Last page to scrape (default: auto-detect all)")
    p_scrape.add_argument("-c", "--concurrency", type=int, default=DEFAULT_CONCURRENCY, help=f"Concurrent requests (default: {DEFAULT_CONCURRENCY})")
    p_scrape.add_argument("--delay", type=float, default=DEFAULT_DELAY, help=f"Base polite delay per request in seconds (default: {DEFAULT_DELAY})")
    p_scrape.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT, help=f"HTTP timeout seconds (default: {DEFAULT_TIMEOUT})")
    p_scrape.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES, help=f"Max retries per page (default: {DEFAULT_MAX_RETRIES})")
    p_scrape.add_argument("--retry-failed", action="store_true", help="Retry only previously failed pages")
    p_scrape.add_argument("--force", action="store_true", help="Re-scrape pages even if already completed")
    p_scrape.add_argument("--no-export", action="store_true", help="Skip FTS5 rebuild & JSON manifest export after run")

    # enrich-collections
    p_ecol = sub.add_parser("enrich-collections", help="Fetch real collection names (1 request per collection) & rename folders")
    p_ecol.add_argument("-c", "--concurrency", type=int, default=DEFAULT_ENRICH_CONCURRENCY, help=f"Concurrent requests (default: {DEFAULT_ENRICH_CONCURRENCY})")
    p_ecol.add_argument("--delay", type=float, default=DEFAULT_DELAY, help=f"Delay per request (default: {DEFAULT_DELAY})")
    p_ecol.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    p_ecol.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES)
    p_ecol.add_argument("--limit", type=int, default=None, help="Optional max collections to enrich in this run")
    p_ecol.add_argument("--no-rename-folders", dest="rename_folders", action="store_false", help="Update DB only without renaming folders on disk")
    p_ecol.add_argument("--no-export", action="store_true", help="Skip manifest export after run")

    # enrich-details
    p_edet = sub.add_parser("enrich-details", help="Optional: fetch per-icon tags/original_url/created_at from /s/<id>/<slug>")
    p_edet.add_argument("-c", "--concurrency", type=int, default=DEFAULT_ENRICH_CONCURRENCY)
    p_edet.add_argument("--delay", type=float, default=DEFAULT_DELAY)
    p_edet.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    p_edet.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES)
    p_edet.add_argument("--limit", type=int, default=None, help="Optional max icons to enrich in this run")
    p_edet.add_argument("--no-export", action="store_true")

    # export
    p_exp = sub.add_parser("export", help="Rebuild FTS5 search index & regenerate JSON manifests")
    p_exp.add_argument("--rebuild-fts", action="store_true", help="Force full FTS5 rebuild even if not marked dirty")

    # verify
    p_ver = sub.add_parser("verify", help="Verify scraped page coverage and SVG file integrity on disk")
    p_ver.add_argument("--skip-disk-check", action="store_true", help="Check SQLite stats only without stat()ing every SVG file")

    # search
    p_sea = sub.add_parser("search", help="Test instant full-text search against catalog.db")
    p_sea.add_argument("query", type=str, help="Search keywords (e.g. 'shopping cart')")
    p_sea.add_argument("--limit", type=int, default=15)
    p_sea.add_argument("--style", type=str, choices=["outline", "filled", "duotone", "multicolor", "unknown"], default=None)
    p_sea.add_argument("--license", type=str, default=None)
    p_sea.add_argument("--collection", type=str, default=None)
    p_sea.add_argument("--json", action="store_true", help="Output raw JSON (for MCP testing)")

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "scrape":
        return asyncio.run(cmd_scrape(args))
    if args.command == "enrich-collections":
        return asyncio.run(cmd_enrich_collections(args))
    if args.command == "enrich-details":
        return asyncio.run(cmd_enrich_details(args))
    if args.command == "export":
        return cmd_export(args)
    if args.command == "verify":
        return cmd_verify(args)
    if args.command == "search":
        return cmd_search(args)
    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
