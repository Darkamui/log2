"""Art test way C: guided repaint of STILL pictures with FLUX.2-klein-4B (NF4, local). Never animation frames.

The way A picture of one crop, or the way A or B portrait ("from"), is the reference image. The model repaints it, the result is lined up with
the reference (small shift and scale only), its broad colours are pulled back to the original, and it is written in the
hd/ layout to .build/prototype/art/C/. `tools/enhance_art.py check C` then measures it. Everything outside the crops
stays way A. Build way A first.

Recipe: tools/ai/recipes/repaint.json. Raw candidates and meta.json: reviews/prototype-d/repaint/ (ignored).

usage (repo root, .build/venv-ai, HF_HUB_OFFLINE=1):
  python -I tools/ai/repaint.py run [--only JOB ...] [--skip-hash]
  python -I tools/ai/repaint.py apply JOB=SEED ...           # JOBs that are not named keep way A
"""
from __future__ import annotations

import argparse
import fnmatch
import functools
import gc
import json
import shutil
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "tools"), str(ROOT / "tools/ai")]
import build_hd_assets as hd  # noqa: E402
import enhance_art as ea  # noqa: E402
from concept import MODEL_DIR, MODEL_ID, sha256  # noqa: E402

RECIPE, OUT = ROOT / "tools/ai/recipes/repaint.json", ROOT / "reviews/prototype-d/repaint"
A, C, S = ea.ART / "A", ea.ART / "C", ea.S


@functools.lru_cache(maxsize=2)
def frames(name: str):
    return hd.map_frames(name, ea.ASSETS)


def planes(job: dict):
    return frames(job["map"])


@functools.lru_cache(maxsize=2)
def whole_a(name: str) -> np.ndarray:
    """A whole map in way A, ground and canopy together, RGB at 4x."""
    img, p = hd.load(A / f"maps/{name}/ground_p0.png"), frames(name)
    if "canopy" in p:
        bx, by, bw, bh = (v * S for v in p["canopy"]["box"])
        top = hd.load(A / f"maps/{name}/canopy_p0.png")
        a = top[..., 3:].astype(np.float32) / 255
        cell = img[by:by + bh, bx:bx + bw]
        cell[:] = (top * a + cell * (1 - a) + 0.5).astype(np.uint8)
    return img[..., :3]


def map_jobs(recipe: dict) -> list[dict]:
    """Outdoor maps, cut into overlapping square tiles (evenly spaced, so the last one ends at the map's edge)."""
    out, t = [], recipe["tile"]
    for name, prompt in recipe["maps"].items():
        h, w = frames(name)["ground"]["frames"][0].shape[:2]
        xs, ys = (np.linspace(0, n - t, int(np.ceil((n - 16) / (t - 16)))).round().astype(int) for n in (w, h))
        out += [{"id": f"{name}_{i}{j}", "map": name, "crop": [int(x), int(y), t, t], "scale": recipe["tile_scale"],
                 "prompt": prompt, "tile": True} for j, y in enumerate(ys) for i, x in enumerate(xs)]
    return out


def original(job: dict) -> np.ndarray:
    """What the game shows there, RGB at original size."""
    if "file" in job:
        return hd.load(ea.ASSETS / job["file"])[..., :3]
    x, y, w, h = job["crop"]
    p = planes(job)
    img = p["ground"]["frames"][0]
    if "canopy" in p:
        img = hd.over(img, p["canopy"]["frames"][0])
    return img[y:y + h, x:x + w, :3]


def reference(job: dict) -> np.ndarray:
    """The same picture in way A, RGB at 4x."""
    if "file" in job:
        return hd.load(ea.ART / job.get("from", "A") / job["file"])[..., :3]
    x, y, w, h = (v * S for v in job["crop"])
    return whole_a(job["map"])[y:y + h, x:x + w]


def size(job: dict) -> tuple[int, int]:
    h, w = reference(job).shape[:2]
    return int(round(w * job["scale"] / 16)) * 16, int(round(h * job["scale"] / 16)) * 16


def run(only, skip_hash: bool) -> None:
    import torch
    import diffusers
    import transformers
    from diffusers import AutoencoderKLFlux2, FlowMatchEulerDiscreteScheduler, Flux2KleinPipeline
    from diffusers import Flux2Transformer2DModel
    from transformers import AutoTokenizer, Qwen3ForCausalLM
    recipe = json.loads(RECIPE.read_text())
    jobs = [j for j in recipe["jobs"] if not only or j["id"] in only]
    jobs += [j for j in map_jobs(recipe) if only and any(fnmatch.fnmatch(j["id"], o) for o in only)]
    if not skip_hash:
        for line in (ROOT / "tools/ai/weights.sha256").read_text().splitlines():
            if "FLUX.2-klein-4B/" in line and line.endswith(".safetensors"):
                digest, rel = line.split("  ", 1)
                if sha256(ROOT / ".build/models" / rel) != digest:
                    raise SystemExit(f"weight hash mismatch: {rel}")
    bf16 = torch.bfloat16
    q = {"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": bf16}
    te = Qwen3ForCausalLM.from_pretrained(MODEL_DIR / "text_encoder", torch_dtype=bf16, device_map="cuda",
                                          quantization_config=transformers.BitsAndBytesConfig(**q))
    enc = Flux2KleinPipeline(scheduler=None, vae=None, text_encoder=te, transformer=None, is_distilled=True,
                             tokenizer=AutoTokenizer.from_pretrained(MODEL_DIR / "tokenizer"))
    with torch.no_grad():
        embeds = {p: enc.encode_prompt(recipe["keep"] + " " + p, device="cuda")[0] for p in {j["prompt"] for j in jobs}}
    del enc, te
    gc.collect()
    torch.cuda.empty_cache()
    tr = Flux2Transformer2DModel.from_pretrained(MODEL_DIR / "transformer", torch_dtype=bf16, device_map="cuda",
                                                 quantization_config=diffusers.BitsAndBytesConfig(**q))
    vae = AutoencoderKLFlux2.from_pretrained(MODEL_DIR / "vae", torch_dtype=bf16, device_map="cuda")
    pipe = Flux2KleinPipeline(scheduler=FlowMatchEulerDiscreteScheduler.from_pretrained(MODEL_DIR / "scheduler"),
                              vae=vae, text_encoder=None, tokenizer=None, transformer=tr, is_distilled=True)
    OUT.mkdir(parents=True, exist_ok=True)
    meta_file = OUT / "meta.json"
    meta = json.loads(meta_file.read_text()) if meta_file.exists() else {"candidates": {}}
    meta.update(model=MODEL_ID, quant="nf4", torch=torch.__version__, diffusers=diffusers.__version__)
    for j in jobs:
        w, h = size(j)
        ref = Image.fromarray(reference(j)).resize((w, h), Image.LANCZOS)
        ref.save(OUT / f"{j['id']}_ref.png")
        for seed in recipe["seeds"]:
            if j.get("tile") and (OUT / f"{j['id']}_s{seed}.png").exists():       # a stopped run goes on where it was
                old = meta["candidates"].get(f"{j['id']}_s{seed}.png", {})
                if (old.get("reference_sha256") == sha256(OUT / f"{j['id']}_ref.png")
                        and old.get("prompt") == recipe["keep"] + " " + j["prompt"]):
                    if old.get("measure", {}).get("inside"):
                        break
                    continue
            t = time.perf_counter()
            with torch.no_grad():
                img = pipe(image=ref, prompt_embeds=embeds[j["prompt"]], height=h, width=w, guidance_scale=1.0,
                           num_inference_steps=recipe["steps"],
                           generator=torch.Generator(device="cpu").manual_seed(seed)).images[0]
            p = OUT / f"{j['id']}_s{seed}.png"
            img.save(p)
            meta["candidates"][p.name] = {"sha256": sha256(p), "reference_sha256": sha256(OUT / f"{j['id']}_ref.png"),
                                          "prompt": recipe["keep"] + " " + j["prompt"], "seed": seed, "size": [w, h]}
            d = score(j, fit(j, seed))
            meta["candidates"][p.name]["measure"] = d
            print(p.name, f"{time.perf_counter() - t:.0f} s", {k: round(v, 3) for k, v in d.items()}, flush=True)
            meta_file.write_text(json.dumps(meta, indent=1))
            if j.get("tile") and d["inside"]:
                break                                          # tiles: the first seed inside the limits is taken


def fit(job: dict, seed: int) -> np.ndarray:
    """Candidate at 4x, lined up with the reference and with its broad colours pulled back to the original."""
    ref = reference(job)
    h, w = ref.shape[:2]
    img = np.asarray(Image.open(OUT / f"{job['id']}_s{seed}.png").convert("RGB").resize((w, h), Image.LANCZOS))
    grey = [cv2.GaussianBlur(cv2.cvtColor(v, cv2.COLOR_RGB2GRAY), (0, 0), 2) for v in (ref, img)]
    warp = np.eye(2, 3, dtype=np.float32)
    try:
        _, warp = cv2.findTransformECC(*grey, warp, cv2.MOTION_AFFINE, (3, 100, 1e-5), None, 5)
        if np.abs(warp - np.eye(2, 3)).max(axis=0)[2] < 24 and np.abs(warp[:, :2] - np.eye(2)).max() < 0.03:
            img = cv2.warpAffine(img, warp, (w, h), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    except cv2.error:
        pass
    out, want = img.astype(np.float32), cv2.GaussianBlur(original(job).astype(np.float32), (0, 0), 1.5)
    for _ in range(3):
        err = want - cv2.GaussianBlur(ea.shrink(out), (0, 0), 1.5)
        out = np.clip(out + 0.8 * cv2.resize(err, (w, h), interpolation=cv2.INTER_CUBIC), 0, 255)
    void = cv2.morphologyEx((original(job).max(axis=2) == 0).astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    if "crop" in job:                                          # black around a room stays pure black, no glow
        keep = cv2.GaussianBlur(1 - cv2.resize(void, (w, h), interpolation=cv2.INTER_NEAREST).astype(np.float32), (0, 0), 1.2)
        out *= np.clip(keep * 2 - 1, 0, 1)[..., None] if "room" in job["id"] else 1
    return (out + 0.5).astype(np.uint8)


def score(job: dict, img: np.ndarray) -> dict:
    o = original(job)
    full = lambda v: np.dstack([v, np.full(v.shape[:2], 255, np.uint8)])  # noqa: E731
    d = ea.measure(full(o), full(img), np.ones(o.shape[:2], bool))
    d["inside"] = float(d["color_mean"] <= ea.LIMITS["color_mean"] and d["color_p99"] <= ea.LIMITS["color_p99"]
                        and d["outline_f1"] >= ea.LIMITS["outline_f1"])
    return d


def grass(name: str, recipe: dict) -> np.ndarray:
    """Share of way A in plain grass, 0..1 at 4x. The model may put things into an even texture (seen: faint leaves and a
    trunk) and blurs the blades; the colour and outline limits do not see that, so grass is mostly way A."""
    p = frames(name)
    img = p["ground"]["frames"][0]
    if "canopy" in p:
        img = hd.over(img, p["canopy"]["frames"][0])
    hsv = cv2.cvtColor(cv2.GaussianBlur(img[..., :3], (0, 0), 1.5), cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    hue = hsv[..., 0] * 360 / 256
    on = ((hue > 54) & (hue < 92) & (hsv[..., 1] > 130)).astype(np.float32)
    on = cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones((5, 5)))
    return cv2.GaussianBlur(cv2.resize(on, None, fx=S, fy=S, interpolation=cv2.INTER_LINEAR), (0, 0), 3) * recipe["grass_a"]


def blurrier(a: np.ndarray, c: np.ndarray, rule: dict) -> np.ndarray:
    """Share of way A where the repaint lost detail, 0..1 at 4x. Seen on whole maps: the model melts leaves and dirt into
    soft blobs, which the colour and outline limits accept. Detail = local strength of everything finer than 2 art pixels."""
    def detail(v):
        g = cv2.cvtColor(v.clip(0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
        return cv2.GaussianBlur((g - cv2.GaussianBlur(g, (0, 0), 2 * S)) ** 2, (0, 0), rule["reach"] * S) ** 0.5
    k = np.clip((detail(a) / (detail(c) + 1) - rule["from"]) / (rule["to"] - rule["from"]), 0, 1)
    return k * rule["a"]


def ramp(n: int, gap: int, first: bool, last: bool) -> np.ndarray:
    """Tile weight along one side: neighbours add up to one, the change is 12 art pixels wide in mid-overlap."""
    d = np.arange(n) + 0.5
    k = np.ones(n, np.float32)
    if not first:
        k = np.minimum(k, np.clip((d - gap / 2) / (12 * S) + 0.5, 0, 1))
    if not last:
        k = np.minimum(k, np.clip((n - d - gap / 2) / (12 * S) + 0.5, 0, 1))
    return k.astype(np.float32)


def painted(name: str, recipe: dict, chosen: dict) -> np.ndarray:
    """The whole map at 4x: tiles inside the limits, way A elsewhere, approved crops on top."""
    base = whole_a(name).astype(np.float32)
    tiles = [j for j in map_jobs(recipe) if j["map"] == name]
    meta = json.loads((OUT / "meta.json").read_text())["candidates"]
    acc, total = np.zeros_like(base), np.zeros(base.shape[:2], np.float32)
    xs, ys = (sorted({j["crop"][i] for j in tiles}) for i in (0, 1))
    for j in tiles:
        seed = next((n for n in recipe["seeds"] if meta.get(f"{j['id']}_s{n}.png", {}).get("measure", {}).get("inside")), None)
        chosen[j["id"]] = seed
        if seed is None:
            continue
        x, y, t, _ = j["crop"]
        k = []
        for v, at in ((y, ys), (x, xs)):
            i = at.index(v)
            before = t - (v - at[i - 1]) if i else 0
            after = t - (at[i + 1] - v) if i + 1 < len(at) else 0
            k.append(np.minimum(ramp(t * S, before * S, i == 0, True), ramp(t * S, after * S, True, i + 1 == len(at))))
        k = np.outer(*k)
        cell = np.s_[y * S:(y + t) * S, x * S:(x + t) * S]
        acc[cell] += fit(j, seed) * k[..., None]
        total[cell] += k
    out = acc + base * np.clip(1 - total, 0, 1)[..., None]
    for j in recipe["jobs"]:
        if j.get("map") != name or j["id"] not in chosen:
            continue
        x, y, w, h = (v * S for v in j["crop"])
        edge = np.minimum.outer(np.minimum(np.arange(h), np.arange(h)[::-1]), np.full(w, 10**6))
        edge = np.minimum(edge, np.minimum(np.arange(w), np.arange(w)[::-1])[None])
        k = np.clip(edge / 24.0, 0, 1)[..., None]               # soft rim, so the crop does not end in a line
        cell = out[y:y + h, x:x + w]
        cell[:] = fit(j, int(chosen[j["id"]])) * k + cell * (1 - k)
    k = np.maximum(grass(name, recipe), blurrier(base, out, recipe["blurrier"]))[..., None]
    return (out * (1 - k) + base * k + 0.5).clip(0, 255).astype(np.uint8)


def apply(picks: list[str]) -> None:
    recipe = json.loads(RECIPE.read_text())
    if C.exists():
        shutil.rmtree(C)                                       # generated output of this script only
    hashes = {}
    chosen = dict(p.split("=") for p in picks)
    for j in recipe["jobs"]:
        if j["id"] in chosen and "file" in j:
            img = fit(j, int(chosen[j["id"]]))
            print(j["id"], "seed", chosen[j["id"]], {k: round(v, 3) for k, v in score(j, img).items()})
            hd.save(C / j["file"], np.dstack([img, hd.load(A / j["file"])[..., 3]]), hashes, C)
    for name in sorted(recipe["maps"]):
        img, p = painted(name, recipe, chosen), frames(name)
        under = np.zeros(img.shape[:2], bool)                  # ground below tree tops keeps way A: it shows only there
        if "canopy" in p:
            bx, by, bw, bh = (v * S for v in p["canopy"]["box"])
            under[by:by + bh, bx:bx + bw] = hd.load(A / f"maps/{name}/canopy_p0.png")[..., 3] > 250
            for x0, y0, x1, y1 in ea.STILL.get(name, []):
                under[y0 * S:y1 * S, x0 * S:x1 * S] = False
        for plane, q in p.items():
            if plane == "overlay":
                continue
            bx, by, bw, bh = (v * S for v in q["box"])
            # Animated pixels stay way A in every phase: no model frames (AGENTS.md).
            moving = np.any([f != q["frames"][0] for f in q["frames"]], axis=(0, 3)) if len(q["frames"]) > 1 else None
            for ph in range(len(q["frames"])):
                rel = f"maps/{name}/{plane}_p{ph}.png"
                old = hd.load(A / rel)
                keep = under.copy() if plane == "ground" else np.zeros(img.shape[:2], bool)
                if moving is not None:
                    keep |= cv2.dilate(moving.astype(np.uint8), np.ones((5, 5))).repeat(S, 0).repeat(S, 1) > 0
                k = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 2)[by:by + bh, bx:bx + bw, None]
                rgb = img[by:by + bh, bx:bx + bw] * (1 - k) + old[..., :3] * k
                hd.save(C / rel, np.dstack([(rgb + 0.5).astype(np.uint8), old[..., 3]]), hashes, C)
    (C / "build.json").write_text(json.dumps({"way": "C", "picks": chosen, "outputs_sha256": hashes}, indent=1))
    print(f"way C: {len(hashes)} files; tiles left in way A: {[k for k, v in chosen.items() if v is None] or 'none'}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--only", nargs="*")
    r.add_argument("--skip-hash", action="store_true")
    p = sub.add_parser("apply")
    p.add_argument("picks", nargs="+")
    a = ap.parse_args()
    run(a.only, a.skip_hash) if a.cmd == "run" else apply(a.picks)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
