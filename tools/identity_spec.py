"""B1: write a character's identity spec from the ROM sprite frames (no AI; the yardstick for B2).

Reads the ignored Gate 1B extraction (raw 8bpp frames + OBJ palette) and writes numbers only:
palette index -> RGB555 -> region name, per-direction body box / height / head size measured from the
anchor, per-frame silhouette hashes (the masks themselves stay local), region area fractions and the
animation groups with their observed tick counts from runtime_truth.json.

The drop shadow is drawn into the frames with the hair colour (index 1). It is removed as every
4-connected index-1 component that lies wholly in the bottom SHADOW_ROWS rows of the frame.

Region names are inferred from where each index sits on the idle/walk frames (centroids are written
alongside); they are labels for materials and checks, not decoded game data.

usage: python tools/identity_spec.py gohan [--src assets/original/gate1b] [--out prototype/data]
       python tools/identity_spec.py gohan --masks .build/identity   # also dump masks/index grids (local)
Stdlib only.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIRECTIONS = ("down", "up", "left", "right")
SHADOW_ROWS = 6

CHARACTERS = {
    "gohan": {
        "sprite": 57,
        "runtime_key": "gohan",
        # Inferred from position on idle/walk frames (see "index_centroids" in the output).
        "regions": {
            "hair": [1], "hair_highlight": [15],
            "skin": [113, 114, 115, 116, 117], "skin_shade": [20, 21, 22],
            "outline": [23],
            "shirt": [2, 9, 10, 11, 12, 13, 14],
            "belt": [40, 41, 42],
            "outfit": [167, 168, 169],
            "shoes": [33, 34, 35],
            "effect": [36, 37, 44],
        },
        "head_regions": ["hair", "hair_highlight", "skin", "skin_shade", "outline"],
        "torso_regions": ["shirt", "outfit", "belt"],
    },
}


def rgb555(word: int) -> list[int]:
    return [(((word >> s) & 31) << 3) | (((word >> s) & 31) >> 2) for s in (0, 5, 10)]


def frame_indices(raw: bytes, w: int, h: int, flipped: bool, remap: bytes | None = None) -> list[list[int]]:
    """8bpp tiled frame -> rows of palette indices (0 = transparent)."""
    if w % 8 or h % 8 or len(raw) != w * h:
        raise ValueError(f"bad 8bpp frame {w}x{h} ({len(raw)} bytes)")
    tw = w // 8
    rows = []
    for y in range(h):
        row = []
        for x in range(w):
            i = raw[((y // 8) * tw + x // 8) * 64 + (y % 8) * 8 + x % 8]
            row.append(remap[i] if i and remap else i)
        rows.append(row[::-1] if flipped else row)
    return rows


def shadow_mask(g: list[list[int]], shadow_index: int = 1, rows: int = SHADOW_ROWS) -> list[list[bool]]:
    """Index-1 components lying wholly in the bottom `rows` rows (the baked drop shadow)."""
    h, w = len(g), len(g[0])
    seen = [[False] * w for _ in range(h)]
    out = [[False] * w for _ in range(h)]
    for sy in range(h):
        for sx in range(w):
            if seen[sy][sx] or g[sy][sx] != shadow_index:
                continue
            comp, stack = [], [(sy, sx)]
            seen[sy][sx] = True
            while stack:
                y, x = stack.pop()
                comp.append((y, x))
                for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                    if 0 <= ny < h and 0 <= nx < w and not seen[ny][nx] and g[ny][nx] == shadow_index:
                        seen[ny][nx] = True
                        stack.append((ny, nx))
            if min(y for y, _ in comp) >= h - rows:
                for y, x in comp:
                    out[y][x] = True
    return out


def body_mask(g: list[list[int]]) -> list[list[bool]]:
    sh = shadow_mask(g)
    return [[bool(i) and not s for i, s in zip(row, srow)] for row, srow in zip(g, sh)]


def mask_sha(mask: list[list[bool]]) -> str:
    h, w = len(mask), len(mask[0])
    bits = bytes(1 if v else 0 for row in mask for v in row)
    return hashlib.sha256(struct.pack("<HH", w, h) + bits).hexdigest()


def bbox(mask: list[list[bool]]) -> list[int] | None:
    ys = [y for y, row in enumerate(mask) if any(row)]
    xs = [x for x in range(len(mask[0])) if any(row[x] for row in mask)]
    return [min(xs), min(ys), max(xs) + 1, max(ys) + 1] if ys else None


def measure(g, mask, regions: dict[str, list[int]], head_regions, torso_regions) -> dict:
    """Body box, head size and region areas of one frame (pixel units, frame coordinates)."""
    by_index = {i: r for r, idxs in regions.items() for i in idxs}
    box = bbox(mask)
    torso_idx = {i for r in torso_regions for i in regions[r]}
    head_idx = {i for r in head_regions for i in regions[r]}
    # First row with >= 3 torso pixels: a single grey eye-white pixel must not end the head.
    torso_top = next((y for y, row in enumerate(g)
                      if sum(1 for i, m in zip(row, mask[y]) if m and i in torso_idx) >= 3), None)
    head_rows = range(box[1], torso_top if torso_top is not None else box[3])
    head_w = [sum(1 for x, i in enumerate(g[y]) if mask[y][x] and i in head_idx) for y in head_rows]
    area: dict[str, int] = {}
    total = 0
    for y, row in enumerate(g):
        for x, i in enumerate(row):
            if mask[y][x]:
                total += 1
                r = by_index.get(i, "unassigned")
                area[r] = area.get(r, 0) + 1
    return {
        "body_box": box,
        "width": box[2] - box[0], "height": box[3] - box[1],
        "head_height": len(head_rows), "head_width": max(head_w, default=0),
        "head_to_height": round(len(head_rows) / (box[3] - box[1]), 3),
        "opaque_px": total,
        "region_fraction": {r: round(n / total, 3) for r, n in sorted(area.items())},
    }


def build(name: str, src: Path, mask_dir: Path | None = None) -> dict:
    spec = CHARACTERS[name]
    chars = src / "characters"
    sdir = chars / f"sprite_{spec['sprite']:03d}"
    pal_bytes = (chars / "obj_palette.rgb555le.bin").read_bytes()
    palette = [w for (w,) in struct.iter_unpack("<H", pal_bytes)]
    manifest_bytes = (sdir / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    prov = json.loads((sdir / "source.json").read_text())
    remap = (sdir / "colour_remap.bin").read_bytes() if prov.get("colour_remap") else None
    truth = json.loads((ROOT / "prototype/data/runtime_truth.json").read_text())[spec["runtime_key"]]
    role_of = {g: role for role, g in truth["groups"].items()}

    grids = {}
    for f in manifest["Frames"]:
        raw = (sdir / "bin" / f"{f['File']}.bin").read_bytes()
        grids[f["File"]] = (f, frame_indices(raw, f["Width"], f["Height"], f["Flipped"], remap))

    # Palette usage over every frame, and index centroids on idle+walk (anchor-relative).
    used: dict[int, int] = {}
    cent: dict[str, dict[int, list[float]]] = {d: {} for d in DIRECTIONS}
    for f, g in grids.values():
        mask = body_mask(g)
        d = f["File"].split("_")[1]
        for y, row in enumerate(g):
            for x, i in enumerate(row):
                if i:
                    used[i] = used.get(i, 0) + 1
                if mask[y][x] and f["Group"] in (truth["groups"]["idle"], truth["groups"]["walk"]):
                    c = cent[d].setdefault(i, [0, 0.0, 0.0])
                    c[0] += 1
                    c[1] += x + f["X"]
                    c[2] += y + f["Y"]
    by_index = {i: r for r, idxs in spec["regions"].items() for i in idxs}
    unassigned = sorted(i for i in used if i not in by_index)
    if unassigned:
        raise SystemExit(f"{name}: palette indices without a region: {unassigned}")

    # Per direction: the idle frame 0 is the reference; every frame of the used groups gets a hash.
    directions, frames = {}, {}
    for d in DIRECTIONS:
        f, g = grids[f"g{truth['groups']['idle']:02d}_{d}_f0"]
        m = measure(g, body_mask(g), spec["regions"], spec["head_regions"], spec["torso_regions"])
        box = m["body_box"]
        m["anchor_box"] = [box[0] + f["X"], box[1] + f["Y"], box[2] + f["X"], box[3] + f["Y"]]
        m["height_tiles"] = round(m["height"] / 8, 3)
        directions[d] = m
    for file, (f, g) in sorted(grids.items()):
        if f["Group"] not in role_of:
            continue
        mask = body_mask(g)
        box = bbox(mask)
        frames[file] = {
            "group": f["Group"], "role": role_of[f["Group"]], "slot": f["Slot"], "index": f["Index"],
            "size": [f["Width"], f["Height"]], "offset": [f["X"], f["Y"]],
            "anchor_box": [box[0] + f["X"], box[1] + f["Y"], box[2] + f["X"], box[3] + f["Y"]],
            "silhouette_sha256": mask_sha(mask),
        }
        if mask_dir is not None:
            mask_dir.mkdir(parents=True, exist_ok=True)
            (mask_dir / f"{file}.json").write_text(json.dumps(
                {"offset": [f["X"], f["Y"]], "indices": g, "body": [[int(v) for v in row] for row in mask]}))

    groups = {}
    for role, g in truth["groups"].items():
        info = truth.get({"idle": "idle", "walk": "walk", "attack": "attack", "ki": "ki", "hit": "hit"}[role], {})
        n = max(f["Index"] for f, _ in grids.values() if f["Group"] == g) + 1
        groups[role] = {"group": g, "frames_per_direction": n,
                        "ticks": info.get("ticks", info.get("ticks_per_frame")), "status": info.get("status", "unmeasured")}

    heights = [m["height"] for m in directions.values()]
    return {
        "_about": "B1 identity spec: numbers measured from the ROM sprite frames by tools/identity_spec.py. "
                  "Region names are inferred from position; masks stay local (silhouette hashes only).",
        "character": name, "sprite": spec["sprite"],
        "source_sha256": {
            "manifest.json": hashlib.sha256(manifest_bytes).hexdigest(),
            "obj_palette.rgb555le.bin": hashlib.sha256(pal_bytes).hexdigest(),
        },
        "units": "GBA pixels; frame/anchor coordinates, y down; 1 tile = 8 px",
        "shadow_rule": f"index-1 components wholly within the bottom {SHADOW_ROWS} frame rows",
        "palette": [{"index": i, "rgb555": f"0x{palette[i]:04x}", "rgb": rgb555(palette[i]),
                     "region": by_index[i], "pixels_all_frames": used[i]} for i in sorted(used)],
        "regions": spec["regions"],
        "index_centroids_idle_walk": {
            d: {str(i): [c[0], round(c[1] / c[0], 2), round(c[2] / c[0], 2)] for i, c in sorted(v.items())}
            for d, v in cent.items()},
        "height_px": max(heights), "height_tiles": round(max(heights) / 8, 3),
        "directions": directions,
        "groups": groups,
        "frames": frames,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("character", choices=sorted(CHARACTERS))
    ap.add_argument("--src", default="assets/original/gate1b")
    ap.add_argument("--out", default="prototype/data")
    ap.add_argument("--masks", help="also write per-frame index grids and body masks here (local, ignored)")
    a = ap.parse_args(argv)
    spec = build(a.character, ROOT / a.src, ROOT / a.masks / a.character if a.masks else None)
    out = ROOT / a.out / f"identity_{a.character}.json"
    out.write_text(json.dumps(spec, indent=1) + "\n")
    d = spec["directions"]["down"]
    print(f"{out.relative_to(ROOT)}: {len(spec['palette'])} palette indices, {len(spec['frames'])} frames, "
          f"height {spec['height_px']} px ({spec['height_tiles']} tiles), head/height {d['head_to_height']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
