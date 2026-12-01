# Legacy of Goku II — remake prototype starter

Private, local research prototype. The experiment is whether faithful modern assets can be made consistently, not whether the whole game can be rebuilt.

## Start here (Windows, Codex IDE)
1. Extract this starter into a new folder `LOG2-Remake` (not into an existing project without checking conflicts).
2. Put your lawfully obtained ROM in `roms/`. The selected input is `Dragon Ball Z - The Legacy of Goku II (USA).gba` (ALFE, revision 0, 8 MiB). Do not commit or upload it. See `docs/PHASE_1.md` for its identity and `PROGRESS.md` for gate status.
3. Open this folder as a workspace in Codex IDE. Enable local terminal/file access as appropriate. No external services or paid generation are needed for Phase 1.
4. Copy the prompt in `START_CODEX.md` into Codex. It should read `AGENTS.md` automatically; the prompt also explicitly directs it to the other documents.
5. At the first milestone, share `docs/PHASE_1_REPORT.md` here, with the requested review images if available. Codex stops before Phase 2. If compatibility fails, it reports a specific blocker instead of faking an extraction.

Optional manual check: `python tools/inspect_rom.py "roms/your-file.zip"` (or pass a `.gba`). Python 3.9+; no third-party dependencies. This does not split, patch or run the ROM.

## Working arrangement
Codex performs local engineering, runs tests and maintains the documents. ChatGPT independently reviews evidence and proposes art direction at milestones. The owner approves style, major changes, external spending and phase transitions. Use Git for code and documents; keep copyrighted binaries and assets local. No repository or GitHub account is created by this starter.

## Reading order
`AGENTS.md` → `PROJECT.md` → `ROADMAP.md` → `ART_BIBLE.md` → `ASSET_PIPELINE.md` → `ACCEPTANCE_CRITERIA.md` → `docs/PHASE_1.md` → `PROGRESS.md`.
