"""Clean mixing of the game's music and sounds: the same notes, volumes and positions, without the 8-bit rounding,
the 16 kHz limit and the rough resampling of the GBA (stdlib only).

Samples are enlarged with a windowed sinc filter. Notes that are cut or restarted fade for 3 ms, so they do not click.
"""
from __future__ import annotations

import math
from array import array

from .sound import MIX_RATE, Player, Rom, Sample, sfx, song

RATE = 48000
OVER = 4                                               # enlarged samples per original sample, read with linear steps
TAPS = 8                                               # filter half width, in original samples
FADE = 144                                             # frames a cut note takes to fade
ATTACK = 24                                            # frames a new note takes to come in
GLIDE = 96                                             # frames of a volume change
SEAM = 1440                                            # frames of crossfade at the end of a loop
SCALE = 1 / 64 / 128                                   # game units (8-bit times volume) to -1..1
SFX_LEVEL = 24                                         # both sides, at full volume (observed)
QUIET = (None, 0.0, 0.0, 0.0, 0.0)


class Table:
    """A sample, unrolled so that a loop always runs forward, enlarged by OVER and limited to `1 / cut` of its band."""

    def __init__(self, s: Sample, cut: int = 1):
        data = list(s.data)
        self.loop = None
        if s.loop_start is not None and s.loop_start < len(data):
            if s.pingpong:
                data += data[s.loop_start:][::-1]
            self.loop = len(data) - s.loop_start
        self.end = len(data)
        n, half = len(data), TAPS * cut
        around = range(-half, n + half + 2)            # what the filter sees past the ends: the loop, or silence
        if self.loop:
            start = self.end - self.loop
            padded = [0 if i < 0 else data[i] if i < n else data[start + (i - start) % self.loop] for i in around]
        else:
            padded = [data[i] if 0 <= i < n else 0 for i in around]
        rows = []
        for phase in range(OVER):
            row = []
            for k in range(1 - half, half + 1):
                x = (k - phase / OVER) / cut
                w = 0.5 + 0.5 * math.cos(math.pi * x / TAPS) if abs(x) < TAPS else 0.0
                row.append((math.sin(math.pi * x) / (math.pi * x) if x else 1.0) * w)
            total = sum(row)
            rows.append([r / total for r in row])
        out = array("f")
        span = 2 * half
        for i in range(n + 1):                         # one more, so the last position can be read between two values
            part = padded[i + 1:i + 1 + span]
            for row in rows:
                out.append(sum(map(float.__mul__, row, map(float, part))))
        self.out = out


class CleanMixer:
    """Runs a Player and mixes what it plays. `last` holds what each channel was doing at the end of the tick before."""

    def __init__(self, player: Player):
        self.p = player
        self.tables: dict[tuple[int, int], Table] = {}
        self.last = [QUIET] * len(player.voices)
        self.time = 0.0

    def table(self, s: Sample, step: float) -> Table:
        cut = 1                                        # steps over the original sample: filter out what would fold back
        while step > cut * 1.5 and cut < 16:
            cut *= 2
        key = (id(s), cut)
        if key not in self.tables:
            self.tables[key] = Table(s, cut)
        return self.tables[key]

    @staticmethod
    def add(t: Table, pos: float, step: float, l0: float, l1: float, r0: float, r1: float, ramp: int,
            frames: int, left: list, right: list) -> tuple[float, bool]:
        """Adds one note. The volume moves from (l0, r0) to (l1, r1) in `ramp` frames."""
        out, end, loop = t.out, t.end, t.loop
        dl, dr = (l1 - l0) / ramp, (r1 - r0) / ramp
        i = 0
        while i < frames:
            if pos >= end:
                if not loop:
                    return pos, False
                pos -= loop * ((pos - end) // loop + 1)
            stop = frames if i >= ramp else min(frames, ramp)
            if step > 0:
                stop = min(stop, i + max(1, math.ceil((end - pos) / step)))
            moving = i < ramp
            x, dx = pos * OVER, step * OVER
            l, r = (l0 + dl * i, r0 + dr * i) if moving else (l1, r1)
            for j in range(i, stop):
                k = int(x)
                a = out[k]
                a += (out[k + 1] - a) * (x - k)
                left[j] += a * l
                right[j] += a * r
                x += dx
                if moving:
                    l += dl
                    r += dr
            pos, i = x / OVER, stop
        return pos, True

    def tick(self, left: array, right: array) -> None:
        p = self.p
        for v in p.voices:
            v.pos = -1                                 # a start writes the new position here
        p.tick()
        self.time += p.tick_len * RATE / MIX_RATE
        frames = int(self.time) - len(left)
        a, b = [0.0] * frames, [0.0] * frames
        for c, v in enumerate(p.voices):
            table, pos, step, l0, r0 = self.last[c]
            fresh = v.pos >= 0 or table is None
            if table and (fresh or not v.active):      # cut off: fade out
                n = min(FADE, frames)
                self.add(table, pos, step, l0, 0.0, r0, 0.0, n, n, a, b)
            self.last[c] = QUIET
            if not v.active:
                continue
            if fresh:
                pos, l0, r0 = float(max(v.pos, 0) >> 14), 0.0, 0.0
            step = v.step / 16384 * MIX_RATE / RATE
            t = self.table(v.sample, step)
            l1, r1 = v.left * SCALE, v.right * SCALE
            pos, v.active = self.add(t, pos, step, l0, l1, r0, r1, min(ATTACK if fresh else GLIDE, frames), frames, a, b)
            if v.active:
                self.last[c] = (t, pos, step, l1, r1)
        left.extend(a)
        right.extend(b)


def musical(p: Player, phase: bool) -> tuple:
    """Everything that decides how the song goes on, except where inside the samples we are."""
    skip = {"pos", "back", "flags", "sample", "handler", "todo"} | (set() if phase else {"phase"})
    return (p.index, p.row, p.counter, p.speed, p.tick_len,
            tuple(tuple(v for k, v in sorted(vars(x).items()) if k not in skip) for x in p.voices))


def render_song(rom: Rom, n: int, passes: int = 2) -> tuple[array, array, int, bool]:
    """Left, right, the frame to jump back to at the end, and whether the song really repeats from there.

    The end is the first moment the player is in a state it was in before. If that does not come in `passes` passes, the
    position of the vibrato is ignored."""
    p = Player(rom, song(rom, n))
    mixer, left, right = CleanMixer(p), array("f"), array("f")
    exact, loose, near = {}, {}, None
    while True:
        at = len(left)
        key = musical(p, True)
        if key in exact:
            start, end, same = exact[key], at, True
            break
        exact[key] = at
        key = musical(p, False)
        if key in loose and near is None:
            near = loose[key], at
        loose.setdefault(key, at)
        if p.loops >= passes:
            (start, end), same = near or (0, at), False
            break
        mixer.tick(left, right)
    del left[end:], right[end:]
    if start >= SEAM:                                  # the last moments lead into the moments before the loop point
        for side in (left, right):
            for i in range(SEAM):
                side[end - SEAM + i] += (side[start - SEAM + i] - side[end - SEAM + i]) * (i + 1) / SEAM
    return left, right, start, same


def render_sfx(rom: Rom, n: int) -> tuple[array, bool]:
    """One sound effect (mono) and whether it repeats."""
    s = sfx(rom, n)
    t = Table(Sample(s.data, s.rate))
    step = s.rate / RATE
    out, unused = [0.0] * math.ceil(t.end / step), [0.0] * math.ceil(t.end / step)
    level = SFX_LEVEL * SCALE
    CleanMixer.add(t, 0.0, step, level, level, 0.0, 0.0, 1, len(out), out, unused)
    return array("f", out), s.loop_start is not None
