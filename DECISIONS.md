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
