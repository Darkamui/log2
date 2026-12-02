"""A6: capture Gohan's ki projectile from the running game (read-only harness; no ROM writes).

The projectile is not a Gate 1B sprite export: it is one 16x16 8bpp OBJ whose tiles the game
streams into OBJ VRAM each frame. For each facing this tool loads the savestate, turns Gohan,
presses B and traces OAM + VRAM until the shot disappears. It records:
  spawn frame (frames after the B press), spawn offset from the player entity position,
  speed per frame, last frame and how the shot ended (left the 240x160 view or stopped),
  the animation cadence (which unique tile image is shown on each frame),
and decodes every unique tile image with the live OBJ palette to RGBA PNGs.

Outputs (ignored; franchise pixels): <out>/ki_<facing>_f<n>.png and <out>/ki.json.
Frame descriptors in ki.json use the prototype sprite format (group 0, slot = facing).

usage: python tools/extract_ki_projectile.py [--rom .build/gate1b/ALFE.gba]
       [--state .build/log2re/states/z2a6-free.raw] [--out assets/original/runtime/ki_projectile]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import png  # noqa: E402

ROM_SHA256 = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
PLAYER_PTR = 0x03001FA8
OAM, OBJ_VRAM, OBJ_PAL = 0x07000000, 0x06010000, 0x05000200
KI_TILE = 712          # observed OAM tile index of the projectile (8bpp, 16x16, 1D mapping)
FACINGS = ["DOWN", "UP", "LEFT", "RIGHT"]   # slot order used by the sprite exports
MAX_FRAMES = 150


def rgb555(word: int) -> tuple[int, int, int]:
    return tuple((((word >> s) & 31) << 3) | (((word >> s) & 31) >> 2) for s in (0, 5, 10))


def decode_obj_8bpp(tiles: bytes, w: int, h: int, palette: bytes, hflip: bool, vflip: bool) -> bytes:
    """1D-mapped 8bpp OBJ tiles -> RGBA, flips applied like the PPU (index 0 transparent)."""
    tw = w // 8
    out = bytearray(w * h * 4)
    for y in range(h):
        for x in range(w):
            idx = tiles[((y // 8) * tw + x // 8) * 64 + (y % 8) * 8 + x % 8]
            if idx:
                dx, dy = (w - 1 - x if hflip else x), (h - 1 - y if vflip else y)
                o = (dy * w + dx) * 4
                out[o:o + 4] = bytes(rgb555(struct.unpack_from("<H", palette, idx * 2)[0])) + b"\xff"
    return bytes(out)


def find_ki(oam: bytes) -> dict | None:
    for i in range(128):
        a0, a1, a2 = struct.unpack_from("<HHH", oam, i * 8)
        if (a0 >> 8) & 3 == 2 or a2 & 1023 != KI_TILE:
            continue
        if not (a0 >> 13) & 1 or a0 >> 14 != 0 or a1 >> 14 != 1:
            raise ValueError(f"OAM {i}: expected an 8bpp 16x16 OBJ at tile {KI_TILE}")
        x, y = a1 & 511, a0 & 255
        return {"x": x - 512 if x >= 256 else x, "y": y - 256 if y >= 160 else y,
                "hflip": bool(a1 >> 12 & 1), "vflip": bool(a1 >> 13 & 1)}
    return None


def cadence(seq: list[int]) -> list[list[int]]:
    """Run-length encode an image-id sequence: [[image, frames], ...]."""
    out: list[list[int]] = []
    for s in seq:
        if out and out[-1][0] == s:
            out[-1][1] += 1
        else:
            out.append([s, 1])
    return out


def capture(probe_cls, rom: Path, state: Path, facing: str) -> dict:
    with probe_cls() as p:
        p.rom(rom)
        p.loadstate(state)
        p.run(1, facing)
        p.run(2)
        pl = p.u32(PLAYER_PTR)
        p.run(1, "B")
        frames = []
        for f in range(1, MAX_FRAMES):
            p.run(1)
            ki = find_ki(p.read(OAM, 1024))
            if ki is None:
                if frames:
                    break
                continue
            ki.update(frame=f, player=list(struct.unpack("<ii", p.read(pl + 0x40, 8))),
                      tiles=p.read(OBJ_VRAM + KI_TILE * 32, 256), palette=p.read(OBJ_PAL, 512))
            frames.append(ki)
    if not frames:
        raise RuntimeError(f"{facing}: no projectile OBJ seen")
    return {"facing": facing, "frames": frames}


def summarize(cap: dict) -> dict:
    fr = cap["frames"]
    first, last = fr[0], fr[-1]
    steps = {(b["x"] - a["x"], b["y"] - a["y"]) for a, b in zip(fr, fr[1:]) if (b["x"], b["y"]) != (a["x"], a["y"])}
    cx, cy = last["x"] + 8, last["y"] + 8
    left_view = not (8 <= cx <= 232 and 8 <= cy <= 152)   # centre within 8 px of the edge
    stopped = len(fr) > 1 and (fr[-1]["x"], fr[-1]["y"]) == (fr[-2]["x"], fr[-2]["y"])
    return {
        "spawn_frame_after_press": first["frame"],
        "visible_frames": len(fr),
        "spawn_center_offset_from_player": [first["x"] + 8 - first["player"][0], first["y"] + 8 - first["player"][1]],
        "step_px_per_frame": sorted(steps),
        "last_center": [cx, cy],
        "end": "stopped (blocked)" if stopped else ("left the 240x160 view" if left_view else "vanished in view"),
        "flips": sorted({(f["hflip"], f["vflip"]) for f in fr}),
    }


def main() -> int:
    from log2re.probe import Probe

    ap = argparse.ArgumentParser()
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--state", default=".build/log2re/states/z2a6-free.raw")
    ap.add_argument("--out", default="assets/original/runtime/ki_projectile")
    a = ap.parse_args()
    rom, state, out = Path(a.rom), Path(a.state), Path(a.out)
    if hashlib.sha256(rom.read_bytes()).hexdigest() != ROM_SHA256:
        print("ROM hash mismatch; expected ALFE rev 0", file=sys.stderr)
        return 1
    out.mkdir(parents=True, exist_ok=True)

    images: dict[str, str] = {}     # rgba sha -> file
    groups: dict[str, list] = {}
    report: dict[str, dict] = {}
    for slot, facing in enumerate(FACINGS):
        cap = capture(Probe, rom, state, facing)
        seq = []
        for f in cap["frames"]:
            rgba = decode_obj_8bpp(f["tiles"], 16, 16, f["palette"], f["hflip"], f["vflip"])
            key = hashlib.sha256(rgba).hexdigest()
            if key not in images:
                name = f"ki_{facing.lower()}_f{sum(v.startswith(f'ki_{facing.lower()}') for v in images.values())}.png"
                (out / name).write_bytes(png.encode(16, 16, rgba, 4))
                images[key] = name
            seq.append(images[key])
        files = list(dict.fromkeys(seq))
        groups[f"0:{slot}"] = [{"file": n, "w": 16, "h": 16, "x": -8, "y": -8} for n in files]
        report[facing] = summarize(cap) | {"cadence": [[files.index(n), k] for n, k in cadence(seq)]}
        print(facing, json.dumps(report[facing]))

    if hashlib.sha256(rom.read_bytes()).hexdigest() != ROM_SHA256:
        print("ROM changed during the run", file=sys.stderr)
        return 1
    meta = {"source": "runtime OAM/VRAM capture (tools/extract_ki_projectile.py)", "rom_sha256": ROM_SHA256,
            "state": state.as_posix(), "state_sha256": hashlib.sha256(state.read_bytes()).hexdigest(),
            "oam_tile": KI_TILE, "frame_origin": "projectile centre (x/y = -8)",
            "groups": groups, "measured": report,
            "files_sha256": {n: hashlib.sha256((out / n).read_bytes()).hexdigest() for n in images.values()}}
    (out / "ki.json").write_text(json.dumps(meta, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
