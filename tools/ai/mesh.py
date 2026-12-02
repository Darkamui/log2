"""B2 step 2: reference mesh from the selected concept image with TripoSR (local, MIT).

1. Matte: the concept is rendered on a plain grey background. The background colour is the median of
   the border pixels. Pixels within --tol (RGB distance) of it that connect to the border are background.
   Only the largest foreground component is kept, and holes are filled. No RMBG or rembg model is used.
2. TripoSR (the B0 shims from smoke_models.triposr_import) with vertex colours, then marching cubes at --mc.
3. GLB in Y-up with the front facing +Z (upstream to_gradio_3d_orientation), plus meta.json.

The output is a reference volume. tools/blender/master_cleanup.py turns it into the master.

usage (repo root, .build/venv-ai, HF_HUB_OFFLINE=1):
  python -I tools/ai/mesh.py gohan [--view tq] [--mc 256] [--tol 28] [--seed 0]
  python -I tools/ai/mesh.py gohan --image <png>   # an explicit image instead of the logged selection
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/ai"))
REVIEWS = ROOT / "reviews/v2"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def matte(rgb, tol: float):
    """Border-connected near-background pixels -> alpha 0; largest component kept, holes filled."""
    import numpy as np
    from scipy import ndimage
    a = np.asarray(rgb, dtype=np.float32)[..., :3]
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    bg = np.median(border, axis=0)
    near = np.linalg.norm(a - bg, axis=-1) < tol
    lab, _ = ndimage.label(near)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    background = np.isin(lab, edge[edge > 0])
    fg = ~background
    fg = ndimage.binary_opening(fg, iterations=2)
    lab, n = ndimage.label(fg)
    if n == 0:
        raise SystemExit("matte: no foreground found")
    sizes = ndimage.sum(fg, lab, range(1, n + 1))
    fg = ndimage.binary_fill_holes(lab == (1 + int(np.argmax(sizes))))
    rgba = np.dstack([a.astype(np.uint8), (fg * 255).astype(np.uint8)])
    return rgba, [float(v) for v in bg]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("character")
    ap.add_argument("--view", default="tq")
    ap.add_argument("--image")
    ap.add_argument("--mc", type=int, default=256)
    ap.add_argument("--tol", type=float, default=28.0)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--fg-ratio", type=float, default=0.85)
    a = ap.parse_args(argv)

    import numpy as np
    import torch
    from PIL import Image
    from smoke_models import GpuPeak, MODELS, triposr_import

    cdir = REVIEWS / a.character
    if a.image:
        src = Path(a.image).resolve()
    else:
        sel = json.loads((cdir / "concept" / "selection.json").read_text())["selected"][a.view]
        src = ROOT / sel["image"]
        if sha256(src) != sel["sha256"]:
            raise SystemExit(f"{src} changed since it was selected")
    out = cdir / "mesh"
    out.mkdir(parents=True, exist_ok=True)
    rgba, bg = matte(Image.open(src).convert("RGB"), a.tol)
    matted = out / f"{src.stem}_matte.png"
    Image.fromarray(rgba, "RGBA").save(matted)

    TSR, resize_foreground, to_gradio_3d_orientation = triposr_import()
    img = np.asarray(resize_foreground(Image.fromarray(rgba, "RGBA"), a.fg_ratio), dtype=np.float32) / 255
    img = img[..., :3] * img[..., 3:4] + (1 - img[..., 3:4]) * 0.5
    img = Image.fromarray((img * 255).astype(np.uint8))
    torch.manual_seed(a.seed)
    with GpuPeak() as gp:
        t0 = time.perf_counter()
        model = TSR.from_pretrained(str(MODELS / "TripoSR"), config_name="config.yaml", weight_name="model.ckpt")
        model.renderer.set_chunk_size(8192)
        model.to("cuda")
        with torch.no_grad():
            codes = model([img], device="cuda")
            mesh = model.extract_mesh(codes, True, resolution=a.mc)[0]
        torch.cuda.synchronize()
        run_s = time.perf_counter() - t0
    mesh = to_gradio_3d_orientation(mesh)
    mesh.fix_normals()
    glb = out / f"{src.stem}_mc{a.mc}.glb"
    mesh.export(glb)
    meta = {
        "model": "stabilityai/TripoSR@5b521936", "code": "TripoSR@107cefdc",
        "input": str(src.relative_to(ROOT)), "input_sha256": sha256(src),
        "matte": {"path": str(matted.relative_to(ROOT)), "sha256": sha256(matted), "tol": a.tol, "background_rgb": bg,
                  "coverage": round(float((rgba[..., 3] > 0).mean()), 4)},
        "seed": a.seed, "mc_resolution": a.mc, "fg_ratio": a.fg_ratio, "run_s": round(run_s, 1),
        "device_peak_mib": gp.peak, "vertices": len(mesh.vertices), "faces": len(mesh.faces),
        "watertight": bool(mesh.is_watertight), "extents": [round(float(e), 3) for e in mesh.bounding_box.extents],
        "mesh": str(glb.relative_to(ROOT)), "mesh_sha256": sha256(glb),
    }
    (out / f"{src.stem}_mc{a.mc}.json").write_text(json.dumps(meta, indent=1))
    print(json.dumps({k: meta[k] for k in ("mesh", "vertices", "faces", "watertight", "extents", "device_peak_mib", "run_s")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
