"""Build 4x MMPX-upscaled textures for the remaster view from the staged prototype assets.

Input  (ignored): .build/prototype/assets/ (from tools/build_prototype_assets.py)
Output (ignored): .build/prototype/assets/hd/
  ground_p{0,1}.png   BG3+BG2+BG0 composited per animated-tile phase, then upscaled
  canopy_p{0,1}.png   BG1 per phase, upscaled
  sprites/<name>/<file>.png   every staged frame, upscaled (descriptors unchanged)
  hd.json             scale factor, algorithm and input/output SHA-256

MMPX only re-arranges existing pixels (tests/test_upscale.py), so every output color is a
ROM color. Deterministic: the same inputs give byte-identical outputs.
usage: python tools/build_hd_assets.py [--assets .build/prototype/assets] [--passes 2]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from log2re import png  # noqa: E402
from upscale_mmpx import upscale  # noqa: E402

GROUND_ORDER = [3, 2, 0]   # back to front (observed draw order, BG1 drawn over OBJ)


def load(path: Path) -> np.ndarray:
    w, h, px = png.decode(path.read_bytes())
    return np.frombuffer(px, np.uint8).reshape(h, w, 4).copy()


def save(path: Path, rgba: np.ndarray, hashes: dict, root: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = png.encode(rgba.shape[1], rgba.shape[0], np.ascontiguousarray(rgba).tobytes(), 4)
    path.write_bytes(data)
    hashes[path.relative_to(root).as_posix()] = hashlib.sha256(data).hexdigest()


def bake_phase(layer: np.ndarray, li: int, anim: dict, strip: np.ndarray) -> np.ndarray:
    """Same as prototype/src/assets.js bakeLayerPhase: clear the cell, then draw the slot (flips honored)."""
    out = layer.copy()
    t = anim["tile_size"]
    for p in anim["placements"]:
        if p["layer"] != li:
            continue
        tile = strip[:, p["slot"] * t:(p["slot"] + 1) * t]
        if p["hflip"]:
            tile = tile[:, ::-1]
        if p["vflip"]:
            tile = tile[::-1]
        out[p["y"]:p["y"] + t, p["x"]:p["x"] + t] = tile
    return out


def fit(img: np.ndarray, w: int, h: int) -> np.ndarray:
    """Place a layer at world origin on a map-sized canvas, clipped (like drawImage(img, 0, 0))."""
    out = np.zeros((h, w, 4), np.uint8)
    ch, cw = min(h, img.shape[0]), min(w, img.shape[1])
    out[:ch, :cw] = img[:ch, :cw]
    return out


def over(dst: np.ndarray, src: np.ndarray) -> np.ndarray:
    """Binary-alpha 'source over' (GBA layers are fully opaque or fully transparent)."""
    return np.where(src[..., 3:4] > 0, src, dst)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--assets", default=".build/prototype/assets")
    ap.add_argument("--passes", type=int, default=2)
    a = ap.parse_args()
    root = Path(a.assets)
    hd = root / "hd"
    anim = json.loads((root / "map/anim_tiles.json").read_text())
    meta = json.loads((root / "map/map.json").read_text())
    W, H = meta["width"], meta["height"]
    layers = {i: load(root / f"map/layer{i}.png") for i in range(4)}
    strips = [load(root / f"map/{f}") for f in anim["phases"]]
    inputs = {f"map/layer{i}.png": hashlib.sha256((root / f"map/layer{i}.png").read_bytes()).hexdigest() for i in range(4)}
    outputs: dict[str, str] = {}

    for ph, strip in enumerate(strips):
        baked = {i: fit(bake_phase(layers[i], i, anim, strip), W, H) for i in layers}
        ground = np.zeros((H, W, 4), np.uint8)
        for li in GROUND_ORDER:
            ground = over(ground, baked[li])
        ground[..., 3] = 255
        save(hd / f"ground_p{ph}.png", upscale(ground, a.passes), outputs, root)
        save(hd / f"canopy_p{ph}.png", upscale(baked[1], a.passes), outputs, root)
        print(f"phase {ph}: ground and canopy upscaled")

    for meta_path in sorted((root / "sprites").glob("*.json")):
        name = meta_path.stem
        for f in sorted((root / "sprites" / name).glob("*.png")):
            save(hd / "sprites" / name / f.name, upscale(load(f), a.passes), outputs, root)
        print(f"{name}: sprite frames upscaled")

    (hd / "hd.json").write_text(json.dumps({
        "scale": 2 ** a.passes, "algorithm": "MMPX (tools/upscale_mmpx.py)",
        "inputs_sha256": inputs, "outputs_sha256": outputs,
    }, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
