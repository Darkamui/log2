# Decision log

Current project baseline, 2026-11-30. Approval is explicit; technical observations do not approve a gate transition.

| ID | Status | Decision / rationale and evidence |
|---|---|---|
| D001 | Agreed scope | Asset-first prototype; defer full remake until repeatability is proven. `PROJECT.md`. |
| D002 | Proposed | Gohan, one enemy present in the chosen map, and a small mountain scene. Exact variant/map await reference evidence. |
| D003 | Proposed | HD-2D, Godot 4 and Blender master assets; compare baked sprites and live cel-shaded 3D before locking representation. |
| D004 | Adopted workflow | Codex implements, independent reviewer assesses evidence, owner approves transitions. Source ROM and franchise assets remain local and ignored. |
| D005 | Adopted safeguard | Use existing game-specific tools first; general reverse engineering only for diagnosed gaps. |
| D006 | Owner-selected input, 2026-11-30 | `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`, ALFE Rev 0, 8 MiB; SHA-256 `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`. Sole ROM input for Gate 1A. |
| D007 | Open | Art direction, resolution, camera, rig, paid generation budget and provider await evidence and owner approval. |
| D008 | Executed, 2026-11-30 | Pin Arefu/Legacy at `514d7e07f4ac65365b063a0c780b2b69e51e8f9f` and DragonByteZ at `b2691209fa873cc0c1d7aa9cdea7c1da4430afe4`; build fresh clones under `third_party/gate1a-alfe/`. Use installed .NET 10.0.302, x86 Desktop runtime 10.0.10, VS 2026/MSVC and CMake. Store new dependencies/builds under `.build/gate1a-alfe/`; lock NuGet graph. Evidence: restore/build logs. |
| D009 | Executed, 2026-11-30 | Call unmodified compiled DBZKit profile selection and Bulma game factory through a read-only helper, plus DragonByteZ's header command. Both accept the selected input. Do not invoke exports or asset decoders during Gate 1A. Evidence: `legacy-compatibility.log`, `dragonbytez-header.log` in the current review bundle. |
| D010 | Documented limitation, 2026-11-30 | DragonByteZ CMake references absent `tests/tests.cpp`; record default failure, build with `BUILD_TESTING=OFF`, and report that CTest has no tests. Rejected: inventing an upstream test suite, editing compatibility checks, or using the batch wrapper's cleanup/automatic launch. Legacy's 344 warnings remain visible. |
| D011 | Observed, 2026-11-30 | mGBA 0.10.5 boots the selected input to its LoG II title screen. Emulator state/save paths are isolated locally. No playable character/scene selected. Before/after ROM hashes agree. Evidence: `mgba-title.png`, `rom-before.json`, `rom-after.json`. |
| D012 | License finding, 2026-11-30 | No repository-wide Legacy license file found; JCALG1's MIT license applies to that component. DragonByteZ has MIT original source plus GPL/LGPL vendored code. Keep clones/binaries local; redistribution rights not established by this gate. |
| D013 | Proposed next gate, owner approval required | Gate 1A technical scope passes with documented coverage limits. Recommend a small Gate 1B reference extraction and emulator comparison using the selected input. No extraction or art generation is authorized until owner approval. |

Evidence root: `reviews/1A/alfe-20261130/`. Full command record and limitations: `docs/PHASE_1_REPORT.md` and `docs/GATE_1A_REPRODUCIBILITY.md`.

## Gate 1B authorization

- Owner reports independent project-director approval of Gate 1A and explicitly authorizes Gate 1B, including exhaustive visual references for one selected Gohan variant, one enemy and one representative environment. Gate 1B review remains pending; no remastered assets or later gate authorized.
- Commit and push of permitted project code/documentation/metadata is authorized. ROMs, copyrighted assets, emulator captures/saves and third-party clones must stay local and ignored. Existing remote: `https://github.com/Darkamui/log2.git`.

## Gate 1B findings and stop, 2026-11-30

| ID | Status | Decision / evidence |
|---|---|---|
| D014 | Selected for review | Opening child Gohan sprite 57, Wolf sprite 146/stat 17, map 12/Z2A6/variation 0. Gohan record confirmed in mGBA memory; wolves/spawns and map confirmed from ROM records. Outdoor runtime validation pending. No art-direction approval inferred. |
| D015 | Executed | Read-only pinned Legacy wrapper, independent Python rendering, descriptor audit, native/enlarged sheets and code-derived sequences. All 256 frames match independent decoding; all 564 selected source files reproduce byte-for-byte. |
| D016 | Owner-directed correction | Stop manual playthrough/screenshot navigation; derive references/metadata from ROM/code first. mGBA closed; reuse captured memory for bounded checks. Provisional capture names do not establish scene identity. |
| D017 | Executed alternative | REA pinned at `1fd22f9783c4fa23dffbd1ff59dff7f060242c52`, inspected only. Windows raw ARM rejected, generic ARMv7 assumptions unsuitable, installed Node below requirement. Use portable Ghidra 12.2 directly with ARMv4T/Thumb seeds. No checks bypassed, global installs or ROM patches. |
| D018 | Rejected analysis / correction | Broad autoanalysis followed asset data and hit context conflicts; exclude those findings. Corrected bounded seeds/direct calls with autoanalysis disabled. Final exports have no script errors/decompiler failures; machine bytes accompany interpreted C. |
| D019 | Evidence distinction | Raw array order is not runtime animation. Handler update counts are code-derived; interrupts, reachability, semantic names and cadence remain qualified. Preview timings illustrative. Preserve raw palette words; ignore bit 15 for RGB555 comparison. |
| D020 | Partial validation | Gohan tiles/palette match captured OAM/VRAM. Screen comparison remains 48/344 opaque pixels different; not a visual pass. Static map matches Legacy export, not an observed emulator scene. Bounded Z2A6/wolf capture or reviewed runtime harness recommended; ROM-patched debug menu rejected. |
| D021 | Stop for review | Gate 1B PARTIAL; registry remains `extracted`. No Gate 2, remastered assets or gameplay. Commit/push permitted code/docs/metadata under owner authorization; copyrighted outputs stay local and ignored. |

Evidence index: `docs/PHASE_1B_REPORT.md`, `docs/GATE_1B_REPRODUCIBILITY.md`. No paid services, generation credits or asset uploads. Complete human/agent labor time was not measured separately.

## Runtime validation and prototype, 2026-11-30

| ID | Status | Decision / evidence |
|---|---|---|
| D022 | Owner override | The owner gave the agent full repository authority ("you are the repo master now … go all the way till you can present me a prototype"). This lifts the single-milestone limit and the Phase 1 no-gameplay rule for this prototype only. The ROM, asset, upload, paid-generation and push rules in AGENTS.md still apply. No gate or art direction is approved as a result. |
| D023 | Executed | Headless harness: a static libmgba 0.10.5 (commit `26b7884b…`) wrapped by `tools/mgba_probe/log2probe.c`, driven by `log2re/probe.py`. Rejected: a debug-menu ROM patch (modifies the ROM), Qt+Lua (timing tied to the window), and a full epoxy/GL build (configure failed, not needed). |
| D024 | Executed | Reach Z2A6 with a RAM-only door warp. A live trigger object is pointed at a synthetic record in unused EWRAM, so the game's own `Map_Load` runs. The ROM is hashed before and after. Four states are byte-reproducible. Evidence: `docs/RUNTIME_Z2A6.md`. |
| D025 | Executed | Prototype stack: plain ES modules plus three 0.181.0 (exact, locked), served on 127.0.0.1 only. Godot is not installed, and installing it was not needed to answer the prototype question. This does not decide the production engine. |
| D026 | Observed | Camera = BG0 scroll. Layer PNGs are in world coordinates. Draw order is BG3, BG2, BG0, OBJ, BG1. Animated slots 893–895 have 2 phases of 20 frames. Palette expansion is `(v<<3)\|(v>>2)`. The layered rebuild gives 0/38,400 mismatches. |
| D027 | Executed | Verification uses playwright-core 1.56.1 (exact devDependency) with the installed Edge (`channel msedge`). Chrome is absent and no browser was installed. 10/10 checks pass, including a pixel diff of the browser renderer against mGBA. |
| D028 | Proposed, approval required | The HD-2D remaster view (tilted camera, lit ground, canopy shadows, post-processing) is a proposal for D007, not an approved direction. Combat numbers, ki graphic and hit timing are placeholders. Next: owner review of `docs/PROTOTYPE_REPORT.md`. |

## Faithful-remake direction, 2026-12-01

| ID | Status | Decision / evidence |
|---|---|---|
| D029 | Owner decision | Target is a faithful remake of the current assets, in the way Ocarina of Time 3D relates to the N64 original: same layout, designs, colors and gameplay rules, with modern visuals and only small QoL changes. This supersedes an earlier "free modernization" answer given in the same session. |
| D030 | Owner decision | Free open-weight AI models may run locally on the owner's GPU. They produce one concept image and one master mesh per asset, never animation frames. Nothing is uploaded. Every model's license and VRAM fit are audited before download (`docs/MODEL_AUDIT.md`). |
| D031 | Owner decision | The v2 slice is built in Godot 4, using the portable build in `.build/tools/godot/` (no system install). The web v1 prototype stays as the ROM-parity reference. |
| D032 | Plan | Track A (quick wins on v1) runs first, then Track B (v2 remake slice). Owner gates come after the character masters and after the v2 slice. Every remade asset must pass measurable checks against its ROM source (silhouette, palette region, footprint, timing). Plan: `docs/REMAKE_PLAN.md`. |

## Track A, 2026-12-01

| ID | Status | Decision / evidence |
|---|---|---|
| D033 | Executed, look proposed | A4 diorama depth is a heightfield derived from the A3 tile classes. Vertices and actors are offset toward the camera so the default view stays registered with the ROM. Rejected: standing billboard cards for trees and cliffs (they broke registration with the ROM layout and doubled pixels), and hand-modelled geometry (that is Track B work). |
| D034 | Executed | The canopy (BG1) is drawn over every actor, as on the GBA (draw order D026). Rejected: depth-sorted canopy, which would change what the player can see and is not faithful. |
| D035 | Executed | Sprite frames are decoded from the raw 8bpp tiles + `colour_remap.bin` + OBJ palette in `tools/build_prototype_assets.py`, not copied from the upstream PNGs. The upstream export skips the remap for sprite 118, so the snake showed purple; in the game it is green (observed in the harness). Gohan and wolf output is identical to upstream (124 frames). Rejected: hand-recolouring the snake PNGs (not provable), and patching the third-party exporter (keeps an upstream fork to maintain). |
| D036 | Prototype convenience | Damage is a uniform roll over the observed values per attack (punch {5}, ki {8, 9}, bite {13, 14}, strike {11, 12}). This is inferred, not the game's formula. At 0 HP the prototype refills HP/EP instead of a game over. Rejected: inventing a stat formula that is not decoded. Revisit if the formula is decoded from the ROM. |
| D037 | Observed | Knockback is ≈0.6 px/frame in world space for 32 frames (Gohan and wolf). The 0.75 px/frame noted in v1 was a screen-space reading (the camera also moves; that it explains the gap is inferred). Rejected: keeping 0.75. |
| D038 | Executed | The ki projectile uses frames captured from the running game (OAM tile 712, decoded with the live OBJ palette) by `tools/extract_ki_projectile.py`, which also measures spawn, speed and cadence. Rejected: the v1 placeholder orb, and any generated effect (AGENTS.md: no model-generated frames). |
| D039 | Proposed, approval required | Track A complete and verified: 54 unit tests, `verify.mjs` 14/14. Review bundle `reviews/prototype-a/`; report `docs/TRACK_A_REPORT.md`. No art direction approved. Next is B0 (Godot portable + model audit) per D032. |

## Track B0, 2026-12-01

| ID | Status | Decision / evidence |
|---|---|---|
| D040 | Executed | Godot 4.7.2-stable official portable build in `.build/tools/godot/4.7.2/`. The zip SHA-512 matches the release `SHA512-SUMS.txt`, and both exes have a valid Authenticode signature (Prehensile Tales B.V.). The only way to launch it is `tools/run_godot.py`, which checks both exe hashes and points `APPDATA` and `LOCALAPPDATA` into `.build/tools/godot/home`. The smoke scene renders at 2.1–3.1 ms/frame (`docs/GODOT.md`). Rejected: a system install, and relying on `._sc_` alone. The first run showed that `._sc_` still writes `user://` to `%APPDATA%`; that folder was created by the run and removed. |
| D041 | Executed | The AI venv is `.build/venv-ai`: uv-managed Python 3.11.16, torch 2.14.1+cu130 (needed for Blackwell `sm_120`), and a hash-locked `tools/ai/requirements.lock` installed with `--require-hashes`. No CUDA toolkit or system package was installed. Model files are pinned by revision, and each sha256 matches the HF LFS hash (`tools/ai/weights.sha256`). Third-party Python runs with `-I`; clones sit in `.build/third_party/`. |
| D042 | Rejected | TripoSG. The model card says MIT, but `triposg_transformer.py` is HunyuanDiT-derived code under the Tencent Hunyuan Community License. Its Territory excludes the EU, and it forbids using Output outside the Territory. This was found during the code read, after the weights download and before any run. The 7.4 GiB of weights are left unused in `.build/models/TripoSG` for the owner to delete. Also rejected: Hunyuan3D (territory); InstantMesh and TRELLIS (nvdiffrast non-commercial license; VRAM); TRELLIS.2 and Pixal3D (VRAM, CUDA toolkit). Deferred: SF3D and SPAR3D, which are gated (owner HF acceptance) and need CUDA builds. |
| D043 | Executed, proposed for B2 | TripoSR (MIT, code `107cefdc`, weights `5b521936`) passes. Measured: 3,180 MiB device peak; 6.5–8.5 s per mesh at 256³; same GLB hash on two runs. `torchmcubes` is replaced with a scikit-image shim, and rembg/imageio with stubs that raise, so nothing is compiled and the RMBG/u2net paths stay out. Limit: the depth from flat input is thin, so B2 feeds a shaded 3/4 concept and rebuilds the mesh by script. |
| D044 | Executed, proposed for B2 | FLUX.2-klein-4B (Apache-2.0, `e7b7dc27`) passes in **NF4 only**, with staged loading (the text encoder is freed before the transformer loads). Measured: 5,746 MiB device peak; 8.2 s t2i and 9.5 s edit at 1024²; identical PNGs on two runs. Rejected: bf16 (8,219 MiB allocated is above the 8,151 MiB card, so it spills to shared RAM: 91 s/308 s at 512²); bitsandbytes int8 (text-to-image produced pure noise); CPU offload (only about 6 GB of RAM free); the 9B klein (non-commercial license). |
| D045 | Proposed, approval required | B0 passes (`docs/MODEL_AUDIT.md`). All inputs were synthetic; no franchise asset touched a model. 62 unit tests pass. Next is B1 (identity spec from the ROM), only after owner approval of this audit. |
| D046 | Owner approved, 2026-12-01 | B0 approved ("ok let's go until gohan and see, if it's too weak we will re asses"). Scope: B1 plus B2 for Gohan only, then an owner quality reassessment. If local quality is too weak, the owner may approve one paid online test on Gohan only (service, upload and cost each need explicit approval). |
| D047 | Executed | B1 Gohan identity spec: `tools/identity_spec.py` writes `prototype/data/identity_gohan.json` (numbers only: palette to region map, per-direction boxes, head/height, silhouette hashes, group timings). Height 28 px (3.5 tiles). Region names are inferred from position. |
| D048 | Owner rejected r1/r2, 2026-12-01 | Concepts r1/r2 built only from the 28 px sprite were judged "a generic boy in a green farmer outfit, not Gohan". Root cause: the sprite has the costume but no face or hair-shape identity, and the earlier self-review checked costume parts, not likeness. Fix in r3: the ROM dialogue portrait. `gate1b_extract portrait N` (read-only; JCALG1 via the pinned Legacy binaries; table 0x083EC9D4, palette 0x081DA6C8, 64x64 8bpp linear; ROM hash checked before and after). Observed: display row 3 maps sprite 57 to portrait 60, which shows Gohan in the same white shirt and green dungarees (56 is the Piccolo-style gi, 58 Saiyan armour). r3 (12 candidates) uses portrait 60 as the identity reference. The mesh, rig and checks are paused until the owner judges r3. |
| D049 | Executed, owner to judge | Owner on r3: "a few of them are closer, do more rounds" (tq_face_named seeds 1/3/4). r4 (16 candidates): editing an r3 image toward portrait 60 beats fresh seeds. The edit_s4 heads get the broad, softly spiked hair mass and long back hair, while fresh seeds drift to a generic long-haired kid. r5 (12): edit rounds from r4 edit_s4_seed2 and tq_hair_seed9 for wide-open eyes, calm brows and a smile, plus the first front views. `concept.py` accepts `image:<path>` references, and each round's meta.json records the source hash, so the chain r3 -> r4 -> r5 can be traced. The bangs (long thin locks to between the eyes) are still the weakest feature. Review sheet: `reviews/v2/gohan/r5_review.png`. |
| D050 | Owner decision, 2026-12-01 | "I actually like the prototype HD-2D with MMPX, abandon asset remake, expand upon prototype with some text interactions and scene transitions, exactly as in original play." Track B2 onward (3D masters, rig, Godot v2 slice) is **abandoned**. The B0–B2 code stays in the repo as an archive (identity spec, concept/mesh tools, portrait extractor). The local models and Godot are no longer needed. The product direction is now the web prototype's remaster view (HD-2D, MMPX 4×), extended with ROM-true dialogue and scene transitions. Track C. |
| D051 | Executed | Track C plays the ROM's own scene bytecode and tables (`prototype/src/script.js`, `world.js`), read by `tools/extract_scene.py`. Rejected: retyping dialogue or hand-writing scenes, because it would put game text in Git and could drift from the original. Unknown commands raise an error. |
| D052 | Executed | Five connected maps (Z2A6, Z2A7, Z2A1, Z2A20, Z2A21) with three story scenes. Exits and story parts beyond them show a notice. The start menu is proposed; the game has one continuous story. |
| D053 | Proposed | In the remaster view, text keeps ROM pixels while boxes and portraits use MMPX 4x. MMPX changed the shape of small letters (t read as l). |
| D054 | Executed, owner to judge | Parity rule for scenes: run the same inputs in mGBA and the prototype and compare every frame. Goku scene: 1,850 frames, 1,645 exact, none over 24 px apart from one animated tile. Accepted differences are listed in `docs/DIALOGUE_AND_SCENES.md`. Unknown: one late Chi-Chi turn, not copied. Emulator starting points are rebuilt by `tools/make_scene_states.py`. |

## Track D, 2026-12-02

| ID | Status | Decision / evidence |
|---|---|---|
| D055 | Owner decision | "Polish it": same scenes and texts as the game, but the presentation may differ, "a modern best version of the game" without remaking major assets; life bars may be redesigned. The frame-match rule D054 now covers the classic mode (`?dev=1`) only. Also replaces D053 (ROM pixel text) in the modern view. |
| D056 | Executed, owner to judge | Orthographic 45° camera with corrected height: flat ground and standing art both keep their drawn shape (99.97% or more of pixels equal on all five maps). Rejected: the perspective diorama of D033 and its relief, depth blur and building exceptions, because they squashed houses that are already drawn at an angle. |
| D057 | Owner picks ("go with your picks") | Outdoor maps and 5 portraits = C (local FLUX.2-klein repaint of still pictures); rooms, sprites, doors and objects = A (smoothing, plain code); Z2A20 carpet = MMPX. The portraits start from way B lines. Rejected: B used directly (scribbles on wood, damaged face in motion); C on the full room (missed the outline limit). C never touches animation frames. |
| D058 | Executed | A place where C is blurrier than A falls back to A (`blurrier` in `tools/ai/repaint.py`). Limits were set before results; 14/14 C and 821/821 A files are inside; the final set is identical on two runs. |
| D059 | Executed | New dependency: `@fontsource-variable/nunito` 5.3.0 (OFL-1.1, exact, locked, served locally). New model file: RealESRGAN_x4plus_anime_6B (BSD-3-Clause), hash in `tools/ai/weights.sha256`. |
| D060 | Executed | Server fix: HTTP/1.1 keep-alive and a longer queue in `tools/serve_prototype.py`. About 1,700 file requests overflowed the old queue of 5, which caused random page-load failures and probably the owner's "Assets missing" error (inferred). 12 of 12 loads are fine now. |
| D061 | Proposed, approval required | Track D complete and verified (`docs/MODERN_VIEW.md`); bundle `reviews/prototype-d/`. The modern look is not approved until the owner says so. Suggested next: sound. |

## Track E, 2026-12-02

| ID | Status | Decision / evidence |
|---|---|---|
| D062 | Owner decision | "Go for sound": add the game's music and sounds. The owner did not comment on the Track D look, so D061 stays open. |
| D063 | Executed | Own music player from format facts (`log2re/sound.py`, stdlib only). Byte-exact against the emulator: 44 of 44 songs, 133,961 ticks, 0 different. Rejected: recording the emulator (8-bit, no loop points); copying the unlicensed upstream code. |
| D064 | Executed, owner to judge by ear | The prototype plays a clean 48 kHz mix of the same notes (`log2re/sound_clean.py`), 0.994–0.998 like the game below 2.5 kHz. Rejected: new instruments or a remix, because that would be a remake of a major asset. |
| D065 | Executed | Music per map and story flags comes from the map table; scene sounds come from the scene scripts; fight, text and menu sounds were observed in the running game. No new dependency. Audio files stay in ignored folders. |
| D066 | Proposed, approval required | Track E complete and verified (`docs/SOUND.md`); bundle `reviews/prototype-e/`. Ours, to be approved: crossfades, quieter music in the pause menu, gentle left/right placement, menu move sound, default volumes. |

## Track F, 2026-12-02

| ID | Status | Decision / evidence |
|---|---|---|
| D067 | Owner decision | Feedback on D and E: outside feels too zoomed in, character sprites are still ugly, rocks can be walked through. After those: saving, then a real game start with a menu, then scene by scene "as far as you can without me". Work goes on from stage to stage without waiting for each gate; art direction, charges and uploads still need the owner. |
| D068 | Executed, owner to judge | Way V: characters, props and items are traced as smooth shapes at 8x from their own pixels (`tools/enhance_art.py`, plain code, no model, same method for every frame). 879 of 880 files are inside the limits; the other uses A. A thin dark rim is added around characters when drawn. Rejected: repainting frames with an image model (project rule). |
| D069 | Executed, owner to judge | Outdoor view height 224 instead of 160 game pixels (rooms stay at 160). |
| D070 | Executed | The player has the game's wall body (16 x 8 pixels). Rocks block, break after the ROM's hit count and drop what their ROM script says. Item table `0x086ADE24` (50 x 56 bytes) read by `tools/extract_items.py`. Inferred: rocks return when you re-enter a map; the level gate is tested at each hit. Ours: sliding round corners by up to 5 pixels. |

## Trial: redrawn sheet, 2026-12-03

| ID | Status | Decision / evidence |
|---|---|---|
| D071 | Trial ended by owner | The owner made an AI redraw of the ripped Future Gohan sheet and asked to try it in the opening. This is an exception to "no independent animation frames from image models", for game sprite 54 only. `tools/import_sheet.py` cuts it up: all 88 drawn frames of sprite 54 were found on the original sheet by exact outline; outline overlap with the game frames is 0.857 on average, 0.715 at worst (lying down). Input hashes: original `62cb279c…`, redrawn `cb2536e9…`. Known faults: rows differ in size (4% to 13% too tall, evened out), clothes mark on the back is gone, walking legs move less. `--restore` goes back. `build_story_art.py` overwrites the trial when it builds s054; run the import again after it. Result: an attempt to redraw Trunks the same way turned out bad and the owner asked to switch back; the sheet is no longer in use. |
| D072 | Proposed, owner to judge | All 150 character sprites are enlarged 6x with the xBRZ pixel filter (the owner's idea) by `tools/filter_sprites.py`, instead of way V. Fixed rules, no image model, every frame treated the same. First the flat black disc under the feet is taken out (a soft one replaces it; found on 129 of 150 first frames, checked by eye) and the brown outline is darkened to 0.6. Compared by eye on the same frames: way V, MMPX, xBR 4x, hq4x, the line sharpener of way V, xBRZ followed by the sharpener; only xBRZ keeps eyes and hair strands clean. Also rejected: heads and bodies drawn by code from the game's poses (owner: not good enough). Limit: a filter adds no detail that is not in the game's pixels. Dependency: npm xbrz-js 1.9.2, GPL-3, sha256 `09394604…`, source read, no network use; run as a separate program, kept out of Git. Way back: `python tools/filter_sprites.py --restore`. `build_story_art.py` overwrites the sprites it builds; run the filter again after it. |
