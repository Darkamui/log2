"""B0 model smoke tests: run a pinned local model on synthetic input and measure peak VRAM.

Inputs are synthetic (a PIL-drawn toy figure or a neutral text prompt), never franchise assets.
Weights load only from .build/models/<name> (downloaded by revision sha; see docs/MODEL_AUDIT.md).
Writes outputs and a JSON report under .build/b0/<model>/.

usage (from the repo root, inside .build/venv-ai):
  python -I tools/ai/smoke_models.py figure            # write the synthetic input figure
  python -I tools/ai/smoke_models.py triposr [--mc 256]
  python -I tools/ai/smoke_models.py klein [--seed 7] [--size 1024] [--quant nf4|int8|none]  (nf4 is the only variant that passed B0)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import threading
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / ".build/models"
OUT = ROOT / ".build/b0"
TRIPOSR_SRC = ROOT / ".build/third_party/TripoSR"  # git checkout 107cefdc (MIT)
DINO_REV = "f205d5d8e640a89a2b8ef0369670dfc37cc07fc2"  # facebook/dino-vitb16 (Apache-2.0), config only


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class GpuPeak:
    """Poll nvidia-smi for whole-device memory used (includes the CUDA context, unlike torch counters)."""

    def __init__(self, period: float = 0.2):
        self.period, self.peak, self.baseline = period, 0, self._read()
        self._stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)

    @staticmethod
    def _read() -> int:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, check=True).stdout
        return int(out.split()[0])

    def _run(self):
        while not self._stop.is_set():
            self.peak = max(self.peak, self._read())
            time.sleep(self.period)

    def __enter__(self):
        self._t.start()
        return self

    def __exit__(self, *exc):
        self._stop.set()
        self._t.join()


def synthetic_figure(size: int = 512):
    """A shaded wooden toy figure on a transparent background (no franchise content)."""
    from PIL import Image, ImageDraw, ImageFilter
    import numpy as np

    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    s = size / 512
    box = lambda x0, y0, x1, y1: [int(v * s) for v in (x0, y0, x1, y1)]
    d.ellipse(box(206, 60, 306, 160), 255)                       # head
    d.rounded_rectangle(box(196, 165, 316, 320), int(24 * s), 255)  # torso
    d.rounded_rectangle(box(150, 175, 192, 300), int(18 * s), 255)  # left arm
    d.rounded_rectangle(box(320, 175, 362, 300), int(18 * s), 255)  # right arm
    d.rounded_rectangle(box(204, 318, 250, 460), int(16 * s), 255)  # left leg
    d.rounded_rectangle(box(262, 318, 308, 460), int(16 * s), 255)  # right leg
    a = np.asarray(mask, dtype=np.float32) / 255
    # Fake lambert shading from a blurred mask gradient: lighter top-left, darker bottom-right.
    blur = np.asarray(mask.filter(ImageFilter.GaussianBlur(18 * s)), dtype=np.float32) / 255
    gy, gx = np.gradient(blur)
    shade = np.clip(0.75 + 6 * (-gx - gy) + 0.25 * blur, 0.25, 1.1)
    base = np.array([0.78, 0.58, 0.38], dtype=np.float32)
    rgb = np.clip(shade[..., None] * base, 0, 1)
    rgba = np.dstack([rgb, a]) * 255
    return Image.fromarray(rgba.astype(np.uint8), "RGBA")


def cmd_figure(args) -> dict:
    out = OUT / "figure.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    synthetic_figure().save(out)
    return {"image": str(out.relative_to(ROOT)), "sha256": sha256(out)}


def triposr_import():
    """Import TripoSR from the pinned checkout with the B0 shims; returns (TSR, resize_foreground, to_gradio_3d_orientation)."""
    import numpy as np
    import torch

    # TripoSR imports torchmcubes (a compiled extension). Provide the same function with scikit-image's
    # CPU marching cubes. torchmcubes returns vertices in reversed grid-index order, TripoSR flips them
    # back with v[..., [2, 1, 0]], so this shim reverses skimage's (i, j, k) output to match.
    def marching_cubes(vol: torch.Tensor, thresh: float):
        from skimage import measure
        v, f, _, _ = measure.marching_cubes(vol.detach().float().cpu().numpy(), thresh)
        return (torch.from_numpy(np.ascontiguousarray(v[:, ::-1])).float(),
                torch.from_numpy(np.ascontiguousarray(f[:, ::-1])).long())

    stub = types.ModuleType("torchmcubes")
    stub.marching_cubes = marching_cubes
    sys.modules["torchmcubes"] = stub
    # tsr/utils.py imports rembg (background removal) and imageio (video export) at module level.
    # Neither is used here: the input is already matted and no video is written. Stubs fail loudly if called.
    def unused(*a, **k):
        raise RuntimeError("stub: background removal / video export are not used in B0")

    for name, fns in (("rembg", ("remove", "new_session")), ("imageio", ("get_writer",))):
        m = types.ModuleType(name)
        for fn in fns:
            setattr(m, fn, unused)
        sys.modules[name] = m
    sys.path.insert(0, str(TRIPOSR_SRC))
    import functools
    import tsr.models.tokenizers.image as tsr_image
    from huggingface_hub import hf_hub_download
    # The DINO tokenizer fetches only facebook/dino-vitb16 config.json (weights are in model.ckpt).
    # Pin that fetch to the audited revision so it resolves from the local cache offline.
    tsr_image.hf_hub_download = functools.partial(hf_hub_download, revision=DINO_REV)
    from tsr.system import TSR
    from tsr.utils import resize_foreground, to_gradio_3d_orientation
    return TSR, resize_foreground, to_gradio_3d_orientation


def cmd_triposr(args) -> dict:
    import numpy as np
    import torch
    from PIL import Image

    TSR, resize_foreground, to_gradio_3d_orientation = triposr_import()

    fig = OUT / "figure.png"
    if not fig.exists():
        synthetic_figure().save(fig)
    out_dir = OUT / "triposr"
    out_dir.mkdir(parents=True, exist_ok=True)
    # Same preparation as upstream run.py, minus rembg: the input is already matted RGBA.
    img = np.asarray(resize_foreground(Image.open(fig).convert("RGBA"), 0.85), dtype=np.float32) / 255
    img = img[..., :3] * img[..., 3:4] + (1 - img[..., 3:4]) * 0.5
    img = Image.fromarray((img * 255).astype(np.uint8))
    torch.manual_seed(args.seed)
    torch.cuda.reset_peak_memory_stats()
    with GpuPeak() as gp:
        t0 = time.perf_counter()
        model = TSR.from_pretrained(str(MODELS / "TripoSR"), config_name="config.yaml", weight_name="model.ckpt")
        model.renderer.set_chunk_size(8192)
        model.to("cuda")
        t_load = time.perf_counter() - t0
        t1 = time.perf_counter()
        with torch.no_grad():
            codes = model([img], device="cuda")
            mesh = model.extract_mesh(codes, True, resolution=args.mc)[0]
        torch.cuda.synchronize()
        t_run = time.perf_counter() - t1
    mesh = to_gradio_3d_orientation(mesh)  # upstream's own rotation to glTF Y-up, front facing +Z
    mesh.fix_normals()
    glb = out_dir / f"figure_mc{args.mc}.glb"
    mesh.export(glb)
    return {
        "model": "stabilityai/TripoSR@5b521936", "code": "TripoSR@107cefdc", "dtype": "float32",
        "mc_resolution": args.mc, "isosurface": "scikit-image marching cubes (torchmcubes shim)",
        "load_s": round(t_load, 1), "run_s": round(t_run, 1),
        "torch_peak_alloc_mib": torch.cuda.max_memory_allocated() >> 20,
        "torch_peak_reserved_mib": torch.cuda.max_memory_reserved() >> 20,
        "device_baseline_mib": gp.baseline, "device_peak_mib": gp.peak,
        "vertices": len(mesh.vertices), "faces": len(mesh.faces), "watertight": bool(mesh.is_watertight),
        "extents": [round(float(e), 3) for e in mesh.bounding_box.extents],
        "mesh": str(glb.relative_to(ROOT)), "mesh_sha256": sha256(glb),
    }


def cmd_klein(args) -> dict:
    """Staged run: the 15 GB of bf16 weights never sit in CPU RAM or VRAM together.

    Stage 1 loads only the Qwen3 text encoder straight to the GPU, encodes both prompts and frees it.
    Stage 2 loads the transformer and VAE straight to the GPU and denoises from the cached embeddings.
    """
    import gc
    import torch
    from diffusers import AutoencoderKLFlux2, FlowMatchEulerDiscreteScheduler, Flux2KleinPipeline
    from diffusers import Flux2Transformer2DModel
    from PIL import Image
    from transformers import AutoTokenizer, Qwen3ForCausalLM

    src = MODELS / "FLUX.2-klein-4B"
    out_dir = OUT / "klein"
    out_dir.mkdir(parents=True, exist_ok=True)
    prompts = {
        "t2i": ("a hand-carved wooden toy figure standing in a neutral pose, full body, front view, "
                "plain light grey background, soft studio lighting"),
        "edit": "turn this figure into a detailed painted wooden toy, same pose and proportions, same colours",
    }
    fig = OUT / "figure.png"
    if not fig.exists():
        synthetic_figure().save(fig)
    ref = Image.open(fig).convert("RGBA")
    ref = Image.alpha_composite(Image.new("RGBA", ref.size, (200, 200, 200, 255)), ref).convert("RGB")
    bf16 = torch.bfloat16
    te_q = tr_q = None
    if args.quant != "none":  # bitsandbytes weight quantisation of the two 4B models; the VAE stays bf16
        import diffusers
        import transformers
        kw = ({"load_in_8bit": True} if args.quant == "int8" else
              {"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": bf16})
        te_q = transformers.BitsAndBytesConfig(**kw)
        tr_q = diffusers.BitsAndBytesConfig(**kw)
    stages = {}
    torch.cuda.reset_peak_memory_stats()
    with GpuPeak() as gp:
        t0 = time.perf_counter()
        te = Qwen3ForCausalLM.from_pretrained(src / "text_encoder", torch_dtype=bf16, device_map="cuda",
                                              quantization_config=te_q)
        tok = AutoTokenizer.from_pretrained(src / "tokenizer")
        pipe = Flux2KleinPipeline(scheduler=None, vae=None, text_encoder=te, tokenizer=tok, transformer=None,
                                  is_distilled=True)
        with torch.no_grad():
            embeds = {k: pipe.encode_prompt(v, device="cuda")[0] for k, v in prompts.items()}
        torch.cuda.synchronize()
        stages["encode"] = {"s": round(time.perf_counter() - t0, 1),
                            "torch_peak_alloc_mib": torch.cuda.max_memory_allocated() >> 20, "device_peak_mib": gp.peak}
        del pipe, te
        gc.collect()
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

        t1 = time.perf_counter()
        tr = Flux2Transformer2DModel.from_pretrained(src / "transformer", torch_dtype=bf16, device_map="cuda",
                                                     quantization_config=tr_q)
        vae = AutoencoderKLFlux2.from_pretrained(src / "vae", torch_dtype=bf16, device_map="cuda")
        sch = FlowMatchEulerDiscreteScheduler.from_pretrained(src / "scheduler")
        pipe = Flux2KleinPipeline(scheduler=sch, vae=vae, text_encoder=None, tokenizer=None, transformer=tr,
                                  is_distilled=True)
        t_load = time.perf_counter() - t1
        runs = []
        for mode in ("t2i", "edit"):
            kw = {"image": ref} if mode == "edit" else {}
            t2 = time.perf_counter()
            with torch.no_grad():
                img = pipe(prompt_embeds=embeds[mode], height=args.size, width=args.size, guidance_scale=1.0,
                           num_inference_steps=4, generator=torch.Generator(device="cpu").manual_seed(args.seed),
                           **kw).images[0]
            torch.cuda.synchronize()
            p = out_dir / f"{mode}_{args.quant}_seed{args.seed}_{args.size}.png"
            img.save(p)
            runs.append({"mode": mode, "run_s": round(time.perf_counter() - t2, 1),
                         "image": str(p.relative_to(ROOT)), "sha256": sha256(p)})
        stages["denoise"] = {"load_s": round(t_load, 1), "torch_peak_alloc_mib": torch.cuda.max_memory_allocated() >> 20,
                             "torch_peak_reserved_mib": torch.cuda.max_memory_reserved() >> 20}
    return {
        "model": "black-forest-labs/FLUX.2-klein-4B@e7b7dc27", "dtype": "bfloat16", "quant": args.quant, "offload": "staged",
        "size": args.size, "steps": 4, "seed": args.seed, "prompts": prompts, "stages": stages, "runs": runs,
        "device_baseline_mib": gp.baseline, "device_peak_mib": gp.peak,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("figure")
    t = sub.add_parser("triposr")
    t.add_argument("--seed", type=int, default=7)
    t.add_argument("--mc", type=int, default=256, help="marching-cubes grid resolution")
    k = sub.add_parser("klein")
    k.add_argument("--seed", type=int, default=7)
    k.add_argument("--size", type=int, default=1024)
    k.add_argument("--quant", choices=["none", "int8", "nf4"], default="nf4")
    args = ap.parse_args()
    import platform
    rep = {"cmd": args.cmd, "python": platform.python_version(), "time": time.strftime("%Y-%m-%dT%H:%M:%S")}
    if args.cmd != "figure":
        import torch
        rep.update(torch=torch.__version__, cuda=torch.version.cuda, gpu=torch.cuda.get_device_name(0))
    rep.update({"figure": cmd_figure, "triposr": cmd_triposr, "klein": cmd_klein}[args.cmd](args))
    OUT.mkdir(parents=True, exist_ok=True)
    tag = {"klein": f"_{getattr(args, 'quant', '')}_{getattr(args, 'size', '')}", "triposr": f"_mc{getattr(args, 'mc', '')}"}.get(args.cmd, "")
    (OUT / f"{args.cmd}{tag}.json").write_text(json.dumps(rep, indent=1))
    print(json.dumps(rep, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
