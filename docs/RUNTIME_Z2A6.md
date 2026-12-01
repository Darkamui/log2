# Z2A6 runtime evidence (East District 439, map 12)

Closes the Gate 1B runtime blockers recorded in PROGRESS.md: an outdoor Z2A6 scene with Gohan and wolves on screen at once, a full layered screen comparison, animated-tile timing, and animation cadence. Everything below ran on ALFE Rev 0 (SHA-256 `6e6c370c…6ff75`, unchanged before and after every run) inside a headless mGBA 0.10.5 core. The ROM image is never patched. Emulator RAM is written only where the text says so.

Labels used: **observed** means measured in the emulator, **inferred** means reasoned from observations or decompiled code, **placeholder** means not ROM-true.

## 1. Harness

| Piece | Path | Notes |
|---|---|---|
| Headless core | `tools/mgba_probe/log2probe.c`, `CMakeLists.txt` | libmgba 0.10.5 (`third_party/mgba-0.10.5`, tag 0.10.5, commit `26b7884b…`), static, no frontends. It is driven over a line protocol on stdin/stdout: `rom`, `loadstate`, `savestate`, `run N KEYS`, `read`, `write`, `ioregs`, `layers`, `shot`, `trace`. |
| Python client | `log2re/probe.py` | Class `Probe`. Qt `.ss0` savestates (PNG with a `gbAs` chunk) are unwrapped by `log2re/savestate.py`, because the core is built without libpng. |
| PNG codec | `log2re/png.py` | Stdlib only. Used by the comparison and asset tools. |

Build (VS 2026 + CMake, local):
```powershell
cmake -S tools/mgba_probe -B .build/mgba-headless -G "Visual Studio 18 2026" -A x64
cmake --build .build/mgba-headless --config Release --target log2probe
```

Rejected alternatives, with reasons:

| Alternative | Why rejected |
|---|---|
| Patching the debug menu into the ROM | It modifies ROM code, which is forbidden. |
| Driving the Qt frontend through Lua | Not deterministic, timing is tied to the window, and the run is hard to repeat. |
| Full mGBA build with epoxy/GL | Not needed, and the configure step failed on epoxy. |

## 2. Reaching Z2A6 without touching the ROM (inferred mechanism, observed result)

Ghidra 12.2 decompiled four door functions (ARMv4T, no autoanalysis) from seeds in `tools/gate1b_ghidra/door_seeds.tsv`. Interpretation:

- `MapTrigger_CreateDoorWarp` (`0x0800C232`) copies the facing nibble of the record into object `+0x10`. It also copies a direction mask from the table at `0x083ED1B4` (`[0x80 Down, 0x40 Up, 0x20 Left, 0x10 Right]`) into `+0x11`.
- `MapTrigger_DoorWarp_Poll` (`0x0800C1AC`) fires when the held-key word `*(u16*)(*(int*)0x0300229C + 0x12) & obj[0x11]` is non-zero and the player overlaps the rectangle at object `+4..+0xB`. It then calls `Map_Load` (`0x0800C584`) with zone = `rec[0x11]`, area = `rec[0x12]`, variant = `rec[0x13]` and arrival = `rec+0x14`. Here `rec` = `*(obj+0x14)`.

Method (`tools/make_z2a6_states.py`):
1. Start from the owner's Z2A21 capture, `reviews/1B/gohan-outside-02.ss0`.
2. Copy the live door record into unused, zero-filled EWRAM at `0x0203F800` and set zone 2, area 6, variant 1, arrival (280, 300).
3. Point door object `0x02031EF8` at that copy and stretch its rectangle to (0, 0, 2000, 2000).
4. Hold UP. The game's own code performs the map load.

The zone bytes at `0x03002080` read `020601` afterwards (observed).

```powershell
python tools/make_z2a6_states.py            # writes .build/log2re/states/z2a6-*.raw
```

| State | SHA-256 (two runs, byte-identical) | Content |
|---|---|---|
| `z2a6-arrival.raw` | `ac6d740f…9820` | After the map load |
| `z2a6-free.raw` | `ffd8ed1b…62b7` | Arrival dialogue dismissed, player controllable |
| `z2a6-wolf.raw` | `c119268c…73c1` | First wolf on screen |
| `z2a6-wolves-visible.raw` | `2b8c75e6…0e26` | Gohan and both wolves on screen, camera (121, 324) |

The ad hoc states from the first exploration session are kept in `.build/log2re/states/adhoc/`. Their arrival state is byte-identical to the canonical one. The later states differ only in input timing.

## 3. Layered screen comparison (observed)

```powershell
python tools/compare_z2a6_layers.py .build/log2re/states/z2a6-wolves-visible.raw --advance 1 --out .build/log2re/compare_z2a6/z2a6-wolves-visible
```

The tool turns OBJ off, captures the frame, and rebuilds the frame from the Gate 1B layer PNGs plus the live animated tiles in VRAM. A pixel is counted as a mismatch when any channel differs by more than 8.

| Capture | Mismatched pixels |
|---|---|
| z2a6-free at +1, +8, +24 and +64 frames | 0 / 38,400 |
| z2a6-wolves-visible (ad hoc and canonical) | 0 / 38,400 |
| Before the animated-tile overlay was added | 127 |

Findings:

- **Camera.** Camera = BG0 scroll. The exported layer PNGs are already in world coordinates. Hardware scroll for BGn = camera + 64·n (mod 512), because the BGs are ring buffers. Using hardware scroll per layer produced about 30,000 mismatches, which is how this was found.
- **Draw order.** Back to front: BG3, BG2, BG0, OBJ, BG1. BGCNT priorities are 3/1/3/3 and all layers are 8bpp with char base 0.
- **Blending.** BLDCNT `0x1040`, BLDALPHA `0x1010`. No BG is a first target, so blending applies only to semi-transparent OBJ.
- **Palette expansion.** `(v << 3) | (v >> 2)`, which matches mGBA. `v*255/31` broke exact matches.

## 4. Animated tiles (observed)

- Slots 893–895 are used on layer 3 only, at 226 tilemap placements.
- There are 2 phases, and each phase lasts **20 frames**. This comes from tracing VRAM at `0x06000000 + 893·64`; a 4bpp assumption showed no change, which is how the 8bpp layout was found.
- The live VRAM bytes equal the Gate 1B phase `.bin` files exactly.

## 5. Actors (observed unless marked)

Player object pointer: `0x03001FA8`. Field offsets: `+0x10` facing (0 down, 1 up, 2 left, 3 right), `+0x14` animation frame, `+0x40/+0x44` screen position (= OAM top-left), `+0x48` sprite record (`0x082A1470` for sprite 57), `+0x4C` current group pointer. Groups start at record `+0x4C` and are 0x10 bytes each.

**Gohan (sprite 57)**

| Behaviour | Measurement |
|---|---|
| Animation groups | idle 0; walk 1 (4 frames × 8 ticks); attack A = group 6 (4 × 4 ticks); ki B = group 5 (8, 16 ticks); hit reaction = group 3 (*inferred* from the sheet label) |
| Walk speed | 1.25 px/frame: 56 px in 46 frames, alternating 2 px and 3 px every 2 frames |
| Anchor | Anchor = OAM − descriptor (X, Y). Descriptors are (0, −24) for 16×32 frames and (−8, −24) for 32×32 frames. Spawn anchor ≈ (280, 284) |
| Camera follow | Camera = anchor + (8, 0) − (120, 80), clamped to the map |

**Wolf (sprite 146, stat 17)**

| Behaviour | Measurement |
|---|---|
| Spawns | (184, 360) and (384, 328) |
| Animation groups | idle 0; walk 1 (8 ticks per frame, ≈1.2 px/frame); bite 6 (4 × 4 ticks) |
| Behaviour cycle (one 660-frame trace in `.build/log2re/wolf_trace.json`) | idle → approach → bite → retreat (≈37 px over 36 frames, still facing the player) → idle |
| Player knockback | ≈0.75 px/frame while the idle player is bitten |
| HP | **Placeholder.** Stat 17 is not decoded |

**Collision.** 256×256 bits, one bit per 8×8 cell, stored as `word[8*ty + (tx>>5)]` bit `(tx & 31)`. A set bit means walkable (observed format). The foot probe the prototype uses, anchor + (3..12, 5), is *inferred*. The projectile mask uses the same layout, where a set bit means shots pass.

All numbers are collected in `prototype/data/runtime_truth.json`, each tagged with its status.

## 6. Still unknown

- The snake sprite is not extracted; snakes are absent from the prototype.
- The ki projectile graphic is not extracted; a placeholder orb is used.
- Wolf HP and damage values (stat 17) are not decoded.
- Exact hit-reaction timing and invulnerability frames are not measured.
- The Select Game screen shows NEW GAME when a `.sav` is present (low priority).
