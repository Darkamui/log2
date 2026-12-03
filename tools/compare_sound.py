"""Compare our music player with the running game, byte by byte.

  python tools/compare_sound.py --rom .build/gate1b/ALFE.gba --state .build/log2re/states/scene/z2a20-in.raw
      [--songs 30,10] [--frames 1800] [--out .build/log2re/sound_compare.json]

Each song is started by changing the emulator's memory only (never the ROM). The game's two 8-bit output buffers are
recorded frame by frame and compared with log2re/sound.py. Writes hashes and counts, no audio. ROM hash is checked
before and after.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from array import array
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import sound as S  # noqa: E402
from log2re.probe import Probe  # noqa: E402

ROM_SHA = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
WRITE_POS, PLAYER = 0x030026C4, 0x030026C8
VOICES, VOICE_SIZE = PLAYER + 0x18, 96
BUFFER, RING = 0x02000000, 1024                  # left ring, then the right ring turned by half
SETTLE = 60


def capture(rom_path: Path, state: Path, rom: S.Rom, n: int, frames: int) -> tuple[array, array]:
    with Probe() as p:
        p.rom(str(rom_path))
        p.loadstate(str(state))
        p.run(SETTLE)
        s = S.song(rom, n)
        for c in range(S.CHANNELS):              # clear what the last song left: sound, position, effect memory
            p.write(VOICES + VOICE_SIZE * c + 16, bytes(1))
            p.write(VOICES + VOICE_SIZE * c + 64, bytes(VOICE_SIZE - 64))
            p.write(VOICES + VOICE_SIZE * c + 19, bytes(1))
        p.write(PLAYER + 12, struct.pack("<I", S.SONG_TABLE + n * 20))
        p.write(PLAYER + 16, struct.pack("<i", -1))
        p.write(PLAYER + 3, bytes([s.speed]))
        p.write(PLAYER + 6, struct.pack("<H", S.TICK // s.tempo))
        p.write(PLAYER + 1, bytes([p.u8(PLAYER + 2)]))
        p.write(PLAYER, b"\1")
        pos = p.u32(WRITE_POS)
        left, right = bytearray(), bytearray()
        for _, (ring, w) in p.trace(frames, 0, [(BUFFER, 2 * RING), (WRITE_POS, 4)]):
            w = int.from_bytes(w, "little")
            for i in range((w - pos) % RING):
                left.append(ring[(pos + i) % RING])
                right.append(ring[RING + (pos + i + RING // 2) % RING])
            pos = w
        return array("b", bytes(left)), array("b", bytes(right))


def compare(rom: S.Rom, n: int, left: array, right: array) -> dict:
    p = S.Player(rom, S.song(rom, n))
    a, b, ticks = array("b"), array("b"), []
    while len(a) < len(left):
        ticks.append(len(a))
        p.tick()
        p.mix_game(p.tick_len, a, b)
    # How far the game was inside a tick when the song was changed: the only free number.
    def errors(k, n=20000):
        return sum(left[i + k] != a[i] for i in range(0, min(n, len(left) - k), 3))
    start = min(range(0, 1024), key=lambda k: errors(k, 6000)) if any(a) else 0
    ends = ticks[1:] + [len(a)]
    bad = [t for t, (s, e) in enumerate(zip(ticks, ends)) if e + start <= len(left)
           and (left[s + start:e + start] != a[s:e] or right[s + start:e + start] != b[s:e])]
    total = sum(e + start <= len(left) for e in ends)
    return {"song": n, "start": start, "ticks": total, "bad": len(bad), "first_bad": bad[:3], "loops": p.loops,
            "peak": max(map(abs, a)), "seconds": round(total and ends[total - 1] / S.MIX_RATE, 1),
            "sha256": hashlib.sha256(left.tobytes() + right.tobytes()).hexdigest()}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", type=Path, required=True)
    ap.add_argument("--state", type=Path, required=True)
    ap.add_argument("--songs", default=",".join(map(str, range(S.SONG_COUNT))))
    ap.add_argument("--frames", type=int, default=1800)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    data = a.rom.read_bytes()
    if hashlib.sha256(data).hexdigest() != ROM_SHA:
        raise SystemExit("unexpected ROM hash")
    rom, results = S.Rom(data), []
    for n in map(int, a.songs.split(",")):
        left, right = capture(a.rom, a.state, rom, n, a.frames)
        r = compare(rom, n, left, right)
        results.append(r)
        print(f"song {n:2}: {r['ticks']} ticks, {r['bad']} different {r['first_bad'] or ''} start {r['start']} peak {r['peak']}"
              f" {r['seconds']} s, {r['loops']} loops", flush=True)
    if hashlib.sha256(a.rom.read_bytes()).hexdigest() != ROM_SHA:
        raise SystemExit("ROM hash changed")
    if a.out:
        a.out.write_text(json.dumps({"rom_sha256": ROM_SHA, "frames": a.frames, "songs": results}, indent=1))
    return any(r["bad"] for r in results)


if __name__ == "__main__":
    raise SystemExit(main())
