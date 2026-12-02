"""B2 step 1: concept images for one character from its ROM sprite, with FLUX.2-klein-4B (NF4, local).

The references are the ROM idle frames (shadow removed, MMPX 4x, then nearest-neighbour). They are
built from the B1 index grids (`tools/identity_spec.py --masks`). The recipe (prompts, views, seeds,
size) is a committed JSON file. Every output goes to reviews/v2/<character>/concept/ (ignored) with
meta.json: model revision and weight hashes, recipe hash, reference hashes, prompt, seed, output hash.
One run produces candidates. Choosing one is a separate step (`select`), and that choice is logged too.

usage (repo root, .build/venv-ai, HF_HUB_OFFLINE=1):
  python -I tools/ai/concept.py refs gohan                  # write the reference images only (no GPU)
  python -I tools/ai/concept.py run tools/ai/recipes/gohan_concept.json
  python -I tools/ai/concept.py select gohan <candidate.png> --view front --note "why"
"""
from __future__ import annotations

import argparse
import gc
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
MODEL_DIR = ROOT / ".build/models/FLUX.2-klein-4B"
MODEL_ID = "black-forest-labs/FLUX.2-klein-4B@e7b7dc27f91deacad38e78976d1f2b499d76a294"
REVIEWS = ROOT / "reviews/v2"
GREY = (200, 200, 200)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sprite_rgba(character: str, frame: str):
    """Body pixels of one ROM frame (drop shadow removed) as an RGBA numpy array."""
    import numpy as np
    spec = json.loads((ROOT / f"prototype/data/identity_{character}.json").read_text())
    rgb = {p["index"]: p["rgb"] for p in spec["palette"]}
    grid = json.loads((ROOT / f".build/identity/{character}/{frame}.json").read_text())
    idx, body = np.array(grid["indices"]), np.array(grid["body"], dtype=bool)
    out = np.zeros(idx.shape + (4,), np.uint8)
    for i, c in rgb.items():
        sel = (idx == i) & body
        out[sel, :3] = c
        out[sel, 3] = 255
    return out


def portrait_rgba(index: int, border: int = 3):
    """ROM dialogue portrait (64x64 8bpp linear, gate1b_extract `portrait`), frame border cropped."""
    import struct
    import numpy as np
    d = ROOT / "assets/original/gate1b/characters/portraits"
    pal = [w for (w,) in struct.iter_unpack("<H", (d / "portrait_palette.rgb555le.bin").read_bytes())]
    rgb = np.array([[(((w >> s) & 31) << 3) | (((w >> s) & 31) >> 2) for s in (0, 5, 10)] for w in pal], np.uint8)
    idx = np.frombuffer((d / f"portrait_{index:03d}.8bpp.bin").read_bytes(), np.uint8).reshape(64, 64)
    px = np.dstack([rgb[idx], np.full(idx.shape, 255, np.uint8)])
    return px[border:64 - border, border:64 - border]


def reference_image(character: str, frame: str, canvas: int, fill: float = 0.8):
    """MMPX 4x, then integer nearest-neighbour up to `fill` of the canvas height, centred on grey.
    `frame` is a sprite frame name, `portrait:<index>` for a ROM dialogue portrait, or `image:<repo path>`
    for an earlier candidate (used as-is, for edit rounds)."""
    import numpy as np
    from PIL import Image
    from upscale_mmpx import upscale
    if frame.startswith("image:"):
        return Image.open(ROOT / frame.split(":", 1)[1]).convert("RGB")
    if frame.startswith("portrait:"):
        px, fill = upscale(portrait_rgba(int(frame.split(":")[1])), passes=2), 0.95
    else:
        px = upscale(sprite_rgba(character, frame), passes=2)
    ys, xs = np.nonzero(px[..., 3])
    px = px[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    k = max(1, int(canvas * fill) // px.shape[0])
    img = Image.fromarray(px, "RGBA").resize((px.shape[1] * k, px.shape[0] * k), Image.NEAREST)
    bg = Image.new("RGBA", (canvas, canvas), GREY + (255,))
    bg.alpha_composite(img, ((canvas - img.width) // 2, (canvas - img.height) // 2))
    return bg.convert("RGB")


def write_refs(character: str, views: dict[str, str], canvas: int) -> dict[str, dict]:
    out = REVIEWS / character / "concept" / "refs"
    out.mkdir(parents=True, exist_ok=True)
    refs = {}
    for view, frame in views.items():
        p = out / f"{view}_{canvas}.png"
        reference_image(character, frame, canvas).save(p)
        refs[view] = {"frame": frame, "path": str(p.relative_to(ROOT)), "sha256": sha256(p)}
        if frame.startswith("image:"):
            refs[view]["source_sha256"] = sha256(ROOT / frame.split(":", 1)[1])
    return refs


def cmd_refs(a) -> int:
    recipe = {"views": {"front": "g00_down_f0", "side": "g00_right_f0", "back": "g00_up_f0"}}
    for view, r in write_refs(a.character, recipe["views"], a.canvas).items():
        print(view, r["path"], r["sha256"][:12])
    return 0


def cmd_run(a) -> int:
    import torch
    import diffusers
    import transformers
    from diffusers import AutoencoderKLFlux2, FlowMatchEulerDiscreteScheduler, Flux2KleinPipeline
    from diffusers import Flux2Transformer2DModel
    from PIL import Image
    from transformers import AutoTokenizer, Qwen3ForCausalLM

    recipe_path = Path(a.recipe).resolve()
    recipe = json.loads(recipe_path.read_text())
    ch = recipe["character"]
    refs = write_refs(ch, recipe["views"], recipe["ref_canvas"])
    out = REVIEWS / ch / "concept" / recipe["name"]
    out.mkdir(parents=True, exist_ok=True)
    weights = {}
    for line in (ROOT / "tools/ai/weights.sha256").read_text().splitlines():
        if line.startswith("#") or "FLUX.2-klein-4B/" not in line:
            continue
        digest, rel = line.split("  ", 1)
        if rel.endswith(".safetensors"):
            weights[rel] = digest
            if not a.skip_hash and sha256(ROOT / ".build/models" / rel) != digest:
                raise SystemExit(f"weight hash mismatch: {rel}")

    bf16 = torch.bfloat16
    q = {"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": bf16}
    t0 = time.perf_counter()
    te = Qwen3ForCausalLM.from_pretrained(MODEL_DIR / "text_encoder", torch_dtype=bf16, device_map="cuda",
                                          quantization_config=transformers.BitsAndBytesConfig(**q))
    tok = AutoTokenizer.from_pretrained(MODEL_DIR / "tokenizer")
    enc = Flux2KleinPipeline(scheduler=None, vae=None, text_encoder=te, tokenizer=tok, transformer=None, is_distilled=True)
    with torch.no_grad():
        embeds = {j["id"]: enc.encode_prompt(j["prompt"], device="cuda")[0] for j in recipe["jobs"]}
    del enc, te
    gc.collect()
    torch.cuda.empty_cache()
    tr = Flux2Transformer2DModel.from_pretrained(MODEL_DIR / "transformer", torch_dtype=bf16, device_map="cuda",
                                                 quantization_config=diffusers.BitsAndBytesConfig(**q))
    vae = AutoencoderKLFlux2.from_pretrained(MODEL_DIR / "vae", torch_dtype=bf16, device_map="cuda")
    sch = FlowMatchEulerDiscreteScheduler.from_pretrained(MODEL_DIR / "scheduler")
    pipe = Flux2KleinPipeline(scheduler=sch, vae=vae, text_encoder=None, tokenizer=None, transformer=tr, is_distilled=True)
    load_s = time.perf_counter() - t0

    ref_imgs = {v: Image.open(ROOT / r["path"]).convert("RGB") for v, r in refs.items()}
    results = []
    for j in recipe["jobs"]:
        for seed in j.get("seeds", recipe["seeds"]):
            t1 = time.perf_counter()
            imgs = [ref_imgs[v] for v in j["refs"]]
            with torch.no_grad():
                img = pipe(image=imgs if len(imgs) > 1 else imgs[0], prompt_embeds=embeds[j["id"]],
                           height=recipe["size"][1], width=recipe["size"][0], guidance_scale=1.0,
                           num_inference_steps=recipe["steps"],
                           generator=torch.Generator(device="cpu").manual_seed(seed)).images[0]
            p = out / f"{j['id']}_seed{seed}.png"
            img.save(p)
            results.append({"job": j["id"], "seed": seed, "image": str(p.relative_to(ROOT)), "sha256": sha256(p),
                            "s": round(time.perf_counter() - t1, 1)})
            print(results[-1]["image"], results[-1]["s"], "s")
    meta = {
        "model": MODEL_ID, "quant": "nf4 (bitsandbytes, bf16 compute)", "weights_sha256": weights,
        "torch": torch.__version__, "diffusers": diffusers.__version__,
        "recipe": str(recipe_path.relative_to(ROOT)), "recipe_sha256": sha256(recipe_path), "recipe_body": recipe,
        "refs": refs, "load_s": round(load_s, 1), "peak_alloc_mib": torch.cuda.max_memory_allocated() >> 20,
        "candidates": results,
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=1))
    print(f"{len(results)} candidates -> {out.relative_to(ROOT)}/meta.json")
    return 0


def cmd_select(a) -> int:
    cdir = REVIEWS / a.character / "concept"
    p = Path(a.image).resolve()
    log = cdir / "selection.json"
    sel = json.loads(log.read_text()) if log.exists() else {"selected": {}, "history": []}
    entry = {"view": a.view, "image": str(p.relative_to(ROOT)), "sha256": sha256(p), "note": a.note,
             "time": time.strftime("%Y-%m-%dT%H:%M:%S")}
    sel["selected"][a.view] = entry
    sel["history"].append(entry)
    log.write_text(json.dumps(sel, indent=1))
    print(f"selected {a.view}: {entry['image']} {entry['sha256'][:12]}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("refs")
    r.add_argument("character")
    r.add_argument("--canvas", type=int, default=768)
    r = sub.add_parser("run")
    r.add_argument("recipe")
    r.add_argument("--skip-hash", action="store_true", help="skip re-hashing the 7 GB of weights")
    r = sub.add_parser("select")
    r.add_argument("character")
    r.add_argument("image")
    r.add_argument("--view", required=True)
    r.add_argument("--note", required=True)
    a = ap.parse_args(argv)
    return {"refs": cmd_refs, "run": cmd_run, "select": cmd_select}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
