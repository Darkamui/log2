"""Python client for the headless log2probe harness (tools/mgba_probe)."""
from __future__ import annotations

import subprocess
from pathlib import Path

from .savestate import PNG_MAGIC, unwrap

DEFAULT_EXE = Path(".build/mgba-headless/Release/log2probe.exe")

KEY = {
    "A": 0x001, "B": 0x002, "SELECT": 0x004, "START": 0x008,
    "RIGHT": 0x010, "LEFT": 0x020, "UP": 0x040, "DOWN": 0x080,
    "R": 0x100, "L": 0x200,
}


def keymask(keys: str | int | None) -> int:
    if keys is None or keys == "":
        return 0
    if isinstance(keys, int):
        return keys
    mask = 0
    for name in keys.replace("+", ",").split(","):
        name = name.strip().upper()
        if name:
            mask |= KEY[name]
    return mask


class ProbeError(RuntimeError):
    pass


class Probe:
    def __init__(self, exe: Path | str = DEFAULT_EXE):
        exe = Path(exe)
        if not exe.is_file():
            raise ProbeError(f"log2probe not built: {exe}")
        self.proc = subprocess.Popen(
            [str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, bufsize=1,
        )
        banner = self._line()
        if not banner.startswith("ok"):
            raise ProbeError(f"unexpected banner: {banner!r}")

    def _line(self) -> str:
        line = self.proc.stdout.readline()
        if not line:
            raise ProbeError("log2probe exited")
        return line.rstrip("\n")

    def cmd(self, text: str) -> str:
        self.proc.stdin.write(text + "\n")
        self.proc.stdin.flush()
        line = self._line()
        if not line.startswith("ok"):
            raise ProbeError(f"{text!r} -> {line}")
        return line[3:]

    # -- session ---------------------------------------------------------
    def rom(self, path) -> None:
        self.cmd(f"rom {Path(path).resolve()}")

    def load_save(self, path) -> None:
        self.cmd(f"load_save {Path(path).resolve()}")

    def loadstate(self, path, cache_dir: Path | str = ".build/log2re/states") -> None:
        """Load a raw or Qt PNG (.ss0) savestate; PNG states are unwrapped to cache_dir."""
        path = Path(path)
        if path.read_bytes()[:8] == PNG_MAGIC:
            path = unwrap(path, Path(cache_dir) / (path.stem + ".raw"))
        self.cmd(f"loadstate {path.resolve()}")

    def savestate(self, path) -> None:
        self.cmd(f"savestate {Path(path).resolve()}")

    def reset(self) -> None:
        self.cmd("reset")

    def run(self, frames: int = 1, keys: str | int | None = None) -> int:
        return int(self.cmd(f"run {frames} {keymask(keys):x}"))

    def frame(self) -> int:
        return int(self.cmd("frame"))

    # -- memory ----------------------------------------------------------
    def read(self, addr: int, length: int) -> bytes:
        return bytes.fromhex(self.cmd(f"read {addr:#x} {length}"))

    def u8(self, addr: int) -> int:
        return self.read(addr, 1)[0]

    def u16(self, addr: int) -> int:
        return int.from_bytes(self.read(addr, 2), "little")

    def u32(self, addr: int) -> int:
        return int.from_bytes(self.read(addr, 4), "little")

    def s16(self, addr: int) -> int:
        return int.from_bytes(self.read(addr, 2), "little", signed=True)

    def write(self, addr: int, data: bytes) -> None:
        self.cmd(f"write {addr:#x} {data.hex()}")

    def ioregs(self) -> bytes:
        """I/O register shadow (0x400 bytes) including write-only registers."""
        return bytes.fromhex(self.cmd("ioregs"))

    # -- video -----------------------------------------------------------
    def layers(self, mask: int = 0x7F) -> None:
        self.cmd(f"layers {mask:#x}")

    def shot_rgb(self, scratch: Path) -> bytes:
        """Return the current frame as 240*160*3 RGB bytes."""
        scratch = Path(scratch)
        self.cmd(f"shot {scratch.resolve()}")
        raw = scratch.read_bytes()
        rgb = bytearray(240 * 160 * 3)
        rgb[0::3] = raw[0::4]
        rgb[1::3] = raw[1::4]
        rgb[2::3] = raw[2::4]
        return bytes(rgb)

    def trace(self, frames: int, keys, ranges: list[tuple]) -> list[tuple[int, list[bytes]]]:
        """Run frames holding keys; return [(frame, [range bytes...])] after each frame.

        ranges: (addr, length) for bus memory or ("io", offset, length) for the I/O shadow.
        """
        spec = ",".join(
            f"io:{r[1]:#x}:{r[2]}" if r[0] == "io" else f"{r[0]:#x}:{r[1]}" for r in ranges
        )
        self.proc.stdin.write(f"trace {frames} {keymask(keys):x} {spec}\n")
        self.proc.stdin.flush()
        out = []
        while True:
            line = self._line()
            if line.startswith("f "):
                parts = line.split(" ")
                out.append((int(parts[1]), [bytes.fromhex(p) for p in parts[2:]]))
            elif line.startswith("ok"):
                return out
            else:
                raise ProbeError(f"trace -> {line}")

    def close(self) -> None:
        if self.proc.poll() is None:
            try:
                self.cmd("quit")
            except ProbeError:
                pass
            self.proc.wait(timeout=5)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
