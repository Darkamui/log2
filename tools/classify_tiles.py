"""Seed per-tile classes and ROM object ids for the Z2A6 remaster (plan step A3).

Inputs (ignored, ROM-derived): assets/original/gate1b/map_012_v0/{map.json,layer*_tilemap.u16le.bin,collision.bin}
                               .build/prototype/assets/maps/z2a6/layer{0..3}.png
Outputs (numbers only, committed):
  prototype/data/tile_classes_z2a6.tsv   one row per (layer, tile id): class, cell count, walkable share,
                                         class agreement, mean RGB, source (auto | manual)
  prototype/data/objects_z2a6.tsv        one row per object: id, kind, cell bbox, cell count, layers
  prototype/data/cells_z2a6.json         per world cell: object id (0 = none) and top class per layer
QA (ignored): reviews/prototype-a/classes_overlay.png

Classification is a heuristic seed. A row whose `source` is `manual` in an existing TSV is kept as is
on re-runs, so hand corrections survive. Exit code 1 if an invariant fails (see check()).
usage: python tools/classify_tiles.py [--map DIR] [--assets DIR] [--out prototype/data] [--qa reviews/prototype-a]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import png  # noqa: E402

TILE = 8
CLASSES = ["empty", "ground", "path", "shade", "cliff_top", "cliff_face", "trunk", "canopy", "water", "deco"]
GROUND = {"ground", "path", "shade"}
SOLID = {"cliff_top", "cliff_face", "trunk", "canopy"}   # classes that form objects
DECO_MAX_CELLS = 4   # BG2 components up to this size are decoration
KIND = {"canopy": "tree_canopy", "trunk": "tree", "cliff_face": "cliff", "cliff_top": "cliff"}


# ---------- features ----------------------------------------------------------------------------

def cell_features(rgba: np.ndarray, cols: int, rows: int) -> tuple[np.ndarray, np.ndarray]:
    """Per 8x8 cell: opaque share (rows, cols) and mean opaque RGB (rows, cols, 3)."""
    h, w = rows * TILE, cols * TILE
    img = np.zeros((h, w, 4), np.uint8)
    ch, cw = min(h, rgba.shape[0]), min(w, rgba.shape[1])
    img[:ch, :cw] = rgba[:ch, :cw]
    blocks = img.reshape(rows, TILE, cols, TILE, 4).transpose(0, 2, 1, 3, 4).reshape(rows, cols, TILE * TILE, 4)
    alpha = blocks[..., 3] > 0
    n = alpha.sum(-1)
    rgb = (blocks[..., :3].astype(np.float64) * alpha[..., None]).sum(2) / np.maximum(n, 1)[..., None]
    return n / (TILE * TILE), rgb


def classify_cell(layer: int, opaque: float, rgb, walkable: bool) -> str:
    """Heuristic seed for one cell of one layer (draw order BG3, BG2, BG0, OBJ, BG1)."""
    if opaque == 0:
        return "empty"
    r, g, b = (float(v) for v in rgb)
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    brown = r > g + 12
    if layer == 1:                      # drawn above sprites
        return "canopy"
    if layer == 2:                      # overlay layer under sprites
        if opaque < 0.5:
            return "deco"
        return "cliff_face" if brown else "cliff_top"
    if layer == 3:                      # full-coverage ground layer
        if b > g + 10 and b > r:
            return "water"
        if brown:
            return "path" if walkable else "trunk"
        if not walkable and luma < 70:
            return "trunk"
        return "shade" if luma < 95 else "ground"
    return "ground" if opaque == 1 else "deco"   # BG0 is unused in Z2A6 (a single blank tile)


# ---------- objects ------------------------------------------------------------------------------

def label_components(mask: np.ndarray) -> np.ndarray:
    """8-connected component labels (1..n, 0 = background); deterministic raster order."""
    h, w = mask.shape
    lab = np.zeros((h, w), np.int32)
    nxt = 0
    for y in range(h):
        for x in range(w):
            if not mask[y, x] or lab[y, x]:
                continue
            nxt += 1
            stack = [(y, x)]
            lab[y, x] = nxt
            while stack:
                cy, cx = stack.pop()
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not lab[ny, nx]:
                            lab[ny, nx] = nxt
                            stack.append((ny, nx))
    return lab


# ---------- data ---------------------------------------------------------------------------------

def load_png(path: Path) -> np.ndarray:
    w, h, px = png.decode(path.read_bytes())
    return np.frombuffer(px, np.uint8).reshape(h, w, 4)


def walk_grid(coll: bytes, cols: int, rows: int) -> np.ndarray:
    """collision.bin: 256x256 bits, word[8*ty + (tx>>5)] bit (tx & 31); set = open (see prototype game.js)."""
    words = np.frombuffer(coll, "<u4")
    ty, tx = np.mgrid[0:rows, 0:cols]
    return ((words[8 * ty + (tx >> 5)] >> (tx & 31)) & 1).astype(bool)


def read_manual(path: Path) -> dict[tuple[int, int], str]:
    if not path.exists():
        return {}
    out = {}
    lines = path.read_text().splitlines()
    head = lines[0].split("\t")
    for line in lines[1:]:
        row = dict(zip(head, line.split("\t")))
        if row.get("source") == "manual":
            out[(int(row["layer"]), int(row["tile"]))] = row["class"]
    return out


def check(cells: dict, walk: np.ndarray) -> list[str]:
    """Invariants: every walkable cell stands on a ground class; nothing solid is walkable on BG2."""
    errs = []
    bg3 = cells["class"][3]
    for y, x in zip(*np.nonzero(walk)):
        c = bg3[y][x]
        if c not in GROUND:
            errs.append(f"walkable cell ({x},{y}) has BG3 class {c}")
    bg2 = cells["class"][2]
    for y, x in zip(*np.nonzero(walk)):
        if bg2[y][x] == "cliff_face":
            errs.append(f"walkable cell ({x},{y}) is BG2 cliff_face")
    return errs


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", default="assets/original/gate1b/map_012_v0")
    ap.add_argument("--assets", default=".build/prototype/assets")
    ap.add_argument("--out", default="prototype/data")
    ap.add_argument("--qa", default="reviews/prototype-a")
    a = ap.parse_args()
    mdir, out = Path(a.map), Path(a.out)
    meta = json.loads((mdir / "map.json").read_text())
    W, H = meta["pixel_width"], meta["pixel_height"]
    cols, rows = -(-W // TILE), -(-H // TILE)
    walk = walk_grid((mdir / "collision.bin").read_bytes(), cols, rows)

    tiles: dict[int, np.ndarray] = {}
    cls: dict[int, list[list[str]]] = {}
    stats: dict[tuple[int, int], dict] = {}
    manual = read_manual(out / "tile_classes_z2a6.tsv")
    for L in meta["layers"]:
        li = L["index"]
        raw = np.fromfile(mdir / f"layer{li}_tilemap.u16le.bin", "<u2").reshape(L["rows"], L["cols"])
        ox, oy = L["offset_x"] // TILE, L["offset_y"] // TILE
        grid = raw[oy:oy + rows, ox:ox + cols] & 0x3FF
        grid = np.pad(grid, ((0, rows - grid.shape[0]), (0, cols - grid.shape[1])))
        tiles[li] = grid
        opaque, rgb = cell_features(load_png(Path(a.assets) / f"maps/z2a6/layer{li}.png"), cols, rows)
        cls[li] = [[classify_cell(li, opaque[y, x], rgb[y, x], walk[y, x]) for x in range(cols)] for y in range(rows)]
        if li == 2:   # isolated overlay pieces (flowers, pebbles) are decoration, not terrain
            lab2 = label_components(opaque > 0)
            sizes = np.bincount(lab2.ravel())
            for y, x in zip(*np.nonzero((lab2 > 0) & (sizes[lab2] <= DECO_MAX_CELLS))):
                cls[li][y][x] = "deco"
        for y in range(rows):
            for x in range(cols):
                if opaque[y, x] == 0:
                    continue
                s = stats.setdefault((li, int(grid[y, x])), {"n": 0, "walk": 0, "votes": {}, "rgb": np.zeros(3)})
                s["n"] += 1
                s["walk"] += int(walk[y, x])
                s["rgb"] += rgb[y, x]
                c = cls[li][y][x]
                s["votes"][c] = s["votes"].get(c, 0) + 1

    # One class per (layer, tile): majority vote, manual rows win. Cells then take their tile's class,
    # except BG3 trunk/path where collision decides per cell (same stump-edge tile is used on both).
    tile_class = {}
    rows_out = []
    for (li, t), s in sorted(stats.items()):
        top = max(sorted(s["votes"]), key=lambda k: s["votes"][k])
        c = manual.get((li, t), top)
        tile_class[(li, t)] = c
        m = s["rgb"] / s["n"]
        rows_out.append([li, t, c, s["n"], f"{s['walk'] / s['n']:.3f}", f"{s['votes'][top] / s['n']:.3f}",
                         *(f"{v:.0f}" for v in m), "manual" if (li, t) in manual else "auto"])
    for li in cls:
        for y in range(rows):
            for x in range(cols):
                if cls[li][y][x] == "empty":
                    continue
                c = tile_class[(li, int(tiles[li][y, x]))]
                if li == 3 and c in ("trunk", "path"):
                    c = "path" if walk[y, x] else "trunk"
                cls[li][y][x] = c

    # Objects: 8-connected solid cells across layers (a canopy joins the trunk it overlaps).
    solid = np.zeros((rows, cols), bool)
    for li in cls:
        solid |= np.array([[c in SOLID for c in r] for r in cls[li]])
    lab = label_components(solid)
    objects = []
    for oid in range(1, lab.max() + 1):
        ys, xs = np.nonzero(lab == oid)
        present = {li: {cls[li][y][x] for y, x in zip(ys, xs)} & SOLID for li in cls}
        kinds = set().union(*present.values())
        kind = "cliff" if kinds & {"cliff_face", "cliff_top"} else "tree" if "trunk" in kinds else "tree_canopy"
        objects.append([oid, kind, xs.min(), ys.min(), xs.max(), ys.max(), len(xs),
                        ",".join(str(li) for li in sorted(present) if present[li])])

    out.mkdir(parents=True, exist_ok=True)
    head = ["layer", "tile", "class", "cells", "walkable", "agreement", "r", "g", "b", "source"]
    (out / "tile_classes_z2a6.tsv").write_text(
        "\n".join("\t".join(map(str, r)) for r in [head, *rows_out]) + "\n")
    (out / "objects_z2a6.tsv").write_text("\n".join("\t".join(map(str, r)) for r in [
        ["object", "kind", "x0", "y0", "x1", "y1", "cells", "layers"], *objects]) + "\n")
    cells = {"cols": cols, "rows": rows, "classes": CLASSES,
             "object": lab.tolist(),
             "class": {li: cls[li] for li in sorted(cls)}}
    enc = {"cols": cols, "rows": rows, "classes": CLASSES, "object": cells["object"],
           "class": {str(li): [[CLASSES.index(c) for c in r] for r in cls[li]] for li in sorted(cls)}}
    (out / "cells_z2a6.json").write_text(json.dumps(enc, separators=(",", ":")) + "\n")

    if a.qa:
        qa_overlay(Path(a.qa) / "classes_overlay.png", cls, lab, Path(a.assets), W, H, cols, rows)

    counts = {}
    for li in cls:
        for r in cls[li]:
            for c in r:
                counts[f"{li}:{c}"] = counts.get(f"{li}:{c}", 0) + 1
    print(f"{len(rows_out)} (layer, tile) rows, {len(objects)} objects "
          f"({sum(o[1] == 'tree' for o in objects)} tree, {sum(o[1] == 'cliff' for o in objects)} cliff, "
          f"{sum(o[1] == 'tree_canopy' for o in objects)} canopy-only)")
    print("cells:", ", ".join(f"{k}={v}" for k, v in sorted(counts.items()) if not k.endswith("empty")))
    errs = check({"class": cls}, walk)
    for e in errs[:20]:
        print("FAIL", e)
    print("check:", "PASS" if not errs else f"FAIL ({len(errs)})")
    return 1 if errs else 0


def qa_overlay(path: Path, cls, lab, assets: Path, W, H, cols, rows) -> None:
    """Ground composite with a translucent class tint and object outlines (local review only)."""
    tint = {"path": (255, 200, 0), "shade": (0, 90, 255), "cliff_top": (0, 255, 200), "cliff_face": (255, 0, 0),
            "trunk": (255, 0, 255), "canopy": (0, 255, 0), "water": (0, 0, 255), "deco": (255, 255, 255)}
    base = np.zeros((rows * TILE, cols * TILE, 3), np.float64)
    for li in (3, 2):
        img = load_png(assets / f"maps/z2a6/layer{li}.png")[:rows * TILE, :cols * TILE]
        a = img[..., 3:4] > 0
        base[:img.shape[0], :img.shape[1]] = np.where(a, img[..., :3], base[:img.shape[0], :img.shape[1]])
    for li in (3, 2, 1):
        for y in range(rows):
            for x in range(cols):
                c = cls[li][y][x]
                if c in tint:
                    blk = base[y * TILE:(y + 1) * TILE, x * TILE:(x + 1) * TILE]
                    blk[:] = blk * 0.55 + np.array(tint[c]) * 0.45
    edge = np.zeros_like(lab, bool)
    edge[:, 1:] |= lab[:, 1:] != lab[:, :-1]
    edge[1:, :] |= lab[1:, :] != lab[:-1, :]
    for y, x in zip(*np.nonzero(edge)):
        base[y * TILE:(y + 1) * TILE:TILE - 1, x * TILE:(x + 1) * TILE] = 0
    img = np.dstack([base.clip(0, 255).astype(np.uint8), np.full(base.shape[:2], 255, np.uint8)])[:H, :W]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png.encode(img.shape[1], img.shape[0], np.ascontiguousarray(img).tobytes(), 4))


if __name__ == "__main__":
    raise SystemExit(main())
