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
