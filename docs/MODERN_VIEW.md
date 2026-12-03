# The modern view (Track D)

Status: **built and checked locally. Waiting for owner review.** Decisions: D055–D061.

The story, texts, maps, walking speed, damage and character designs are the game's own. How they are shown is new.

## Run it

```powershell
python tools/serve_prototype.py     # then open http://127.0.0.1:8765/prototype/
```

| Action | Keyboard | Gamepad |
|---|---|---|
| Move | Arrows or WASD | Stick or D-pad |
| Punch, talk, next text | Z, J, Space or Enter | A |
| Ki blast; hold during text to go faster | X or K | B |
| Pause | Esc or P | Start |
| Skip a scene | Hold Esc | Hold Start |

Add `?dev=1` to the address for the classic view: the original GBA picture, the frame-exact text boxes and door timing, and the debug numbers.

## What changed

| Part | Now |
|---|---|
| Camera | No perspective, 45° tilt, height corrected. Flat ground and standing things both keep the shape they were drawn with |
| Shadows | Trees and houses keep their painted shadows. Only characters and loose objects cast a new one |
| Tree tops | Turn see-through around Gohan |
| Window | Fills any common shape. Always 160 game pixels high; wider windows show more to the sides |
| Text | Wide panel, large portrait, name tag, Nunito font (OFL-1.1, stored locally), 3 speeds plus instant, fast-forward, skip, history |
| Life bars | Portrait with slanted bars; enemy bars and damage numbers after a hit |
| Doors | A circle closes on the player and opens again |
| Motion | Drawing is blended between game steps. Rules still run at the game's own rate |
| Pause menu | Text speed, volumes, HD or pixel art, screen shake, history, choose start |

## The art

| Picture | Source | Why |
|---|---|---|
| Outdoor maps (Z2A1, Z2A6, Z2A7), with houses | C: local repaint of still pictures | Best houses |
| 5 portraits | C, starting from way B's lines | Close to the faces, with clean lines |
| Rooms, all sprites, doors, loose objects | A: smoothing, plain code | The full-room repaint missed the limits. Sprites may not be repainted frame by frame |
| Carpet in Z2A20 | MMPX | Smoothing turned its octagons into diamonds |

- Way B (RealESRGAN anime, BSD-3-Clause) is not used directly: it added scribbles to wood floors and damaged Gohan's face in motion.
- Outdoors, a place where C is blurrier than A falls back to A.
- Limits were set before any result was seen: mean color distance ≤ 4.0, 99th percentile ≤ 12.0, outline match ≥ 0.90, silhouette match ≥ 0.97. All 14 C files and all 821 A files are inside.
- Final set: 821 pictures (14 C, 807 A). Two runs gave the same files: combined SHA-256 `8f73e561cafda97679b3c56d2067b515803e612f1f104947280f476d31fa419a`.
- Everything ran on this PC. Nothing was uploaded.

Last build steps (`PY` = `.build/venv-ai/Scripts/python.exe -I`). The headers of the two tools list the earlier ones.

```
PY tools/ai/repaint.py apply house=3 portrait_043_b=1 portrait_060_b=2 portrait_063_b=2 portrait_066_b=2 portrait_073_b=3
PY tools/enhance_art.py check C --only "*"
PY tools/enhance_art.py final
PY tools/build_hd_assets.py --art .build/prototype/art/final
```

## Track F: wider view, smoother characters, solid rocks

| Part | Now |
|---|---|
| Outdoor view | 224 game pixels high instead of 160. Rooms stay at 160 |
| Characters, props, items | Way V: their own pixels traced as smooth shapes at 8x, plus a thin dark rim. Plain code, no model |
| Walls | The player has the game's own body: 16 x 8 pixels (measured) |
| Rocks | Block the way. Break after 1 or more punches, as the ROM says. Ki shots do nothing to them |
| Drops | Food and ki items, only when life or ki is below the maximum (ROM script) |

- Final art set: 908 pictures (14 C, 15 A, 879 V). Combined SHA-256 `be3680b36ef54a86f6e5dcd3e753b621fed339f2d523ce01ae0caf6c7958a32f`.
- Every rock a player can reach on Z2A6, Z2A7 and Z2A1 was checked in the browser: it blocks, and it breaks after its exact number of hits.
- Inferred: rocks return when you re-enter a map. Ours: you slide round corners that stick out by up to 5 pixels.
- Item pictures need `python tools/extract_items.py`.

Checks after Track F: verify 14/14, story 34/34, modern 11/11, sound 18/18, 94 Python and 48 JavaScript tests, 60 fps on all 5 maps at 1920×1080.

## Checks (Track D code)

| Check | Result |
|---|---|
| No distortion: effects off, raw pixels, against the flat game picture | Z2A1, Z2A6, Z2A7: 100%. Z2A20: 99.97%. Z2A21: 99.99%. Limit 99% |
| Same story: played, fast-forwarded, skipped and classic end in the same state | PASS |
| Text fits: every page at 1280×720, 1920×1080, 2560×1080, 1024×768 | PASS |
| `verify_modern.mjs` | 11/11 |
| `verify.mjs` (game rules) | 14/14 |
| `verify_story.mjs` (ROM data, classic mode) | 34/34 |
| Unit tests | 79 Python, 27 JavaScript |
| Speed at 1920×1080 (Intel graphics, headless Edge) | 60 fps on all 5 maps, 600 frames each, no frame over 25 ms |
| Page load | 12 of 12, about 1.3 s each |

Not tested: a real gamepad, and browsers other than Edge.

## Known limits

- Speaker names that the text does not give (such as Chi-Chi) come from a small table: **proposed**.
- The command `post16` in one character's script (sprite 33) is not understood. None of our starting points reaches it.
- No saving, no maps beyond these five. Sound was added later: [SOUND.md](SOUND.md).
