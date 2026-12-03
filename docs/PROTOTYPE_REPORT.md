# Prototype report: Z2A6 vertical slice (proposed, awaiting owner review)

Status: **built and verified locally. Not approved.** The remaster look is a proposal. It does not approve any art direction (D007 stays open).

> Update 2026-12-01: Track A supersedes the placeholders and check counts below (wolf HP, ki graphic, hit timing are now measured; snakes added; 14 checks). See [TRACK_A_REPORT.md](TRACK_A_REPORT.md).

> Update 2026-12-02: Track C adds dialogue, story scenes, door changes and four more maps. See [DIALOGUE_AND_SCENES.md](DIALOGUE_AND_SCENES.md).

> Update 2026-12-02: Track D replaces the remaster view described below. The perspective camera, depth of field and split view are gone from the default page because they spoiled the art. See [MODERN_VIEW.md](MODERN_VIEW.md).

## What it is

A browser prototype of one scene: East District 439 (map 12, Z2A6), with child Gohan and two wolves. It has three view modes:

| Mode | What it shows | Fidelity |
|---|---|---|
| Original (key 1) | The exact 240×160 GBA composition, scaled with nearest-neighbour | The background is pixel-exact against mGBA. Sprites are the ROM frames, placed with the measured anchors |
| Remaster (key 2) | A three.js HD-2D treatment of the same ROM layers: tilted camera, lit ground, canopy that casts shadows, billboard sprites, depth of field, bloom, particles | **Proposed art direction only** |
| Split (key 3, default) | Both views side by side, running the same simulation | Same simulation state in both |

Both views are driven by one deterministic simulation (`prototype/src/game.js`). Movement, animation cadence, collision and the wolf behaviour cycle all come from the measured values in `prototype/data/runtime_truth.json`. Each value there is tagged observed, inferred or placeholder.

## How to run

```powershell
python tools/make_z2a6_states.py           # optional: rebuild the emulator states (needs the local ROM and owner capture)
python tools/build_prototype_assets.py     # ROM-derived assets go to .build/prototype/assets (ignored)
python tools/serve_prototype.py            # serves the repo on 127.0.0.1:8765 only
# open http://127.0.0.1:8765/prototype/
```

Controls: arrows or WASD to move, Z/J/Space to attack (A), X/K for ki (B), 1/2/3 or Tab to change mode, P to pause, R to reset.

Checks:

```powershell
python -m unittest discover -s tests        # synthetic fixtures only (54 tests after Track A)
cd prototype; npm ci; node verify.mjs       # headless Edge; screenshots and verify.json go to .build/prototype/verify
```

No asset, screenshot or capture leaves the machine. The server binds to 127.0.0.1, and all game imagery stays in ignored `.build/` and `reviews/` folders.

## Verification results (2026-11-30)

`node verify.mjs` drives the page through `window.__game` with fixed inputs and no wall-clock timing. **All 10 checks passed. There were no console errors.**

| Check | Result |
|---|---|
| Spawn anchor | (280, 284), the same as the observed anchor |
| Walk speed | 1.25 px/frame (57.5 px in 46 frames), the same as observed |
| Walk animation | Group 1, the same as observed |
| Wolf AI | Leaves idle, approaches, bites and retreats |
| Player takes damage | HP 10 → 6 after bites |
| Melee | A wolf is defeated by group-6 attacks |
| Ki | A projectile spawns on B |
| Original background vs mGBA, sweep capture at camera (168, 204) | 0 mismatched pixels at the matching animation phase (127 at the other phase) |
| Original background vs mGBA, `z2a6-wolves-visible` at camera (121, 324) | 0 mismatched pixels at the matching animation phase (106 at the other phase) |
| Console | No errors |

The pixel checks compare the browser's own renderer against emulator frames with OBJ turned off. The mismatches at the non-matching phase are the animated tiles, as expected. This shows that the browser's layer order, camera, palette expansion and animated-tile baking reproduce the GBA output.

Other evidence:

- Emulator-side layered comparison: 0 / 38,400 mismatched pixels across five captures (`docs/RUNTIME_Z2A6.md` §3).
- Emulator states are reproducible: two runs give byte-identical files, and the ROM hash is unchanged before and after.
- Unit tests: 25 pass (13 from Gate 1B and 12 new). The new tests cover the PNG codec, savestate unwrapping, key masks, RGB555 expansion, 8bpp strip decoding and collision indexing. One test checks the JS collision code against the Python reference.

Local review bundle (ignored): `reviews/prototype/`. It holds the verify screenshots, `verify.json`, the emulator comparison outputs and the state hashes.

## Observed versus proposed

| Area | Status |
|---|---|
| Map layers, draw order, camera, animated tiles, palette | **Observed**, pixel-exact |
| Gohan and wolf frames, anchors, walk speed, animation cadence | **Observed** |
| Wolf behaviour cycle (idle → approach → bite → retreat) | **Observed** cadence; the decision logic is **inferred** |
| Collision layout | Format **observed**; the foot probe offset is **inferred** |
| Wolf HP (3), player HP (10), damage values, knockback on a hit | **Placeholder** (stat 17 is not decoded) |
| Ki projectile graphic, damage blink, hit reaction timing | **Placeholder** |
| Remaster lighting, camera tilt, canopy height, post-processing | **Proposed** art direction, unapproved |

## Known limitations

- Snakes, which also live in Z2A6, are not extracted and are absent.
- There is no dialogue, HUD art, audio, menu, save or other map. The HUD is a debug readout.
- The remaster still uses the GBA pixel art upscaled inside a 3D scene. No new or high-resolution art was made. Producing that art is the subject of the next gate, under the master-asset rules.
- Godot is not installed, so the web stack replaced the planned engine for this prototype (D025). This does not settle the long-term engine choice.
- Combat numbers are not ROM-true until stat 17 is decoded.

## Proposed next steps (each needs owner approval)

1. **Review this prototype.** Approve or reject the HD-2D direction (camera tilt, lighting, canopy treatment) as the basis for art direction work (D007).
2. **Decode stat 17 and the ki projectile.** Trace the damage and HP code in Ghidra, starting from the wolf's handler, and validate it in the headless harness. This would turn the placeholders into observed values.
3. **Gate 2 pilot:** one master Gohan asset, rendered through a controlled pipeline to the measured frame list, and checked against the ROM anchors and cadence in the prototype's split view.

Related: `docs/RUNTIME_Z2A6.md` (runtime evidence), `DECISIONS.md` D022–D028.
