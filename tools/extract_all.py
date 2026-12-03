"""Extract every map variant, character sprite and portrait from the owner's ROM (read-only) into assets/original/all.

Runs the Gate 1B extractor (docs/GATE_1B_REPRODUCIBILITY.md) once per item. Output is game content and stays in
the ignored folder. Items that are already there are skipped.

usage: python tools/extract_all.py [--jobs 8]
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_scene as xs  # noqa: E402

ROOT = xs.ROOT
EXE = ROOT / "third_party/gate1a-alfe/Legacy/DBZKit/Build/Release/Gate1BExtract.exe"
PORTRAITS = 115


def jobs(rom: xs.Rom, sprites: list[int]) -> tuple[list, list]:
    """(maps, characters): (folder, arguments, file that proves it is done)."""
    maps = []
    for i in range(xs.MAP_COUNT):
        for v in range(rom.u8(xs.MAP_TABLE + i * xs.MAP_STRIDE + 2)):
            folder = f"map_{i:03d}_v{v}"
            maps.append((folder, ["map", str(i), str(v)], f"{folder}/map.json"))
    rest = [("characters", ["sprite", str(s)], f"characters/sprite_{s:03d}/source.json") for s in sprites]
    rest += [("characters", ["portrait", str(p)], f"characters/portraits/portrait_{p:03d}.json") for p in range(PORTRAITS)]
    return maps, rest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rom", default=str(ROOT / ".build/gate1b/ALFE.gba"))
    ap.add_argument("--out", default=str(ROOT / "assets/original/all"))
    ap.add_argument("--jobs", type=int, default=8)
    a = ap.parse_args()
    rom_path, out = Path(a.rom).resolve(), Path(a.out).resolve()
    data = rom_path.read_bytes()
    if hashlib.sha256(data).hexdigest() != xs.ROM_SHA256:
        raise SystemExit("unexpected ROM hash (ALFE rev 0 required)")
    inventory = out / "inventory/sprites.json"

    def run(job):
        folder, args, done = job
        if done and (out / done).is_file():
            return job, 0, ""
        r = subprocess.run([str(EXE), str(rom_path), str(out / folder), *args], capture_output=True, text=True)
        return job, r.returncode, (r.stdout + r.stderr)[-300:]

    if not inventory.is_file() and run(("inventory", ["inventory"], None))[1]:
        raise SystemExit("inventory failed")
    maps, rest = jobs(xs.Rom(data), [s["id"] for s in json.loads(inventory.read_text())])
    bad = []
    with concurrent.futures.ThreadPoolExecutor(a.jobs) as ex:          # characters share files: one at a time
        for job, code, text in [*ex.map(run, maps), *map(run, rest)]:
            if code:
                bad.append({"item": job[1], "error": text})
    (out / "failed.json").write_text(json.dumps(bad, indent=1))
    print(f"{len(maps)} maps, {len(rest)} sprites and portraits, {len(bad)} failed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
