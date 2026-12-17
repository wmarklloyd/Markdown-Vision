#!/usr/bin/env python3
"""Move Arboryx M/W center joins to the font's x-height.

Requires fontTools. Dry-runs by default; pass --apply to update both the shared
typeface files and the application font assets. Original files are copied to a
temporary backup folder before replacement.
"""

from __future__ import annotations

import argparse
import shutil
from datetime import datetime
from pathlib import Path

from fontTools.ttLib import TTFont


FONT_NAMES = (
    "Arboryx-Regular.ttf",
    "Arboryx-Italic.ttf",
    "Arboryx-Bold.ttf",
    "Arboryx-BoldItalic.ttf",
    "ArboryxMono-Regular.ttf",
    "ArboryxMono-Italic.ttf",
    "ArboryxMono-Bold.ttf",
    "ArboryxMono-BoldItalic.ttf",
)


def find_join_pair(glyph, char: str, x_height: int) -> tuple[int, int, int]:
    coordinates = glyph.coordinates
    center_x = (glyph.xMin + glyph.xMax) / 2
    candidates: list[tuple[float, int, int, int]] = []
    contour_start = 0
    for contour_end in glyph.endPtsOfContours:
        point_ids = list(range(contour_start, contour_end + 1))
        for offset, first in enumerate(point_ids):
            second = point_ids[(offset + 1) % len(point_ids)]
            x1, y1 = coordinates[first]
            x2, y2 = coordinates[second]
            if y1 != y2:
                continue
            if char == "M":
                candidates.append((abs((x1 + x2) / 2 - center_x), first, second, y1))
            elif char == "W" and y1 >= x_height:
                candidates.append((abs((x1 + x2) / 2 - center_x), first, second, y1))
        contour_start = contour_end + 1

    if not candidates:
        raise ValueError(f"Could not identify the center join for {char}")

    if char == "M":
        # After the valley moves, other points can become the glyph's lowest
        # horizontal segment. Prefer the centered x-height pair when it is
        # closer to the glyph center; that makes this operation idempotent.
        at_x_height = [candidate for candidate in candidates if candidate[3] == x_height]
        lowest_y = min(candidate[3] for candidate in candidates)
        at_lowest = [candidate for candidate in candidates if candidate[3] == lowest_y]
        if at_x_height and min(at_x_height)[0] < min(at_lowest)[0]:
            candidates = at_x_height
        else:
            candidates = at_lowest

    _, first, second, original_y = min(candidates)
    return first, second, original_y


def modified_font(source: Path, destination: Path) -> dict[str, tuple[int, int, int, int]]:
    font = TTFont(source)
    cmap = font.getBestCmap()
    glyf = font["glyf"]
    x_height = font["OS/2"].sxHeight
    if not isinstance(x_height, int) or x_height <= 0:
        raise ValueError(f"{source.name} has no usable OS/2 x-height")

    edits: dict[str, tuple[int, int, int]] = {}
    for char in "MW":
        glyph_name = cmap.get(ord(char))
        if glyph_name is None:
            raise ValueError(f"{source.name} does not contain {char}")
        glyph = glyf[glyph_name]
        if glyph.isComposite():
            raise ValueError(f"{source.name} uses an unexpected composite {char} glyph")
        first, second, original_y = find_join_pair(glyph, char, x_height)
        glyph.coordinates[first] = (glyph.coordinates[first][0], x_height)
        glyph.coordinates[second] = (glyph.coordinates[second][0], x_height)
        glyph.recalcBounds(glyf)
        edits[char] = (original_y, x_height, first, second)

    font["hhea"].recalc(font)
    font.save(destination)
    font.close()
    return edits


def main() -> None:
    repo = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=repo.parent / "typefaces" / "Arboryx")
    parser.add_argument("--app-dir", type=Path, default=repo / "src" / "web" / "fonts" / "arboryx")
    parser.add_argument("--apply", action="store_true", help="write the updated TTFs to both directories")
    args = parser.parse_args()

    missing = [name for name in FONT_NAMES
               if not (args.source_dir / name).is_file() or not (args.app_dir / name).is_file()]
    if missing:
        raise SystemExit("Missing Arboryx font files in one or both target folders: " + ", ".join(missing))

    build_dir = repo / "build"
    build_dir.mkdir(parents=True, exist_ok=True)
    run_id = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    stage = build_dir / f"arboryx-xheight-stage-{run_id}"
    stage.mkdir()
    backups = build_dir / f"arboryx-xheight-backup-{run_id}" if args.apply else None
    staged: dict[str, Path] = {}
    for name in FONT_NAMES:
        staged_path = stage / name
        edits = modified_font(args.source_dir / name, staged_path)
        staged[name] = staged_path
        print(f"{name}: M y={edits['M'][0]} -> {edits['M'][1]}, "
              f"W y={edits['W'][0]} -> {edits['W'][1]}")

    if not args.apply:
        shutil.rmtree(stage)
        print("Dry run only; no source or app font files were changed.")
        return

    destinations = (args.source_dir, args.app_dir)
    replaced: list[tuple[Path, Path]] = []
    try:
        for destination in destinations:
            backup_dir = backups / ("source" if destination == args.source_dir else "app")
            backup_dir.mkdir(parents=True, exist_ok=True)
            for name in FONT_NAMES:
                target = destination / name
                backup = backup_dir / name
                shutil.copy2(target, backup)
                temporary_target = destination / (name + ".xheight-tmp")
                shutil.copy2(staged[name], temporary_target)
                temporary_target.replace(target)
                replaced.append((target, backup))
    except Exception:
        for target, backup in reversed(replaced):
            shutil.copy2(backup, target)
        raise
    print(f"Updated both font folders. Original files backed up at {backups}")
    shutil.rmtree(stage)


if __name__ == "__main__":
    main()
