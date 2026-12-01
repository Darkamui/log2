# Progress

Active gate: **1A - technical checks passed; awaiting owner review** (2026-11-30). Gate 1B is not approved. Phase 1 as a whole is not complete.

Selected input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba` - ALFE, revision 0, 8 MiB.

SHA-256: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

| Item | Status |
|---|---|
| Repository and environment | Existing Git repository inspected; ignore rules verified; no staging or remote push |
| ROM identity/integrity | Header valid, SHA-1 matches local DAT reference, SHA-256 unchanged through checks |
| Upstream tools | Fresh pinned checkouts; both built with installed toolchains; dependencies locked locally |
| Legacy compatibility | Compiled DBZKit profile loader accepts ALFE; Bulma factory returns DBZLOG2 |
| DragonByteZ compatibility | Built CLI identifies Legacy of Goku II USA Rev 0 |
| Tests | Four Python checks, two synthetic profile checks, 14 upstream Zenkai checks pass; DragonByteZ test source absent |
| mGBA reference | 0.10.5 boots selected ROM to LoG II title screen; captures saved; process closed |
| Gohan/enemy/map references | Not extracted; exact playable variant and scene remain unselected; Gate 1B |
| Art and gameplay | Not started |

No identified Gate 1A ROM-profile blocker. Limits: profile recognition is not decoder validation; Legacy builds with upstream warnings; DragonByteZ cannot run its missing test suite; repository-wide Legacy license not found.

Review bundle: `docs/PHASE_1_REPORT.md`, `docs/GATE_1A_REPRODUCIBILITY.md`, `tools/gate1a-locks/`, and local ignored `reviews/1A/alfe-20261130/`.

Next: share the report for independent review. Recommend owner approval of Gate 1B for a small reference-extraction sample and emulator comparison. Stop here until that approval; do not infer approval from this technical pass.
