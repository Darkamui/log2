"""mGBA savestate container handling (stdlib only).

The Qt frontend writes savestates as PNG screenshots carrying the serialized core in a
zlib-compressed private "gbAs" chunk (third_party/mgba-0.10.5/src/core/serialize.c). The
headless harness is built without libpng, so it loads the raw core state this module unwraps.
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def png_chunks(data: bytes):
    if not data.startswith(PNG_MAGIC):
        raise ValueError("not a PNG")
    pos = len(PNG_MAGIC)
    while pos + 8 <= len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        if len(body) != length:
            raise ValueError("truncated PNG chunk")
        yield kind.decode("latin-1"), body
        pos += 12 + length
        if kind == b"IEND":
            return


def raw_state(data: bytes) -> bytes:
    """Return the raw serialized core from a PNG or raw mGBA savestate."""
    if not data.startswith(PNG_MAGIC):
        return data
    for kind, body in png_chunks(data):
        if kind == "gbAs":
            return zlib.decompress(body)
    raise ValueError("PNG savestate has no gbAs chunk")


def unwrap(source: Path, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw_state(Path(source).read_bytes()))
    return dest
