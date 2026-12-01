# Plan: elevating the Z2A6 prototype toward a faithful remake (quick wins, then a provable v2 slice)

## Context

Prototype v1 (commit `68ee8f5`) proves three things: the ROM-derived scene is pixel-exact, the timings are measured, and a three.js HD-2D *presentation* works. But every texel is still GBA pixel art.

The owner's target is a **faithful remake, in the way Ocarina of Time 3D relates to the N64 original**. That means:
- the same world layout, character designs, colors and gameplay;
- every asset remade at modern quality;
- only small quality-of-life changes.

The owner asked two things: (1) the least-effort elevation, and (2) an effort path with no paid artist, starting with a provable prototype before full production.

Owner decisions (2026-12-01; to be recorded as D029–D032):
- **Faithful remake of the current assets.** Same designs, layout and gameplay rules; modern visuals. This supersedes the earlier "free modernization" answer.
- **Local open-weight AI is allowed.** It runs on the owner's RTX 5060 8 GB, with no uploads. It produces one concept image and one master mesh per asset, and never animation frames.
- **v2 is built in Godot 4, portable**: a zip in `.build/`, with no system install.

Environment facts (checked):
- Blender 5.2 is at `C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`.
- Python 3.14 has numpy 2.5.1 and PIL 12.3.0.
- Node is available. ffmpeg is absent; Godot's `--write-movie` covers clips.
- Per-cell tilemaps exist in `assets/original/gate1b/map_012_v0/layer{0..3}_tilemap.u16le.bin`.

AGENTS.md rules that still bind:
- The ROM is never modified.
- Franchise outputs stay in the ignored `.build/` and `reviews/` folders.
- Dependencies are locked and model licenses audited.
- One master per asset with controlled rendering. No AI-generated frames.
- The owner approves each gate.

**The core idea that makes this provable:** every remade asset has a measurable link to its ROM source. If you render the remake from the GBA camera and shrink it to GBA resolution, it should read as the original. That is checked by silhouette, palette region and footprint, per asset and for the whole screen.

---

## Track A: least effort (small; reuses v1)

These are engine-agnostic tools plus small web v1 edits. All of them also feed v2.

| # | Change | Where |
|---|---|---|
| A1 | 16:9 widescreen with a smoothed camera. The map is already fully loaded; the extra view is a QoL change, just as OoT 3D changed the screen | `prototype/src/remaster.js`, `game.js` `camera()` |
| A2 | Pixel-art upscale with **MMPX** (McGuire 2021, MIT), 2×2 = 4×, plus a pixel/smooth toggle | new `tools/upscale_mmpx.py`, called from `tools/build_prototype_assets.py` |
| A3 | **Tile classes** for all 254 tile IDs (`ground`, `path`, `cliff_top`, `cliff_face`, `trunk`, `canopy`, `water`, `deco`, plus an **object id** that groups the tiles forming one tree, rock and so on). Auto-seeded from the layers and collision, then hand-corrected in `prototype/data/tile_classes_z2a6.tsv` (numbers only, so it can be committed) | new `tools/classify_tiles.py` |
| A4 | Diorama depth: extrude `cliff_face` and `trunk` cells into vertical faces with their own ROM texels | `remaster.js` |
| A5 | Shader polish: canopy and grass wind sway, light shafts, ambient occlusion at the cliff bases | `remaster.js` |
| A6 | **Fill the fidelity gaps** instead of inventing feel: decode stat 17 (wolf HP/damage), extract the ki projectile graphic and the snake sprite, and measure hit-reaction and i-frame timing in the headless harness | `log2re/`, Ghidra seeds, `tools/build_prototype_assets.py`, `runtime_truth.json` |

**Proof for Track A:**
- `node prototype/verify.mjs` still passes all 10 checks. The original-mode pixel diff is the regression guard.
- New checks: MMPX gives a stable hash across two runs; every walkable ROM cell has a ground class; the placeholders in `runtime_truth.json` become `observed`, each with a harness measurement.
- Before/after shots go to `reviews/prototype-a/`.

---

## Track B: with effort, faithful remake slice v2 in Godot

Same scene (Z2A6), Gohan, the wolf (and the snake if A6 extracts it). It is remade at modern quality, **plays by the ROM rules**, and every step has automated evidence.

### B0. Toolchain (pinned, local, audited)
- Godot 4.x stable, portable, in `.build/tools/godot/`. Record the version and the zip's SHA-256.
- Blender 5.2, already installed, runs headless: `blender -b --factory-startup -P tools/blender/<script>.py -- <args>`.
- An AI venv in `.build/venv-ai/` with a hash-locked `tools/ai/requirements.lock`.
- **License and VRAM audit before any download**, written to `docs/MODEL_AUDIT.md`. Must fit 8 GB, allow local use, have no territory exclusions, and be pinned by hash.
  - Image-to-3D candidates: TRELLIS (MIT), Stable Fast 3D (community license), Hunyuan3D-2mini (excludes EU/UK/KR).
  - Concept image candidates: SDXL with ControlNet, or a quantized FLUX.1-schnell (Apache-2.0).
- If nothing passes, stop and report. The fallback is the scripted Blender build.

### B1. Identity spec from the ROM (no AI; the yardstick)
New `tools/identity_spec.py` writes `prototype/data/identity_{gohan,wolf}.json` from the Gate 1B frames. It holds numbers only:
- palette region map (index to RGB555 to region name, e.g. hair, gi, sash, skin);
- head-to-body ratio and width per direction;
- height in tiles;
- per-direction silhouette hashes (the masks stay local).

The environment equivalent, `identity_z2a6.json`, holds each object id's footprint in cells, height cue, dominant palette and placement list, taken from A3.

### B2. Character masters: Gohan, then the wolf (pipeline replication)
1. **Concept** (local model, one per asset): img2img/ControlNet from the MMPX-upscaled ROM sprite, with the ROM palette locked. Front and 3/4 views. The prompt forbids new costume elements (Art Bible). Metadata (model hash, seed, prompt, output hash) goes in `reviews/v2/<asset>/concept/meta.json`. Rejects are logged.
2. **Mesh**: local image-to-3D, then `tools/blender/master_cleanup.py`:
   - remesh and decimate to a budget; ground pivot; scale to the identity height;
   - **materials quantized to the ROM palette regions**;
   - shared toon material plus outline from `tools/blender/materials.py`.
3. **Rig and animation** in `tools/blender/rig_and_animate.py`:
   - scripted armature with automatic weights. Mixamo is rejected because it requires an upload.
   - Fallback: segmented rigid parts, recorded in DECISIONS.md.
   - **Actions mirror the ROM groups and timing**: idle, walk (4 key poses × 8 ticks, interpolated), attack (group 6, 4 × 4 ticks), ki (8, 16 ticks), hit. Key poses are traced from the ROM frames, so contact frames line up with the original.
4. **Automated acceptance** in `tools/check_master.py`, writing JSON:
   - **Silhouette IoU.** Render orthographically from the GBA view, downsample to the sprite size, and compare with the ROM frames in 4 directions and for the key poses. Proposed threshold ≥ 0.75, tuned and recorded.
   - **Palette.** Each material maps to a ROM region.
   - **Scale.** Within ±5%.
   - **Timing.** The action length and contact frame equal the ROM cadence.
   - **Mesh hygiene.**
   - **Determinism.** A re-run from the cached mesh gives identical files.
5. **Wolf**: the same scripts with no code edits. This proves the pipeline repeats. Log effort and time per asset.
- **Owner gate 1**: turntables, an in-game-size preview, and ROM sprite and remake side by side.

### B3. Representation (roadmap Gate 4 comparison)
Run the same rig in Godot as (a) **live 3D, toon shaded** (the OoT 3D analogue, recommended) and (b) a pre-rendered 8-direction atlas. Compare at the same scale. The evidence is a contact sheet, a clip and fps. The owner decides.

### B4. Environment: faithful module per ROM object, programmatic layout
- `tools/blender/env_kit.py` builds **one module per ROM object id** (each tree type, rock, bush, cliff piece, path edge). Each module is sized to its ROM footprint and colored from that object's ROM palette. Variants are seeded. No new landmarks are invented.
- `tools/build_layout.py` turns the tilemaps, the classes TSV and collision into a generated Godot scene (`GridMap`/`MultiMeshInstance3D`). Every placement comes from a ROM cell; manual tweaks are logged.
- **Proof:**
  - (a) A headless Godot probe confirms the walkable set equals the ROM collision mask **cell for cell (100%)**.
  - (b) **Screen faithfulness**: render the remake from the GBA camera at 240×160 and compare it with the v1 original renderer at the same camera. Measure per-cell class agreement and palette-region agreement against thresholds that are proposed, then tuned and recorded.
  - (c) Object count and positions equal the ROM placements.

### B5. Gameplay: the ROM rules, ported
- Port `prototype/src/game.js` to GDScript (`godot/scripts/{game,player,wolf,camera,replay}.gd`). It uses the measured values from `runtime_truth.json` (with the A6 values decoded) at a fixed 59.7275 Hz step with input replay.
- QoL changes only, each behind a "classic" toggle and listed in DECISIONS.md:
  - smooth analog movement that quantizes to ROM speeds;
  - widescreen;
  - modern hit feedback (flash, particles, sound) that **does not change the timing**.

### B6. Verification and review bundle
- `godot --headless --script godot/tests/run_tests.gd` replays inputs and asserts **parity with v1/ROM**:
  - spawn (280, 284);
  - walk at 1.25 px/frame;
  - the animation cadence;
  - the wolf cycle;
  - collision parity;
  - decoded damage values;
  - no errors.
- The same replay runs in web v1 and Godot v2, and **actor positions must match frame for frame** (classic mode).
- Benchmark: fps at 1080p on the RTX 5060 laptop, with settings recorded.
- `--write-movie` clips; **a split original/remake view** (the OoT 3D comparison shot) in `reviews/v2/`. Add `docs/PROTOTYPE_V2_REPORT.md` and update DECISIONS.md and PROGRESS.md.
- **Owner gate 2**: go or no-go on full production.

---

## Order and stop points
1. Track A (A1–A6), then verify, commit, and show the owner.
2. B0 and the model audit. **Stop if no model passes.**
3. B1, then B2 Gohan, then the wolf. **Owner gate 1.**
4. B3, B4, B5 and B6. **Owner gate 2.**

Relative effort (no invented budgets): Track A is small (A6 medium, since it is RE work); B0–B1 small; B2 large (highest risk); B3 medium; B4 medium-large; B5 small-medium (it is a port); B6 small.

## Risks and fallbacks
- **8 GB VRAM** may not fit the best image-to-3D models. Fallback: use the generated mesh as a reference volume and rebuild clean by script.
- **Generated topology deforms badly.** Fallback: segmented rigid parts.
- **Generation is not deterministic.** Cache accepted outputs with hashes; determinism is asserted from the cached mesh onward.
- **Faithfulness thresholds** (IoU, screen agreement) are proposals until calibrated on the first asset. They are recorded before they are applied to the second asset, so the thresholds cannot be tuned to make a result pass.

## Commit policy
Code, scripts, TSV/JSON metadata, docs and locks are committed. Model weights, concepts, meshes, renders, clips, Godot imports and every ROM-derived file stay in ignored `.build/` and `reviews/` (`.godot/` is already ignored). Check staged files before each commit; push to `origin/master` only.
