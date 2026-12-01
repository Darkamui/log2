# Progress

Active work: **Z2A6 prototype, built and verified locally, awaiting owner review** (D022 override). Gate 1A is approved. Gate 1B is PARTIAL pending review; its runtime blockers are now resolved (below). No art direction, remastered asset or later gate is approved.

Input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`, ALFE revision 0, 8 MiB. SHA-256 before and after every run: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

| Item | Status |
|---|---|
| Selection | Opening child Gohan sprite 57; Wolf sprite 146/stat 17; map 12/Z2A6. Gohan and both wolves now observed together in the emulator |
| Sprites | All 200 Gohan and 56 wolf descriptors decoded; independent decoding matches every frame |
| Environment | Four layers, animated slots, collision. A layered rebuild matches mGBA at 0/38,400 pixels across 5 captures |
| Runtime harness | Headless libmgba probe; RAM-only door warp into Z2A6; 4 byte-reproducible states (`docs/RUNTIME_Z2A6.md`) |
| Timing | Walk 1.25 px/frame; walk 4×8 ticks; attack 4×4; ki (8, 16); animated tiles 20 frames per phase; wolf cycle traced |
| Prototype | `prototype/` with original, remaster and split modes; 10/10 headless checks pass; the browser renderer is pixel-exact against mGBA |
| Tests | 25 pass (`python -m unittest discover -s tests`) |
| Placeholders | Wolf HP/damage (stat 17), ki graphic, hit timing; snakes absent |
| Art direction | Remaster view is proposed only (D028) |

Review: [docs/PROTOTYPE_REPORT.md](docs/PROTOTYPE_REPORT.md), [docs/RUNTIME_Z2A6.md](docs/RUNTIME_Z2A6.md), [docs/PHASE_1B_REPORT.md](docs/PHASE_1B_REPORT.md). Local evidence (ignored): `reviews/prototype/`, `.build/log2re/`, `.build/prototype/`.

Open items: decode stat 17 (HP/damage) and the ki projectile; extract the snake; the Select Game NEW GAME behaviour with a `.sav` (low priority).

Next: owner reviews the prototype and decides on art direction (D007/D028). Stop until then.
