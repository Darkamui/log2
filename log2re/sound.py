"""The game's music player and sound tables, read from the ROM (read-only, stdlib only).

The formats are documented in docs/SOUND.md. `Player` follows the game tick by tick. It can be mixed in two ways:
`mix_game` gives the game's own 8-bit output (compared with the emulator byte by byte by tools/compare_sound.py), and
log2re/sound_clean.py gives the same notes without the 8-bit rounding and the rough resampling.
"""
from __future__ import annotations

import struct
from array import array
from dataclasses import dataclass, field

BASE = 0x08000000
SFX_TABLE, SFX_COUNT = 0x080E15B0, 64
SONG_TABLE, SONG_COUNT = 0x081D4B2C, 44
NOTE_TABLE, NOTE_COUNT = 0x087FC93C, 120
STEP_DOWN, STEP_UP = 0x087FCE9C, 0x087FCC1C            # per-tick pitch factors: / 65536 and / 16384
FINE_DOWN, FINE_UP = 0x087FCE1C, 0x087FCB9C            # small pitch factors: / 65536 and / 32768
SINE_TABLE = 0x087FD09C
MIX_RATE = 16777216 / 1050                             # Timer0 reload 0xFBE6
MASTER = 4
CHANNELS = 16                                          # 1..15 are used
TICK = 40000                                           # samples per tick = TICK // tempo
OFF = 255


class Rom:
    def __init__(self, data: bytes):
        self.b = data

    def raw(self, a: int, n: int) -> bytes:
        return self.b[a - BASE:a - BASE + n]

    def unpack(self, fmt: str, a: int) -> tuple:
        return struct.unpack_from("<" + fmt, self.b, a - BASE)

    def u8(self, a: int) -> int:
        return self.b[a - BASE]


@dataclass
class Sample:
    """One sound effect or instrument: signed 8-bit mono."""
    data: array
    rate: int
    loop_start: int | None = None
    pingpong: bool = False


def mul(a: int, b: int) -> int:
    """The game keeps 32 bits. Very high notes overflow, and that is audible."""
    return a * b & 0xFFFFFFFF


def signed(data: bytes) -> array:
    return array("b", data)


def sfx(rom: Rom, n: int) -> Sample:
    # The second word is 0 or 1 for a plain or looped sound. A few entries hold other data there: not looped.
    data, loop, length, rate = rom.unpack("IIHH", SFX_TABLE + n * 12)
    return Sample(signed(rom.raw(data, length)), rate, 0 if loop == 1 else None)


def instrument(rom: Rom, bank: int, n: int) -> Sample:
    data, mode, start, length, rate = rom.unpack("IHHHH", bank + n * 12)
    return Sample(signed(rom.raw(data, length)), rate, start if mode & 1 else None, bool(mode & 2))


@dataclass
class Event:
    channel: int
    flags: int
    note: int | None = None
    instrument: int | None = None
    volume: int | None = None
    effect: int | None = None
    param: int = 0


@dataclass
class Song:
    tempo: int
    speed: int
    bank: int
    order: list[int]
    patterns: dict[int, list[list[Event]]] = field(default_factory=dict)


def pattern(rom: Rom, a: int, presets: bytes, memory: list[int]) -> list[list[Event]]:
    """`memory` is the flag byte each channel used last; it carries over between events."""
    rows = []
    count, a = rom.u8(a), a + 1
    for _ in range(count):
        row = []
        while (b := rom.u8(a)) != 0:
            a += 1
            preset, channel = b >> 4, b & 15
            if preset == 0:
                memory[channel] = rom.u8(a)
                a += 1
            flags = presets[preset - 2] if preset >= 2 else memory[channel]
            e = Event(channel, flags)
            if flags & 1:
                e.note, a = rom.u8(a), a + 1
            if flags & 2:
                e.instrument, a = rom.u8(a), a + 1
            if flags & 4:
                e.volume, a = rom.u8(a), a + 1
            if flags & 8:
                e.effect, e.param, a = rom.u8(a), rom.u8(a + 1), a + 2
            row.append(e)
        a += 1
        rows.append(row)
    return rows


def song(rom: Rom, n: int) -> Song:
    table, order_at, bank, presets_at, tempo, speed = rom.unpack("IIIIBB", SONG_TABLE + n * 20)
    s = Song(tempo, speed, bank, [])
    while (p := rom.u8(order_at + len(s.order))) != 0xFF:
        s.order.append(p)
    presets = rom.raw(presets_at, 14)
    memory = [0] * 16
    for p in s.order:
        if p not in s.patterns:
            s.patterns[p] = pattern(rom, rom.unpack("I", table + p * 4)[0], presets, memory)
    return s


class Voice:
    def __init__(self):
        self.flags = self.note = self.inst = self.playing_inst = self.effect = self.param = 0
        self.vol = self.volume = 64                    # as written in the song, and as it is now
        self.active = self.playing = self.target_set = False
        self.todo = set()                              # changes applied at the end of the tick: pitch, start, sample, level
        self.mode = 0                                  # 0: no tick work, 1: while a note plays, 2: always
        self.handler = None
        self.base = self.freq = self.target = 0
        self.pan = self.left = self.right = 0
        self.pos = self.step = 0                       # 14-bit fixed point
        self.sample = None
        self.back = False                              # ping-pong, going backwards
        self.slide = self.env = self.rate = self.retrigger = self.countdown = 0
        self.phase = self.speed = self.depth = 0

    def state(self) -> tuple:
        return tuple((tuple(sorted(v)) if isinstance(v, set) else getattr(v, "__name__", id(v)) if callable(v) else
                      id(v) if isinstance(v, Sample) else v) for k, v in sorted(vars(self).items()) if k != "flags")


class Player:
    def __init__(self, rom: Rom, music: Song):
        self.song = music
        self.freq = rom.unpack(f"{NOTE_COUNT}I", NOTE_TABLE)
        table = lambda a, n=64: rom.unpack(f"{n}H", a)                       # noqa: E731
        self.down, self.up = table(STEP_DOWN, 256), table(STEP_UP, 256)
        self.fine_down, self.fine_up = table(FINE_DOWN), table(FINE_UP)
        self.sine = rom.unpack("64b", SINE_TABLE)
        self.bank = {}
        self.rom = rom
        self.voices = [Voice() for _ in range(CHANNELS)]
        self.tick_len, self.speed = TICK // music.tempo, music.speed
        self.counter, self.row, self.rows, self.index, self.loops = 1, 0, 1, -1, 0
        self.jump = None

    def sample(self, n: int) -> Sample:
        if n not in self.bank:
            self.bank[n] = instrument(self.rom, self.song.bank, n)
        return self.bank[n]

    # -- the sequencer -----------------------------------------------------------------------------------------
    def tick(self) -> None:
        """One tick: read a row or run the tick work of each channel, then apply the changes."""
        self.counter -= 1
        if self.counter == 0:
            self.row += 1
            if self.jump is not None or self.row >= self.rows:
                if self.jump is not None and self.jump <= self.index:
                    self.loops += 1
                self.index, self.jump = self.index + 1 if self.jump is None else self.jump, None
                if self.index >= len(self.song.order):
                    self.index = 0
                    self.loops += 1
                self.pattern = self.song.patterns[self.song.order[self.index]]
                self.rows, self.row = len(self.pattern), 0
            for v in self.voices:
                v.flags = 0
            for e in self.pattern[self.row]:
                v = self.voices[e.channel]
                v.flags = e.flags
                if e.note is not None:
                    v.note = e.note
                if e.instrument is not None:
                    v.inst = e.instrument
                if e.volume is not None:
                    v.vol = e.volume
                if e.effect is not None:
                    v.effect, v.param = e.effect, e.param
            for v in self.voices[1:]:
                self.start_row(v)
            self.counter = self.speed
        else:
            for v in self.voices[1:]:
                if v.mode == 2 or (v.mode == 1 and v.playing):
                    v.handler(self, v)
        for v in self.voices[1:]:
            self.apply(v)

    def start_row(self, v: Voice) -> None:
        v.mode = 0
        if v.playing and v.freq != v.base:
            v.freq = v.base
            v.todo.add("pitch")
        if not v.flags:
            return
        effect = v.effect if v.flags & 0x88 else 0
        if effect == 7:
            return self.portamento(v)
        if effect == 27:
            v.countdown, v.handler, v.mode = v.param, Player.do_delay, 2
            return
        self.note_on(v)
        p = v.param
        if effect == 1:
            self.speed = max(1, p)
        elif effect == 2:                              # jump: the next row is the first one of this order entry
            self.jump = p
        elif effect == 4:
            self.envelope(v)
        elif effect in (5, 6):
            self.pitch_slide(v, effect == 5)
        elif effect == 8:
            self.vibrato(v)
        elif effect == 15:
            if v.flags & 0x11:
                v.pos, v.back = p << 22, False
                v.todo.discard("start")
        elif effect == 17:
            v.retrigger = p or v.retrigger
            v.countdown, v.handler, v.mode = v.retrigger & 15, Player.do_retrigger, 2
        elif effect == 20:
            if p:
                self.tick_len = TICK // p
        elif effect == 24:
            v.pan = p - 256 if p > 127 else p
            v.todo.add("level")

    def note_on(self, v: Voice) -> None:
        if v.flags & 0x11:
            if v.note == OFF:
                v.playing = v.active = False
                return
            v.volume = v.vol
            v.base = v.freq = self.freq[min(v.note, NOTE_COUNT - 1)]
            v.playing, v.target_set, v.mode, v.active = True, False, 0, True
            v.todo |= {"pitch", "start", "level"}
            if not v.flags & 0x20:
                v.playing_inst = v.inst
                v.todo.add("sample")
        elif v.flags & 0x44:
            v.volume = v.vol
            v.todo.add("level")

    # -- effects -----------------------------------------------------------------------------------------------
    def envelope(self, v: Voice) -> None:
        v.env = v.param or v.env
        hi, lo = v.env >> 4, v.env & 15
        if hi and lo:                                  # one step now
            if lo == 15:
                v.rate = hi
                self.do_louder(v)
            elif hi == 15:
                v.rate = lo
                self.do_softer(v)
            return
        v.rate, v.handler, v.mode = (hi, Player.do_louder, 1) if hi else (lo, Player.do_softer, 1)
        if v.rate == 15:
            v.handler(self, v)

    def do_louder(self, v: Voice) -> None:
        v.volume += v.rate
        if v.volume >= 64:
            v.volume, v.mode = 64, 0
        v.todo.add("level")

    def do_softer(self, v: Voice) -> None:
        v.volume -= v.rate
        if v.volume <= 0:
            v.volume, v.mode = 0, 0
        v.todo.add("level")

    @staticmethod
    def set_base(v: Voice, freq: int) -> None:
        v.base = v.freq = freq
        v.todo.add("pitch")

    def pitch_slide(self, v: Voice, down: bool) -> None:
        v.slide = v.param or v.slide
        if not v.playing:
            return
        hi, lo = v.slide >> 4, v.slide & 15
        if hi < 14:
            v.handler, v.mode = (Player.do_down if down else Player.do_up), 1
        elif down:
            self.set_base(v, mul(v.base, (self.down if hi == 15 else self.fine_down)[lo]) >> 16)
        else:
            self.set_base(v, mul(v.base, self.up[lo]) >> 14 if hi == 15 else mul(v.base, self.fine_up[lo]) >> 15)

    def do_down(self, v: Voice) -> None:
        self.set_base(v, mul(v.base, self.down[v.slide]) >> 16)

    def do_up(self, v: Voice) -> None:
        self.set_base(v, mul(v.base, self.up[v.slide]) >> 14)

    def portamento(self, v: Voice) -> None:
        v.slide = v.param or v.slide
        if not v.playing:
            return
        go = False
        if v.flags & 0x11:
            if v.note != OFF:
                v.target, v.target_set, go = self.freq[min(v.note, NOTE_COUNT - 1)], True, True
        else:
            go = v.target_set
        if go:
            v.handler, v.mode = (Player.do_glide_down if v.target <= v.base else Player.do_glide_up), 1
        if v.flags & 0x44:
            v.volume = v.vol
            v.todo.add("level")

    def do_glide_down(self, v: Voice) -> None:
        self.do_down(v)
        if v.base < v.target:
            self.arrive(v)

    def do_glide_up(self, v: Voice) -> None:
        self.do_up(v)
        if v.base > v.target:
            self.arrive(v)

    def arrive(self, v: Voice) -> None:
        self.set_base(v, v.target)
        v.mode, v.target_set = 0, False

    def vibrato(self, v: Voice) -> None:
        if not v.playing:
            return
        if v.flags & 0x11:
            v.phase = 0
        if v.param & 15:
            v.depth = 4 * v.param & 63
        if v.param >> 4:
            v.speed = v.param >> 4
        v.handler, v.mode = Player.do_vibrato, 1
        self.do_vibrato(v)

    def do_vibrato(self, v: Voice) -> None:
        v.phase = v.phase + v.speed & 63
        m = v.depth * self.sine[v.phase] >> 6
        v.freq = mul(v.base, self.fine_up[m]) >> 15 if m >= 0 else mul(v.base, self.fine_down[-m]) >> 16
        v.todo.add("pitch")

    def do_delay(self, v: Voice) -> None:
        v.countdown -= 1
        if v.countdown == 0:
            self.note_on(v)

    def do_retrigger(self, v: Voice) -> None:
        v.countdown -= 1
        if v.countdown == 0:
            v.active = v.playing = True
            v.todo.add("start")
            v.countdown = v.retrigger & 15

    def apply(self, v: Voice) -> None:
        if not v.active:
            return
        todo = v.todo
        if "level" in todo:
            loud = MASTER * v.volume
            v.left, v.right = (64 - v.pan) * loud >> 10, (64 + v.pan) * loud >> 10
        if "sample" in todo:
            v.sample = self.sample(v.playing_inst)
        if "start" in todo:
            v.pos, v.back = 0, False
        if "pitch" in todo:
            step = mul(4195, mul(v.freq, v.sample.rate) >> 14) + 2047 >> 12
            v.step = -step if v.back else step
        todo.clear()

    # -- mixing ------------------------------------------------------------------------------------------------
    def advance(self, v: Voice) -> None:
        s = v.sample
        v.pos += v.step
        end = len(s.data) << 14
        if s.loop_start is None:
            if v.pos >= end:
                v.active = False
        elif not s.pingpong:
            if v.pos >= end:
                v.pos -= end - (s.loop_start << 14)
        elif v.step > 0:
            if v.pos >= end:
                v.pos, v.step, v.back = end - 1 - (v.pos - end), -v.step, True
        elif v.pos < s.loop_start << 14:
            v.pos, v.step, v.back = 2 * (s.loop_start << 14) - v.pos, -v.step, False

    def mix_game(self, frames: int, left: array, right: array) -> None:
        a, b = [0] * frames, [0] * frames
        for v in self.voices[1:]:
            if not v.active:
                continue
            data, l, r = v.sample.data, v.left, v.right
            n = len(data)
            for i in range(frames):
                k = v.pos >> 14
                if k < n:
                    a[i] += data[k] * l
                    b[i] += data[k] * r
                self.advance(v)
                if not v.active:
                    break
        left.extend(max(-128, min(127, x >> 6)) for x in a)
        # The game adds both sides in one 32-bit number, so a negative left side takes 1 from the right side.
        right.extend(max(-128, min(127, y - (x < 0) >> 6)) for x, y in zip(a, b))


def render_game(rom: Rom, n: int, seconds: float) -> tuple[array, array]:
    p = Player(rom, song(rom, n))
    left, right = array("b"), array("b")
    while len(left) < seconds * MIX_RATE:
        p.tick()
        p.mix_game(p.tick_len, left, right)
    return left, right
