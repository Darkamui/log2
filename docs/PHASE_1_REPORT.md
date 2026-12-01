# Phase 1 report - Gate 1A

**Project:** Legacy of Goku II visual remake prototype  
**Date:** November 30, 2026 (America/Toronto)  
**Input:** `roms/Dragon Ball Z - The Legacy of Goku II (USA).gba`  
**Evidence root:** `reviews/1A/alfe-20261130/`

## 1. Verdict: PASS for Gate 1A technical scope

The selected USA Rev 0 ROM has a valid header, matches the existing local reference database's SHA-1, is recognized by both freshly built tools, and boots to the Legacy of Goku II title screen in mGBA. Its SHA-256 is unchanged after all checks.

**This is a setup, identity, profile-recognition and boot result, not extraction verification or completion of Phase 1.** No assets were extracted. No art or gameplay work occurred. Owner approval is required before Gate 1B.

## 2. Environment, tool versions and licenses

The existing Git repository and working changes were preserved. Initialization was unnecessary. Ignore checks cover ROMs, saves, source clones, generated assets, references, review artifacts and local build/dependency directories. No staging, commit, push, paid service, asset upload, administrator operation or system-wide installation occurred.

| Component | Observed version / pin |
|---|---|
| OS / shell | Windows 11 Home x64, 10.0.26300; PowerShell 5.1.26100.9711 |
| Git / Python | Git 2.55.0.windows.3; Python 3.14.6; stdlib helpers |
| .NET | SDK 10.0.302; x86 Core/Desktop runtime 10.0.10 |
| C++ | Visual Studio 18 / 2026 Community; MSVC 19.51.36252.0; Windows SDK 10.0.26100.0 |
| CMake | 4.3.1-msvc1; generator `Visual Studio 18 2026`, x64 |
| Arefu/Legacy | **514d7e07f4ac65365b063a0c780b2b69e51e8f9f** |
| DragonByteZ | **b2691209fa873cc0c1d7aa9cdea7c1da4430afe4**; version 0.7.0 |
| mGBA | Existing portable Windows 32-bit 0.10.5; reported commit **26b7884bc25a5933960f3cdcd98bac1ae14d42e2** |

Fresh clones are under `third_party/gate1a-alfe/`; new build/cache/emulator state is under `.build/gate1a-alfe/`. Source instructions, build definitions, entry points, read paths, detectors, profiles and licenses were inspected before execution. Upstream tracked source remained unchanged.

**Legacy requirements:** GUI projects target `net10.0-windows`/WinForms; shared libraries target `net10.0`. Its solution/release workflow builds x86. Direct packages: System.Drawing.Common 10.0.9, Antlr4 4.6.6, fernandreu.ScintillaNET 4.2.0 and Microsoft.Web.WebView2 1.0.3967.48. Nine packages including transitives were restored with `--locked-mode` into a local cache. Five project lockfiles/content hashes are retained under `tools/gate1a-locks/`. All three GUI applications and shared libraries built with **344 warnings, 0 errors**. [Pinned workflow](https://github.com/Arefu/Legacy/blob/514d7e07f4ac65365b063a0c780b2b69e51e8f9f/.github/workflows/release.yml).

**DragonByteZ requirements:** CMake >=3.16, C++17, Windows SDK libraries and vendored viogsf/VBA-M source. Default configure fails because **`tests/tests.cpp` is absent**. `BUILD_TESTING=OFF` permits CLI and GUI builds without source changes. CMake was invoked directly; the batch wrapper contains cleanup and automatic GUI launch. CTest reports no tests, not a suite pass. [Pinned build definition](https://github.com/spicybung/DragonByteZ/blob/b2691209fa873cc0c1d7aa9cdea7c1da4430afe4/CMakeLists.txt).

**License findings:** Legacy has no repository-wide LICENSE/COPYING file; JCALG1's MIT license applies only to that component. DragonByteZ's original source is MIT, with GPL v2 notices, GPL v2-or-later VBA-M code and LGPL 2.1-or-later APU headers. Both binaries link the core using this code; neither should be characterized as MIT-only. mGBA's local main license is MPL 2.0, with additional component notices in its installation. Package license metadata is inventoried; no complete redistribution audit is claimed. Clones, binaries and media remain local and ignored. [DragonByteZ notices](https://github.com/spicybung/DragonByteZ/blob/b2691209fa873cc0c1d7aa9cdea7c1da4430afe4/THIRD_PARTY_NOTICES.md).

## 3. Input identity and integrity

| Field | Observed value |
|---|---|
| Filename | `Dragon Ball Z - The Legacy of Goku II (USA).gba` |
| Length | **8,388,608 bytes (8 MiB)** |
| Header title | `DBZLGCYGOKU2` |
| Game code / revision / maker | **ALFE / 0 / 70** |
| Fixed header byte / complement | Both valid |
| SHA-256 before | `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75` |
| SHA-256 after | `6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75` |
| SHA-1 | `18e0715dec419f3501c301511530d2edcd590f8b` |

The local mGBA `nointro.dat` (version `20240104-012251`) lists the USA entry with this SHA-1 and size, and reference CRC32 `204142e1`. Its hash and exact matching entry are in `dat-reference.json`. This corroborates identity but does not independently authenticate the database or establish ownership/provenance of the user's dump.

The provided inspection script ran before and after testing. No ROM bytes, headers or compatibility checks were changed. No ROM download, patch, imported save or substitute input was used.

## 4. Compatibility and actual execution

All log names below are relative to the evidence root. Each command log has a JSON sidecar with **exact argv, cwd, selected environment, UTC start, elapsed seconds and exit status**. See [GATE_1A_REPRODUCIBILITY.md](GATE_1A_REPRODUCIBILITY.md) for executable commands and output locations.

| Actual command / operation | Exit | Observed result / log |
|---|---:|---|
| `python -B tools/inspect_rom.py <ROM>` before/after | 0 / 0 | Identity/hash agreement: `rom-before.json`, `rom-after.json` |
| Fresh `git clone --no-checkout` and detached checkout, each tool | 0 | `legacy-clone.log`, `legacy-pin.log`, `dragonbytez-clone.log`, `dragonbytez-pin.log` |
| `dotnet restore .../DBZKit.slnx --locked-mode -p:Platform=x86` | 0 | Locked local restore: `legacy-restore.log` |
| `dotnet build .../DBZKit.slnx -c Release --no-restore -p:Platform=x86` | 0 | 344 warnings, 0 errors: `legacy-build.log` |
| Build x86 `LegacyProbe` beside new DBZKit binaries | 0 | 0 warnings/errors: `legacy-probe-build.log` |
| `LegacyProbe.exe --self-test` | 0 | Two synthetic checks: ALFE found, fictitious ZZZZ absent. `legacy-self-test.log` |
| `LegacyProbe.exe <ROM>` | 0 | Profile found, no problem; factory type **Bulma.LOG2.DBZLOG2**; hash unchanged. `legacy-compatibility.log` |
| `Legacy.exe --test-zenkai` | 0 | **14 passed, 0 failed**, upstream bundled/synthetic fixtures. `legacy-zenkai.log` |
| Default CMake configure | 1 | Missing `tests/tests.cpp`: `dragonbytez-configure-default.log` |
| Configure with `-DBUILD_TESTING=OFF`, Release build | 0 / 0 | GUI and CLI built: `dragonbytez-configure.log`, `dragonbytez-build.log` |
| `dragonbytez-cli.exe --help` | 2 | Usage printed; source-defined insufficient-arguments return. `dragonbytez-help.log` |
| `dragonbytez-cli.exe header <ROM>` | 0 | **Legacy of Goku II USA Rev 0**. `dragonbytez-header.log` |
| CTest in Release build directory | 0 | **No tests found**, not a passing suite. `dragonbytez-ctest.log` |
| `python -B -m unittest discover -s tests -v` | 0 | Four synthetic inspection/layout-helper tests pass. `python-tests.log` |
| `mGBA.exe --version`, `--help` | 0 / 0 | Actual version/options. `mgba-version.log`, `mgba-help.log` |
| mGBA launch/capture, Return/capture, close | 0 / 0 / 0 | Title observed; process exited. `mgba-launch.log`, `mgba-title.log`, `mgba-close.log` |

**Supported variants and recognition limits:** DBZKit's `RomBrowser.LoadProfile` selects by header code, with ALFE/ALFP/ALFJ and minimal ALGE/ALGP profiles. ALFE has the richest layout flags; feature coverage differs. It does not check revision, length or hash. Bulma's separate factory implements ALFE. The helper calls both unmodified compiled methods; the returned object's constructor only stores configuration. No map loader or asset decoder is called. [Profile loader](https://github.com/Arefu/Legacy/blob/514d7e07f4ac65365b063a0c780b2b69e51e8f9f/DBZKit/DBZKit/RomBrowser.cs), [game factory](https://github.com/Arefu/Legacy/blob/514d7e07f4ac65365b063a0c780b2b69e51e8f9f/DBZKit/Bulma/GameDetector.cs).

DragonByteZ requires **8 MiB, revision 0** and ALGP (LoG I Europe), ALFP/ALFE (LoG II Europe/USA), or BG3E (Buu's Fury USA). Its header command exercises these predicates and selects the USA LoG II profile here. It does not cryptographically verify the ROM. [Pinned predicates](https://github.com/spicybung/DragonByteZ/blob/b2691209fa873cc0c1d7aa9cdea7c1da4430afe4/src/rom.cpp).

Export interfaces were inspected but not executed: DBZKit `--dump-maps=... --out=...`; DragonByteZ analyze, graphics, soundtrack, render and decompress. These can write assets and belong after review. Zenkai tests do not validate this ROM's decoders. No general reverse-engineering tool was required.

**mGBA:** an isolated portable copy used fresh config/save paths and software video; no external BIOS, cheat, patch or savestate was supplied. Saved window captures show the Atari splash and then **Legacy of Goku II's title screen with START/OPTIONS**; the window title identifies `DBZLGCYGOKU2`. The process closed cleanly. Its generated save remains ignored. No new game, playable character, costume or scene was selected. No owner GUI action is required for this completed check.

## 5. Evidence and confidence

| Path under the evidence root | Contents |
|---|---|
| `rom-before.json`, `rom-after.json`, `input-integrity.json` | Identity and unchanged SHA-256 |
| `legacy-compatibility.log`, `dragonbytez-header.log` | Actual supported-profile outputs |
| Build/test logs in section 4 | Successes, warnings, missing-source failure and test limits |
| `mgba-boot.png`, `mgba-title.png` | Observed splash/title screenshots |
| `environment.json`, `ignore-check.log`, `staged-files.log` | Environment, ignores and empty index |
| `Legacy-commit.log`, `DragonByteZ-commit.log`, `*-source-status.log` | Pins and source-tree status |
| `nuget-inventory.json`, `binary-hashes.json`, `upstream-source-hashes.json` | Dependency/source/license metadata and SHA-256s |
| `dat-reference.json` | Local reference provenance and matching record |
| `project-file-hashes.json`, `artifact-manifest.json` | Handover-source and artifact SHA-256/lengths |

Trackable material includes `tools/gate1a-locks/`, the inspection/probe/capture helpers, reproduction document, `PROGRESS.md` and `DECISIONS.md`. Raw ROM, emulator saves/screenshots, cloned research media, dependencies and binaries remain excluded from Git.

**Observed:** local-reference match, unchanged ROM, builds, supported profile/factory, test counts and title boot. **Inferred:** suitable tool/input combination for a small extraction attempt. **Unknown:** decoder correctness, exact Gohan variant/map IDs, timing, palette fidelity and map reconstruction agreement. No art-quality score or extraction success is claimed.

## 6. Limitations and risks

1. **Profile acceptance is narrower than extraction verification.** Gate 1B must compare a small extracted sample with emulator evidence. On failure, retain asset IDs/offsets/logs, diagnose the pinned decoder and stop batch expansion.
2. **DragonByteZ's test suite is missing at this pin.** Default failure and tests-disabled workaround are recorded. A future reviewed revision containing tests is an alternative; no source patch was applied.
3. **Legacy warnings and repository-wide licensing remain unresolved.** Warnings include platform annotations/nullability and existing source warnings. Build/Zenkai success does not validate image/audio/native compression paths. Component licenses do not resolve repository-wide permission. No redistribution occurred.
4. **Reference metadata is local, and boot evidence ends at the title.** The DAT is not independently authenticated. Gameplay, save progression and target character/scene remain unverified, within Gate 1A scope.
5. **Effort/cost:** zero paid generation/credits and no owner GUI intervention. Command timing is recorded. Human hands-on and total reasoning time were not independently measured; no total is invented. Engineering choices: read-only compiled-method probe, isolated emulator config and explicitly limited CMake testing. No art candidates or corrections.

## 7. Recommendation and approval request

**Recommend approving Gate 1B for a small reference-extraction sample using this exact ALFE Rev 0 input.** Select the precise Gohan variant and scene in mGBA; extract a bounded character/map sample with the pinned tools and compare it with emulator evidence. Keep uncertain metadata explicitly unknown until verified.

Please share this report for independent review. **Owner approval is required before Gate 1B begins.** Work stops at Gate 1A; this technical pass does not authorize extraction or asset generation.
