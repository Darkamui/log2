# Gate 1B reproduction

Run from the repository root in PowerShell. Reuse the pinned Legacy build and dependency locks from `GATE_1A_REPRODUCIBILITY.md`. Pillow 12.3.0 was already installed; no Python dependencies were installed this gate. Exact versions are in `tools/gate1b-locks/toolchain.json`. Inputs and all generated assets remain local and ignored.

## Extraction and references

These are the successful commands, with repeated paths factored into variables. Actual expanded argv, UTC timestamps, exit codes and durations are in `reviews/1B/*.log.json`.

```powershell
$rom = 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'
$extractor = 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/Gate1BExtract.exe'
$env:DOTNET_CLI_HOME = "$PWD/.build/gate1a-alfe/dotnet-home"
$env:NUGET_PACKAGES = "$PWD/.build/gate1a-alfe/nuget-packages"
python tools/inspect_rom.py $rom
dotnet build tools/gate1b_extract/Gate1BExtract.csproj -c Release -o third_party/gate1a-alfe/Legacy/DBZKit/Build/Release
& $extractor $rom assets/original/gate1b/inventory inventory
& $extractor $rom assets/original/gate1b/characters sprite 57
& $extractor $rom assets/original/gate1b/characters sprite 146
& $extractor $rom assets/original/gate1b/characters sprite 118   # snake (prototype A6; 56 descriptors, colour_remap true)
& $extractor $rom assets/original/gate1b/map_012_v0 map 12 0
python tools/extract_ki_projectile.py   # A6 runtime capture (needs the .build/log2re states, docs/RUNTIME_Z2A6.md)
python -B tools/gate1b_refs.py sprites assets/original/gate1b/characters references/gate1b/characters 57 146
python -B tools/gate1b_refs.py map assets/original/gate1b/map_012_v0 references/gate1b/map_012_v0
python -I third_party/gate1a-alfe/Legacy/src/DBZLOG2/tools/dump_enemy_ai.py $rom reviews/1B/enemy-ai.txt
```

The wrapper calls read-only APIs in separately obtained Legacy assemblies and checks the selected ROM SHA-256 before/after. Its optional `scripts ZONE AREA` operation exports local disassembly; it never executes game scripts or modifies the ROM. Intermediates go to `.build/gate1b/extract-obj/`; no additional NuGet dependencies.

Sprites preserve descriptors, indexed PNGs, decoded 8bpp tiles, source offsets, original palette words, remaps if present and source origins. Python independently untile-decodes and compares every exported frame. Each character has a shared 32×32 anchor canvas. Maps preserve layers, tile references/flips, atlas IDs/banks, animated phases, priorities/offsets, collision/projectile masks, decorations and spawn/trigger records. Python rebuilds static layers and compares them with Legacy's export, not with an emulator scene.

## Headless native analysis

REA was inspected at `1fd22f9783c4fa23dffbd1ff59dff7f060242c52`. Its Windows provider rejects raw ARM; do not install with a Node override or relax format checks. The executed alternative is direct Ghidra ARMv4T.

Official Ghidra 12.2 ZIP: `.build/gate1b/ghidra_12.2_PUBLIC_20261016.zip`; SHA-256 `2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67`, checked against the official release before extracting validated archive destinations. Logs: `ghidra-download.log`, `ghidra-verify-extract.log`. No system installer. Existing Android Studio JBR supplies required 64-bit JDK 25.

Use a new project name if projects already exist; do not overwrite earlier evidence. Ghidra rejects dot-prefixed project path elements, hence projects under ignored `reviews/1B/`. Windows batch launch rejected parentheses in the original ROM filename; the analysis copy is byte-identical.

```powershell
Copy-Item -LiteralPath $rom -Destination .build/gate1b/ALFE.gba
Get-FileHash .build/gate1b/ALFE.gba -Algorithm SHA256
$env:JAVA_HOME = 'C:/Program Files/Android/Android Studio/jbr'
$ghidra = "$PWD\.build\gate1b\ghidra_12.2_PUBLIC\support\analyzeHeadless.bat"
$projects = "$PWD/reviews/1B/ghidra-project"
New-Item -ItemType Directory -Force $projects | Out-Null
python tools/gate1a_command.py --log reviews/1B/ghidra-states.log --timeout 300 -- $ghidra $projects Gate1BStates -import .build/gate1b/ALFE.gba -loader BinaryLoader -loader-baseAddr 0x08000000 -processor ARM:LE:32:v4t -cspec default -scriptPath tools/gate1b_ghidra -preScript Gate1BSeed.java tools/gate1b_ghidra/seeds.tsv -postScript Gate1BExport.java reviews/1B/native-states -noanalysis
python -B tools/gate1b_native.py .build/gate1b/ALFE.gba reviews/1B/gohan-outside-02-iwram.bin assets/original/gate1b/characters reviews/1B/native-metadata
python tools/gate1a_command.py --log reviews/1B/ghidra-animation-callbacks.log --timeout 300 -- $ghidra $projects Gate1BAnimation -import .build/gate1b/ALFE.gba -loader BinaryLoader -loader-baseAddr 0x08000000 -processor ARM:LE:32:v4t -cspec default -scriptPath tools/gate1b_ghidra -preScript Gate1BSeed.java reviews/1B/native-metadata/state_seeds.tsv -postScript Gate1BExport.java reviews/1B/native-animation -noanalysis
python -B tools/gate1b_sequences.py references/gate1b/characters references/gate1b/characters .build/gate1b/ALFE.gba
```

Animation dispatch recovery explicitly uses an existing IWRAM capture to resolve state-instance pointers into relative ROM vtables. `analysis.json` records its hash. Static descriptor auditing needs no emulator capture. Recovering initializer mappings solely from startup code is a possible future improvement.

Check log contents as well as exit status: Ghidra can return 0 after a script error. Final exports report 151 engine/state functions and 155 animation functions (overlapping), zero decompiler failures and no `REPORT SCRIPT ERROR`. Broad autoanalysis was rejected. Summary files distinguish generic program image-base zero from the actual ROM block start 0x08000000. `.asm.txt` records exact bytes/addresses; interpreted C and research labels are not original source/debug symbols. All native exports remain ignored.

Sequence metadata records exact handler-update counts, entry tick zero, function addresses and conditions. APNG display uses nominal 60 updates/s. Array previews use 120 ms/descriptor, map previews 250 ms/phase; neither establishes native timing. Conditional Ki repeat excerpts are not unconditional loops.

## Emulator evidence without more navigation

The mGBA 0.10.5 run was closed (`mgba-stop-playthrough.log`). Read existing memory evidence offline:

```powershell
python -B tools/gate1b_runtime_check.py reviews/1B/gohan-outside-02 assets/original/gate1b/characters/sprite_057 references/gate1b/runtime_gohan
```

Expected: sprite 57, group 0/down/frame 0, OAM slot 4; matching tile indices and used RGB555 palette; 48/344 opaque screen pixels differ. Captured map is **Z2A21 variant 1**, despite the provisional filename. No outdoor runtime observation is claimed.

Earlier capture helpers are retained for provenance: `gate1b_capture.lua` reads memory/display state and saves local captures; `gate1b_control.py` records ordinary input batches; `gate1b_scripting.ps1` loads local Lua through Windows UI Automation; `gate1b_window.py` provided window/control diagnostics. No game-memory writes or ROM patches. The saved process PID is now stale. These are not the primary extraction pipeline and should not be used for open-ended playthroughs.

Smallest remaining runtime input: an existing local mGBA state in **Z2A6 variant 1 with a wolf visible**, for a bounded capture/trace. A controlled scene-loading harness is an alternative, currently proposed and unvalidated. The upstream ROM-patched debug-menu route was rejected. No manual screenshot collection is required.

## Verification and publication

```powershell
python -B -m unittest discover -s tests -v
& $extractor $rom reviews/1B/repeat/characters sprite 57
& $extractor $rom reviews/1B/repeat/characters sprite 146
& $extractor $rom reviews/1B/repeat/map_012_v0 map 12 0
python -B tools/gate1b_manifest.py
python tools/inspect_rom.py $rom
git check-ignore -- $rom assets/original/gate1b/characters/sprite_057/source.json references/gate1b/runtime_gohan/comparison.png reviews/1B/native-states/functions.tsv third_party/gate1b/rea/package.json .build/gate1b/ALFE.gba
git diff --check
```

Expected: 13 tests pass; 403 Gohan, 115 wolf and 46 map files identical across exports; original SHA-256 unchanged. Synthetic tests cover transparency, RGB555 bit 15, tile order, flip/crop handling, OAM addressing, invalid inputs, a ninth descriptor and timing boundaries.

Review staged filenames and diff. Permit project code/tests, docs, lock metadata, progress/decisions and registry only. Exclude ROMs, decompiled game code, raw bytes, screenshots, saves, graphics, clones/dependencies and generated directories. Owner authorized commit/push of permitted project files. Never force-push. Publication does not approve Gate 2.
