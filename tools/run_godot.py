"""Run the pinned portable Godot with all user data kept inside the repo's ignored .build/.

Godot's self-contained mode (the `._sc_` file) only covers editor data. A running project still
writes user:// (logs, shader cache) to %APPDATA%\\Godot\\app_userdata. This wrapper points APPDATA
and LOCALAPPDATA at .build/tools/godot/home for the child process, checks the binary hash, and
forwards all arguments. Stdlib only.

usage: python tools/run_godot.py [--editor] -- <godot args>
  e.g. python tools/run_godot.py -- --path tools/godot_smoke --script smoke.gd -- out.png
"""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = "4.7.2-stable"
GODOT_DIR = ROOT / ".build/tools/godot/4.7.2"
# Official Godot_v4.7.2-stable_win64.exe.zip, SHA-512 from the release's SHA512-SUMS.txt (docs/GODOT.md).
BINARIES = {
    "console": ("Godot_v4.7.2-stable_win64_console.exe",
                "c8f0a6bc45a19b33541501e57f6f7cd972ab18453743266339d495cbbe846643"),
    "editor": ("Godot_v4.7.2-stable_win64.exe",
               "ab1824f85bfd8e0e4128182c000c4003a3e042245b2967848d089b2a04b22424"),
}
HOME = ROOT / ".build/tools/godot/home"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def isolated_env(home: Path) -> dict[str, str]:
    env = dict(os.environ)
    for var, sub in (("APPDATA", "Roaming"), ("LOCALAPPDATA", "Local")):
        (home / sub).mkdir(parents=True, exist_ok=True)
        env[var] = str(home / sub)
    return env


def main(argv: list[str]) -> int:
    kind = "editor" if argv[:1] == ["--editor"] else "console"
    args = argv[1:] if kind == "editor" else argv
    if args[:1] == ["--"]:
        args = args[1:]
    name, digest = BINARIES[kind]
    exe = GODOT_DIR / name
    if not exe.is_file():
        print(f"missing {exe}; see docs/GODOT.md", file=sys.stderr)
        return 2
    # The console wrapper launches the editor binary next to it, so check both.
    for n, d in BINARIES.values():
        if sha256(GODOT_DIR / n) != d:
            print(f"{n}: hash mismatch (expected Godot {VERSION})", file=sys.stderr)
            return 2
    return subprocess.call([str(exe), *args], env=isolated_env(HOME))


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
