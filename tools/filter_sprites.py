"""Character pictures for the prototype made with the xBRZ pixel filter instead of way V.

Before the filter: the black disc under the feet is taken out (a soft one replaces it) and the brown outline is darkened.
The filter itself is the npm package xbrz-js 1.9.2 (GPL-3): fetched and checked by hash, kept in .build, not in Git.

  npm pack xbrz-js@1.9.2 --pack-destination .build/dl-xbrz/npm   (checked and unpacked on every run)
  python tools/filter_sprites.py [--sprites gohan s054]          (default: all)
  python tools/filter_sprites.py --restore [--sprites ...]       (back to the pictures from build_story_art.py)
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import shutil
import subprocess
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / ".build/prototype/assets"
OUT = ASSETS / "hd/story/sprites"
KEEP = ROOT / ".build/filter-backup"
ARCHIVE = ROOT / ".build/dl-xbrz/npm/xbrz-js-1.9.2.tgz"
HASH = "09394604a993b216b0cf006eed6ef1dc76a2d734b26e8ce7971c1287f8fc09ca"
K, GAP = 6, 4
DARKEN = 0.6                                    # brown outline colours are multiplied by this
SHADOW = 0.8                                    # strength under the feet; the game view draws it at 0.4 of this


def shadow_mask(rgba: np.ndarray) -> np.ndarray:
    """The flat black disc under the feet: black pixels, joined, that reach the lowest rows of the figure."""
    solid = rgba[..., 3] > 0
    out = np.zeros(solid.shape, bool)
    rows = np.where(solid.any(1))[0]
    if len(rows) < 20:
        return out
    last = rows[-1]
    band = solid & (rgba[..., :3].max(-1) < 12)
    band[:last - 4] = False
    labels, n = ndimage.label(band)
    for i in range(1, n + 1):
        m = labels == i
        if np.where(m)[0].max() >= last - 2:
            out |= m
    return out if out[last].sum() >= 4 else np.zeros_like(out)


def brown(c: np.ndarray) -> np.ndarray:
    r, g, b = (c[..., i].astype(int) for i in range(3))
    return (r > 95) & (r < 185) & (g > r * .45) & (g < r * .78) & (b < g * .75)


def prepare(rgba: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(figure without its disc and with a darker brown outline, the disc)"""
    disc = shadow_mask(rgba)
    out = rgba.copy()
    out[disc] = 0
    solid = np.pad(out[..., 3] > 0, 1)
    inner = solid[:-2, 1:-1] & solid[2:, 1:-1] & solid[1:-1, :-2] & solid[1:-1, 2:]
    line = (out[..., 3] > 0) & ~inner & brown(out)
    out[line, :3] = (out[line, :3] * DARKEN).astype(np.uint8)
    out[out[..., 3] == 0] = 0
    return out, disc


def finish(big: np.ndarray, disc: np.ndarray) -> np.ndarray:
    """Puts the soft disc under an enlarged figure."""
    if not disc.any():
        return big
    ys, xs = np.where(disc)
    cx, cy, rx, ry = (xs.min() + xs.max() + 1) / 2, (ys.min() + ys.max() + 1) / 2, (np.ptp(xs) + 1) / 2, max(1.5, (np.ptp(ys) + 1) / 2)
    gy, gx = (np.mgrid[:big.shape[0], :big.shape[1]] + .5) / K
    s = np.clip((1.02 - np.hypot((gx - cx) / rx, (gy - cy) / ry)) / .45, 0, 1)[..., None] * SHADOW
    a = big[..., 3:] / 255
    alpha = a + s * (1 - a)
    return np.dstack([big[..., :3] * a / np.maximum(alpha, 1e-4), alpha * 255]).round().clip(0, 255).astype(np.uint8)


def unpack(archive: Path, to: str, digest: str = HASH) -> Path:
    """Unpacks the reviewed package. The bytes that were checked are the ones unpacked and run."""
    data = archive.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise SystemExit(f"{archive.name} is not the reviewed file")
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(to, filter="data")
    return Path(to) / "package"


def xbrz(pictures: list[np.ndarray], package: Path) -> list[np.ndarray]:
    """All pictures in one run: stacked with empty rows between, so they cannot touch."""
    w = max(p.shape[1] for p in pictures)
    sheet = np.zeros((sum(p.shape[0] + GAP for p in pictures), w, 4), np.uint8)
    y, at = 0, []
    for p in pictures:
        sheet[y:y + p.shape[0], :p.shape[1]] = p
        at.append(y)
        y += p.shape[0] + GAP
    with tempfile.TemporaryDirectory() as d:
        sheet.tofile(f"{d}/in.raw")
        subprocess.run(["node", str(ROOT / "tools/xbrz_sheet.cjs"), str(package), f"{d}/in.raw", f"{d}/out.raw", str(w), str(len(sheet)), str(K)], check=True)
        big = np.fromfile(f"{d}/out.raw", np.uint8).reshape(len(sheet) * K, w * K, 4)
    return [big[y * K:(y + p.shape[0]) * K, :p.shape[1] * K] for y, p in zip(at, pictures)]


def build(name: str, package: Path) -> str:
    sheet = np.array(Image.open(ASSETS / f"sprites/{name}.png").convert("RGBA"))
    frames = {f["file"]: f for g in json.loads((ASSETS / f"sprites/{name}.json").read_text())["groups"].values() for f in g}
    ready = [prepare(sheet[f["sy"]:f["sy"] + f["h"], f["sx"]:f["sx"] + f["w"]]) for f in frames.values()]
    index, blob = {}, bytearray()
    for file, big, (_, disc) in zip(frames, xbrz([p for p, _ in ready], package), ready):
        data = io.BytesIO()
        Image.fromarray(finish(big, disc)).save(data, "WEBP", quality=94, alpha_quality=100, method=4, exact=True)
        index[file] = [len(blob), len(data.getvalue())]
        blob += data.getvalue()
    KEEP.mkdir(parents=True, exist_ok=True)
    for ext in ("bin", "json"):
        if not (KEEP / f"{name}.{ext}").exists():
            shutil.copy2(OUT / f"{name}.{ext}", KEEP / f"{name}.{ext}")
    (OUT / f"{name}.bin").write_bytes(blob)
    (OUT / f"{name}.json").write_text(json.dumps({"files": index, "ways": {"xBRZ": len(index)}}))
    return f"{name} {len(index)} {hashlib.sha256(blob).hexdigest()}"


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--sprites", nargs="*")
    p.add_argument("--restore", action="store_true")
    args = p.parse_args()
    if args.restore:
        names = args.sprites or sorted(f.stem for f in KEEP.glob("*.bin"))
        for n in names:
            for ext in ("bin", "json"):
                shutil.copy2(KEEP / f"{n}.{ext}", OUT / f"{n}.{ext}")
        print(f"{len(names)} sprites back to the old pictures")
        return
    names = args.sprites or sorted(f.stem for f in OUT.glob("*.json"))
    with tempfile.TemporaryDirectory() as d, ThreadPoolExecutor(8) as pool:
        package = unpack(ARCHIVE, d)
        for line in pool.map(lambda n: build(n, package), names):
            print(line, flush=True)


if __name__ == "__main__":
    main()
