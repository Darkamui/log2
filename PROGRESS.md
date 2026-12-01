# Progress

Active gate: **1B ? PARTIAL, stopped for independent review**. Gate 1A was independently reviewed and approved by the project director. No remastering, art direction or later gate is approved.

Input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`, ALFE revision 0, 8 MiB. SHA-256 before/after: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

| Item | Status |
|---|---|
| Selection | Opening child Gohan sprite 57; Wolf sprite 146/stat 17; map 12/Z2A6/variation 0. Outdoor scene/enemy not observed together in emulator |
| Sprites | All 200 Gohan and 56 wolf descriptors; four directions, origins, indexed colors/raw tiles; independent decoding matches every frame |
| Completeness | Uncapped descriptor audit agrees; maximum arrays 5/4, so the extractor's eight-frame cap did not truncate these records |
| Visual bundle | Native/3? character sheets, 72 array previews, 76 code-derived sequences; palettes, native/4? tiles, source-versus-reconstruction maps |
| Environment | Four layers, 254 static plus three animated slots, both phases, 18 entity/trigger records, decorations/collision; static reconstruction matches Legacy export |
| Code-first analysis | REA inspected/pinned but unsupported Windows raw ARM; portable Ghidra ARMv4T headless analysis executed; native evidence local |
| mGBA | Gohan tiles/palette match captured memory; screen comparison has 48/344 opaque-pixel differences. Outdoor map/wolf and full timing not validated |
| Tests/repeatability | 13 tests pass; all 564 selected source files identical on fresh extraction; ROM unchanged |
| Registry | Three entries `extracted`; no reference approval inferred |
| Art/gameplay | Not started |

Review: [docs/PHASE_1B_REPORT.md](docs/PHASE_1B_REPORT.md), [docs/GATE_1B_REPRODUCIBILITY.md](docs/GATE_1B_REPRODUCIBILITY.md), `ASSET_REGISTRY.json`, `tools/gate1b-locks/`. Copyrighted evidence remains in ignored `assets/original/gate1b/`, `references/gate1b/`, `reviews/1B/`.

Open blockers: bounded Z2A6/wolf runtime check; full layered screen comparison; animation cadence/reachability; animated-map timing. Smallest runtime input: an existing local state in Z2A6 variant 1 with a wolf visible. Alternative: reviewed controlled scene-loading harness. No open-ended screenshot/navigation workflow.

Next: share the report for independent review, then resolve remaining Gate 1B validation before Gate 2 approval. Owner authorized commit/push of permitted project code/docs/metadata only.
