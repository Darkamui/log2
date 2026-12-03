"""HD art for the whole game: every map, object and character that has no hand-checked art yet.

Same two ways as tools/enhance_art.py (A smooth shading for maps, V traced characters) and the same check against the
original pixels. A picture that fails the check is replaced by plain MMPX. No model is involved and nothing is drawn new.

A map gets one still picture per plane plus one picture with every moving 8x8 tile once; the prototype paints the
moving tiles into the still picture. All frames of a character go into one file.

Input  (ignored): .build/prototype/assets/ (tools/build_prototype_assets.py)
Output (ignored): .build/prototype/assets/hd/story/
  maps/<name>/art.json, <plane>.webp, cells.webp, prop_<file>.webp
  sprites/<name>.bin (WebP pictures one after another) + <name>.json (file -> start, length; scale)
  build.json (what was made which way, SHA-256 of every file)

usage: .build/venv-ai/Scripts/python.exe -I tools/build_story_art.py [--only z1a4 s128 ...] [--jobs 12]
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[k] = "1"                                     # one process per picture already uses every core

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_hd_assets as hd  # noqa: E402
import enhance_art as art  # noqa: E402
from upscale_mmpx import upscale  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / ".build/prototype/assets"
OUT = ASSETS / "hd/story"
T = 8
PART = 256                                                  # maps are worked on in parts of this size ...
EDGE = 24                                                   # ... that overlap, so no seam shows


def scale_for(w: int, h: int) -> int:
    """4x; less for very large maps, to fit in video memory."""
    return 4 if w * h <= 1_700_000 else 3 if w * h <= 3_000_000 else 2


def webp(rgba: np.ndarray, **kw) -> bytes:
    if rgba.shape[2] == 4 and (rgba[..., 3] == 255).all():
        rgba = rgba[..., :3]
    b = io.BytesIO()
    Image.fromarray(np.ascontiguousarray(rgba)).save(b, "WEBP", **{"quality": 92, "method": 4, "exact": True, **kw})
    return b.getvalue()


def blended(below: np.ndarray, top: np.ndarray, eva: int, evb: int) -> np.ndarray:
    """What the GBA shows where a blended layer lies on another: 5 bits per colour, top * eva/16 + below * evb/16."""
    a, b = top[..., :3].astype(np.int32) >> 3, below[..., :3].astype(np.int32) >> 3
    m = np.minimum(31, (a * eva + b * evb) >> 4)
    out = below.copy()
    use = top[..., 3] > 0
    out[..., :3][use] = ((m << 3) | (m >> 2))[use]
    out[..., 3] = np.maximum(out[..., 3], top[..., 3])
    return out


def phase_at(phase: int, seq: dict) -> int:
    return phase % len(seq["phases"])


class Source:
    """The original pixels of one map, plane by plane and phase by phase."""

    def __init__(self, name: str):
        self.dir = ASSETS / "maps" / name
        self.meta = json.loads((self.dir / "map.json").read_text())
        self.w, self.h = self.meta["width"], self.meta["height"]
        self.seqs = json.loads((self.dir / "anim.json").read_text())["sequences"]
        self.strips = {f: hd.load(self.dir / f) for f in {f for q in self.seqs for f in q["phases"]}}
        self.layers = {i: hd.load(self.dir / f"layer{i}.png") for i in range(4)}

    def layer(self, i: int, phase: int) -> np.ndarray:
        img = self.layers[i]
        for q in self.seqs:
            if q["layer"] == i:
                img = hd.bake_phase(img, q, self.strips[q["phases"][phase_at(phase, q)]])
        return hd.fit(img, self.w, self.h)

    def plane(self, plane: str, phase: int) -> np.ndarray:
        img = np.zeros((self.h, self.w, 4), np.uint8)
        blend = self.meta["blend"]
        for i in self.meta["planes"][plane]:
            top = self.layer(i, phase)
            if blend and i in blend["layers"] and plane == "ground":
                img = blended(img, top, blend["eva"], blend["evb"])
            else:
                img = hd.over(img, top)
        if plane == "ground":
            img[..., 3] = 255
        return img


def parts(w: int, h: int):
    for y in range(0, h, PART):
        for x in range(0, w, PART):
            yield x, y, min(PART, w - x), min(PART, h - y)


def enlarge(rgba: np.ndarray, below: np.ndarray | None, scale: int, only: np.ndarray | None = None) -> np.ndarray:
    """Way A in parts. `only` marks cells (8x8) that are wanted; parts without any stay black."""
    h, w = rgba.shape[:2]
    out = np.zeros((h * scale, w * scale, 4), np.uint8)
    for x, y, pw, ph in parts(w, h):
        if only is not None and not only[y // T:(y + ph + T - 1) // T, x // T:(x + pw + T - 1) // T].any():
            continue
        x0, y0, x1, y1 = max(0, x - EDGE), max(0, y - EDGE), min(w, x + pw + EDGE), min(h, y + ph + EDGE)
        piece = rgba[y0:y1, x0:x1]
        if not piece[..., 3].any():
            continue
        if (piece == piece[0, 0]).all():
            big = np.broadcast_to(piece[0, 0], ((y1 - y0) * 4, (x1 - x0) * 4, 4))
        else:
            # A see-through picture is filtered together with what lies below it, like enhance_art.enhance.
            big = art.way_a(piece if below is None else hd.over(below[y0:y1, x0:x1], piece)).copy()
            big[..., 3] = 255 if (piece[..., 3] == 255).all() else art.soft_alpha(piece)
        if scale != 4:
            pm = big.astype(np.float32)
            pm[..., :3] *= pm[..., 3:] / 255
            pm = art.cv2.resize(pm, ((x1 - x0) * scale, (y1 - y0) * scale), interpolation=art.cv2.INTER_AREA)
            pm[..., :3] /= np.maximum(pm[..., 3:] / 255, 1e-3)
            big = pm.round().clip(0, 255).astype(np.uint8)
        cx, cy = (x - x0) * scale, (y - y0) * scale
        out[y * scale:(y + ph) * scale, x * scale:(x + pw) * scale] = big[cy:cy + ph * scale, cx:cx + pw * scale]
    return out


def checked(rgba: np.ndarray, out: np.ndarray, seen: np.ndarray | None = None) -> bool:
    """The limits of enhance_art.py, set before its first result."""
    seen = rgba[..., 3] > 0 if seen is None else seen
    m, lim = art.measure(rgba, out, seen), art.LIMITS
    return (m["color_mean"] <= lim["color_mean"] and m["color_p99"] <= lim["color_p99"]
            and m["outline_f1"] >= lim["outline_f1"] and m["alpha_iou"] >= lim["alpha_iou"])


def build_map(name: str) -> dict:
    src = Source(name)
    out = OUT / "maps" / name
    out.mkdir(parents=True, exist_ok=True)
    scale, S = scale_for(src.w, src.h), T * scale_for(src.w, src.h)
    info = {"scale": scale, "planes": {}, "props": {}}
    tiles, place, files = [], {}, {}
    below = src.plane("ground", 0)
    for plane, layers in src.meta["planes"].items():
        if not layers:
            continue                                        # (a ground of weather layers only is drawn by the prototype)
        seqs = [(k, q) for k, q in enumerate(src.seqs) if q["layer"] in layers]
        # One wave per phase of the longest sequence; shorter ones repeat inside it.
        longest = max([len(q["phases"]) for _, q in seqs], default=1)
        still = src.plane(plane, 0)
        if plane == "ground":
            for i in src.meta["planes"]["canopy"]:
                still = hd.cover_filler(still, src.layer(i, 0))
        if not still[..., 3].any() and longest == 1:
            continue
        under = None if plane == "ground" else below
        base = enlarge(still, under, scale)
        kw = {"quality": 90} if src.w * src.h > 600_000 else {}
        files[f"{plane}.webp"] = webp(base, **kw)
        entry = info["planes"][plane] = {"file": f"{plane}.webp", "moving": []}
        mark = np.zeros(((src.h + 7) // T, (src.w + 7) // T), bool)
        cells = {}
        for k, q in seqs:
            cells[k] = sorted({(p["x"], p["y"]) for p in q["placements"]
                               if 0 <= p["x"] < src.w - T + 1 and 0 <= p["y"] < src.h - T + 1})
            for x, y in cells[k]:
                mark[y // T:(y + T + 7) // T, x // T:(x + T + 7) // T] = True
        use = {k: [[] for _ in q["phases"]] for k, q in seqs}
        for ph in range(longest if mark.any() else 0):
            img = src.plane(plane, ph)
            if plane == "ground":
                for i in src.meta["planes"]["canopy"]:
                    img = hd.cover_filler(img, src.layer(i, 0))
            big = base if ph == 0 else enlarge(img, under, scale, mark)
            for k, q in seqs:
                if ph >= len(q["phases"]):
                    continue
                for x, y in cells[k]:
                    t = big[y * scale:y * scale + S, x * scale:x * scale + S]
                    key = t.tobytes()
                    if key not in place:
                        place[key] = len(tiles)
                        tiles.append(t.copy())
                    use[k][ph].append(place[key])
        for k, q in seqs:
            if cells[k]:
                entry["moving"].append({"seq": k, "cells": [v for c in cells[k] for v in c], "tiles": use[k]})
    if tiles:
        cols = min(len(tiles), 8192 // S)
        rows = -(-len(tiles) // cols)
        if rows * S > 16000:
            raise SystemExit(f"{name}: {len(tiles)} moving tiles do not fit one picture")
        sheet = np.zeros((rows * S, cols * S, 4), np.uint8)
        for n, t in enumerate(tiles):
            y, x = divmod(n, cols)
            sheet[y * S:(y + 1) * S, x * S:(x + 1) * S] = t
        files["cells.webp"] = webp(sheet, quality=94)
        info["tiles"] = {"file": "cells.webp", "cols": cols, "rows": rows, "count": len(tiles)}
    for f in src.meta["effects"]:
        rgba = src.layers[f["layer"]]
        wrap = np.pad(rgba, ((EDGE, EDGE), (EDGE, EDGE), (0, 0)), "wrap")
        big = art.way_a(wrap)[EDGE * 4:-EDGE * 4, EDGE * 4:-EDGE * 4]
        if not checked(rgba, big):
            big = upscale(wrap, 2)[EDGE * 4:-EDGE * 4, EDGE * 4:-EDGE * 4]
        files[f"effect{f['layer']}.webp"] = webp(big, lossless=True)
    for f in sorted((src.dir / "props").glob("*.png")):
        rgba = hd.load(f)
        big = art.way_a(rgba)
        if not checked(rgba, big):
            big = upscale(rgba, 2)
        files[f"prop_{f.stem}.webp"] = webp(big, lossless=True)
        info["props"][f.name] = f"prop_{f.stem}.webp"
    files["art.json"] = json.dumps(info).encode()
    for old in out.iterdir():
        if old.name not in files:
            old.unlink()                                    # left over from an earlier build of this map
    for n, data in files.items():
        (out / n).write_bytes(data)
    return {f"maps/{name}/{n}": hashlib.sha256(d).hexdigest() for n, d in files.items()}


def build_sprite(name: str) -> dict:
    src = ASSETS / "sprites" / name
    index, blob, ways = {}, bytearray(), {"V": 0, "A": 0, "MMPX": 0}
    for f in sorted(src.glob("*.png")):
        rgba = hd.load(f)
        way, big = "MMPX", None
        if rgba[..., 3].any():
            for w in ("V", "A"):
                try:
                    big = art.WAYS[w](rgba)
                except Exception as e:                      # a frame of very few pixels can be too small to trace
                    print(f"{name}/{f.name}: way {w} failed ({e})")
                    continue
                n = big.shape[0] // (rgba.shape[0] * 4)
                small = big if n == 1 else art.cv2.resize(big, (big.shape[1] // n, big.shape[0] // n), interpolation=art.cv2.INTER_AREA)
                if checked(rgba, small):
                    way = w
                    break
        if way == "MMPX":
            big = upscale(rgba, 2)
        ways[way] += 1
        data = webp(big, quality=94, alpha_quality=100)
        index[f.name] = [len(blob), len(data)]
        blob += data
    (OUT / "sprites").mkdir(parents=True, exist_ok=True)
    (OUT / "sprites" / f"{name}.bin").write_bytes(blob)
    text = json.dumps({"files": index, "ways": ways}).encode()
    (OUT / "sprites" / f"{name}.json").write_bytes(text)
    return {f"sprites/{name}.bin": hashlib.sha256(blob).hexdigest(), f"sprites/{name}.json": hashlib.sha256(text).hexdigest()}


def run(job: tuple[str, str]):
    return build_map(job[1]) if job[0] == "map" else build_sprite(job[1])


def write_list() -> None:
    """list.json: what is ready, so the prototype asks for nothing that is missing."""
    maps = {p.parent.name: sorted(e.name for e in p.parent.glob("effect*.webp")) for p in sorted(OUT.glob("maps/*/art.json"))}
    sprites = sorted(p.stem for p in OUT.glob("sprites/*.json"))
    (OUT / "list.json").write_text(json.dumps({"maps": maps, "sprites": sprites}))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--jobs", type=int, default=12)
    ap.add_argument("--list", action="store_true", help="only write list.json again")
    a = ap.parse_args()
    if a.list:
        write_list()
        return 0
    index = json.loads((ASSETS / "maps/index.json").read_text())
    jobs = sorted([("map", n) for n in index], key=lambda j: -index[j[1]]["width"] * index[j[1]]["height"])
    jobs += [("sprite", d.name) for d in sorted((ASSETS / "sprites").iterdir()) if d.is_dir() and d.name != "ki"]
    if a.only:
        jobs = [j for j in jobs if j[1] in a.only]
    OUT.mkdir(parents=True, exist_ok=True)
    report = OUT / "build.json"
    hashes = json.loads(report.read_text())["outputs_sha256"] if report.exists() else {}
    start, done = time.time(), 0
    with ProcessPoolExecutor(a.jobs) as pool:
        waiting = {pool.submit(run, j): j for j in jobs}
        for f in as_completed(waiting):
            hashes.update(f.result())
            done += 1
            if done % 10 == 0 or done == len(jobs):
                print(f"{done}/{len(jobs)} after {time.time() - start:.0f} s", flush=True)
                report.write_text(json.dumps({"outputs_sha256": dict(sorted(hashes.items()))}, indent=1))
                write_list()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
