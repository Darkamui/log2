"""Art test (Track D, step D1b): try to improve the 4x MMPX pictures without changing the original design.

Way A  smart smoothing, plain code, no AI:
         1. soften single dots whose colour is close to their surroundings (dither),
         2. MMPX 4x for the outlines,
         3. coherence-enhancing shock filter: turns stair steps into smooth lines along the drawn direction,
         4. back-projection: pulls the result towards the original until it shrinks back to nearly the same picture.
Way B  trained upscaler, local: RealESRGAN_x4plus_anime_6B (BSD-3-Clause), then the same back-projection.
Way V  traced shapes, plain code, no AI (Track F, characters and props): every colour area becomes a smooth shape with a
         clean edge; detail that got lost (eyes, buttons) is put back; then soft colour steps and a little shading. 8x.
Way C  guided repaint of STILL pictures with FLUX.2-klein-4B (local). Another script writes it, this tool checks it.

Transparent pixels take the nearest drawn colour before filtering. The outline (alpha) is the MMPX outline with its
stair steps softened.

The limits below were set before any result was looked at. A result that misses one is thrown out.

Inputs  (ignored): .build/prototype/assets/ ; outputs (ignored): .build/prototype/art/<way>/ in the hd/ layout.
usage: .build/venv-ai/Scripts/python -I tools/enhance_art.py build A|B|V [--only GLOB ...]
       .build/venv-ai/Scripts/python -I tools/enhance_art.py check A|B|C|V
       .build/venv-ai/Scripts/python -I tools/enhance_art.py final
"final" writes the owner's picks (D057) to art/final/: way C where it exists and is inside the limits, else way V
(D068), else way A.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
from upscale_mmpx import upscale  # noqa: E402
import build_hd_assets as hd  # noqa: E402

ASSETS, ART = ROOT / ".build/prototype/assets", ROOT / ".build/prototype/art"
S = 4
# The test set. Full maps are built (they are cheap); the review looks at the village houses and the square house.
# Houses drawn on two planes (same rectangles as STILL in prototype/src/remaster.js; rooms count as a whole): the planes
# are filtered as one picture there, so that no line shows where they meet.
STILL = {"z2a1": [(472, 352, 664, 560), (192, 344, 320, 496), (376, 464, 424, 504)]}
ROOMS = ("z2a20", "z2a21")
# Patterns of single pixels that smoothing would erase: plain MMPX there. (map, plane, area, clean sample), x0 y0 x1 y1.
PIXEL_PATTERNS = [("z2a20", "ground", (40, 240, 152, 316), (104, 300, 140, 308))]
TEST = ["maps/z2a1/*", "maps/z2a20/*", "ui/portrait_*.png", "sprites/gohan/*"]
LIMITS = {                              # set 2026-12-02, before the first result
    "color_mean": 4.0,                  # mean Lab distance after shrinking and a 2 px blur
    "color_p99": 12.0,                  # 99th percentile of the same
    "outline_f1": 0.90,                 # strong edges of the original found again within 1 px, and no new ones
    "alpha_iou": 0.97,                  # silhouette
    "stable_mean": 2.0,                 # walk frames: mean 0..255 change where the original does not change
}
MODEL_B = ROOT / ".build/models/RealESRGAN_x4plus_anime_6B/RealESRGAN_x4plus_anime_6B.pth"
MODEL_B_SHA256 = "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da"


def bleed(rgba: np.ndarray) -> np.ndarray:
    """RGB with transparent pixels replaced by the nearest drawn colour."""
    solid = rgba[..., 3] > 0
    if solid.all() or not solid.any():
        return rgba[..., :3].copy()
    idx = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
    return rgba[..., :3][idx[0], idx[1]]


def shrink(rgb: np.ndarray, weight: np.ndarray | None = None) -> np.ndarray:
    """Average of every 4x4 block (optionally weighted by alpha)."""
    h, w = rgb.shape[0] // S, rgb.shape[1] // S
    a = np.ones(rgb.shape[:2], np.float32) if weight is None else weight.astype(np.float32)
    n = a.reshape(h, S, w, S).sum((1, 3))
    c = (rgb.astype(np.float32) * a[..., None]).reshape(h, S, w, S, 3).sum((1, 3))
    return c / np.maximum(n, 1e-3)[..., None]


def lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def dedither(rgb: np.ndarray, reach: float = 16.0) -> np.ndarray:
    """Each pixel moves to the average of its 3x3 neighbours that look similar (Lab distance below about `reach`)."""
    look, out, total = lab(rgb), rgb.astype(np.float32).copy(), np.ones(rgb.shape[:2], np.float32)
    src = np.pad(rgb.astype(np.float32), ((1, 1), (1, 1), (0, 0)), "edge")
    pad = np.pad(look, ((1, 1), (1, 1), (0, 0)), "edge")
    for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]:
        sl = (slice(1 + dy, 1 + dy + rgb.shape[0]), slice(1 + dx, 1 + dx + rgb.shape[1]))
        d = np.linalg.norm(pad[sl] - look, axis=2)
        k = (0.7 if dy and dx else 1.0) * np.exp(-((d / reach) ** 2))
        out += src[sl] * k[..., None]
        total += k
    return out / total[..., None]


def _sobel(g: np.ndarray, dx: int, dy: int) -> np.ndarray:
    return cv2.Sobel(g, cv2.CV_32F, dx, dy, ksize=3)


def coherence(rgb: np.ndarray, steps: int = 6, tensor: float = 2.6, size: float = 1.6, blend: float = 0.5) -> np.ndarray:
    """Coherence-enhancing shock filter (Weickert 2003): sharpen across lines, flow along them."""
    img = rgb.astype(np.float32)
    k = np.ones((3, 3), np.uint8)
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    taps = {t: 1.2 - 0.3 * abs(t) for t in (-3, -2, -1, 1, 2, 3)}
    for _ in range(steps):
        g = cv2.cvtColor(img / 255, cv2.COLOR_RGB2GRAY)
        gx, gy = _sobel(g, 1, 0), _sobel(g, 0, 1)
        a, b, c = (cv2.GaussianBlur(v, (0, 0), tensor) for v in (gx * gx, gx * gy, gy * gy))
        theta = 0.5 * np.arctan2(2 * b, a - c)                       # direction of strongest change
        ux, uy = np.cos(theta), np.sin(theta)
        coher = np.sqrt((a - c) ** 2 + 4 * b * b) / (a + c + 1e-6)
        s = cv2.GaussianBlur(g, (0, 0), size)
        sx, sy = _sobel(s, 1, 0), _sobel(s, 0, 1)
        curve = ux * ux * _sobel(sx, 1, 0) + 2 * ux * uy * _sobel(sx, 0, 1) + uy * uy * _sobel(sy, 0, 1)
        flow = img * 2                                               # average along the line direction (-uy, ux)
        for t, weight in taps.items():
            flow += weight * cv2.remap(img, xx - uy * t, yy + ux * t, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        flow /= 2 + sum(taps.values())
        shock = np.where(curve[..., None] < 0, cv2.dilate(flow, k), cv2.erode(flow, k))
        m = (blend * np.clip(coher, 0, 1))[..., None]
        img = flow * (1 - 0.35 * m) + shock * 0.35 * m
    return img


def back_project(out: np.ndarray, target: np.ndarray, rounds: int, rate: float) -> np.ndarray:
    """Add the (smoothly enlarged) error of the shrunken result, so that it shrinks back to `target`."""
    out = out.astype(np.float32)
    for _ in range(rounds):
        err = target.astype(np.float32) - shrink(out)
        out = np.clip(out + rate * cv2.resize(err, (out.shape[1], out.shape[0]), interpolation=cv2.INTER_CUBIC), 0, 255)
    return out


def soft_alpha(rgba: np.ndarray) -> np.ndarray:
    """4x silhouette: the MMPX outline with its stair steps rounded, then pulled back to the original's coverage."""
    a = upscale(rgba, 2)[..., 3].astype(np.float32) / 255
    if a.min() == 1:
        return np.full(a.shape, 255, np.uint8)
    want = np.dstack([(rgba[..., 3] > 0).astype(np.float32) * 255] * 3)
    b = np.dstack([cv2.GaussianBlur(a, (0, 0), 1.4) * 255] * 3)
    b = back_project(b, want, 3, 0.5)[..., 0] / 255
    return (np.clip((b - 0.5) * 2.5 + 0.5, 0, 1) * 255 + 0.5).astype(np.uint8)


def way_a(rgba: np.ndarray) -> np.ndarray:
    rgb = bleed(rgba)
    small = max(rgb.shape[:2]) <= 48                  # characters: single pixels are eyes and buttons, not texture
    base = dedither(rgb, 5.0 if small else 16.0)
    mm = upscale(np.dstack([rgb, np.full(rgb.shape[:2], 255, np.uint8)]), 2)[..., :3].astype(np.float32)
    # Smoothed colours on the MMPX outlines: move each MMPX block by the same amount its pixel moved.
    mm += cv2.resize((base - rgb).astype(np.float32), (mm.shape[1], mm.shape[0]), interpolation=cv2.INTER_LINEAR)
    if small:
        out = coherence(cv2.GaussianBlur(np.clip(mm, 0, 255), (0, 0), 0.8), steps=2, tensor=1.2, size=0.8, blend=1.0)
    else:
        out = coherence(cv2.GaussianBlur(np.clip(mm, 0, 255), (0, 0), 1.1))
    out = back_project(out, base, 3, 0.6)
    return np.dstack([(out + 0.5).astype(np.uint8), soft_alpha(rgba)])


SV = 8                                            # way V scale


def trace(rgba: np.ndarray, size: float = 0.5, rounds: int = 3, gain: float = 0.6) -> tuple[np.ndarray, np.ndarray]:
    """Smooth colour areas at 2*SV: each colour spreads a little and the strongest one wins a place. Then areas that
    cover too little of their original pixels are made stronger. Returns (RGB, alpha 0..1), nothing but original colours."""
    f, k = 4, 2 * SV // 4
    cols, lo = np.unique(np.where(rgba[..., 3:4] > 0, rgba, 0).reshape(-1, 4), axis=0, return_inverse=True)
    lo = lo.reshape(rgba.shape[:2])
    key = {tuple(c): i for i, c in enumerate(cols)}
    mm = upscale(cols[lo].astype(np.uint8), 2)
    big = np.array([key[tuple(c)] for c in mm.reshape(-1, 4)]).reshape(mm.shape[:2])
    dim = (big.shape[1] * k, big.shape[0] * k)

    def large(img):
        return cv2.resize(img.astype(np.float32), dim, interpolation=cv2.INTER_CUBIC)

    score = np.stack([large(cv2.GaussianBlur((big == i).astype(np.float32), (0, 0), size * f)) for i in range(len(cols))])
    for _ in range(rounds):
        won = score.argmax(0)
        for i in range(len(cols)):
            miss = (lo == i) - cv2.resize((won == i).astype(np.float32), lo.shape[::-1], interpolation=cv2.INTER_AREA)
            score[i] += gain * large(np.sign(miss) * np.maximum(np.abs(miss) - 0.22, 0))
    c = cols[score.argmax(0)].astype(np.float32)
    return c[..., :3], c[..., 3:4] / 255


def way_v(rgba: np.ndarray, soft: float = 0.3, shade: float = 0.35) -> np.ndarray:
    pad, unit = 4, 2 * SV
    rgb, a = trace(np.pad(rgba, ((pad, pad), (pad, pad), (0, 0))))
    near = cv2.GaussianBlur(np.dstack([rgb * a, a]), (0, 0), soft * unit)
    near = near[..., :3] / np.maximum(near[..., 3:], 1e-3)
    keep = np.clip(1 - np.abs(near - rgb).max(2, keepdims=True) / 60, 0, 1)    # strong lines stay sharp
    x = rgb * (1 - keep) + near * keep
    body = cv2.GaussianBlur(a, (0, 0), 1.1 * unit)                              # light from the top left
    light = (cv2.Sobel(body, cv2.CV_32F, 0, 1) * 0.8 + cv2.Sobel(body, cv2.CV_32F, 1, 0) * 0.5) * unit / 6
    light = np.clip(light, -1, 1)[..., None] * shade
    x = np.where(light > 0, x + (255 - x) * light * 0.5 * np.sqrt(x / 255), x * (1 + light))
    pm = np.dstack([x * a, a])
    h, w = pm.shape[:2]
    pm = pm.reshape(h // 2, 2, w // 2, 2, 4).mean((1, 3))[pad * SV:-pad * SV, pad * SV:-pad * SV]
    col, al = pm[..., :3] / np.maximum(pm[..., 3:], 1e-4), pm[..., 3]
    # Transparent pixels take the nearest drawn colour, so that no dark rim shows when the picture is scaled.
    _, (iy, ix) = ndimage.distance_transform_edt(al < 0.5, return_indices=True)
    if (al >= 0.5).any():
        col = np.where(al[..., None] > 0.5, col, col[iy, ix])
    return np.dstack([col, al * 255]).round().clip(0, 255).astype(np.uint8)


_net = None


def net_b():
    """RRDBNet with 6 blocks (published architecture of RealESRGAN_x4plus_anime_6B); weights load as plain tensors."""
    global _net
    if _net is not None:
        return _net
    import torch
    from torch import nn
    import torch.nn.functional as F
    if hashlib.sha256(MODEL_B.read_bytes()).hexdigest() != MODEL_B_SHA256:
        raise SystemExit("unexpected hash of the way B model")

    class Dense(nn.Module):
        def __init__(self, n=64, g=32):
            super().__init__()
            for i in range(5):
                setattr(self, f"conv{i + 1}", nn.Conv2d(n + i * g, n if i == 4 else g, 3, 1, 1))

        def forward(self, x):
            f = [x]
            for i in range(4):
                f.append(F.leaky_relu(getattr(self, f"conv{i + 1}")(torch.cat(f, 1)), 0.2))
            return self.conv5(torch.cat(f, 1)) * 0.2 + x

    class RRDB(nn.Module):
        def __init__(self):
            super().__init__()
            self.rdb1, self.rdb2, self.rdb3 = Dense(), Dense(), Dense()

        def forward(self, x):
            return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x

    class Net(nn.Module):
        def __init__(self):
            super().__init__()
            self.conv_first = nn.Conv2d(3, 64, 3, 1, 1)
            self.body = nn.Sequential(*[RRDB() for _ in range(6)])
            for k in ("conv_body", "conv_up1", "conv_up2", "conv_hr"):
                setattr(self, k, nn.Conv2d(64, 64, 3, 1, 1))
            self.conv_last = nn.Conv2d(64, 3, 3, 1, 1)

        def forward(self, x):
            f = self.conv_first(x)
            f = f + self.conv_body(self.body(f))
            f = F.leaky_relu(self.conv_up1(F.interpolate(f, scale_factor=2, mode="nearest")), 0.2)
            f = F.leaky_relu(self.conv_up2(F.interpolate(f, scale_factor=2, mode="nearest")), 0.2)
            return self.conv_last(F.leaky_relu(self.conv_hr(f), 0.2))

    net = Net()
    net.load_state_dict(torch.load(MODEL_B, map_location="cpu", weights_only=True)["params_ema"])
    _net = net.eval().cuda()
    return _net


def run_b(rgb: np.ndarray, tile: int = 192, pad: int = 24) -> np.ndarray:
    import torch
    net, (h, w) = net_b(), rgb.shape[:2]
    src = np.pad(rgb, ((pad, pad), (pad, pad), (0, 0)), "edge")
    out = np.zeros((h * S, w * S, 3), np.float32)
    with torch.no_grad():
        for y in range(0, h, tile):
            for x in range(0, w, tile):
                th, tw = min(tile, h - y), min(tile, w - x)
                part = src[y:y + th + 2 * pad, x:x + tw + 2 * pad].astype(np.float32) / 255
                r = net(torch.from_numpy(part.transpose(2, 0, 1))[None].cuda())[0].clamp(0, 1).cpu().numpy().transpose(1, 2, 0)
                out[y * S:(y + th) * S, x * S:(x + tw) * S] = r[pad * S:(pad + th) * S, pad * S:(pad + tw) * S]
    return out * 255


def way_b(rgba: np.ndarray) -> np.ndarray:
    rgb = bleed(rgba)
    out = back_project(run_b(rgb), rgb, 2, 0.5)
    return np.dstack([(out + 0.5).astype(np.uint8), soft_alpha(rgba)])


WAYS = {"A": way_a, "B": way_b, "V": way_v}


def sources() -> dict[str, tuple[np.ndarray, np.ndarray | None]]:
    """hd/ path -> (RGBA art at original size, picture that lies below it or None)."""
    out = {}
    for mdir in (ASSETS / "maps" / m for m in hd.MAPS):
        for rel, img, below in hd.map_planes(mdir.name, ASSETS):
            out[rel] = (img, below)
        for f in sorted((mdir / "props").glob("*.png")):
            out[f"maps/{mdir.name}/props/{f.name}"] = (hd.load(f), None)
    for d in (ASSETS / "sprites" / n for n in hd.SPRITES):
        if d.is_dir():
            for f in sorted(d.glob("*.png")):
                out[f"sprites/{d.name}/{f.name}"] = (hd.load(f), None)
    for f in sorted((ASSETS / "items").glob("*.png")):
        out[f"items/{f.name}"] = (hd.load(f), None)
    for f in sorted((ASSETS / "ui").glob("portrait_*.png")):
        out[f"ui/{f.name}"] = (hd.load(f), None)
    return out


def selected(patterns) -> dict:
    return {k: v for k, v in sources().items() if any(fnmatch.fnmatch(k, p) for p in patterns)}


def enhance(way: str, rel: str, rgba: np.ndarray, below: np.ndarray | None) -> np.ndarray:
    """A canopy is filtered together with the ground below it, so its edge blends with what is really there."""
    name, file = rel.split("/")[-2:]
    if file.startswith("ground_"):
        out, above = WAYS[way](rgba), hd.map_frames(name, ASSETS).get("canopy")
        if above:
            whole = WAYS[way](hd.over(rgba, above["frames"][0]))
            for x0, y0, x1, y1 in STILL.get(name, [(0, 0, rgba.shape[1], rgba.shape[0])] if name in ROOMS else []):
                cell = np.s_[y0 * S:y1 * S, x0 * S:x1 * S]
                out[cell] = whole[cell]
        return out
    if below is None:
        return WAYS[way](rgba)
    out = WAYS[way](hd.over(below, rgba))
    out[..., 3] = soft_alpha(rgba)
    return out


def build(way: str, patterns) -> None:
    hashes = {}
    for rel, (rgba, below) in selected(patterns).items():
        hd.save(ART / way / rel, enhance(way, rel, rgba, below), hashes, ART / way)
    (ART / way / "build.json").write_text(json.dumps({"way": way, "outputs_sha256": hashes}, indent=1))
    total = hashlib.sha256("".join(hashes[k] for k in sorted(hashes)).encode()).hexdigest()
    print(f"way {way}: {len(hashes)} files, combined sha256 {total}")


def edges(rgb: np.ndarray) -> np.ndarray:
    g = cv2.GaussianBlur(lab(rgb), (0, 0), 0.8)
    return sum(np.hypot(_sobel(g[..., i], 1, 0), _sobel(g[..., i], 0, 1)) for i in range(3)) > 110


def visible(rel: str, rgba: np.ndarray) -> np.ndarray:
    """Pixels that can be seen: drawn ones, and for a ground picture only those that no canopy covers."""
    seen = rgba[..., 3] > 0
    if "/ground_" in rel:
        above = hd.map_frames(rel.split("/")[-2], ASSETS).get("canopy")
        if above:
            seen &= above["frames"][0][..., 3] == 0
    return seen


def load4(path: Path, rgba: np.ndarray) -> np.ndarray:
    """A result at 4x: way V pictures are 8x and are averaged down."""
    img = hd.load(path)
    n = img.shape[0] // (rgba.shape[0] * S)
    return img if n == 1 else cv2.resize(img, (img.shape[1] // n, img.shape[0] // n), interpolation=cv2.INTER_AREA)


def measure(rgba: np.ndarray, out: np.ndarray, seen: np.ndarray) -> dict:
    solid, a = rgba[..., 3] > 0, out[..., 3].astype(np.float32) / 255
    alpha = shrink(np.dstack([a] * 3))[..., 0] > 0.5
    ref = bleed(rgba).astype(np.float32)
    got = np.where((solid & alpha & seen)[..., None], shrink(out[..., :3], a + 1e-4), ref)
    d = np.linalg.norm(cv2.GaussianBlur(lab(ref), (0, 0), 2) - cv2.GaussianBlur(lab(got), (0, 0), 2), axis=2)[seen]
    e, f = edges(ref) & seen, edges(got) & seen
    ring = np.ones((3, 3))
    precision = (f & ndimage.binary_dilation(e, ring)).sum() / max(1, f.sum())
    recall = (e & ndimage.binary_dilation(f, ring)).sum() / max(1, e.sum())
    return {"color_mean": float(d.mean()), "color_p99": float(np.percentile(d, 99)),
            "outline_f1": float(2 * precision * recall / max(1e-6, precision + recall)) if e.any() or f.any() else 1.0,
            "alpha_iou": float((solid & alpha).sum() / max(1, (solid | alpha).sum()))}


def stability(way: str) -> float | None:
    """Gohan's frames: where a 9x9 original neighbourhood is the same in two frames, the result must be too."""
    frames = [(img, load4(f, img)) for f in sorted((ART / way / "sprites/gohan").glob("*.png"))
              for img in [hd.load(ASSETS / "sprites/gohan" / f.name)]]
    diffs = []
    for (a, x), (b, y) in zip(frames, frames[1:]):
        if a.shape != b.shape:
            continue
        same = ndimage.binary_erosion((a == b).all(axis=2), np.ones((9, 9))) & (a[..., 3] > 0)
        big = same.repeat(S, 0).repeat(S, 1)
        if big.any():
            diffs.append(np.abs(x[big].astype(int) - y[big]).mean())
    return float(np.mean(diffs)) if diffs else None


def check(way: str, patterns) -> None:
    rows = {}
    for rel, (rgba, _) in selected(patterns).items():
        f = ART / way / rel
        if f.exists() and (rgba[..., 3] > 0).any():
            rows[rel] = measure(rgba, load4(f, rgba), visible(rel, rgba))
    bad = {}
    for rel, m in rows.items():
        miss = [k for k in ("color_mean", "color_p99") if m[k] > LIMITS[k]] + [k for k in ("outline_f1", "alpha_iou") if m[k] < LIMITS[k]]
        if miss:
            bad[rel] = miss
    st = stability(way) if way != "C" else None
    groups: dict[str, list] = {}
    for rel, m in rows.items():
        groups.setdefault(rel.rsplit("/", 1)[0], []).append(m)
    for g, ms in groups.items():
        print(f"{way} {g:16s} n={len(ms):3d} " + "  ".join(
            f"{k} {np.mean([m[k] for m in ms]):.3f} (worst {(max if k.startswith('color') else min)(m[k] for m in ms):.3f})" for k in ms[0]))
    print(f"{way} stable_mean {st}  ->  {len(rows) - len(bad)}/{len(rows)} files inside the limits")
    for rel, miss in list(bad.items())[:12]:
        print("   out:", rel, {k: round(rows[rel][k], 3) for k in miss})
    (ART / way / "check.json").write_text(json.dumps({"limits": LIMITS, "files": rows, "outside": bad, "stable_mean": st}, indent=1))


def keep_patterns(rel: str, rgba: np.ndarray, below: np.ndarray | None, out: np.ndarray) -> np.ndarray:
    for name, plane, (x0, y0, x1, y1), (u0, v0, u1, v1) in PIXEL_PATTERNS:
        if not rel.startswith(f"maps/{name}/{plane}_"):
            continue
        img, above = rgba, hd.map_frames(name, ASSETS).get("canopy")
        colours = {tuple(c) for c in img[v0:v1, u0:u1, :3].reshape(-1, 3)}
        on = np.zeros(img.shape[:2], np.float32)
        for y in range(y0, y1):
            for x in range(x0, x1):
                on[y, x] = tuple(img[y, x, :3]) in colours and not (above and above["frames"][0][y, x, 3])
        k = cv2.GaussianBlur(on.repeat(S, 0).repeat(S, 1), (0, 0), 1.0)[..., None]
        out = out.copy()
        out[..., :3] = (out[..., :3] * (1 - k) + upscale(rgba, 2)[..., :3] * k + 0.5).astype(np.uint8)
    return out


def final() -> None:
    outside = set(json.loads((ART / "C/check.json").read_text())["outside"])
    bad_a = json.loads((ART / "A/check.json").read_text())["outside"]
    bad_v = json.loads((ART / "V/check.json").read_text())["outside"] if (ART / "V/check.json").exists() else {}
    target, hashes, ways = ART / "final", {}, {}
    if target.exists():
        shutil.rmtree(target)                              # generated output of this action only
    for rel, (rgba, below) in sources().items():
        way = "C" if (ART / "C" / rel).exists() and rel not in outside else "A"
        if way == "A" and rel not in bad_v and (ART / "V" / rel).exists():
            way = "V"
        if way == "A" and (rel in bad_a or not (ART / "A" / rel).exists()):
            ways["MMPX"] = ways.get("MMPX", 0) + 1
            continue                                       # build_hd_assets.py falls back to MMPX
        img = keep_patterns(rel, rgba, below, hd.load(ART / way / rel))
        hd.save(target / rel, img, hashes, target)
        ways[way] = ways.get(way, 0) + 1
    total = hashlib.sha256("".join(hashes[k] for k in sorted(hashes)).encode()).hexdigest()
    (target / "build.json").write_text(json.dumps({"ways": ways, "combined_sha256": total, "outputs_sha256": hashes}, indent=1))
    print(f"final: {ways}, combined sha256 {total}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("action", choices=["build", "check", "final"])
    ap.add_argument("way", nargs="?", default="A", choices=["A", "B", "C", "V"])
    ap.add_argument("--only", nargs="*", default=TEST)
    a = ap.parse_args()
    if a.action == "final":
        final()
    else:
        (build if a.action == "build" else check)(a.way, a.only)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
