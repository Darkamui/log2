"""The sound player and the clean mixer, on a made-up ROM image: no game data."""
import math
import struct
import unittest
from array import array

from log2re import sound, sound_clean
from log2re.sound import BASE, OFF, Player, Rom, Sample


def make_rom(rows, order=(0,), tempo=100, speed=2):
    """One song with one pattern per entry of `rows` (bytes of its rows), one looped instrument and two sound effects."""
    b = bytearray(0x800000)

    def put(a, data):
        b[a - BASE:a - BASE + len(data)] = data

    data = BASE + 0x1000
    put(sound.NOTE_TABLE, struct.pack("<120I", *(16384 for _ in range(120))))
    put(data, bytes(range(100)))                                     # instrument 0: loops from 50; also both effects
    put(data + 0x100, struct.pack("<IHHHH", data, 1, 50, 100, 16000))
    put(sound.SFX_TABLE, struct.pack("<IIHH", data, 0, 100, 16000) + struct.pack("<IIHH", data, 1, 100, 8000))
    put(data + 0x200, bytes(order) + b"\xff")
    put(data + 0x220, bytes(14))
    a = data + 0x400
    for i, r in enumerate(rows):
        put(data + 0x300 + 4 * i, struct.pack("<I", a))
        put(a, bytes([len(r)]) + b"".join(x + b"\0" for x in r))
        a += 0x100
    put(sound.SONG_TABLE, struct.pack("<IIIIBB", data + 0x300, data + 0x200, data + 0x100, data + 0x220, tempo, speed))
    return Rom(bytes(b))


def event(channel, note=None, inst=None, vol=None, effect=None):
    flags, body = 0, b""
    for bit, v in ((1, note), (2, inst), (4, vol)):
        if v is not None:
            flags |= bit
            body += bytes([v])
    if effect:
        flags |= 8
        body += bytes(effect)
    return bytes([channel, flags]) + body


class PlayerTest(unittest.TestCase):
    def player(self, *rows, **k):
        rom = make_rom(rows, **k)
        return Player(rom, sound.song(rom, 0))

    def test_note_starts_and_stops(self):
        p = self.player([event(1, 60, 0, 64), event(1, OFF)])
        p.tick()
        v = p.voices[1]
        self.assertTrue(v.active)
        self.assertEqual((v.left, v.right), (16, 16))                # 64 * 4 * 64 >> 10
        for _ in range(2):
            p.tick()
        self.assertFalse(v.active)

    def test_flags_carry_over_per_channel(self):
        first = event(1, 60, 0, 64)
        again = bytes([0x11]) + bytes([61, 0, 30])                   # preset 1: the flags channel 1 used last
        p = self.player([first, again])
        for _ in range(3):
            p.tick()
        self.assertEqual((p.voices[1].note, p.voices[1].volume), (61, 30))

    def test_volume_slide_runs_between_rows(self):
        p = self.player([event(1, 60, 0, 40, (4, 0x03))] + [b""] * 3, speed=4)
        p.tick()
        self.assertEqual(p.voices[1].volume, 40)
        for _ in range(3):
            p.tick()
        self.assertEqual(p.voices[1].volume, 31)

    def test_jump_is_a_loop_point(self):
        p = self.player([b""], [event(1, effect=(2, 1))], order=(0, 1), speed=1)
        seen = []
        for _ in range(4):
            p.tick()
            seen.append(p.index)
        self.assertEqual(seen, [0, 1, 1, 1])
        self.assertEqual(p.loops, 2)

    def test_tempo_sets_tick_length(self):
        p = self.player([event(1, effect=(20, 200))])
        self.assertEqual(p.tick_len, 400)
        p.tick()
        self.assertEqual(p.tick_len, 200)

    def test_pitch_math_keeps_32_bits(self):
        self.assertEqual(sound.mul(0x10000, 0x10000), 0)
        self.assertEqual(sound.mul(0x10001, 0x10000), 0x10000)

    def test_game_mix_loops_its_sample(self):
        rom = make_rom([[event(1, 60, 0, 64)] + [b""] * 60])
        left, right = sound.render_game(rom, 0, 0.1)
        self.assertGreater(len(left), 1500)
        self.assertEqual(left, right)
        self.assertTrue(any(left[1000:]))                            # still sounding after many loops of the sample


class CleanTest(unittest.TestCase):
    def test_table_keeps_a_slow_wave(self):
        s = Sample(array("b", [round(100 * math.sin(i / 8)) for i in range(200)]), 16000)
        t = sound_clean.Table(s)
        for i in range(40, 160):
            want = 100 * math.sin((i + 0.5) / 8)
            self.assertAlmostEqual(t.out[i * sound_clean.OVER + sound_clean.OVER // 2], want, delta=1.5)

    def test_pingpong_is_unrolled(self):
        t = sound_clean.Table(Sample(array("b", [0, 0, 10, 20]), 16000, 2, True))
        self.assertEqual((t.end, t.loop), (6, 4))

    def test_add_stops_at_the_end_and_loops(self):
        add = sound_clean.CleanMixer.add
        flat = array("b", [64] * 20)
        a, b = [0.0] * 50, [0.0] * 50
        _, on = add(sound_clean.Table(Sample(flat, 1)), 0.0, 1.0, 1, 1, 0, 0, 1, 50, a, b)
        self.assertFalse(on)
        self.assertEqual((a[30:], b), ([0.0] * 20, [0.0] * 50))
        pos, on = add(sound_clean.Table(Sample(flat, 1, 10)), 0.0, 1.0, 1, 1, 0, 0, 1, 50, a, b)
        self.assertTrue(on)
        self.assertTrue(10 <= pos <= 20)

    def test_song_ends_where_it_repeats(self):
        rows = [event(1, 60, 0, 64)] + [b""] * 9, [event(1, 60, 0, 20)] + [b""] * 8 + [event(1, effect=(2, 1))]
        rom = make_rom(rows, order=(0, 1))
        left, right, start, exact = sound_clean.render_song(rom, 0)
        bar = 20 * 400 * sound_clean.RATE / sound.MIX_RATE           # 10 rows of 2 ticks
        self.assertTrue(exact)
        self.assertEqual(len(left), len(right))
        self.assertAlmostEqual(len(left) - start, bar, delta=2)

    def test_effect_length_and_loop_mark(self):
        rom = make_rom([[b""]])
        out, loop = sound_clean.render_sfx(rom, 0)
        self.assertEqual((len(out), loop), (300, False))
        self.assertTrue(sound_clean.render_sfx(rom, 1)[1])


if __name__ == "__main__":
    unittest.main()
