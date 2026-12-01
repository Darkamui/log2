# Gate 1A reproducibility record

Date: 2026-11-30, America/Toronto. UTC log timestamps fall on 2026-12-01.

Sole input: `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba` (ALFE Rev 0, 8 MiB).

Input SHA-256: `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75`.

Run commands from `C:/Local/2026/log2`. Use fresh checkout/build/evidence directories for deliberate repetition; do not overwrite an existing review bundle. ROM bytes must remain untouched. Gate 1B is not authorized by these instructions.

## Setup and source review

The session read AGENTS, PROGRESS, DECISIONS, PROJECT, ROADMAP, ART_BIBLE, ASSET_PIPELINE, ACCEPTANCE_CRITERIA, README, START_CODEX and docs/PHASE_1. Existing Git status was inspected and preserved. Git initialization was unnecessary. Ignore rules were checked before creating generated files; no staging was performed. Environment and Git state are captured by `tools/gate1a_environment.ps1`.

Fresh source checkouts were made in `third_party/gate1a-alfe/`. Pins and installed versions are in `tools/gate1a-locks/toolchain.json`. No upstream tracked source was edited.

Source reviewed before builds: both READMEs; Legacy release workflow, solution, Directory.Build.props, all csproj files, GUI Program.cs files, RomBrowser.LoadProfile, Bulma factory/constructor, DrGero ROM/Loader classes, game JSON profiles and Zenkai harness; DragonByteZ CMakeLists, build_windows.bat, main.cpp, rom.cpp and CLI/header behavior; upstream licenses/notices and vendored license headers. The batch wrapper's deletion and automatic launch were not executed. Export/dump commands were not executed.

## Dependencies and output locations

Installed .NET SDK 10.0.302 and x86 Desktop runtime 10.0.10 were used. Process-only build environment:

```powershell
$env:DOTNET_CLI_HOME = "$PWD/.build/gate1a-alfe/dotnet-home"
$env:NUGET_PACKAGES = "$PWD/.build/gate1a-alfe/nuget-packages"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
```

After source checkout, project lockfiles were placed before locked restore:

```powershell
foreach ($name in @('DrGero','Bulma','DBZKit','Dragon Radar','Legacy')) {
    Copy-Item -LiteralPath "tools/gate1a-locks/$name.packages.lock.json" -Destination "third_party/gate1a-alfe/Legacy/DBZKit/$name/packages.lock.json"
}
```

Legacy outputs: `third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/` (DBZKit, Legacy, Dragon Radar, libraries and profiles). The probe is built beside these files so unmodified profile lookup uses the same `games/` directory. Its intermediates go to `.build/gate1a-alfe/probe-obj/` through the logged build property.

DragonByteZ outputs: `.build/gate1a-alfe/dragonbytez/Release/DragonByteZ.exe` and `dragonbytez-cli.exe`. CMake default configuration fails on absent `tests/tests.cpp`; retry sets `BUILD_TESTING=OFF`. CTest's zero exit with no tests must not be interpreted as a passing test suite. CLI help returns 2 by design when fewer than three arguments are provided.

## Emulator setup

Existing installation: `C:/Users/danny/Downloads/mGBA-0.10.5-win32/mGBA-0.10.5-win32/`. Local README/license were inspected. The executable reports 0.10.5, commit `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`.

Executed setup:

```powershell
New-Item -ItemType Directory -Path .build/gate1a-alfe/mgba
Copy-Item -LiteralPath 'C:/Users/danny/Downloads/mGBA-0.10.5-win32/mGBA-0.10.5-win32/mGBA.exe','C:/Users/danny/Downloads/mGBA-0.10.5-win32/mGBA-0.10.5-win32/LICENSE.txt' -Destination .build/gate1a-alfe/mgba
New-Item -ItemType File -Path .build/gate1a-alfe/mgba/portable.ini
```

No existing saves, configuration, library or other ROMs were copied. Executable SHA-256: `feb3695aea18a57841a5058729fb1a679ad12a5a4e00f0de00ff1c0ba1a6798c`.

`tools/gate1a_mgba.ps1` takes `-Rom`, `-EvidenceDirectory` and `-Emulator` parameters; defaults identify this run. It starts hidden, then `-Show` displays the interactive window for capture. It uses software video, DPI-aware PrintWindow capture of only that window, and isolated save/screenshot/state paths. No external BIOS, patch, cheat or savestate is passed. Launch arguments and process identity are in `mgba-process.json`. Actions: launch/show, capture splash, Return, capture title, clean close. The existing launch-record guard prevents accidentally reusing an evidence directory. For repetition, use a fresh evidence directory and fresh portable configuration.

No owner action was needed. If GUI automation fails on another machine, the smallest manual step is open the selected ROM in mGBA, wait for the splash screens and press Enter to reach START/OPTIONS; capture the title. Do not start gameplay for this Gate 1A check.

## Exact command ledger

The following table is generated from this run's JSON sidecars, in execution order. Each command was invoked through `python tools/gate1a_command.py --log <evidence>/<log> -- <command>`, preserving stdout/stderr and status. PowerShell quoting below preserves argument boundaries. Build environment overrides are also recorded per sidecar; no persistent environment variables were changed.

| Log | Exit | Seconds | Exact inner command (PowerShell) |
|---|---:|---:|---|
| `rom-before.json` | 0 | 0.139 | `& 'python' '-B' 'tools/inspect_rom.py' 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'` |
| `legacy-clone.log` | 0 | 17.383 | `& 'git' 'clone' '--no-checkout' 'https://github.com/Arefu/Legacy.git' 'third_party/gate1a-alfe/Legacy'` |
| `legacy-pin.log` | 0 | 0.442 | `& 'git' '-C' 'third_party/gate1a-alfe/Legacy' 'checkout' '--detach' '514d7e07f4ac65365b063a0c780b2b69e51e8f9f'` |
| `dragonbytez-clone.log` | 0 | 0.833 | `& 'git' 'clone' '--no-checkout' 'https://github.com/spicybung/DragonByteZ.git' 'third_party/gate1a-alfe/DragonByteZ'` |
| `dragonbytez-pin.log` | 0 | 0.082 | `& 'git' '-C' 'third_party/gate1a-alfe/DragonByteZ' 'checkout' '--detach' 'b2691209fa873cc0c1d7aa9cdea7c1da4430afe4'` |
| `legacy-restore.log` | 0 | 2.301 | `& 'dotnet' 'restore' 'third_party/gate1a-alfe/Legacy/DBZKit/DBZKit.slnx' '--locked-mode' '-p:Platform=x86'` |
| `legacy-build.log` | 0 | 6.538 | `& 'dotnet' 'build' 'third_party/gate1a-alfe/Legacy/DBZKit/DBZKit.slnx' '-c' 'Release' '--no-restore' '-p:Platform=x86'` |
| `dragonbytez-configure-default.log` | 1 | 2.295 | `& 'C:/Program Files/Microsoft Visual Studio/18/Community/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe' '-S' 'third_party/gate1a-alfe/DragonByteZ' '-B' '.build/gate1a-alfe/dragonbytez' '-G' 'Visual Studio 18 2026' '-A' 'x64'` |
| `dragonbytez-configure.log` | 0 | 0.176 | `& 'C:/Program Files/Microsoft Visual Studio/18/Community/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe' '-S' 'third_party/gate1a-alfe/DragonByteZ' '-B' '.build/gate1a-alfe/dragonbytez' '-G' 'Visual Studio 18 2026' '-A' 'x64' '-DBUILD_TESTING=OFF'` |
| `dragonbytez-build.log` | 0 | 24.881 | `& 'C:/Program Files/Microsoft Visual Studio/18/Community/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe' '--build' '.build/gate1a-alfe/dragonbytez' '--config' 'Release'` |
| `legacy-probe-build.log` | 0 | 1.622 | `& 'dotnet' 'build' 'tools/legacy_probe/LegacyProbe.csproj' '-c' 'Release' '-o' 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release' '-p:BaseIntermediateOutputPath=C:\Local\2026\log2/.build/gate1a-alfe/probe-obj/'` |
| `legacy-self-test.log` | 0 | 0.587 | `& 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/LegacyProbe.exe' '--self-test'` |
| `legacy-compatibility.log` | 0 | 0.191 | `& 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/LegacyProbe.exe' 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'` |
| `legacy-zenkai.log` | 0 | 0.714 | `& 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/Legacy.exe' '--test-zenkai'` |
| `dragonbytez-help.log` | 2 | 0.051 | `& '.build/gate1a-alfe/dragonbytez/Release/dragonbytez-cli.exe' '--help'` |
| `dragonbytez-header.log` | 0 | 0.027 | `& '.build/gate1a-alfe/dragonbytez/Release/dragonbytez-cli.exe' 'header' 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'` |
| `dragonbytez-ctest.log` | 0 | 0.07 | `& 'C:/Program Files/Microsoft Visual Studio/18/Community/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/ctest.exe' '--test-dir' '.build/gate1a-alfe/dragonbytez' '-C' 'Release' '--output-on-failure'` |
| `python-tests.log` | 0 | 0.314 | `& 'python' '-B' '-m' 'unittest' 'discover' '-s' 'tests' '-v'` |
| `mgba-version.log` | 0 | 0.819 | `& '.build/gate1a-alfe/mgba/mGBA.exe' '--version'` |
| `mgba-help.log` | 0 | 0.108 | `& '.build/gate1a-alfe/mgba/mGBA.exe' '--help'` |
| `mgba-launch.log` | 0 | 8.115 | `& 'powershell' '-NoProfile' '-File' 'tools/gate1a_mgba.ps1' '-Launch' '-Show' '-Capture' 'mgba-boot' '-WaitSeconds' '3'` |
| `mgba-title.log` | 0 | 8.21 | `& 'powershell' '-NoProfile' '-File' 'tools/gate1a_mgba.ps1' '-Key' 'Return' '-Capture' 'mgba-title' '-WaitSeconds' '3'` |
| `mgba-close.log` | 0 | 3.346 | `& 'powershell' '-NoProfile' '-File' 'tools/gate1a_mgba.ps1' '-Close' '-WaitSeconds' '1'` |
| `rom-after.json` | 0 | 0.205 | `& 'python' '-B' 'tools/inspect_rom.py' 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'` |
| `environment-audit.log` | 0 | 3.603 | `& 'powershell' '-NoProfile' '-File' 'tools/gate1a_environment.ps1'` |
| `legacy-source-diff.log` | 0 | 0.095 | `& 'git' '-C' 'third_party/gate1a-alfe/Legacy' 'diff' '--exit-code'` |
| `dragonbytez-source-diff.log` | 0 | 0.046 | `& 'git' '-C' 'third_party/gate1a-alfe/DragonByteZ' 'diff' '--exit-code'` |


## Final evidence and boundaries

`tools/gate1a_collect.py` inventories the fresh NuGet cache, built binaries, upstream source, project files and local DAT, verifies the input against before/after hashes and writes `artifact-manifest.json`. Its input is the selected ROM only; it outputs hashes/metadata, not ROM bytes. Run after final document and log updates, outside the command logger to avoid hashing a still-open collection log:

```powershell
python -B tools/gate1a_collect.py
```

The review manifest excludes its own file to avoid circular hashing. Package locks and the toolchain manifest are trackable metadata; clones/binaries/media/saves/reviews are ignored. Gate 1A compatibility uses compiled upstream profile/factory methods and CLI header classification only. No decoder/export success is claimed. Stop for owner review before Gate 1B.
