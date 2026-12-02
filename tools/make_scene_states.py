"""Rebuild the emulator states that the dialogue and scene checks compare against (read-only ROM).

Every state starts from the owner's capture and uses the warp of tools/make_z2a6_states.py: only emulator RAM is
written (one door record, and for some states the story flags), then the game loads the map itself.

Outputs (ignored): .build/log2re/states/scene/<name>.raw; their SHA-256 values are printed.
usage: python tools/make_scene_states.py [--out .build/log2re/states/scene]
Used by tools/capture_dialogs.py and tools/compare_scene_bg.py.
"""
from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_z2a6_states as base  # noqa: E402
from log2re.probe import Probe  # noqa: E402

ROM = Path(".build/gate1b/ALFE.gba")
START = Path("reviews/1B/gohan-outside-02.ss0")
FLAGS, EVER_SET = 0x03000F44, 0x03000F74      # story flag bits, and "was set once" bits (observed)
WALK_TO_BOX = 110                             # frames walking south until a box is open (it opens near frame 95)

# name: zone, area, arrival x, y, flags to set (negative = clear), A presses after arrival
STATES = {
    "z2a6-arrival": (2, 6, 280, 300, (), 0),
    "z2a6-west": (2, 6, 24, 430, (), 14),
    "z2a6-north": (2, 6, 316, 24, (), 14),
    "z2a7-mid": (2, 7, 200, 200, (), 4),
    "z2a1-south": (2, 1, 352, 900, (), 4),
    "z2a1-house": (2, 1, 600, 640, (), 4),
    "z2a1-critter": (2, 1, 600, 330, (11, 12, 8, 13), 0),
    "z2a20-in": (2, 20, 120, 330, (), 3),
    "z2a21-in": (2, 21, 112, 220, (), 3),
    "z2a20-phone": (2, 20, 120, 400, (10, 8), 0),
    "z2a20-return": (2, 20, 120, 400, (11, 8, 24), 0),
}


def set_flag(p: Probe, n: int, on: bool) -> None:
    a, bit = FLAGS + (n >> 3), 1 << (n & 7)
    p.write(a, bytes([p.u8(a) | bit if on else p.u8(a) & ~bit]))
    if on:
        a = EVER_SET + (n >> 3)
        p.write(a, bytes([p.u8(a) | bit]))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=Path(".build/log2re/states/scene"))
    out = ap.parse_args().out
    out.mkdir(parents=True, exist_ok=True)
    if base.file_sha256(ROM) != base.ROM_SHA256:
        raise SystemExit("unexpected ROM hash (ALFE rev 0 required)")

    def save(p: Probe, name: str) -> None:
        path = out / f"{name}.raw"
        p.savestate(path)
        print(hashlib.sha256(path.read_bytes()).hexdigest(), name)

    for name, (zone, area, x, y, flags, presses) in STATES.items():
        base.TARGET = {"zone": zone, "area": area, "variant": 1, "arrival": (x, y)}
        with Probe() as p:
            p.rom(ROM)
            p.loadstate(START)
            p.run(1)
            for f in flags:
                set_flag(p, abs(f), f > 0)
            base.warp(p)
            for _ in range(presses):
                p.run(2, "A")
                p.run(60)
            save(p, name)
            if name == "z2a6-arrival":
                base.play(p, base.DIALOGUE)
                save(p, "z2a6-free")
    with Probe() as p:                        # a box that opens while walking south in the village
        p.rom(ROM)
        p.loadstate(out / "z2a1-south.raw")
        p.run(1)
        p.run(WALK_TO_BOX, "DOWN")            # the box freezes the player, and is still being typed here
        save(p, "z2a1-dialog")

    if base.file_sha256(ROM) != base.ROM_SHA256:
        raise SystemExit("ROM changed on disk - this must never happen")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
