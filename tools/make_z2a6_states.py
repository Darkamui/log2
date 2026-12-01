"""Reproduce the Z2A6 (East District 439) runtime savestates without modifying the ROM.

Method (docs/RUNTIME_Z2A6.md): from the owner's Z2A21 capture, redirect one live door-warp
trigger object in EWRAM to a synthetic 0x18-byte record that names zone 2 / area 6 / variant 1,
stretch its rect over the whole map and hold the direction its mask fires on (UP). The game's
own MapTrigger_DoorWarp_Poll (0x0800C1AC) then calls Map_Load (0x0800C584) normally.
Only emulator RAM is written; the ROM image is hashed before and after.

Outputs (ignored): .build/log2re/states/z2a6-{arrival,free,wolf,wolves-visible}.raw
usage: python tools/make_z2a6_states.py [--rom .build/gate1b/ALFE.gba]
       [--start reviews/1B/gohan-outside-02.ss0] [--out .build/log2re/states]
"""
from __future__ import annotations

import argparse
import hashlib
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re.probe import Probe  # noqa: E402

ROM_SHA256 = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
ZONE_BYTES = 0x03002080       # current zone, area, variant (observed)
PLAYER_PTR = 0x03001FA8       # player object pointer (observed)
DOOR_OBJ = 0x02031EF8         # live door trigger in the Z2A21 capture (mask = UP)
DOOR_VTABLE = 0x080240E4
FAKE_RECORD = 0x0203F800      # unused, zero-filled EWRAM (asserted before use)
TARGET = {"zone": 2, "area": 6, "variant": 1, "arrival": (280, 300)}

# Inputs after arrival: (keys, frames). Each walk leg is followed by 10 idle frames.
DIALOGUE = [("A", 2), ("", 40)] * 12 + [("", 60)]
TO_WOLF = [("DOWN", 30), ("LEFT", 40), ("DOWN", 20)]
TO_WOLVES = [("LEFT", 25), ("DOWN", 25), ("DOWN", 25), ("RIGHT", 40)]


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def warp(p: Probe) -> None:
    if p.u32(DOOR_OBJ) != DOOR_VTABLE:
        raise SystemExit(f"door object not found at {DOOR_OBJ:#x} (vtable {p.u32(DOOR_OBJ):#x})")
    if p.read(FAKE_RECORD, 0x18) != bytes(0x18):
        raise SystemExit(f"scratch EWRAM at {FAKE_RECORD:#x} is not empty")
    record = bytearray(p.read(p.u32(DOOR_OBJ + 0x14), 0x18))
    record[0x11], record[0x12], record[0x13] = TARGET["zone"], TARGET["area"], TARGET["variant"]
    struct.pack_into("<hh", record, 0x14, *TARGET["arrival"])
    p.write(FAKE_RECORD, bytes(record))
    p.write(DOOR_OBJ + 0x14, struct.pack("<I", FAKE_RECORD))
    p.write(DOOR_OBJ + 4, struct.pack("<hhhh", 0, 0, 2000, 2000))
    before = p.read(ZONE_BYTES, 3)
    for _ in range(40):
        p.run(4, "UP")
        if p.read(ZONE_BYTES, 3) != before:
            break
    p.run(240)
    want = bytes((TARGET["zone"], TARGET["area"], TARGET["variant"]))
    if p.read(ZONE_BYTES, 3) != want:
        raise SystemExit(f"warp failed: zone bytes {p.read(ZONE_BYTES, 3).hex()}")


def play(p: Probe, script, idle_after: int = 0) -> None:
    for keys, frames in script:
        p.run(frames, keys)
        if idle_after:
            p.run(idle_after)


def report(p: Probe, name: str) -> dict:
    pl = p.u32(PLAYER_PTR)
    x, y = struct.unpack("<ii", p.read(pl + 0x40, 8))
    info = {"state": name, "zone": p.read(ZONE_BYTES, 3).hex(), "player_screen": [x, y]}
    print(info)
    return info


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--start", default="reviews/1B/gohan-outside-02.ss0")
    ap.add_argument("--out", default=".build/log2re/states")
    args = ap.parse_args()
    rom, out = Path(args.rom), Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if file_sha256(rom) != ROM_SHA256:
        raise SystemExit("unexpected ROM hash (ALFE rev 0 required)")

    p = Probe()
    p.rom(rom)
    p.loadstate(args.start, cache_dir=out)
    warp(p)
    p.savestate(out / "z2a6-arrival.raw"); report(p, "z2a6-arrival")
    play(p, DIALOGUE)
    p.savestate(out / "z2a6-free.raw"); report(p, "z2a6-free")
    play(p, TO_WOLF)
    p.savestate(out / "z2a6-wolf.raw"); report(p, "z2a6-wolf")
    play(p, TO_WOLVES, idle_after=10)
    p.savestate(out / "z2a6-wolves-visible.raw"); report(p, "z2a6-wolves-visible")

    if file_sha256(rom) != ROM_SHA256:
        raise SystemExit("ROM changed on disk — this must never happen")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
