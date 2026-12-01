# Phase 1 — original reference extraction

## Gate 1A: setup and compatibility
1. Inspect OS, Git/Python/compiler availability, disk and existing files. Initialize Git only if absent. Confirm `git check-ignore` covers ROMs, generated assets, clones and review bundles; review staged files.
2. Run `python tools/inspect_rom.py <rom or zip>`; save local JSON output under `reviews/1A/`. Compare uploaded reference SHA-256 below. If a different input is used, identify and document it, not assume identical layout.
3. Inspect upstream projects and their license/source/build instructions. Primary: https://github.com/Arefu/Legacy (DBZKit, game research). Secondary: https://github.com/spicybung/DragonByteZ (analyzer/modding). Clone locally under `third_party/`, record pinned commit, supported ROM identifiers/revisions, dependencies, build and CLI/export options. Do not assume a particular .NET version or exact offsets; verify from the pinned source. mGBA https://mgba.io/ for runtime reference. Optional https://github.com/morluto/rea and https://github.com/NationalSecurityAgency/ghidra only for diagnosed gaps later.
4. Build or use an appropriate verified release; run help/smoke tests and inspect source compatibility checks. Test supplied input read-only (extract zip locally if needed). Record errors and logs. If unsupported, assess whether the compilation embeds standalone data with relocations; do not assume a header or slice is sufficient. Recommend a lawfully obtained standalone US Legacy of Goku II dump if it saves effort; verify exact revision/hash against tools. If necessary propose targeted adaptation with a separate work plan. Do not modify input or source-check bypass.
5. Boot the ROM in mGBA if feasible; confirm game selection and exact selected character/scene only if observed. If emulator is unavailable, report that limitation. Verify input hash unchanged. Write report and stop for approval.

### Known input (verified in ChatGPT workspace)
- Archive: `2 Games in 1_ Dragon Ball Z - The Legacy of Goku I & II.zip`
- Entry: `2 Games in 1 - Dragon Ball Z - The Legacy of Goku I & II (USA).gba`
- Title: DBZLEGACY1&2; game code BLFE; length 16,777,216 bytes; header complement valid.
- SHA-256 (ROM bytes, not ZIP): `7d1d76efc87df45d9a8f9eca57769d252bef21a79025555e4882a9c7025a51ca`
- ALFE is the anticipated standalone US code; actual compatibility/revision still untested. Header validity does not establish authenticity or tool compatibility.

## Gate 1B: extraction (not authorized until 1A reviewed)
- Select the exact Gohan variant and map using emulator and IDs. Extract original raw sprites, animation frames and palette/metadata for Gohan and one relevant enemy. Preserve transparency, frame order, and source origin if available.
- Export map layers, tile IDs, tileset, grid dimensions, collision, NPC/landmark coordinates where supported. Save local reference screenshots; construct a small original scene using extracted layers. Compare same area with emulator, note missing effects/layers and any uncertainty.
- Build labelled contact sheets: all available directions and actions, native and nearest-neighbor enlarged; tileset sheet; original vs reconstructed map. Store raw assets under assets/original, references under references, QA in reviews/1B. Populate registry. Unknown IDs/metadata stay null.
- Document extraction CLI/scripts and commands so same input can reproduce results. Test at least a small sample, verify dimensions/transparency/tile placement, input hash and staged files. No AI generation at this gate. Stop before art direction.

## Report template
Save 1A as `docs/PHASE_1_REPORT.md`, 1B as `docs/PHASE_1B_REPORT.md`.
1. Verdict: PASS / PARTIAL / BLOCKED; active gate and scope.
2. Environment: tools, versions, commit hashes, license considerations.
3. Input: filename, size, title, game code, hashes before/after.
4. Compatibility: supported ROMs from source, commands actually run, exit codes, observed outputs, logs and any errors.
5. Evidence: local paths and short descriptions; what is verified vs inferred.
6. Limitations and risks: precise blocker(s) and alternatives.
7. Recommended next step; approval requested. No automatic transition.
