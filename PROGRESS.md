# Progress

Active work: **Track F: looks and rocks** (D067–D070) is built and verified. The owner asked to go on without waiting: saving, a real game start, then scene by scene. Track C (ROM-true scenes) stays as the classic mode (`?dev=1`). The 3D asset remake (B2 and later) is abandoned by the owner; its code is archived. Gate 1A is approved. Gate 1B is PARTIAL pending review.

Input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`, ALFE revision 0, 8 MiB. SHA-256 before and after every run: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

| Item | Status |
|---|---|
| Selection | Opening child Gohan sprite 57; Wolf sprite 146/stat 17; Snake sprite 118/stat 53; map 12/Z2A6 |
| Sprites | Decoded from raw tiles + colour remap + OBJ palette. Gohan 68 and wolf 56 frames match upstream; 56 snake frames corrected (upstream skips the remap) |
| Environment | Four layers, animated slots, collision. Layered rebuild matches mGBA at 0/38,400 pixels across 5 captures. Tile classes and 6 ROM objects in `prototype/data/` (check PASS) |
| Runtime harness | Headless libmgba probe; RAM-only door warp into Z2A6; byte-reproducible states (`docs/RUNTIME_Z2A6.md`) |
| Gameplay numbers | All measured (A6): Gohan HP 85/EP 20, punch 5, ki 8–9 for 2 EP, wolf HP 65/bite 13–14, snake HP 35/strike 11–12, hit 32 frames, knockback 0.6 px/frame, ki projectile spawn/speed/cadence. Damage formula inferred (uniform over observed values) |
| Dialogue and scenes | Five connected maps, three story scenes, ROM text, portraits, banners, door changes, cutscene scripts. `verify_story.mjs` 34/34; Goku scene 1,850 frames compared with mGBA, 1,645 exact, rest within a blink (`docs/DIALOGUE_AND_SCENES.md`) |
| Modern view | Undistorted camera, modern text, life bars, menus, gamepad, improved art (14 repainted still pictures, 807 smoothed). `verify_modern.mjs` 11/11, 60 fps at 1080p (`docs/MODERN_VIEW.md`) |
| Classic view | `?dev=1`: pixel-exact original picture and frame-exact text. `verify.mjs` 14/14 PASS |
| Sound | Own player byte-exact on 44/44 songs (133,961 ticks); clean 48 kHz mix; music per map, scene, fight, text and menu sounds; volumes. `verify_sound.mjs` 18/18 (`docs/SOUND.md`) |
| Looks and rocks | Wider outdoor view, traced characters (879/880 inside limits), solid breakable rocks with drops (`docs/MODERN_VIEW.md`) |
| Godot | 4.7.2-stable portable, hash-pinned, launched via `tools/run_godot.py` with user data kept in `.build/` (`docs/GODOT.md`) |
| Local models | Pass: TripoSR (mesh, 3.2 GB peak) and FLUX.2-klein-4B NF4 (concept, 5.7 GB peak). TripoSG rejected (Hunyuan EU territory exclusion in its code). Synthetic inputs only |
| Tests | 94 Python (`python -m unittest discover -s tests`) and 48 JavaScript (`node --test prototype/tests/*.test.mjs`) pass, synthetic fixtures only |
| Art direction | Art sources picked by the owner (D057); the modern view as a whole is proposed only (D061) |

Review: [docs/SOUND.md](docs/SOUND.md), [docs/MODERN_VIEW.md](docs/MODERN_VIEW.md), [docs/DIALOGUE_AND_SCENES.md](docs/DIALOGUE_AND_SCENES.md), [docs/MODEL_AUDIT.md](docs/MODEL_AUDIT.md), [docs/GODOT.md](docs/GODOT.md), [docs/TRACK_A_REPORT.md](docs/TRACK_A_REPORT.md), [docs/RUNTIME_Z2A6.md](docs/RUNTIME_Z2A6.md), [docs/PROTOTYPE_REPORT.md](docs/PROTOTYPE_REPORT.md). Local evidence (ignored): `reviews/prototype-e/`, `reviews/prototype-d/`, `reviews/prototype-c/`, `reviews/b0/`, `.build/b0/`, `reviews/prototype-a/`, `.build/prototype/verify/`, `.build/a6/`, `assets/original/runtime/ki_projectile/`.

Open items: Chi-Chi's unexplained turn after the Goku scene; the inferred items in `docs/DIALOGUE_AND_SCENES.md`; the damage formula; snake strike reach and hurt time; game over/EXP; the Select Game NEW GAME behaviour with a `.sav` (low priority).

Next: saving, title menu and true opening, then scene by scene in story order.
