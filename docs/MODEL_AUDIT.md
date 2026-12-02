# Model audit (B0): local open-weight models for concept and master mesh

Status: **audit done, smoke tests run locally, 2026-12-01. Proposed. Owner approval required** (D030 and the B0 stop rule in [REMAKE_PLAN.md](REMAKE_PLAN.md)).

## Pass criteria (from the plan)

A model passes only if **all** of the following hold:

- It fits the owner's **RTX 5060 Laptop, 8,151 MiB**. This is measured locally, not taken from upstream claims.
- Its license allows local use of the outputs with **no territory exclusion**. Every sub-dependency we actually run is checked too.
- Weights are **pinned by revision sha** and file hashes are recorded.
- It runs on this machine as installed. There is **no CUDA toolkit**, and adding one is a system install that needs owner approval. Models that need compiled CUDA extensions therefore do not run as-is.

Labels: **observed** = measured here. **upstream** = stated by the model's authors, not checked. **inferred** = deduced, not measured.

Role reminder (D030): a model produces **one** concept image and **one** master mesh per asset. It never produces animation frames. Inputs for the audit are synthetic: a PIL-drawn toy figure (`tools/ai/smoke_models.py figure`) and neutral text prompts. No franchise asset touched a model in B0.

## Candidates on paper (Hugging Face API at the pinned revision; licenses read from the model card and repo)

### Image to 3D (master mesh)

| Model | Revision | License | Weights | Upstream VRAM | Compiled CUDA deps | Paper verdict |
|---|---|---|---|---|---|---|
| VAST-AI/TripoSG (code `fc5c4099`) | `2c1c516d` | The model card says MIT, **but the code we would run is not MIT**. `triposg/models/transformers/triposg_transformer.py` is "based on Tencent HunyuanDiT" and carries the Tencent Hunyuan Community License. That license defines Territory as "worldwide … excluding the territory of the European Union" (header line 26) and forbids using Works or Output outside the Territory (line 43). The repo NOTICE also credits FlashVDM (Tencent) | 7.4 GiB fp32 | "at least 8 GB" | `diso` (flash decoder only; avoidable) | **Fail: territory exclusion inherited through the code.** Found after the weights were downloaded and before any run. It was never run. The weights are still in `.build/models/TripoSG` until the owner decides; they are safe to delete |
| **stabilityai/TripoSR** (code `107cefdc`, 2026-06-04) | `5b521936` | MIT. The code is MIT, and `tsr/models/transformer/*` is Apache-2.0 code from diffusers. No Tencent or NVIDIA code | 1.6 GiB fp32 | ~6 GB | `torchmcubes`, replaced by a scikit-image marching-cubes shim with the same signature | **Shortlist** |
| stabilityai/stable-fast-3d | `f0c9a8ff` | Stability AI Community (free under $1M revenue), gated | 3.7 GiB | ~6 GB | `texture_baker`, `uv_unwrapper` (local C++/CUDA builds) | Conditional: needs the owner's HF account to accept the license, and CUDA builds |
| TencentARC/InstantMesh | `b785b4ec` | Apache-2.0 | 6.8 GiB | >10 GB (multi-view diffusion + LRM) | `nvdiffrast`: **NVIDIA Source Code License, non-commercial "research or evaluation purposes only"** | Fail (dependency license) |
| microsoft/TRELLIS-image-large | `25e0d31f` | MIT | 3.1 GiB | 16 GB | `spconv`, `nvdiffrast`, `kaolin`, flash-attn | Fail (VRAM, nvdiffrast license) |
| microsoft/TRELLIS.2-4B | `af44b45f` | MIT | 15.1 GiB | 24 GB | as TRELLIS, plus `nvdiffrec` | Fail (VRAM) |
| TencentARC/Pixal3D | `b0cb2e1b` | MIT (+ NOTICE third-party) | 42.9 GiB | `--low_vram` mode, no figure stated | TRELLIS.2 base + `natten` built for the CUDA arch | Fail (needs a CUDA toolkit and the TRELLIS.2 stack) |
| tencent/Hunyuan3D-2mini, -2.1 | `f90a0f7d`, `0b946776` | Tencent Hunyuan Community: **excludes the EU, UK and South Korea** | 23.5 / 13.9 GiB | 5–6 GB shape only | custom rasteriser for texturing | Fail (territory exclusion) |
| stabilityai/stable-point-aware-3d | `5699918c` | Stability AI Community, gated | 6.8 GiB | ~7 GB | point-cloud + SF3D extensions | Fail on paper (CUDA builds); revisit only if SF3D is accepted |

### Concept image (front / 3/4 views from the upscaled sprite)

| Model | Revision | License | Weights | Upstream VRAM | Paper verdict |
|---|---|---|---|---|---|
| **black-forest-labs/FLUX.2-klein-4B** | `e7b7dc27` | Apache-2.0 (the 9B klein is non-commercial; not used) | 7.2 GiB transformer + 7.5 GiB Qwen3 text encoder + 0.16 GiB VAE (bf16) | ~13 GB | **Shortlist.** Generation and reference-image editing in one model, pure diffusers |
| Tongyi-MAI/Z-Image-Turbo | `f332072a` | Apache-2.0 | 6B, 16 GB bf16 | 6–8 GB fp8 / ~4 GB GGUF (blog-level) | Reserve. Needs a quantisation stack we have not audited |
| stabilityai/stable-diffusion-xl-base-1.0 + ControlNet | `46216598` | CreativeML OpenRAIL++-M (use restrictions, no territory exclusion) | 2.6B UNet, ~7 GB fp16 total | ~8 GB | Reserve. Weaker prompt following; ControlNet adds a second audit |
| black-forest-labs/FLUX.1-schnell | `169573f5` | Apache-2.0, gated (auto) | 12B, 23 GiB bf16 | >16 GB unquantised | Fail on paper (size) |

### Sub-dependencies checked

| Component | License | Use in our pipeline |
|---|---|---|
| briaai/RMBG-1.4 (TripoSG's default background remover) | Bria RMBG-1.4: **non-commercial**, source-available | **Not used.** TripoSG is out (above), and the TripoSR path uses matted RGBA input |
| NVlabs/nvdiffrast | NVIDIA Source Code License (1-Way Commercial): non-commercial for anyone but NVIDIA | Not used (rules out InstantMesh, TRELLIS) |
| SHI-Labs/NATTEN | MIT | Not used (no CUDA toolkit) |
| Tencent HunyuanDiT / FlashVDM code, inside TripoSG | Tencent Hunyuan Community License; the Territory excludes the EU | Not used. This is why TripoSG fails |
| facebook/dino-vitb16, TripoSR's image tokenizer. Only `config.json` is fetched; the weights are inside `model.ckpt` | Apache-2.0, revision `f205d5d8` | Used |
| rembg / u2net (TripoSR's default background remover), imageio | MIT / BSD-2 | Not used. `tsr/utils.py` imports them; `smoke_models.py` swaps in stubs that raise if called |
| bitsandbytes 0.50.2 | MIT | Used, for NF4 weight loading in klein |
| Qwen3 text encoder (bundled in klein) | Covered by the klein repo's Apache-2.0 LICENSE | Used |

## Local results (observed, 2026-12-01)

### Environment

- venv: `.build/venv-ai`, Python 3.11.16 (uv-managed), torch 2.14.1+cu130 (CUDA 13.0; `sm_120` is in the arch list), diffusers 0.37.1, transformers 4.57.3, bitsandbytes 0.50.2.
- Hash-locked in [tools/ai/requirements.lock](../tools/ai/requirements.lock) and installed with `--require-hashes`. Driver 610.88.
- "Device peak" comes from polling `nvidia-smi` every 0.2 s, so it includes the CUDA context.
- Weights load from `.build/models/` with `HF_HUB_OFFLINE=1`. Every large file matches the Hugging Face LFS SHA-256 at the pinned revision ([tools/ai/weights.sha256](../tools/ai/weights.sha256)).

### TripoSR, image to mesh: **PASS**

| Measure | Value |
|---|---|
| Input | `.build/b0/figure.png`: a synthetic shaded toy figure, 512² RGBA, matted onto grey as upstream expects |
| Peak VRAM | **3,180 MiB device**. torch: 2,402 MiB allocated, 3,048 MiB reserved |
| Time | Load 3.4 s. Inference plus marching cubes at 256³: 6.5–8.5 s |
| Output | 25,058 vertices, 50,104 faces, watertight, extents 0.55 × 1.01 × 0.22. Upright after upstream's own `to_gradio_3d_orientation` |
| Determinism | Two runs gave the same GLB, sha256 `062c5769…ab4495` |
| Shape check | 4-view Blender render (`tools/blender/preview_mesh.py`): head, torso, two arms and two legs. The front and back match the input |
| Limit seen | **Depth is guessed and thin.** The depth is 0.22 against a width of 0.55, so the side view looks like a plank, because the input was flat and front-on. B2 should feed a shaded 3/4 concept, not a sprite. It should also treat the mesh as a reference volume that a scripted Blender pass rebuilds (plan risk "generated topology") |
| Safety | `model.ckpt` is a pickle. It loaded under torch's default `weights_only=True`, so no arbitrary code ran |

### FLUX.2-klein-4B, concept image and reference editing: **PASS, with NF4 weights only**

Loading is staged. The Qwen3 text encoder is loaded straight to the GPU, encodes the prompts, and is freed. Then the transformer and VAE are loaded. The full 15 GB bf16 set never sits in RAM or VRAM at once. That matters because only about 6 GB of the 15.4 GB of RAM was free.

| Variant (4 steps, seed 7) | Encode stage, device peak | Denoise stage, torch | Time (t2i / edit) | Result |
|---|---|---|---|---|
| bf16, 512² | 7,856 MiB | **8,219 MiB allocated, 8,850 MiB reserved. The card has 8,151 MiB** | 91 s / 308 s | Runs only because the Windows driver spills into shared system RAM, which is about 10–30× slower. **Does not fit** |
| int8 (LLM.int8), 1024² | 4,794 MiB | 6,362 MiB allocated, **8,936 MiB reserved** (spills) | 20 s / 31 s | **Text-to-image output is pure noise**; the edit works. **Rejected as unreliable** |
| **NF4** (bitsandbytes 4-bit, bf16 compute), 1024² | 3,256 MiB | 4,735 MiB allocated, 5,612 MiB reserved. **Peak 5,746 MiB device** | **8.2 s / 9.5 s** | Coherent in both modes. **PASS** |

- **Determinism (NF4).** Two runs gave identical PNGs: t2i `91b76646…a57900`, edit `9881d0bf…6c9fc1`.
- **Edit fidelity, the B2 concept path.** Given the flat toy figure, the edit keeps its pose, proportions and part layout and adds material and lighting. Whether it keeps a 16-colour ROM palette and the character's design is a B2 question; B0 does not prove it.
- **NF4 is lossy.** Its quality cost against bf16 was judged by eye on one prompt only. bf16 cannot run at full speed on this card, so a direct comparison is not possible here.

### Not run

| Model | Why |
|---|---|
| TripoSG | Territory exclusion in its transformer code, found before any run |
| SF3D, SPAR3D | Gated: the owner's Hugging Face account must accept the Stability AI Community License. They also need local C++/CUDA builds. They stay an option if the owner wants them |
| Z-Image-Turbo, SDXL | Reserves, not needed because klein passed |
| TRELLIS, TRELLIS.2, Pixal3D, InstantMesh, Hunyuan3D | Failed on paper (above) |

## Verdict (proposed)

**B0 passes with one model per role:**

- **TripoSR** for the master-mesh reference volume.
- **FLUX.2-klein-4B in NF4** for the concept image.

Both are MIT or Apache-2.0 with no territory exclusion. Both are pinned by revision and file hash, run without a CUDA toolkit, and fit in 8 GB, as measured above. Owner approval is needed before B1/B2 use them on franchise material.

Honest limits:

- TripoSR dates from 2024 and reconstructs from a single view. Its meshes are rough references, not final assets. The B2 cleanup pass (remesh, palette materials, rig) does the real work, as the plan anticipated.
- Both models were tested on synthetic input only. How they behave with pixel-art sprites as input is the first B2 measurement.

## Reproduce

```powershell
# venv: no system install; uses uv's managed Python 3.11
uv venv .build/venv-ai --python 3.11.16
$env:VIRTUAL_ENV = ".build/venv-ai"; uv pip sync tools/ai/requirements.lock --require-hashes --torch-backend cu130
# Re-lock after editing requirements.in:
#   uv pip compile tools/ai/requirements.in --python 3.11 --python-platform x86_64-pc-windows-msvc --generate-hashes --torch-backend cu130 -o tools/ai/requirements.lock
# Code (MIT), pinned
git clone https://github.com/VAST-AI-Research/TripoSR .build/third_party/TripoSR
git -C .build/third_party/TripoSR checkout 107cefdc244c39106fa830359024f6a2f1c78871
# Weights at pinned revisions; HF_HOME keeps the cache inside .build
$env:HF_HOME = ".build/hf-home"
#   stabilityai/TripoSR@5b521936b01fbe1890f6f9baed0254ab6351c04a: model.ckpt, config.yaml -> .build/models/TripoSR
#   black-forest-labs/FLUX.2-klein-4B@e7b7dc27f91deacad38e78976d1f2b499d76a294, without *.jpg or the single-file checkpoint -> .build/models/FLUX.2-klein-4B
#   facebook/dino-vitb16@f205d5d8e640a89a2b8ef0369670dfc37cc07fc2: config.json only -> HF cache
#   Then verify: cd .build/models; sha256sum -c ../../tools/ai/weights.sha256
$env:HF_HUB_OFFLINE = "1"
.build/venv-ai/Scripts/python.exe -I tools/ai/smoke_models.py figure
.build/venv-ai/Scripts/python.exe -I tools/ai/smoke_models.py triposr --mc 256
.build/venv-ai/Scripts/python.exe -I tools/ai/smoke_models.py klein --size 1024 --quant nf4
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --factory-startup -P tools/blender/preview_mesh.py -- .build/b0/triposr/figure_mc256.glb .build/b0/triposr/figure_mc256_views.png
```

The reports are written to `.build/b0/*.json` (ignored).
