"""Build 4x MMPX-upscaled textures for the remaster view from the staged prototype assets.

Input  (ignored): .build/prototype/assets/ (from tools/build_prototype_assets.py)
Output (ignored): .build/prototype/assets/hd/
  maps/<name>/{ground,canopy,overlay}_pN.png   composited per animated-tile phase, then upscaled
                          (canopy and overlay are cropped to the pixels they use; see "box" in hd.json)
  maps/<name>/props/*.png, sprites/<name>/*.png, ui/*.png   every staged image, upscaled
  hd.json             scale factor, algorithm and input/output SHA-256

MMPX only re-arranges existing pixels (tests/test_upscale.py), so every output color is a
ROM color. Deterministic: the same inputs give byte-identical outputs.
usage: python tools/build_hd_assets.py [--assets .build/prototype/assets] [--passes 2] [--art .build/prototype/art/final]

With --art, pictures found there under the same path replace the MMPX ones (tools/enhance_art.py final). They must have
the same size, or twice that (traced characters). Such pictures do have new colors; hd.json lists them, and without --art everything is plain MMPX.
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

# The hand-checked set. Every other map and character gets its pictures from tools/build_story_art.py.
MAPS = ("z2a1", "z2a20", "z2a21", "z2a6", "z2a7")
SPRITES = ("gohan", "ki", "s025", "s033", "s060", "s062", "s076", "s120", "snake", "wolf")


def load(path: Path) -> np.ndarray:
    w, h, px = png.decode(path.read_bytes())
    return np.frombuffer(px, np.uint8).reshape(h, w, 4).copy()


def save(path: Path, rgba: np.ndarray, hashes: dict, root: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = png.encode(rgba.shape[1], rgba.shape[0], np.ascontiguousarray(rgba).tobytes(), 4)
    path.write_bytes(data)
    hashes[path.relative_to(root).as_posix()] = hashlib.sha256(data).hexdigest()


def bake_phase(layer: np.ndarray, seq: dict, strip: np.ndarray, t: int = 8) -> np.ndarray:
    """Same as prototype/src/assets.js bakeLayerPhase: clear the cell, then draw the slot (flips honored)."""
    out = layer.copy()
    for p in seq["placements"]:
        tile = strip[:, p["slot"] * t:(p["slot"] + 1) * t]
        if p["hflip"]:
            tile = tile[:, ::-1]
        if p["vflip"]:
            tile = tile[::-1]
        cell = out[p["y"]:p["y"] + t, p["x"]:p["x"] + t]
        cell[:] = tile[:cell.shape[0], :cell.shape[1]]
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


def cover_filler(ground: np.ndarray, canopy: np.ndarray, t: int = 8) -> np.ndarray:
    """The ROM fills ground that the canopy always hides with one flat color. A perspective camera can look in
    there, so such cells show the canopy tile instead (same rule: coverFiller in prototype/src/remaster.js)."""
    out = ground.copy()
    for y in range(0, ground.shape[0] - t + 1, t):
        for x in range(0, ground.shape[1] - t + 1, t):
            cell, top = ground[y:y + t, x:x + t], canopy[y:y + t, x:x + t]
            if (top[..., 3] > 0).all() and (cell == cell[0, 0]).all():
                out[y:y + t, x:x + t] = top
    return out


def bbox(frames: list[np.ndarray]) -> tuple[int, int, int, int] | None:
    """Smallest (x, y, w, h) holding every opaque pixel of all frames, padded to 8 px cells."""
    used = np.any([f[..., 3] > 0 for f in frames], axis=0)
    if not used.any():
        return None
    ys, xs = np.where(used.any(axis=1))[0], np.where(used.any(axis=0))[0]
    x0, y0 = int(xs[0]) & ~7, int(ys[0]) & ~7
    x1, y1 = min(used.shape[1], (int(xs[-1]) | 7) + 1), min(used.shape[0], (int(ys[-1]) | 7) + 1)
    return x0, y0, x1 - x0, y1 - y0


def map_frames(name: str, root: Path) -> dict:
    """plane -> {"frames": one RGBA picture per animation phase, "box", "layer"} at original size."""
    mdir = root / "maps" / name
    meta = json.loads((mdir / "map.json").read_text())
    W, H = meta["width"], meta["height"]
    layers = {i: load(mdir / f"layer{i}.png") for i in range(4)}
    seqs = {q["layer"]: q for q in json.loads((mdir / "anim.json").read_text())["sequences"]}
    result = {}
    for plane, order in meta["planes"].items():
        # At most one animated sequence per layer, and the slice has at most one per plane.
        animated = [seqs[i] for i in order if i in seqs]
        assert len(animated) <= 1, (name, plane)
        frames = []
        for ph in range(len(animated[0]["phases"]) if animated else 1):
            img = np.zeros((H, W, 4), np.uint8)
            for i in order:
                layer = layers[i]
                if i in seqs:
                    layer = bake_phase(layer, seqs[i], load(mdir / seqs[i]["phases"][ph]))
                img = over(img, fit(layer, W, H))
            if plane == "ground":
                img[..., 3] = 255
                for i in meta["planes"]["canopy"]:
                    img = cover_filler(img, fit(layers[i], W, H))
            frames.append(img)
        box = (0, 0, W, H) if plane == "ground" else bbox(frames)
        if box is not None:
            result[plane] = {"frames": frames, "box": box, "layer": animated[0]["layer"] if animated else None}
    return result


def map_planes(name: str, root: Path):
    """(hd/ path, RGBA cropped to its box, ground below it or None) for every plane picture of a map."""
    planes = map_frames(name, root)
    for plane, p in planes.items():
        x, y, w, h = p["box"]
        crop = np.s_[y:y + h, x:x + w]
        for ph, img in enumerate(p["frames"]):
            below = planes["ground"]["frames"][0][crop] if plane == "canopy" else None
            yield f"maps/{name}/{plane}_p{ph}.png", img[crop], below


def build_map(name: str, root: Path, passes: int, inputs: dict, outputs: dict) -> dict:
    mdir = root / "maps" / name
    for i in range(4):
        inputs[f"maps/{name}/layer{i}.png"] = hashlib.sha256((mdir / f"layer{i}.png").read_bytes()).hexdigest()
    result = {}
    for plane, p in map_frames(name, root).items():
        result[plane] = {"box": list(p["box"]), "files": [f"{plane}_p{ph}.png" for ph in range(len(p["frames"]))],
                         "layer": p["layer"]}
    for rel, img, _ in map_planes(name, root):
        save(root / "hd" / rel, upscale(img, passes), outputs, root)
    for f in sorted((mdir / "props").glob("*.png")):
        save(root / "hd" / "maps" / name / "props" / f.name, upscale(load(f), passes), outputs, root)
    print(f"{name}: " + ", ".join(f"{k} x{len(v['files'])} {v['box'][2]}x{v['box'][3]}" for k, v in result.items()))
    return result


def overlay(art: Path, root: Path, outputs: dict) -> list[str]:
    """Replace hd/ pictures by the improved ones of the same path; returns the replaced hd/ paths."""
    done = []
    for f in sorted(art.rglob("*.png")):
        rel = f.relative_to(art).as_posix()
        key, data = f"hd/{rel}", f.read_bytes()
        if key not in outputs:
            raise SystemExit(f"{f}: there is no picture {key}")
        new, old = png.decode(data)[:2], png.decode((root / key).read_bytes())[:2]
        if new != old and new != (2 * old[0], 2 * old[1]):
            raise SystemExit(f"{f}: not the size of {key}")
        (root / key).write_bytes(data)
        outputs[key] = hashlib.sha256(data).hexdigest()
        done.append(rel)
    return done


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--assets", default=".build/prototype/assets")
    ap.add_argument("--passes", type=int, default=2)
    ap.add_argument("--art", help="folder with improved pictures in the hd/ layout")
    a = ap.parse_args()
    root = Path(a.assets)
    inputs, outputs = {}, {}
    maps = {p.parent.name: build_map(p.parent.name, root, a.passes, inputs, outputs)
            for p in sorted((root / "maps").glob("*/map.json")) if p.parent.name in MAPS}
    for meta_path in sorted((root / "sprites").glob("*.json")):
        name = meta_path.stem
        if name not in SPRITES:
            continue
        for f in sorted((root / "sprites" / name).glob("*.png")):
            save(root / "hd" / "sprites" / name / f.name, upscale(load(f), a.passes), outputs, root)
        print(f"{name}: sprite frames upscaled")
    for f in sorted((root / "ui").glob("*.png")):
        save(root / "hd" / "ui" / f.name, upscale(load(f), a.passes), outputs, root)
    for f in sorted((root / "items").glob("*.png")):
        save(root / "hd" / "items" / f.name, upscale(load(f), a.passes), outputs, root)
    art = overlay(Path(a.art), root, outputs) if a.art else []
    print(f"{len(art)} of {len(outputs)} pictures from {a.art or '(no art folder)'}, the rest is MMPX")
    (root / "hd" / "hd.json").write_text(json.dumps({
        "scale": 2 ** a.passes, "algorithm": "MMPX (tools/upscale_mmpx.py)", "maps": maps,
        "inputs_sha256": inputs, "outputs_sha256": outputs, "art": art,
    }, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
