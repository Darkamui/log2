"""Compare the static map-12 layer reconstruction against live mGBA BG output in Z2A6.

Loads a raw savestate in Z2A6 (made by RAM-only warp, see docs/RUNTIME_Z2A6.md), disables
OBJ, reads per-BG scroll from the I/O shadow and composites the extracted layer PNGs with
GBA priority rules. Writes original/reconstruction/diff PNGs and a JSON summary.

usage: python tools/compare_z2a6_layers.py STATE [--advance N] [--out DIR]
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import png  # noqa: E402
from log2re.probe import Probe  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_prototype_assets import ANIM_COUNT, ANIM_FIRST, TILE, decode_8bpp_strip, rgb555  # noqa: E402

ROM = Path(".build/gate1b/ALFE.gba")
MAP = Path("assets/original/gate1b/map_012_v0")
W, H = 240, 160


def animated_overlay(layers, phase_data: bytes) -> None:
    """Paint the live animated-tile phase (8bpp slots 893-895) into the layer images."""
    palette = [rgb555(w) for w in struct.unpack("<256H", (MAP / "bg_palette.rgb555le.bin").read_bytes())]
    sw, _, strip = decode_8bpp_strip(phase_data, palette)
    meta = json.loads((MAP / "map.json").read_text())
    for layer in meta["layers"]:
        lw, lh, rgba, prio = layers[layer["index"]]
        rgba = bytearray(rgba)
        data = (MAP / f"layer{layer['index']}_tilemap.u16le.bin").read_bytes()
        for k, entry in enumerate(struct.unpack(f"<{len(data) // 2}H", data)):
            slot = (entry & 0x3FF) - ANIM_FIRST
            if not 0 <= slot < ANIM_COUNT:
                continue
            bx = (k % layer["cols"]) * TILE - layer["offset_x"]
            by = (k // layer["cols"]) * TILE - layer["offset_y"]
            for y in range(TILE):
                for x in range(TILE):
                    sx = TILE - 1 - x if entry & 0x400 else x
                    sy = TILE - 1 - y if entry & 0x800 else y
                    s = (sy * sw + slot * TILE + sx) * 4
                    if strip[s + 3] and 0 <= bx + x < lw and 0 <= by + y < lh:
                        o = ((by + y) * lw + bx + x) * 4
                        rgba[o:o + 4] = strip[s:s + 4]
        layers[layer["index"]] = (lw, lh, bytes(rgba), prio)


def load_layers():
    meta = json.loads((MAP / "map.json").read_text())
    layers = {}
    for layer in meta["layers"]:
        w, h, rgba = png.decode((MAP / f"layer{layer['index']}.png").read_bytes())
        layers[layer["index"]] = (w, h, rgba, layer["priority"])
    return layers


def camera(io: bytes) -> tuple[int, int]:
    """World camera = BG0 scroll. Observed: BGn scroll = camera + n*64 (mod 512), because the
    hardware maps are ring buffers; exported layer PNGs are already in world coordinates."""
    return struct.unpack_from("<HH", io, 0x10)


def composite(layers, io: bytes, enabled_mask: int) -> bytes:
    cam = camera(io)
    # GBA order: higher priority value is further back; equal priority -> higher BG index behind.
    order = sorted((i for i in layers if enabled_mask >> i & 1), key=lambda i: (-layers[i][3], -i))
    out = bytearray(W * H * 3)
    for i in order:
        lw, lh, rgba, _ = layers[i]
        hx, vy = cam
        for y in range(H):
            ly = vy + y
            if ly >= lh:
                continue
            for x in range(W):
                lx = hx + x
                if lx >= lw:
                    continue
                o = (ly * lw + lx) * 4
                if rgba[o + 3]:
                    out[(y * W + x) * 3:(y * W + x) * 3 + 3] = rgba[o:o + 3]
    return bytes(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("state")
    ap.add_argument("--out", default=".build/log2re/compare_z2a6")
    ap.add_argument("--advance", type=int, default=1, help="frames to run before capture")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    layers = load_layers()
    with Probe() as p:
        p.rom(ROM)
        p.loadstate(args.state)
        p.layers(0x0F)  # BG0-3 only, no OBJ
        p.run(args.advance)
        emu = p.shot_rgb(out / "shot.raw")
        io = p.ioregs()
        live_anim = p.read(0x06000000 + ANIM_FIRST * 64, ANIM_COUNT * 64)  # BG char base 0, 8bpp
    animated_overlay(layers, live_anim)
    dispcnt = struct.unpack_from("<H", io, 0)[0]
    recon = composite(layers, io, dispcnt >> 8 & 0xF)
    diff = bytearray(W * H * 3)
    bad = 0
    for i in range(W * H):
        a, b = emu[i * 3:i * 3 + 3], recon[i * 3:i * 3 + 3]
        # mGBA expands RGB555 -> 8 bit; the export does too. Allow the low-bit expansion delta.
        if any(abs(x - y) > 8 for x, y in zip(a, b)):
            bad += 1
            diff[i * 3:i * 3 + 3] = b"\xff\x00\xff"
        else:
            g = sum(a) // 6
            diff[i * 3:i * 3 + 3] = bytes((g, g, g))
    (out / "emulator_bg.png").write_bytes(png.encode(W, H, emu))
    (out / "reconstruction_bg.png").write_bytes(png.encode(W, H, recon))
    (out / "diff.png").write_bytes(png.encode(W, H, bytes(diff)))
    summary = {
        "state": args.state,
        "camera": camera(io),
        "hw_scroll": {i: struct.unpack_from("<HH", io, 0x10 + 4 * i) for i in range(4)},
        "dispcnt": hex(dispcnt),
        "anim_phase_bytes_sha256": __import__("hashlib").sha256(live_anim).hexdigest(),
        "bldcnt": hex(struct.unpack_from("<H", io, 0x50)[0]),
        "bldalpha": hex(struct.unpack_from("<H", io, 0x52)[0]),
        "pixels": W * H,
        "mismatched_pixels": bad,
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
