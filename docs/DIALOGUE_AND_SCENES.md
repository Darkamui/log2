# Dialogue and scene changes (Track C)

Status: **built and checked locally. Waiting for owner review.** Decision: D050–D054.

The prototype now plays real story moments from the game. The text, the order of events, the timing and the pictures come from the owner's ROM. This file says how each part works and how sure we are about it.

Words used below:

- **Observed**: measured in the running game (headless mGBA) or read from the ROM and matched to the running game.
- **Inferred**: fits everything we saw, but not proven.
- **Unknown**: seen, not explained.
- **Proposed**: our own choice, not from the game.

A "frame" is one GBA screen update (about 1/60 second).

## What you can play

Pick a starting point in the "Start" menu. The starting points are proposed. The real game has one long story.

| Start | What happens |
|---|---|
| Arrival in the forest | Fade in, place name, Gohan's thoughts |
| Phone call at home | Walk to the phone and press Z. The front door unlocks afterwards |
| Goku returns (go inside) | Walk into the house. The whole family scene plays |
| Forest, no story | Free play |

Five maps are connected: forest (Z2A6), forest west (Z2A7), village (Z2A1), square house (Z2A20) and round house (Z2A21). Exits to other maps show a short notice, because those maps are not in this prototype.

## How to run it

All outputs go to ignored folders. The ROM is only read.

```powershell
python tools/build_prototype_assets.py   # maps, sprites, scene data
python tools/extract_ui.py               # font, text boxes, portraits
python tools/extract_banner.py           # place-name strips
python tools/build_hd_assets.py          # 4x MMPX images for the remaster view
python tools/serve_prototype.py          # http://127.0.0.1:8765/prototype/
```

Checks:

```powershell
python -m unittest discover -s tests     # 76 tests, made-up data only
node --test prototype/tests/*.test.mjs   # 16 tests, made-up data only
python tools/make_scene_states.py        # rebuild the emulator starting points
python tools/compare_scene_bg.py         # map pictures against the emulator
python tools/capture_dialogs.py          # record the emulator (a few minutes)
cd prototype; node verify.mjs; node verify_story.mjs; node story_shots.mjs
```

To read the script of any map: `python tools/extract_scene.py ZONE AREA` (output contains game text, so it stays in `reviews/C/`).

## Results (2026-12-02)

| Check | Result |
|---|---|
| Map pictures, 9 camera positions on 5 maps | 0 wrong pixels in each |
| Text box and portrait, 4 scenes | 0 wrong pixels |
| Typing, 12 frames in a row, 4 scenes | 0 wrong pixels |
| Whole Goku scene, 1,850 frames | 1,645 frames fully equal. The rest differ only as listed under "Known differences" |
| `verify_story.mjs` | 34/34 |
| `verify.mjs` | 14/14 |
| Unit tests | 76 Python, 16 JavaScript |

The Goku scene check ignores one animated TV tile and allows up to 24 different pixels per frame. No frame is above that limit.

The emulator starting points are new files from one script. Ten of the 13 match the earlier hand-made ones byte for byte. The other three were saved at a different frame. All checks were run again on the new set.

## Text boxes (observed)

| Part | Rule |
|---|---|
| Font | ROM 0x0802CC64. Letter step = width + 1. Space = 4 px |
| Layout | Lines up to 144 px, 14 px apart, 4 lines per page. Byte 0x0B starts a new page |
| Box pictures | ROM 0x083EC9BC, four colours. The speaker number picks the colour |
| Portraits | ROM 0x083EC9D4, 64×64 |
| Opening | 6 growing frames: 1/4 to 7/8. First letter on the first full-size frame |
| Typing | One letter per frame. New letters fade through a short colour list |
| Next page or close | A or B works as soon as the **last line has started**. It does not wait for the end of the text |
| Page turn | Text clears on the press. The next page starts one frame later |
| Closing | Press frame, one more full frame, then 7 shrinking frames: 7/8 to 1/8 |
| Between boxes | Two empty frames. Script commands run after the first one and add their own time |
| Zoom | Box and portrait shrink together around the screen centre. Each hardware piece rounds on its own; the original view copies this exactly |
| L / R | Move the box up or down, 2 px per frame, between y = 34 and y = 126 |

## Triggers and scripts

Observed:

- A map has a list of rectangles. The game tests one point: the character's feet.
- Types: dialogue, script, door, map edge, save. Doors and edges need the right direction to be held.
- A trigger can ask for a story flag (set, not set, set and cleared later) or run a small script to decide.
- Scripts are bytecode. The prototype runs the **ROM's own bytecode** (`prototype/src/script.js`), not a rewrite. An unknown command stops with an error instead of guessing.
- Scripted walking: one frame in the walking pose, then 1 px per frame. A turn takes 2 frames. A gesture takes 64 + 1.
- No punching or ki in Z2A20 and Z2A21.

Inferred:

- How far the A button reaches when talking.
- When trigger conditions are looked at again after a map reload.
- The order in which triggers fire on the same frame.
- Facing during scripted diagonal walks.
- The extra frame after wait and camera-pan commands.
- Script flight speed (placeholder).
- Time between blinks, and collision with people and rocks.
- "No fighting indoors" for houses other than the two we saw. The flag in the ROM was not found.
- The box zoom for portraits on the left and for boxes with no portrait. Only right-hand portraits were measured.
- Dialogue triggers on the map behave as if the player stood up-left of the speaker.

Unknown:

- Bytecode command 130 and the `post16` operation.
- After the Goku scene, Chi-Chi turns left once, about 37 frames after the last box. No script line explains it. Not copied.

## Door changes (observed, frames since the door fired)

| Frame | Event |
|---|---|
| 1–31 | Fade to black while the player walks on |
| 31 | The map changes |
| 49 | The player appears |
| 52–82 | Fade in. The place name shows on the first lit frame |
| 82 | Player control |

The place-name strip shows only when the name changes. It stays 223 frames, then closes in 16.

## Known differences from the GBA

- **Page-turn flicker**: on one frame the GBA shows up to 24 px of half-erased letters. Not copied.
- **Blinks**: characters blink at random moments (up to 20 px).
- **TV tile**: one animated tile in the house can be in a different phase.
- **Status bar**: ours is a web page element, so it does not slide in.
- **Sound**: see [SOUND.md](SOUND.md).
- **Not included**: items, saving, menus, and story parts on other maps.

## Remaster view (proposed)

- Boxes and portraits use the 4× MMPX images. **Letters stay as ROM pixels**: upscaling turned small letters into different ones (t looked like l).
- The place-name strip stretches its edge columns over the wider screen.
- The box zoom is smooth instead of hardware-stepped. The timing is the same.

## Local evidence (ignored by Git)

`reviews/prototype-c/` (pictures, check results), `.build/log2re/dialogs/`, `.build/log2re/states/scene/`, `.build/prototype/verify/`.

ROM SHA-256 before and after: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.
