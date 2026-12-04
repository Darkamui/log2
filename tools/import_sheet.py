"""Cut a redrawn character sheet into the prototype's HD frames.

The redrawn sheet must follow the layout of a ripped original sheet (32x32 cells). Each game frame is found on the
original sheet by its outline; the figure in the same place of the redrawn sheet is cut out, made solid, scaled (one
scale for each row of the sheet) and set on the same feet and middle as the game frame. Both sheets stay outside Git.

  python tools/import_sheet.py --sprite s054 --original ORIGINAL.png --redrawn REDRAWN.png
  python tools/import_sheet.py --sprite s054 --restore          (back to the pictures from build_story_art.py)
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / ".build/prototype/assets"
OUT = ASSETS / "hd/story/sprites"
KEEP = ROOT / ".build/sheet-backup"
CELL = 32
ZOOM = 8                                    # HD pixels for each game pixel


def original_mask(rgb: np.ndarray, backgrounds: int = 3) -> np.ndarray:
    """True on figures: everything but the most common colours (the sheet's background fields)."""
    colours, counts = np.unique(rgb.reshape(-1, 3), axis=0, return_counts=True)
    mask = np.ones(rgb.shape[:2], bool)
    for c in colours[np.argsort(counts)[::-1][:backgrounds]]:
        mask &= (rgb != c).any(-1)
    return mask


def crop(mask: np.ndarray) -> np.ndarray:
    ys, xs = np.where(mask)
    return mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def find_frame(frame: np.ndarray, sheet: np.ndarray) -> tuple[int, int, bool] | None:
    """(row, column) of the cell whose figure has exactly this outline, and whether it is mirrored."""
    want, found = crop(frame), []
    for r in range(sheet.shape[0] // CELL):
        for c in range(sheet.shape[1] // CELL):
            cell = sheet[r * CELL:(r + 1) * CELL, c * CELL:(c + 1) * CELL]
            if not cell.any():
                continue
            have = crop(cell)
            for mirrored in (False, True):
                if np.array_equal(have[:, ::-1] if mirrored else have, want):
                    found.append((mirrored, r, c))
    if not found:
        return None
    mirrored, r, c = min(found)             # unmirrored first, then the first cell
    return r, c, mirrored


def cut_out(rgba: np.ndarray) -> np.ndarray:
    """Takes the pale, half see-through background off a redrawn sheet. Returns RGBA with solid figures."""
    a = rgba[..., 3:].astype(np.float32) / 255
    img = rgba[..., :3].astype(np.float32) * a + 255 * (1 - a)
    low = img.min(-1)
    pale = ((low > 120) & (img.max(-1) - low < 85)).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(pale, connectivity=4)
    edge = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    # Background shut in by arms and legs is pale with a dark line around it; a light on hair has yellow around it.
    shut = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if not 8 < area < 2000:
            continue
        s = slice(max(0, y - 3), y + h + 3), slice(max(0, x - 3), x + w + 3)
        own = labels[s] == i
        ring = cv2.dilate(own.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool) & ~own
        tint = np.median(img[s][own][:, 0] - img[s][own][:, 2])        # skin is pinker than the background
        if np.median(low[s][own]) > 185 and tint < 14 and np.median(img[s][ring][:, 1]) < 150:
            shut.append(i)
    solid = ~np.isin(labels, [*edge[edge > 0], *shut])
    _, labels, stats, _ = cv2.connectedComponentsWithStats(solid.astype(np.uint8), connectivity=8)
    solid &= stats[labels, cv2.CC_STAT_AREA] > 12               # crumbs are not figures
    img = rgba[..., :3].astype(np.float32)                      # the true colours, not mixed with white
    # The rim is the figure's dark outline mixed with the glow around it: darken it.
    rim = solid & ~cv2.erode(solid.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    dark = cv2.erode(img, np.ones((3, 3), np.uint8))
    img[rim] = (dark * 0.5 + img * 0.5)[rim]
    return np.dstack([np.clip(img, 0, 255), solid * 255.0]).astype(np.uint8)


def figure_boxes(cut: np.ndarray, scale: float, cells) -> tuple[dict, np.ndarray]:
    """For each used cell the pieces and the box (x0, y0, x1, y1) of its figure; and the picture of piece numbers."""
    for r, c in {(r + d, c) for r, c in cells for d in (-1, 0)}:
        # A figure touching the one below it is parted at the thinnest line.
        x, y, d = int(c * CELL * scale), int((r + 1) * CELL * scale), int(5 * scale)
        strip = cut[y - d:y + d, x:x + int(CELL * scale), 3]
        if strip.size and strip.any(1).all():
            strip[(strip > 0).sum(1).argmin()] = 0
    n, labels, stats, centres = cv2.connectedComponentsWithStats((cut[..., 3] > 0).astype(np.uint8), connectivity=8)
    keys, groups = list(cells), {}
    middles = np.array([((c + .5) * CELL * scale, (r + .5) * CELL * scale) for r, c in keys])
    for i in range(1, n):
        d = np.abs(middles - centres[i]).max(1)
        if d.min() < CELL * scale * .62 and stats[i, cv2.CC_STAT_AREA] > 60:
            groups.setdefault(keys[d.argmin()], []).append(i)
    boxes = {}
    for k, pieces in groups.items():
        s = stats[pieces]
        boxes[k] = (pieces, s[:, 0].min(), s[:, 1].min(), (s[:, 0] + s[:, 2]).max(), (s[:, 1] + s[:, 3]).max())
    return boxes, labels


def feet(mask: np.ndarray, tall: int) -> float:
    """Middle of the lowest part of a standing figure, or of a whole lying one (x)."""
    ys, xs = np.where(mask)
    if np.ptp(ys) > tall * 5:
        xs = xs[ys > ys.max() - tall]
    return (xs.min() + xs.max() + 1) / 2


def place(part: np.ndarray, shape: np.ndarray, k: float) -> np.ndarray:
    """A cut-out figure (RGBA, float) scaled by k and set where the game frame's figure is."""
    h, w = shape.shape[0] * ZOOM, shape.shape[1] * ZOOM
    k = min(k, w / part.shape[1], h / part.shape[0])            # larger than its frame: made to fit
    part = part.copy()
    part[..., :3] *= part[..., 3:] / 255
    size = max(1, round(part.shape[1] * k)), max(1, round(part.shape[0] * k))
    big = np.clip(cv2.resize(part, size, interpolation=cv2.INTER_CUBIC), 0, 255)
    left = round(feet(shape, 4) * ZOOM - feet(big[..., 3] > 128, 4 * ZOOM))
    left = int(np.clip(left, 0, w - size[0]))
    top = int(np.clip((np.where(shape)[0].max() + 1) * ZOOM - size[1], 0, h - size[1]))
    canvas = np.zeros((h, w, 4), np.float32)
    canvas[top:top + size[1], left:left + size[0]] = big
    a = canvas[..., 3:]
    canvas[..., :3] = np.where(a > 0, canvas[..., :3] * 255 / np.maximum(a, 1), 0)
    return np.clip(canvas, 0, 255).astype(np.uint8)


def build(sprite: str, original: Path, redrawn: Path) -> None:
    meta = json.loads((ASSETS / "sprites" / f"{sprite}.json").read_text())
    game = np.array(Image.open(ASSETS / "sprites" / f"{sprite}.png").convert("RGBA"))
    sheet = original_mask(np.array(Image.open(original).convert("RGB")))
    sheet[:CELL] = False                                        # title line
    new = np.array(Image.open(redrawn).convert("RGBA"))
    scale = new.shape[1] / sheet.shape[1]
    cut = cut_out(new)
    frames = {f["file"]: f for group in meta["groups"].values() for f in group}
    shapes = {n: game[f["sy"]:f["sy"] + f["h"], f["sx"]:f["sx"] + f["w"], 3] > 0 for n, f in frames.items()}
    places = {n: find_frame(m, sheet) for n, m in shapes.items() if m.any()}
    missing = [n for n, p in places.items() if p is None]
    if missing:
        raise SystemExit(f"not on the original sheet: {missing}")
    tall = {}                                                   # cell -> height of the original figure
    for r, c, _ in places.values():
        ys, _ = np.where(sheet[r * CELL:(r + 1) * CELL, c * CELL:(c + 1) * CELL])
        tall[r, c] = np.ptp(ys) + 1
    boxes, labels = figure_boxes(cut, scale, tall)
    lost = [k for k in tall if k not in boxes]
    if lost:
        raise SystemExit(f"no redrawn figure found for cells {lost}")
    ratio = {k: tall[k] / (boxes[k][4] - boxes[k][2]) for k in tall if tall[k] > 24}
    row_scale = {r: float(np.median([v for k, v in ratio.items() if k[0] == r])) for r in {k[0] for k in tall}}
    index, blob, report = {}, bytearray(), []
    for name, f in frames.items():
        picture = np.zeros((f["h"] * ZOOM, f["w"] * ZOOM, 4), np.uint8)
        if name in places:
            r, c, mirrored = places[name]
            pieces, x0, y0, x1, y1 = boxes[r, c]
            part = cut[y0:y1, x0:x1].astype(np.float32)
            part[..., 3] *= np.isin(labels[y0:y1, x0:x1], pieces)
            picture = place(part[:, ::-1] if mirrored else part, shapes[name], row_scale[r] * ZOOM)
            small = cv2.resize(picture[..., 3], (f["w"], f["h"]), interpolation=cv2.INTER_AREA) > 127
            report.append((round(float((small & shapes[name]).sum() / (small | shapes[name]).sum()), 3), name))
        data = io.BytesIO()
        Image.fromarray(picture).save(data, "WEBP", quality=94, alpha_quality=100, method=6)
        index[name] = [len(blob), len(data.getvalue())]
        blob += data.getvalue()
    KEEP.mkdir(parents=True, exist_ok=True)
    for ext in ("bin", "json"):
        if not (KEEP / f"{sprite}.{ext}").exists():
            shutil.copy2(OUT / f"{sprite}.{ext}", KEEP / f"{sprite}.{ext}")
    (OUT / f"{sprite}.bin").write_bytes(blob)
    (OUT / f"{sprite}.json").write_text(json.dumps({"files": index, "ways": {"sheet": len(index)}}))
    report.sort()
    print("size against the original, by row", {r: round(1 / (v * scale), 3) for r, v in sorted(row_scale.items())})
    print(f"{len(report)} frames; outline overlap: worst {report[:4]}, mean {np.mean([v for v, _ in report]):.3f}")
    for p in (original, redrawn):
        print(p.name, hashlib.sha256(p.read_bytes()).hexdigest())
    print(f"{sprite}.bin", hashlib.sha256(blob).hexdigest(), len(blob))


def restore(sprite: str) -> None:
    for ext in ("bin", "json"):
        shutil.copy2(KEEP / f"{sprite}.{ext}", OUT / f"{sprite}.{ext}")
    print(f"{sprite}: the pictures from build_story_art.py are back")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--sprite", required=True)
    p.add_argument("--original", type=Path)
    p.add_argument("--redrawn", type=Path)
    p.add_argument("--restore", action="store_true")
    args = p.parse_args()
    restore(args.sprite) if args.restore else build(args.sprite, args.original, args.redrawn)
