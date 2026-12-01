#!/usr/bin/env python3
"""Restore Libertinus Serif's bundled slashed-zero and proportional-digit features.

Requires fontTools and its Brotli extension. The bundled WOFF2 files already
contain the alternate glyphs; this adds the OpenType GSUB mappings that expose
them to CSS font-variant-numeric.
"""

from __future__ import annotations

import argparse
import os
import tempfile
from pathlib import Path

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.ttLib import TTFont


FONT_DIR = Path(__file__).resolve().parents[1] / "src" / "web" / "fonts" / "libertinus"
FONTS = sorted(FONT_DIR.glob("LibertinusSerif*.woff2"))
FEATURES = """
feature zero {
  sub zero by zero.slash;
  sub zero.fitted by zero.slash.fitted;
} zero;

feature pnum {
  sub zero by zero.fitted;
  sub one by one.fitted;
  sub two by two.fitted;
  sub three by three.fitted;
  sub four by four.fitted;
  sub five by five.fitted;
  sub six by six.fitted;
  sub seven by seven.fitted;
  sub eight by eight.fitted;
  sub nine by nine.fitted;
  sub zero.slash by zero.slash.fitted;
} pnum;
"""
REQUIRED_GLYPHS = {
    "zero.slash",
    "zero.fitted",
    "zero.slash.fitted",
    "one.fitted",
    "two.fitted",
    "three.fitted",
    "four.fitted",
    "five.fitted",
    "six.fitted",
    "seven.fitted",
    "eight.fitted",
    "nine.fitted",
}
REQUIRED_FEATURES = {"zero", "pnum"}


def feature_tags(font: TTFont) -> set[str]:
    if "GSUB" not in font or not font["GSUB"].table.FeatureList:
        return set()
    return {record.FeatureTag for record in font["GSUB"].table.FeatureList.FeatureRecord}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify features without changing fonts")
    args = parser.parse_args()

    if not FONTS:
        parser.error(f"No Libertinus Serif WOFF2 files found in {FONT_DIR}")

    failed = False
    for path in FONTS:
        font = TTFont(path)
        tags = feature_tags(font)
        if REQUIRED_FEATURES <= tags:
            print(f"{path.name}: zero and pnum features are present")
            continue
        if tags & REQUIRED_FEATURES:
            print(f"{path.name}: partial numeric feature table; refusing to add duplicate features")
            failed = True
            continue
        missing = REQUIRED_GLYPHS - set(font.getGlyphOrder())
        if missing:
            print(f"{path.name}: missing alternate glyphs: {', '.join(sorted(missing))}")
            failed = True
            continue
        if args.check:
            print(f"{path.name}: missing zero and pnum features")
            failed = True
            continue

        addOpenTypeFeaturesFromString(font, FEATURES)
        font.flavor = "woff2"
        temporary_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".woff2", delete=False) as temporary:
                temporary_path = Path(temporary.name)
            font.save(temporary_path)
            verified = TTFont(temporary_path)
            if not REQUIRED_FEATURES <= feature_tags(verified):
                raise RuntimeError(f"Generated numeric features did not validate for {path.name}")
            os.replace(temporary_path, path)
            temporary_path = None
            print(f"{path.name}: restored zero and pnum features")
        finally:
            if temporary_path and temporary_path.exists():
                temporary_path.unlink()

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
