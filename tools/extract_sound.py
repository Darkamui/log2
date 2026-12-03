"""Renders the music and sound effects of the prototype from the ROM (read-only, stdlib only).

  python tools/extract_sound.py [--rom .build/gate1b/ALFE.gba] [--songs 10,18,25,30,43] [--out .build/prototype/assets/sound]

Writes 48 kHz 16-bit WAV files and sound.json to the ignored asset folder. They are game content: keep them local.
All files share one volume factor, so music and effects keep the balance they have in the game.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import wave
from array import array
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from log2re import sound as S, sound_clean as C  # noqa: E402

ROM_SHA = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
SONGS = "10,18,25,30,43"                         # the five maps: rooms, two story songs, outside, the arrival scene
TOP = 0.9                                        # loudest moment of the loudest song


def write_wav(path: Path, sides: list[array], gain: float) -> str:
    data = array("h", bytes(2 * len(sides) * len(sides[0])))
    for i, side in enumerate(sides):
        data[i::len(sides)] = array("h", (max(-32768, min(32767, round(x * gain * 32767))) for x in side))
    if sys.byteorder == "big":
        data.byteswap()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(len(sides))
        w.setsampwidth(2)
        w.setframerate(C.RATE)
        w.writeframes(data.tobytes())
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", type=Path, default=ROOT / ".build/gate1b/ALFE.gba")
    ap.add_argument("--songs", default=SONGS)
    ap.add_argument("--out", type=Path, default=ROOT / ".build/prototype/assets/sound")
    a = ap.parse_args()
    data = a.rom.read_bytes()
    if hashlib.sha256(data).hexdigest() != ROM_SHA:
        raise SystemExit("unexpected ROM hash")
    rom = S.Rom(data)
    a.out.mkdir(parents=True, exist_ok=True)
    songs = {}
    for n in map(int, a.songs.split(",")):
        songs[n] = C.render_song(rom, n)
        print(f"song {n}: {len(songs[n][0]) / C.RATE:.1f} s, repeats from {songs[n][2] / C.RATE:.1f} s", flush=True)
    gain = TOP / max(max(map(abs, side)) for s in songs.values() for side in s[:2])
    index = {"rom_sha256": ROM_SHA, "rate": C.RATE, "gain": gain, "songs": {}, "sfx": {}}
    for n, (left, right, start, same) in songs.items():
        name = f"song_{n:02}.wav"
        index["songs"][n] = {"file": name, "loop_start": start / C.RATE, "loop_end": len(left) / C.RATE,
                             "repeats_exactly": same, "sha256": write_wav(a.out / name, [left, right], gain)}
    for n in range(S.SFX_COUNT):
        out, loop = C.render_sfx(rom, n)
        if not len(out):
            continue
        name = f"sfx_{n:02}.wav"
        index["sfx"][n] = {"file": name, "loop": loop, "sha256": write_wav(a.out / name, [out], gain)}
    (a.out / "sound.json").write_text(json.dumps(index, indent=1))
    if hashlib.sha256(a.rom.read_bytes()).hexdigest() != ROM_SHA:
        raise SystemExit("ROM hash changed")
    print(f"{len(index['songs'])} songs, {len(index['sfx'])} sound effects, volume factor {gain:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
