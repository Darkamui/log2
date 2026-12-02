# Track A report: low-effort elevation of the Z2A6 prototype (proposed, awaiting owner review)

Status: **built and verified locally. Not approved.** Track A is the quick-win half of [REMAKE_PLAN.md](REMAKE_PLAN.md). It upgrades the web v1 prototype without new art: the remaster view gets widescreen, HD texture upscaling and diorama depth. All gameplay numbers that were placeholders are now measured in the game. The remaster look is still a proposal (D007/D028 open). Track B (remade assets in Godot) has not started.

## What changed

| Step | Change | Evidence |
|---|---|---|
| A1 | The remaster view is 16:9, with a camera centred on the player, clamped to the map, with slow look-ahead. The original view stays 3:2 and pixel-exact | verify: both mGBA background diffs at 0 mismatches |
| A2 | MMPX 4× upscale (`tools/upscale_mmpx.py`, an independent numpy implementation that preserves the palette) of ground, canopy and every sprite frame. Key H toggles HD / GBA pixels | 7 unit tests. Two full rebuilds give byte-identical outputs: 200 files, `hd.json` sha256 `7abe7faf…d552` |
| A3 | Tile classes for all 256 (layer, tile) pairs and 6 ROM objects (5 trees, 1 cliff) in `prototype/data/*_z2a6.*` (numbers only) | `tools/classify_tiles.py`: check PASS (every walkable cell stands on a ground class). Stable on rerun. 5 unit tests |
| A4 | Diorama relief: a heightfield built from the classes. Trunk and cliff-face runs become walls and cliff tops keep the wall height. Geometry is offset toward the camera so the default view stays registered with the ROM | review shots `*-b-track-a.png` vs `*-c-original.png` |
| A5 | The canopy keeps BG1 priority over everything, as on the GBA. Sub-texel wind sway, contact AO at wall feet, and light shafts hung from canopy edges chosen from ROM cells | review shots |
| A6 | All gameplay placeholders replaced by measurements. Snake added with correct colours. The ki projectile uses the game's own frames. Details below | `runtime_truth.json` has no placeholder left (unit test) |

### A6 measurements (all from the headless harness; the ROM is hashed before and after every run)

| Value | Result | Status |
|---|---|---|
| Gohan stats | HP 85, EP 20 | observed |
| Punch / ki damage to a wolf | 5 / 8–9; ki costs 2 EP; no ki at 0 EP | observed |
| Wolf | HP 65, bite 13–14, AI spot 80 / close 48 / back-away 32 px, chase 1.0 and attack run 1.2 px/frame | observed |
| Snake (sprite 118, stat 53) | HP 35, strike 11–12, spot 72 px, chase ≈0.7 px/frame, rests ≈32 frames after a strike, 2 spawns | observed |
| Snake colours | Green in the game. The upstream PNG export is purple because it skips the colour remap. The prototype now decodes every sprite from raw tiles + remap + OBJ palette. Gohan and wolf decode identically to upstream (124 frames); all 56 snake frames are corrected | observed |
| Ki projectile | Runtime OAM tile 712 (not in the sprite export). Spawns 9 frames after the press, 3 px/frame, 8 frames per image in order 0,1,2,3,2. Removed when fully off-screen; holds 16 frames when blocked | observed (block hold: one sample) |
| Hit reaction | 32 frames for Gohan and the wolf. Knockback ≈0.6 px/frame in world space | observed |
| Damage roll | Uniform over the observed values | **inferred**; the formula is not decoded |
| Snake reach and contact tick, snake hurt time | 24 px; same as the wolf | **inferred** |
| Gohan at 0 HP | The prototype refills HP/EP instead of a game over | prototype convenience (D036) |

Full tables and reproduction commands: [RUNTIME_Z2A6.md](RUNTIME_Z2A6.md) §5–6.

## Verification (2026-12-01)

```powershell
python -m unittest discover -s tests          # 54 tests, synthetic fixtures only: OK
python tools/classify_tiles.py                # check: PASS
python tools/build_prototype_assets.py        # gohan 68 / wolf 56 frames match upstream; snake 56 corrected; ki 16
python tools/build_hd_assets.py               # run twice: identical hd.json
python tools/serve_prototype.py               # 127.0.0.1:8765 only
node prototype/verify.mjs                     # 14/14 PASS, no console errors
node prototype/shots.mjs                      # review shots -> reviews/prototype-a/
```

`verify.mjs` checks, all PASS: measured stats at start (HP 85, EP 20, wolf 65, snake 35); spawn anchor (280, 284); walk 1.25 px/frame; walk group 1; wolf leaves idle; player takes a bite; wolf defeated by melee; ki projectile spawns; ki costs 2 EP; ki uses the ROM frames; **snake chases and strikes for 12** (in the observed set 11–12); original background vs mGBA at two cameras (0 mismatches at the matching animation phase); no console errors.

## Review bundle (local, ignored: franchise imagery)

`reviews/prototype-a/`:

- `{spawn,cliff,stumps,forest}-a-pixel-flat.png`: the v1 look (GBA pixels, flat, now widescreen).
- `…-b-track-a.png`: Track A (MMPX, relief, wind, AO, shafts).
- `…-c-original.png`: the GBA composition at the same simulation state.
- `classes_overlay.png`: A3 tile classes over the map.
- `combat-0{2..6}-*.png`: wolf engagement, melee, ki (remaster and original), snake strike.

To play: run the server, open `http://127.0.0.1:8765/prototype/`. Keys 1/2/3 switch views, H toggles HD.

## Limits and what Track A does not do

- Every texel is still GBA art: MMPX smooths edges but adds no detail. Remade assets are Track B.
- The relief is a heightfield. Trees are walls with the canopy above them, not volumes. It looks right from the default camera only.
- The damage formula, EXP/level-up, game over, menus and dialogue are out of scope.

## Next (needs owner decision)

1. Owner reviews this bundle. The remaster look stays a proposal until approved.
2. Track B0: Godot 4 portable in `.build/tools/godot/` and `docs/MODEL_AUDIT.md`. Local models are checked for license and 8 GB VRAM fit before any download. Stop if none passes.
