"""Organized NTFS-friendly disk storage, folder renaming, and JSON manifest exporter."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from .database import CatalogDB


def write_svg_batch(base_dir: Path, files: list[tuple[str, str]]) -> int:
    """Write a batch of (relative_posix_path, svg_content) files to disk safely.

    Creates parent directories once per unique folder and writes UTF-8 with LF newlines.
    """
    created_dirs: set[Path] = set()
    written = 0
    for rel_path, content in files:
        dest = base_dir / Path(rel_path)
        parent = dest.parent
        if parent not in created_dirs:
            parent.mkdir(parents=True, exist_ok=True)
            created_dirs.add(parent)
        dest.write_text(content, encoding="utf-8", newline="\n")
        written += 1
    return written


def move_collection_folder(base_dir: Path, old_relpath: str, new_relpath: str) -> str:
    """Safely rename/merge a collection directory on disk when its slug is discovered.

    Returns the effective relative folder path after the move.
    """
    if old_relpath == new_relpath:
        return new_relpath

    src = base_dir / Path(old_relpath)
    dst = base_dir / Path(new_relpath)
    if not src.exists():
        return new_relpath

    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        src.rename(dst)
    else:
        # Merge contents if destination already exists
        for item in src.iterdir():
            target = dst / item.name
            if target.exists():
                if item.is_file():
                    item.replace(target)
            else:
                shutil.move(str(item), str(target))
        try:
            src.rmdir()
        except OSError:
            pass
    return new_relpath


def export_manifests(db: CatalogDB, base_dir: Path) -> dict[str, Any]:
    """Generate collections.json, stats.json, and per-collection _collection.json manifests."""
    db.refresh_collection_counts()
    if db.get_meta("fts_dirty", "0") == "1":
        db.rebuild_fts()

    stats = db.get_stats()
    (base_dir / "stats.json").write_text(
        json.dumps(stats, ensure_ascii=False, indent=2),
        encoding="utf-8",
        newline="\n",
    )

    col_rows = db.conn.execute(
        """
        SELECT collection_id, slug, name, folder_relpath, icon_count, enriched, updated_at
        FROM collections
        WHERE icon_count > 0
        ORDER BY collection_id ASC
        """
    ).fetchall()

    collections_index: list[dict[str, Any]] = []
    manifest_count = 0

    for col in col_rows:
        cid = int(col["collection_id"])
        folder_rel = col["folder_relpath"]
        icon_rows = db.conn.execute(
            """
            SELECT
                id, title, slug, author, license, tags,
                view_box, width, height, element_count,
                colors, color_count, is_multicolor, style,
                byte_size, sha256, file_path, source_url,
                original_url, created_at, page_number
            FROM icons
            WHERE collection_id = ?
            ORDER BY id ASC
            """,
            (cid,),
        ).fetchall()

        authors = sorted({r["author"] for r in icon_rows if r["author"]})
        licenses = sorted({r["license"] for r in icon_rows if r["license"]})
        styles = sorted({r["style"] for r in icon_rows if r["style"]})

        col_summary = {
            "collection_id": cid,
            "slug": col["slug"],
            "name": col["name"] or f"Collection {cid}",
            "folder": folder_rel,
            "icon_count": len(icon_rows),
            "authors": authors,
            "licenses": licenses,
            "styles": styles,
            "enriched": bool(col["enriched"]),
        }
        collections_index.append(col_summary)

        icons_payload = []
        for r in icon_rows:
            try:
                tags = json.loads(r["tags"]) if r["tags"] else []
            except Exception:
                tags = []
            try:
                colors = json.loads(r["colors"]) if r["colors"] else []
            except Exception:
                colors = []
            icons_payload.append(
                {
                    "id": r["id"],
                    "title": r["title"],
                    "slug": r["slug"],
                    "file": Path(r["file_path"]).name,
                    "file_path": r["file_path"],
                    "author": r["author"],
                    "license": r["license"],
                    "tags": tags,
                    "style": r["style"],
                    "view_box": r["view_box"],
                    "width": r["width"],
                    "height": r["height"],
                    "element_count": r["element_count"],
                    "colors": colors,
                    "is_multicolor": bool(r["is_multicolor"]),
                    "byte_size": r["byte_size"],
                    "sha256": r["sha256"],
                    "source_url": r["source_url"],
                    "original_url": r["original_url"],
                    "created_at": r["created_at"],
                }
            )

        manifest_path = base_dir / Path(folder_rel) / "_collection.json"
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(
            json.dumps({**col_summary, "icons": icons_payload}, ensure_ascii=False, indent=2),
            encoding="utf-8",
            newline="\n",
        )
        manifest_count += 1

    # Also write uncategorized manifest if any exist
    uncat_rows = db.conn.execute(
        """
        SELECT id, title, slug, author, license, tags, style, view_box, byte_size, file_path, source_url
        FROM icons WHERE collection_id IS NULL ORDER BY id ASC
        """
    ).fetchall()
    if uncat_rows:
        uncat_path = base_dir / "icons" / "uncategorized" / "_collection.json"
        uncat_path.parent.mkdir(parents=True, exist_ok=True)
        uncat_path.write_text(
            json.dumps(
                {
                    "collection_id": None,
                    "slug": "uncategorized",
                    "name": "Uncategorized",
                    "folder": "icons/uncategorized",
                    "icon_count": len(uncat_rows),
                    "icons": [dict(r) for r in uncat_rows],
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
            newline="\n",
        )

    (base_dir / "collections.json").write_text(
        json.dumps(
            {
                "total_collections": len(collections_index),
                "total_icons": stats["total_icons"],
                "collections": collections_index,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
        newline="\n",
    )
    return {
        "stats": stats,
        "collections_exported": len(collections_index),
        "manifests_written": manifest_count,
    }
