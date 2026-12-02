"""Capture the two place-name banners of the slice from the running game (read-only ROM, local output).

Observed: the banner is fully drawn on the first frame of the fade-in after entering a map whose name differs
from the previous one, stays 223 frames, then shrinks to nothing around y=136 in 16 frames. Open, it covers
rows 128-143 of the screen, full width, opaque.

usage: python tools/extract_banner.py [--out .build/prototype/assets/ui]
Outputs (ignored): banner_203.png (outdoor district), banner_207.png (house), banner.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_z2a6_states as states  # noqa: E402
from log2re import png  # noqa: E402
from log2re.probe import Probe  # noqa: E402

ROM = ".build/gate1b/ALFE.gba"
FLAGS = [0, 1, 2, 8, 11, 12, 28]          # legal mid-story flags: house unlocked, woods open, intro text seen
CASES = {203: ((2, 20, 1), (120, 380), "DOWN"), 207: ((2, 1, 1), (612, 570), "UP")}
TOP, ROWS = 128, 16


def set_flag(p: Probe, n: int) -> None:
    for base in (0x03000F44, 0x03000F74):      # "set" and "ever set" bit fields
        a = base + (n >> 3)
        p.write(a, bytes([p.u8(a) | 1 << (n & 7)]))


def capture(case) -> dict:
    (zone, area, variant), arrival, key = case
    states.TARGET = {"zone": zone, "area": area, "variant": variant, "arrival": arrival}
    with Probe() as p, tempfile.TemporaryDirectory(dir=".build") as tmp:
        p.rom(ROM)
        p.loadstate("reviews/1B/gohan-outside-02.ss0")
        p.run(1)
        for n in FLAGS:
            set_flag(p, n)
        states.warp(p)
        raw, prev, dark, shown, close = Path(tmp) / "f.raw", None, None, None, []
        for f in range(340):
            p.run(1, key if f < 100 else 0)
            im = np.frombuffer(p.shot_rgb(raw), np.uint8).reshape(160, 240, 3)
            if not im.any():
                dark = f
            if dark and f == dark + 1:
                first = f
            if dark and f == dark + 100:
                shown = im[TOP:TOP + ROWS].copy()
            if shown is not None and prev is not None and (im[TOP:TOP + ROWS] != prev[TOP:TOP + ROWS]).any():
                close.append(f - first)
            prev = im
    return {"strip": shown, "close": close}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=".build/prototype/assets/ui")
    out = Path(ap.parse_args().out)
    meta = {"top": TOP, "rows": ROWS, "close_frames": 16, "files": {}}
    for name, case in CASES.items():
        r = capture(case)
        f = f"banner_{name}.png"
        (out / f).write_bytes(png.encode(240, ROWS, r["strip"].tobytes()))
        meta["files"][str(name)] = {"file": f, "sha256": hashlib.sha256((out / f).read_bytes()).hexdigest()}
        meta["open_frames"] = r["close"][0]
        print(name, "closes from frame", r["close"][0], "to", r["close"][-1], "after the first lit frame")
    (out / "banner.json").write_text(json.dumps(meta, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
