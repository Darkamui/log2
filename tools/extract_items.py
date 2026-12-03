"""Item table of the ROM (g_ItemsInGame) -> names, descriptions, flags and pictures for the prototype.

Output (ignored): .build/prototype/assets/items/{items.json,world_NN.png,menu_NN.png}
usage: python tools/extract_items.py [--rom .build/gate1b/ALFE.gba] [--out .build/prototype/assets/items]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
from log2re import png  # noqa: E402
from extract_scene import ROM_SHA256, Rom, resource  # noqa: E402

TABLE, COUNT, SIZE = 0x086ADE24, 50, 56
STRINGS = 0x080E2840
PALETTE = "assets/original/gate1b/characters/obj_palette.rgb555le.bin"


def rows_to_rgba(data: bytes, w: int, h: int, palette: bytes) -> bytes:
    """Plain rows, 8 bits per pixel (not tiles); colour 0 is transparent."""
    out = bytearray(w * h * 4)
    for i, c in enumerate(data[:w * h]):
        if c:
            v = palette[2 * c] | palette[2 * c + 1] << 8
            out[4 * i:4 * i + 4] = bytes([*((v >> s & 31) << 3 | (v >> s & 31) >> 2 for s in (0, 5, 10)), 255])
    return bytes(out)


def record(rom: Rom, i: int) -> dict:
    a = TABLE + SIZE * i
    return {"id": i, "stored": rom.u8(a), "dragon_ball": rom.u8(a + 1), "hold_up": rom.u8(a + 2), "max": rom.u8(a + 3),
            "name": rom.cstr(rom.u32(STRINGS + 4 * rom.u16(a + 4))), "text": rom.cstr(rom.u32(STRINGS + 4 * rom.u16(a + 6))),
            "w": rom.u32(a + 8), "h": rom.u32(a + 12), "world": rom.u32(a + 0x14), "menu": rom.u32(a + 0x2C),
            "use": rom.u32(a + 0x30), "pickup": rom.u32(a + 0x34)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--out", default=".build/prototype/assets/items")
    ap.add_argument("--palette", default=PALETTE)
    a = ap.parse_args()
    data = Path(a.rom).read_bytes()
    if hashlib.sha256(data).hexdigest() != ROM_SHA256:
        raise SystemExit("unexpected ROM")
    rom, out, palette = Rom(data), Path(a.out), Path(a.palette).read_bytes()
    out.mkdir(parents=True, exist_ok=True)
    items = []
    for i in range(COUNT):
        r = record(rom, i)
        for kind, w, h in (("world", r["w"], r["h"]), ("menu", 32, 32)):
            px = resource(rom, r[kind]) if rom.ok(r[kind]) else b""
            r[kind] = f"{kind}_{i:02d}.png" if len(px) >= w * h > 0 else None
            if r[kind]:
                (out / r[kind]).write_bytes(png.encode(w, h, rows_to_rgba(px, w, h, palette), 4))
        items.append(r)
    (out / "items.json").write_text(json.dumps({"rom_sha256": ROM_SHA256, "items": items}, indent=1))
    print(len(items), "items,", sum(bool(r["world"]) for r in items), "world and", sum(bool(r["menu"]) for r in items), "menu pictures")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
