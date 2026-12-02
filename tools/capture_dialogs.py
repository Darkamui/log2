"""Record real dialogue frames from mGBA, for prototype/verify_story.mjs to compare with its own drawing.

Each case is a savestate from tools/make_scene_states.py, taken while a box is on screen. FRAMES consecutive frames
are saved, then one frame after the page has finished. Then the whole z2a20 return scene is recorded: SCENE_FRAMES frames with A pressed on
every frame k where k % 40 == 39. Output is ROM-derived: keep it in the ignored .build tree.

usage: python tools/capture_dialogs.py [--out .build/log2re/dialogs]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import png  # noqa: E402
from log2re.probe import Probe  # noqa: E402

ROM = Path(".build/gate1b/ALFE.gba")
STATES = Path(".build/log2re/states/scene")
CASES = {"z2a6-arrival": "z2a6", "z2a1-dialog": "z2a1", "z2a20-phone": "z2a20", "z2a20-return": "z2a20"}
FRAMES = 12
SCENE_FRAMES = 1850          # up to the frame where the HUD slides back in


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=Path(".build/log2re/dialogs"))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    scratch = args.out / "shot.raw"
    cases = []
    with Probe() as p:
        p.rom(ROM)
        for state, name in CASES.items():
            p.loadstate(STATES / f"{state}.raw")
            files = []
            for k in range(FRAMES + 1):
                p.run(1 if k < FRAMES else 120)
                rgb = np.frombuffer(p.shot_rgb(scratch), np.uint8).reshape(160, 240, 3)
                f = f"{state}-{'end' if k == FRAMES else f'{k:02d}'}.png"
                (args.out / f).write_bytes(png.encode(240, 160, rgb.tobytes()))
                files.append(f)
            cases.append({"state": state, "map": name, "frames": files[:-1], "end": files[-1]})
        p.loadstate(STATES / "z2a20-return.raw")
        (args.out / "scene").mkdir(exist_ok=True)
        for k in range(SCENE_FRAMES):
            p.run(1, "A" if k % 40 == 39 else None)
            (args.out / "scene" / f"{k:04d}.png").write_bytes(png.encode(240, 160, p.shot_rgb(scratch)))
    (args.out / "index.json").write_text(json.dumps(cases, indent=1) + "\n")
    print(json.dumps([c["state"] for c in cases]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
