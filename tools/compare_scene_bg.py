"""Compare the staged map assets (layers, animated tiles, BG0 alpha blend) with live mGBA background output.

Each state (tools/make_scene_states.py) has the player in one of the slice's maps. Sprites are switched off, the
frame is captured, and the same view is rebuilt from .build/prototype/assets/maps/<name>/ with the rule the prototype uses:
  back to front by (priority, BG index); BG0 blends as min(31, (a*EVA + b*EVB) >> 4) per 5-bit channel where the
  pixel under it belongs to a BLDCNT second target, and is opaque elsewhere.
Every combination of animated-tile phases is tried; the best one is reported (0 mismatches expected).

usage: python tools/compare_scene_bg.py [--out .build/log2re/compare_scene]
"""
from __future__ import annotations

import argparse
import itertools
import json
import struct
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_hd_assets import bake_phase, load  # noqa: E402
from log2re import png  # noqa: E402
from log2re.probe import Probe  # noqa: E402

ROM = Path(".build/gate1b/ALFE.gba")
ASSETS = Path(".build/prototype/assets")
STATES = Path(".build/log2re/states/scene")
CASES = {"z2a6": ["z2a6-free", "z2a6-north", "z2a6-west"], "z2a7": ["z2a7-mid"],
         "z2a1": ["z2a1-house", "z2a1-south", "z2a1-critter"], "z2a20": ["z2a20-in"], "z2a21": ["z2a21-in"]}
W, H = 240, 160


def view(layer: np.ndarray, cam: tuple[int, int]) -> np.ndarray:
    out = np.zeros((H, W, 4), np.uint8)
    part = layer[cam[1]:cam[1] + H, cam[0]:cam[0] + W]
    out[:part.shape[0], :part.shape[1]] = part
    return out


def composite(views: dict[int, np.ndarray], order: list[int], blend: dict | None) -> np.ndarray:
    """RGB888 frame. `order` is back to front; layer 5 stands for the black backdrop."""
    rgb = np.zeros((H, W, 3), np.int32)
    top = np.full((H, W), 5)            # which layer is on top so far (5 = backdrop)
    for i in order:
        v = views[i]
        on = v[..., 3] > 0
        src = v[..., :3].astype(np.int32)
        if blend and i == 0:
            second = np.array([bool(blend["bldcnt"] >> 8 >> k & 1) for k in range(6)])[top]
            mixed = np.minimum(31, ((src >> 3) * blend["eva"] + (rgb >> 3) * blend["evb"]) >> 4)
            mixed = mixed << 3 | mixed >> 2
            src = np.where(second[..., None], mixed, src)
        rgb = np.where(on[..., None], src, rgb)
        top = np.where(on, i, top)
    return rgb


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=".build/log2re/compare_scene")
    a = ap.parse_args()
    results, failed = [], False
    for name, states in CASES.items():
        root = ASSETS / "maps" / name
        meta = json.loads((root / "map.json").read_text())
        seqs = json.loads((root / "anim.json").read_text())["sequences"]
        layers = {i: load(root / f"layer{i}.png") for i in range(4)}
        baked = {q["layer"]: [bake_phase(layers[q["layer"]], q, load(root / f)) for f in q["phases"]] for q in seqs}
        order = [l["index"] for l in sorted(meta["layers"], key=lambda l: (-l["priority"], -l["index"]))]
        for state in states:
            out = Path(a.out) / state
            out.mkdir(parents=True, exist_ok=True)
            with Probe() as p:
                p.rom(ROM)
                p.loadstate(STATES / f"{state}.raw")
                p.layers(0x0F)
                p.run(1)
                emu = np.frombuffer(p.shot_rgb(out / "shot.raw"), np.uint8).reshape(H, W, 3).astype(np.int32)
                io = p.ioregs()
            # BG0 scroll is the world camera modulo 512; try every position that fits the map.
            hx, hy = (v & 511 for v in struct.unpack_from("<HH", io, 0x10))
            cams = [(x, y) for x in range(hx, meta["width"], 512) for y in range(hy, meta["height"], 512)]
            best = None
            for cam, combo in itertools.product(cams, itertools.product(*[range(len(q["phases"])) for q in seqs])):
                views = {i: view(layers[i], cam) for i in layers}
                for q, ph in zip(seqs, combo):
                    views[q["layer"]] = view(baked[q["layer"]][ph], cam)
                diff = np.abs(composite(views, order, meta["blend"]) - emu).max(axis=2) > 8
                if best is None or diff.sum() < best[0]:
                    best = (int(diff.sum()), combo, diff, cam)
            (out / "emulator_bg.png").write_bytes(png.encode(W, H, emu.astype(np.uint8).tobytes()))
            shown = emu.astype(np.uint8).copy()
            shown[best[2]] = (255, 0, 255)
            (out / "diff.png").write_bytes(png.encode(W, H, shown.tobytes()))
            r = {"map": name, "state": state, "camera": list(best[3]), "bldcnt": hex(struct.unpack_from("<H", io, 0x50)[0]),
                 "bldalpha": hex(struct.unpack_from("<H", io, 0x52)[0]), "phases": list(best[1]),
                 "mismatched_pixels": best[0]}
            failed |= best[0] > 0
            results.append(r)
            print(json.dumps(r))
    (Path(a.out) / "summary.json").write_text(json.dumps(results, indent=1))
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
