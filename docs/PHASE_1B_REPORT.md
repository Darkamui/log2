# Phase 1B report — original reference extraction

Date: 2026-11-30, America/Toronto. Command timestamps use UTC (2026-12-01).

## 1. Verdict and scope

**PARTIAL — Gate 1B only; independent review required.** Original reference extraction and repeatability checks pass for the selected records. Emulator validation is incomplete for the selected environment/enemy and for animation timing. This is not approval to start Gate 2.

Selected reference candidates:

| Reference | Exact selection | Extracted coverage |
|---|---|---|
| Gohan | Opening child Gohan, black hair; sprite ID **57**, record file offset **0x2A1470**. mGBA player record agrees. | 200 descriptors, 18 group slots, 14 nonempty groups, four directions; 160 unique RGBA images |
| Enemy | Brown Wolf, sprite ID **146**, record offset **0x3A5BA0**; selected map uses stat entry **17**, initial AI state **74** | 56 descriptors, seven group slots, four nonempty groups, four directions; 53 unique RGBA images |
| Environment | Map index **12**, zone **2**, area **6**, variation index **0** (runtime variant 1); East District 439 forest/cliff/path area; variation header **0x6966E0** | Four tile layers, 584×536 map bounds, 254 static tile slots plus three animated slots; two animation phases; four decorations; 18 entity/trigger records |

Selection is for reference review, not approved remaster art direction. The outdoor map and wolves were identified from ROM records and reconstructed images; they were **not observed together in mGBA**. Gohan was observed in home maps, including Z2A21 and Z2A22. Capture filenames such as `gohan-outside-02` were navigation intentions, not evidence of an outdoor location; captured map-state bytes identify Z2A21.

No remastered assets, gameplay implementation, ROM modifications, header overrides, substitute ROM downloads, paid generation or asset uploads occurred.

## 2. Environment, tools and licenses

Windows/PowerShell; Python **3.14.6**, reused Pillow **12.3.0**, .NET SDK **10.0.302**, x86 Desktop Runtime **10.0.10**. Tool locks: `tools/gate1b-locks/toolchain.json`, `tools/gate1b-requirements.txt`, and the existing Gate 1A locks.

| Tool | Pin / actual use | License and practical limit |
|---|---|---|
| [Arefu/Legacy](https://github.com/Arefu/Legacy/tree/514d7e07f4ac65365b063a0c780b2b69e51e8f9f) | `514d7e07f4ac65365b063a0c780b2b69e51e8f9f`; compiled DBZKit libraries called by the read-only extractor; upstream AI decoder executed | No repository-wide license found; JCALG1 component MIT is not a license for the whole repository. Clones/binaries remain local; wrapper references separately obtained binaries. |
| [DragonByteZ](https://github.com/spicybung/DragonByteZ/tree/b2691209fa873cc0c1d7aa9cdea7c1da4430afe4) | `b2691209fa873cc0c1d7aa9cdea7c1da4430afe4`; Gate 1A build/compatibility evidence reused | Original code MIT; bundled GPL/LGPL components. Not represented as an independent Gate 1B asset decoder. |
| [REA](https://github.com/morluto/rea/tree/1fd22f9783c4fa23dffbd1ff59dff7f060242c52) | `1fd22f9783c4fa23dffbd1ff59dff7f060242c52`, package 7.0.0; cloned and inspected, **not installed/built/executed** | MIT plus component notices. Windows Ghidra provider rejects raw ARM; package also requires a newer Node than installed 24.18.0. See diagnosis below. |
| [Ghidra 12.2](https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.2_build) | Official portable release, SHA-256 `2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67`; headless Java scripts executed using existing Android Studio JBR OpenJDK 25.0.2 | Apache-2.0 plus bundled notices. Downloaded under `.build/`; no system install. Ghidra created its normal per-user preferences/cache. |
| mGBA | **0.10.5**, commit `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`; local boot, inputs, screenshots, saves and memory capture; process then closed | MPL-2.0 plus component notices. Subsequent verification reads captured memory offline. |

Ghidra import uses **ARM:LE:32:v4t**, little-endian ARMv4T, ROM memory mapped at **0x08000000**, known Thumb engine entry points, and concrete direct-call targets bounded below 0x08030000. The generic program image-base property remains zero; the ROM memory block and all cited functions are at 0x08xxxxxx. Exact instruction bytes and addresses accompany decompiled interpretations. Research labels are not recovered original debug symbols or original C source.

## 3. Input and integrity

- `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`
- 8,388,608 bytes; title `DBZLGCYGOKU2`; game code `ALFE`; revision 0; valid header complement/fixed byte.
- SHA-256 before and after: **`6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`**.
- SHA-1: `18e0715dec419f3501c301511530d2edcd590f8b`.
- Evidence: `reviews/1B/rom-before.json`, `reviews/1B/rom-after.json` and their adjacent command records. Extractor independently checks this SHA-256 before and after each operation.
- Ghidra reads an identical local copy `.build/gate1b/ALFE.gba`. This avoids a Windows batch-launch parsing failure on parentheses in the original filename. Its bytes/hash match the original; no header or code changes.

## 4. Commands and observed results

Complete repeat instructions: [GATE_1B_REPRODUCIBILITY.md](GATE_1B_REPRODUCIBILITY.md). `tools/gate1a_command.py` records exact argv, cwd, UTC start, exit code and elapsed seconds next to each log. These operations were actually executed:

| Operation | Actual command / key arguments | Result and local log |
|---|---|---|
| Build wrapper | `dotnet build tools/gate1b_extract/Gate1BExtract.csproj -c Release -o third_party/gate1a-alfe/Legacy/DBZKit/Build/Release` | Exit 0, no warnings/errors; `extractor-build-09.log` |
| Gohan / wolf export | `Gate1BExtract.exe ROM OUTPUT sprite 57` / `sprite 146` | 200/200 and 56/56; repeat logs `repeat-gohan.log`, `repeat-wolf.log` |
| Environment export | `Gate1BExtract.exe ROM assets/original/gate1b/map_012_v0 map 12 0` | Exit 0; four supported layers, 18 entity/trigger records; `map12-final-extract.log` |
| Contact sheets / independent frame decoding | `python -B tools/gate1b_refs.py sprites assets/original/gate1b/characters references/gate1b/characters 57 146` | Exit 0; zero mismatched pixels across all 256 descriptors; `sprite-reference-final.log` |
| Independent tile reconstruction | `python -B tools/gate1b_refs.py map assets/original/gate1b/map_012_v0 references/gate1b/map_012_v0` | Exit 0; zero missing tile IDs; zero differences against Legacy's four layers and composite; `map-reference-final.log` |
| Enemy AI | `python -I third_party/gate1a-alfe/Legacy/src/DBZLOG2/tools/dump_enemy_ai.py ROM reviews/1B/enemy-ai.txt` | Exit 0; stat 17 starts at AI 74; reachable attack is MeleeStrike with animCount 1; `enemy-ai-dump.log` |
| Native analysis | `analyzeHeadless.bat ... -processor ARM:LE:32:v4t -loader-baseAddr 0x08000000 -preScript Gate1BSeed.java ... -postScript Gate1BExport.java ... -noanalysis` | Successful bounded engine/state export: 151 functions; animation export: 155 functions, with overlap. Zero decompiler failures in each final export. `ghidra-states.log`, `ghidra-animation-callbacks.log`, final-export logs |
| Dispatch and uncapped enumeration audit | `python -B tools/gate1b_native.py .build/gate1b/ALFE.gba reviews/1B/gohan-outside-02-iwram.bin assets/original/gate1b/characters reviews/1B/native-metadata` | Exit 0; 61 state-table entries, 99 unique callbacks; uncapped descriptor counts agree; maximum lengths 5 for Gohan and 4 for wolf; `native-metadata.log` |
| Code-derived sequences | `python -B tools/gate1b_sequences.py references/gate1b/characters references/gate1b/characters .build/gate1b/ALFE.gba` | Exit 0; 60 Gohan and 16 wolf direction sequences; `code-sequences-02.log` |
| Offline mGBA check | `python -B tools/gate1b_runtime_check.py reviews/1B/gohan-outside-02 assets/original/gate1b/characters/sprite_057 references/gate1b/runtime_gohan` | Active Gohan group 0/down/frame 0 matches OAM/VRAM indices exactly; all 23 used RGB555 colors match. Screen crop has 48 differing opaque pixels of 344; not a full visual pass. `runtime-memory-check-final.log` |
| Synthetic tests | `python -B -m unittest discover -s tests -v` | **13 pass**: nine Gate 1B tests plus four existing tests; `reference-tests.log` |
| Fresh extraction / manifest | `python -B tools/gate1b_manifest.py` after re-export to `reviews/1B/repeat/` | All **564** selected source files identical by SHA-256; `repeat-validation.json`, `manifest.log` |

Compatibility is established for this exact ALFE revision/hash. Offsets and callbacks are not claimed to support other regional/revision ROMs. No unsupported profile was forced.

## 5. Evidence and confidence

All images, palettes, raw bytes, captures, native disassembly/decompilation, and third-party material remain **local and ignored**. The tracked registry contains metadata only, status `extracted`, never `reference_approved` or `verified`.

| Local path | Evidence |
|---|---|
| `assets/original/gate1b/characters/sprite_057/` and `sprite_146/` | Original indexed PNGs, decoded tile bytes, descriptors, pivots, flip flags, ROM resource offsets and source manifests |
| `assets/original/gate1b/characters/*_palette.rgb555le.bin` | Exact 256-entry OBJ/BG palette words, including otherwise unused bit 15; displayed RGB555 ignores that bit |
| `references/gate1b/characters/sprite_057/` and `sprite_146/` | All groups labelled at native size and 3× nearest-neighbor; empty groups explicitly shown; four direction slots; independent indexed reconstructions, RGBA hashes, alpha bounds, palette usage and shared 32×32 anchor canvases |
| Same roots, `sequences/` | 72 array-order APNG previews in total. **120 ms/descriptor is illustrative**, not game timing |
| Same roots, `code_sequences/` | 76 APNGs plus exact update-call run lengths and conditional notes from inspected native handlers. Preview rate is nominal 60 calls/s; runtime cadence has not been measured |
| `assets/original/gate1b/map_012_v0/` | Raw layer tilemaps, map header, original layers, atlas banks, delta-decoded tile IDs, collision/projectile bitmaps, decorations, entity/trigger coordinates and all animated tile phases |
| `references/gate1b/map_012_v0/source_vs_reconstructed_native.png` and `_2x.png` | Labelled **Legacy export versus independent reconstruction**. These are not emulator-versus-map comparisons |
| Same map reference root | Native/4× tile sheets, all animation phases, original palette labels, layer composites, decoration composite, labelled entity coordinates, collision overlay and validation JSON |
| `references/gate1b/runtime_gohan/` | ROM frame versus captured OAM/VRAM versus screenshot crop, with explicit mismatches and memory hashes |
| `reviews/1B/native-states/`, `native-animation/`, `native-metadata/` | Machine instructions with bytes/addresses, decompiled interpretations, dispatch tables, callback seeds and descriptor completeness audit |
| `reviews/1B/artifact-manifest.json` | SHA-256 inventory of the selected extraction/reference/native evidence bundle |
| `reviews/1B/controller-commands.jsonl` | Earlier emulator input sequences and capture labels; capture script only reads game memory and supplies normal inputs |

Selected evidence manifest: **1,684 files**, manifest SHA-256 `be46794c7d102957773d50cde0a494e20efa2063a19428f0d4f17093f70d3f3a` (`manifest-final.log`). The 564-file fresh-extraction comparison covers the two selected sprite folders and selected map folder; shared palette files are additionally inventoried.

**Observed from ROM/code:** the renderer selects `direction_pointer + 12 × frame_index`; direction order is down/up/left/right. Walk uses four frames at eight update calls each; the idle rule selects frame 1 when `(counter & 255) > 240`; wolf melee uses group 6 with four calls per frame and dispatches onward at call 16. Other sequence files retain handler addresses and conditions. Conditional Ki continuations and costume/action reachability are not treated as unconditional loops.

**Observed from memory:** the captured player points to Gohan record 0x082A1470, with matching active tile indices and palette colors. This also helps resolve animation-state instance pointers into ROM relative vtables. It does not prove every state is reachable for this costume.

**Observed map metadata:** wolves at (184,360) and (384,328); stat index 17. Layer grids 32×32, 96×96, 96×96 and 128×96 tiles; camera bounds 584×536; full exported layer extent 832×704. Animated slots 893–895 have two preserved phases. Collision bitmap is 256×256 bits, set bit means walkable, corroborated by the native collision routine. Entity counts include three variation-specific triggers missing from the initial export and included in the final repeat.

**Unknown / unverified:** selected map/wolf runtime scene, map animation cadence, complete animation reachability and in-game tick cadence, semantic action names for several higher groups, and final layered screenshot equivalence. Unknown values stay null or explicitly unverified. Reference fidelity/runtime comparison is incomplete; remaster quality and final project scorecard are N/A.

## 6. Limitations, failures and alternatives

1. **REA is not an executable Windows raw-ARM route at this pin.** `src/ghidra/GhidraProvider.ts:761–785` permits raw 6502 but rejects other raw formats in Windows P0. Generic raw ARM documentation uses ARMv7/A32 assumptions; this is ARM7TDMI with ARM/Thumb code. Node requirement is `^22.23.4 || ^24.22.1 || >=26.12.1`, with `engine-strict=true`; installed Node is 24.18.0. No engine check was bypassed. **Executed alternative:** direct portable headless Ghidra with ARMv4T, bounded known Thumb seeds. A future REA adaptation would need tested processor/mode/platform support, not a renamed ROM or relaxed format guard.
2. **Initial broad Ghidra pass was rejected as evidence.** Launch attempts first hit Windows batch-path/parenthesis parsing and Ghidra's prohibition on dot-prefixed project path elements. After resolving those, whole-ROM autoanalysis followed asset data and encountered ARM/Thumb context conflicts. It was terminated. A first bounded script still made redundant conflicting context writes. The corrected script sets the bounded Thumb context once, follows known functions/direct calls, and disables broad autoanalysis. Final successful logs have no script errors; Ghidra exit 0 alone was not used as proof because it can coexist with script errors. Initial logs are retained.
3. **Runtime validation remains partial.** Automated controller navigation did not reach Z2A6 with the chosen wolf. The owner requested a code-first workflow; playthrough was stopped and mGBA closed. Existing captures were reused offline. Foreground occlusion is visible in one room sample; the final chosen comparison still has 48/344 opaque-pixel differences and its full cause is not resolved. Matching VRAM/palette is not a substitute for a complete composited-scene comparison.
4. **Animation precision has boundaries.** All descriptors and all direction arrays are exported. Native rules provide exact handler-update counts for the rendered sequences, but state interrupts, input conditions, scene scripts and hardware-frame cadence need bounded runtime traces. The 250 ms map-animation preview is illustrative; map phase timing remains null. Fractional APNG duration initially exceeded Pillow's format numerator limit; using exact rational durations fixed it (`code-sequences.log` then `code-sequences-02.log`).
5. **Independent decoding is partial independence.** Python independently untiled/colorized sprite bytes and rebuilt maps from tilemaps, but compressed resources were decoded by Legacy. Two renderers agreeing does not independently prove the decompressor or unseen runtime effects. Existing mGBA memory provides a narrower independent check for Gohan.

Smallest runtime input, if already available: a local mGBA state saved in **Z2A6, runtime variant 1**, with a wolf visible. It can be checked by a bounded scripted capture/trace. No manual screenshot collection is needed. If no such state exists, the technical alternative is a separately reviewed mGBA/libmGBA harness that invokes the game's scene-loading path in a controlled runtime fixture. The upstream debug-map route requires a ROM patch and was not used. No owner action is required merely to reproduce the current extraction bundle.

Effort/cost: existing command records cover at least 01:12:27–02:01:17 UTC, about 49 minutes before final documentation; this is a recorded interval, not measured focused labor. At that checkpoint 72 logged commands totalled 343.567 tool-seconds, excluding unwrapped commands, controller waits and analysis startup/termination gaps. Human time and complete agent time were not separately measured. No paid service calls or generation credits. Rejected approaches and manual corrections are described above; no output art was manually retouched.

## 7. Recommendation and stop

**Recommend reviewing this partial reference bundle, then closing the remaining Gate 1B runtime-validation gaps with a bounded scripted mGBA check before approving Gate 2.** Keep ROM/code extraction as the primary source and emulator evidence as targeted validation.

Please share this report for independent review. Gate 1B remains unapproved; no extraction-to-art transition, remaster generation or gameplay work is authorized by this report.
