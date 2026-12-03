"""Extract the dialogue UI (font, text boxes, portraits) from the owner's ROM for the local prototype (read-only).

Facts (observed in the harness, docs/DIALOGUE_AND_SCENES.md):
  font 0x0802CC64: u16 offset per character code (0 = none), counted in u16 units from the table start;
       a glyph is u16 width + `width` u16 columns, bit y = row y. Advance = width + 1, space = 4.
  boxes 0x083EC9BC: 4 resources (grey, green, blue, red), 160x64 linear 8bpp.
  portraits 0x083EC9D4: resources by character number, 64x64 linear 8bpp. All use the palette at 0x081DA6C8.

Outputs (ignored, local): .build/prototype/assets/ui/
  box_{0..3}.png, portrait_NNN.png, font.json (glyph columns), font.png (white atlas), ui.json

usage: python tools/extract_ui.py [--rom .build/gate1b/ALFE.gba] [--assets .build/prototype/assets]
Run after tools/build_prototype_assets.py (it reads which speakers the staged scenes use).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_scene  # noqa: E402
import extract_tables  # noqa: E402
from log2re import png  # noqa: E402

FONT, BOXES, PORTRAITS, PALETTE = 0x0802CC64, 0x083EC9BC, 0x083EC9D4, 0x081DA6C8
BOX_W, BOX_H, PORTRAIT = 160, 64, 64
GOHAN_PORTRAIT = 60
TEXT_FADE = [1, 14, 12, 10, 2]   # palette index of a new glyph, frame by frame (last = settled)


def rgb(word: int) -> tuple[int, int, int]:
    return tuple((v := word >> s & 31) << 3 | v >> 2 for s in (0, 5, 10))


def glyph(rom: extract_scene.Rom, code: int) -> list[int] | None:
    off = rom.u16(FONT + 2 * code)
    if not off:
        return None
    a = FONT + 2 * off
    return [rom.u16(a + 2 + 2 * i) for i in range(rom.u16(a))]


def to_rgba(data: bytes, palette: list[tuple[int, int, int]]) -> bytes:
    return b"".join(bytes(palette[i]) + b"\xff" if i else bytes(4) for i in data)


CELL = 18   # atlas cell: up to 16 glyph rows/columns plus 1 px of padding, so upscaling never bleeds


def font_atlas(glyphs: dict[str, list[int]]) -> tuple[int, int, bytes]:
    """White glyphs on transparent, 16 per row, character codes 0x20.. in reading order."""
    w, h = 16 * CELL, 14 * CELL
    px = bytearray(w * h * 4)
    for code, columns in glyphs.items():
        n = int(code) - 0x20
        for x, bits in enumerate(columns):
            for y in range(16):
                if bits >> y & 1:
                    o = ((n // 16 * CELL + 1 + y) * w + n % 16 * CELL + 1 + x) * 4
                    px[o:o + 4] = bytes([255] * 4)
    return w, h, bytes(px)


def speakers(node) -> set[int]:
    """Portrait numbers named by any dialogue line (values below 8 are roles, not portraits)."""
    if isinstance(node, list):
        return set().union(*[speakers(v) for v in node]) if node else set()
    if not isinstance(node, dict):
        return set()
    own = {node["character"]} if "text" in node and node.get("character", 0) >= 8 else set()
    return own.union(*[speakers(v) for v in node.values()])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--assets", default=".build/prototype/assets")
    a = ap.parse_args(argv)
    data = Path(a.rom).read_bytes()
    if hashlib.sha256(data).hexdigest() != extract_scene.ROM_SHA256:
        raise SystemExit("unexpected ROM hash (ALFE rev 0 required)")
    rom, root = extract_scene.Rom(data), Path(a.assets)
    out = root / "ui"
    out.mkdir(parents=True, exist_ok=True)
    palette = [rgb(rom.u16(PALETTE + 2 * i)) for i in range(256)]

    glyphs = {str(c): g for c in range(0x20, 0x100) if (g := glyph(rom, c)) is not None}
    assert max(len(g) for g in glyphs.values()) <= 16
    (out / "font.json").write_text(json.dumps({"cell": CELL, "first": 0x20, "glyphs": glyphs}))
    (out / "font.png").write_bytes(png.encode(*font_atlas(glyphs), 4))
    for i in range(4):
        px = extract_scene.resource(rom, rom.u32(BOXES + 4 * i))
        (out / f"box_{i}.png").write_bytes(png.encode(BOX_W, BOX_H, to_rgba(px, palette), 4))
    used = {GOHAN_PORTRAIT, *(d["portrait"] for d in extract_tables.display(rom) if d["portrait"])}
    for f in sorted((root / "maps").glob("*/scene.json")):
        used |= speakers(json.loads(f.read_text()))
    for n in sorted(used):
        px = extract_scene.resource(rom, rom.u32(PORTRAITS + 4 * n))
        (out / f"portrait_{n:03d}.png").write_bytes(png.encode(PORTRAIT, PORTRAIT, to_rgba(px, palette), 4))
    (out / "ui.json").write_text(json.dumps({
        "portraits": sorted(used), "active_portrait": GOHAN_PORTRAIT,
        "text_fade": ["#%02x%02x%02x" % palette[i] for i in TEXT_FADE],
        "files_sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(out.glob("*.png"))},
    }, indent=1))
    print(f"font: {len(glyphs)} glyphs; boxes: 4; portraits: {sorted(used)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
