# Godot (B0): pinned portable build

Status: **installed and verified locally, 2026-12-01.** Owner decision D031: Godot 4, portable, no system install.

## Pin

| Item | Value |
|---|---|
| Version | 4.7.2-stable (official). `--version` gives `4.7.2.stable.official.ed1daf0bf` |
| Source | `https://github.com/godotengine/godot/releases/download/4.7.2-stable/Godot_v4.7.2-stable_win64.exe.zip` and `SHA512-SUMS.txt` from the same release |
| Zip SHA-512 | `83decd58fdf67b9d657958a1ae6bf1929c20785315a81effe245874cdc57acb709bf868e00778a96984338c1b29dafdb453c6847747694621c6ecf5da2259993`. Matches the official `SHA512-SUMS.txt` |
| Zip SHA-256 | `731980f9608d61333e5baf54a2ef17210acc7a538446c0cb9969f002aca1e953` |
| `Godot_v4.7.2-stable_win64.exe` SHA-256 | `ab1824f85bfd8e0e4128182c000c4003a3e042245b2967848d089b2a04b22424` |
| `Godot_v4.7.2-stable_win64_console.exe` SHA-256 | `c8f0a6bc45a19b33541501e57f6f7cd972ab18453743266339d495cbbe846643` |
| Signature | Both executables have a valid Authenticode signature, signer `CN=Prehensile Tales B.V.` |
| Location | `.build/tools/godot/4.7.2/` (ignored). The zip and sums file stay in `.build/tools/godot/download/` |

## Isolation

- A `._sc_` file next to the executables puts Godot in self-contained mode. That only covers editor data.
- A running project still writes `user://` (logs, shader cache, Vulkan pipeline cache) to `%APPDATA%\Godot\app_userdata\<project>`. The first smoke run did this. Every file in that folder came from that run, and it was deleted.
- `tools/run_godot.py` launches Godot with `APPDATA` and `LOCALAPPDATA` set to `.build/tools/godot/home/{Roaming,Local}`. It checks both executable hashes first and refuses on a mismatch. After the change, nothing new appears in the real `%APPDATA%\Godot`.
- Always launch through the wrapper: `python tools/run_godot.py [--editor] -- <godot args>`.

## Smoke test (synthetic scene, no game assets)

`tools/godot_smoke/` is a 640×360 Forward+ scene. It has a toon-lit grid of 25 capsules, a shadowed directional light, SSAO and glow. It renders 30 warm-up frames and 240 timed frames, then saves one frame and a JSON report.

```powershell
python tools/run_godot.py -- --path tools/godot_smoke --script smoke.gd -- ../../.build/b0/smoke.png ../../.build/b0/smoke.json
```

| Result (observed) | Value |
|---|---|
| Adapter | NVIDIA GeForce RTX 5060 Laptop GPU (driver 610.88) |
| API / renderer | Vulkan 1.4.341, Forward+ |
| Mean frame time | 2.08–3.10 ms over 240 frames across four runs, vsync off (`window/vsync/vsync_mode=0` in the project). One run without that setting was capped at 16.7 ms by vsync |
| Output | `.build/b0/smoke.png` (640×360), save error 0 |

This only shows that the build runs and renders on this GPU. The real benchmark is in B6: the v2 slice at 1080p.
