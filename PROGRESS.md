# Progress

Active work: **Track A of the faithful-remake plan is done and verified locally, awaiting owner review** (D029–D032, D039; plan `docs/REMAKE_PLAN.md`). Gate 1A is approved. Gate 1B is PARTIAL pending review. No art direction, remastered asset or later gate is approved.

Input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`, ALFE revision 0, 8 MiB. SHA-256 before and after every run: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

| Item | Status |
|---|---|
| Selection | Opening child Gohan sprite 57; Wolf sprite 146/stat 17; Snake sprite 118/stat 53; map 12/Z2A6 |
| Sprites | Decoded from raw tiles + colour remap + OBJ palette. Gohan 68 and wolf 56 frames match upstream; 56 snake frames corrected (upstream skips the remap) |
| Environment | Four layers, animated slots, collision. Layered rebuild matches mGBA at 0/38,400 pixels across 5 captures. Tile classes and 6 ROM objects in `prototype/data/` (check PASS) |
| Runtime harness | Headless libmgba probe; RAM-only door warp into Z2A6; byte-reproducible states (`docs/RUNTIME_Z2A6.md`) |
| Gameplay numbers | All measured (A6): Gohan HP 85/EP 20, punch 5, ki 8–9 for 2 EP, wolf HP 65/bite 13–14, snake HP 35/strike 11–12, hit 32 frames, knockback 0.6 px/frame, ki projectile spawn/speed/cadence. Damage formula inferred (uniform over observed values) |
| Prototype | Original (pixel-exact) / remaster (16:9, MMPX 4×, relief, wind, AO, shafts) / split. `verify.mjs` 14/14 PASS |
| Tests | 54 pass (`python -m unittest discover -s tests`), synthetic fixtures only |
| Art direction | Remaster view is proposed only (D028) |

Review: [docs/TRACK_A_REPORT.md](docs/TRACK_A_REPORT.md), [docs/RUNTIME_Z2A6.md](docs/RUNTIME_Z2A6.md), [docs/PROTOTYPE_REPORT.md](docs/PROTOTYPE_REPORT.md). Local evidence (ignored): `reviews/prototype-a/`, `.build/prototype/verify/`, `.build/a6/`, `assets/original/runtime/ki_projectile/`.

Open items: the damage formula; snake strike reach and hurt time; game over/EXP; the Select Game NEW GAME behaviour with a `.sav` (low priority).

Next: owner reviews Track A. Then Track B0 (Godot 4 portable + `docs/MODEL_AUDIT.md`; stop if no local model passes the license/VRAM audit).
