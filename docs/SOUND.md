# Sound (Track E)

Status: **built and checked locally. Waiting for owner review.** Decisions: D062–D066.

The prototype now plays the game's own music and sounds. The notes, instruments, volumes and timing come from the ROM. The sound is cleaner than on the GBA.

## Use it

```powershell
python tools/extract_sound.py       # once: about 80 seconds, 219 MB in .build/
python tools/serve_prototype.py     # then open http://127.0.0.1:8765/prototype/
```

- Browsers block sound until you press a key or click.
- Volumes: pause menu, **Music** and **Sounds**.
- Without the files the game runs silently.

The audio files are game content. They stay in ignored folders and are never uploaded.

## How it was made

1. **Copy the player.** `log2re/sound.py` is our own version of the game's music player. The format facts come from `third_party/Legacy/DBZKit/Audio-Notes.md` (no license, so facts only, no code).
2. **Prove it.** `tools/compare_sound.py` plays each song in the emulator and compares every byte with ours.
3. **Make it clean.** `log2re/sound_clean.py` plays the same notes at 48 kHz stereo. It drops the GBA's 8-bit rounding and rough resampling.
4. **Play it.** `prototype/src/sound.js` (Web Audio) plays the files. `prototype/src/sounds.js` says which sound belongs to what.

## Proof

| Check | Result |
|---|---|
| Our player against the emulator | **44 of 44 songs: 133,961 ticks, 0 different** (51.5 minutes) |
| Clean version against the game, below 2.5 kHz, 5 songs × 5 places | Match 0.994–0.998 (1 is perfect), same loudness within 1%, no drift |
| `verify_sound.mjs` | 18/18 |
| `verify.mjs` / `verify_story.mjs` / `verify_modern.mjs` | 14/14, 34/34, 11/11 |
| Unit tests (made-up data) | 91 Python, 39 JavaScript |
| Speed at 1920×1080 with music on | 60 fps on all 5 maps, 600 frames each, no frame over 17.2 ms |

```
python tools/compare_sound.py --rom .build/gate1b/ALFE.gba --state .build/log2re/states/scene/z2a20-in.raw --frames 4200
node prototype/verify_sound.mjs
```

## Which music

| Place | Song | Source |
|---|---|---|
| Z2A6, Z2A7 (forest) | 30 | Map table |
| Z2A20, Z2A21 (houses) | 10 | Map table |
| Z2A1 (village) | 30; 25 in one part of the story; 18 much later | Script in the map table |
| Two story scenes | 43 and 25 | Scene scripts |

You hear 30 and 10. Songs 18, 25 and 43 are ready, but the scenes that start them lead out of the prototype, or need later story flags.

Songs change while the screen is dark, as in the game. A song that is already playing goes on.

## Which sounds (observed in the running game)

| What happens | Sound |
|---|---|
| Punch | 37 or 38 |
| Hit, on either side | 34, 35 or 36 |
| Bite | 37 or 38, plus the hit sound if it lands |
| Enemy defeated | 32, together with the hit |
| Ki shot | 13 or 14 |
| Ki button without ki | 19 |
| Ki shot that misses or hits a wall | None (4 directions tried) |
| Closing or turning a finished text page | 6 |
| Pause menu opens / closes | 48 / 49 |
| Scenes, talking, script doors, phone | The number in the scene's script |

Which of two or three variants plays looks random: **inferred**.

## ROM formats

| Table | Address | Size |
|---|---|---|
| Sound effects | `0x080E15B0` | 64 × 12 bytes: data, loop, length, rate |
| Songs | `0x081D4B2C` | 44 × 20 bytes: patterns, order, instruments, presets, tempo, speed |
| Note pitches | `0x087FC93C` | 120 numbers |

- The game mixes 15 channels, 8-bit, at 15,978 Hz.
- Pitch numbers overflow at 32 bits on very high notes. You can hear that, so we copy it.
- Effect 2 jumps to a place in the order list. That is the loop point.
- The game does not clear a channel's effect memory between songs. The comparison clears it first, so each song starts the same way.

## What is ours (proposed)

- Cut notes fade for 3 ms, so they do not click.
- Songs crossfade for 0.6 s.
- Music is quieter under the pause menu.
- Fight sounds come slightly from the left or right. The game plays them in the middle.
- Moving in the menu uses the text sound (6).
- Default volumes: music 70%, sounds 80%.

## Known limits

- Song 43 never repeats exactly: its vibrato drifts. We loop at the first place where everything else repeats.
- 8 of the 64 sounds loop in the game. None is used here, so each plays once.
- No level-up or item sounds: the prototype has no levels or items.
- Decoded songs use up to about 250 MB of memory (two are kept). The files could be packed smaller later.
- Not tested by ear by anyone but the owner. Not tested: real gamepad, browsers other than Edge.
