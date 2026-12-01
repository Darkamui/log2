"""Minimal stdlib PNG codec: decode 8-bit gray/RGB/RGBA/indexed, encode RGB/RGBA."""
from __future__ import annotations

import struct
import zlib

from .savestate import PNG_MAGIC, png_chunks

_CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    return b if pb <= pc else c


def decode(data: bytes) -> tuple[int, int, bytes]:
    """Return (width, height, RGBA bytes). Supports bit depth 8, no interlace."""
    chunks = list(png_chunks(data))
    ihdr = next(body for kind, body in chunks if kind == "IHDR")
    width, height, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", ihdr)
    if depth != 8 or interlace or ctype not in _CHANNELS:
        raise ValueError(f"unsupported PNG: depth={depth} type={ctype} interlace={interlace}")
    palette = next((body for kind, body in chunks if kind == "PLTE"), b"")
    trns = next((body for kind, body in chunks if kind == "tRNS"), b"")
    raw = zlib.decompress(b"".join(body for kind, body in chunks if kind == "IDAT"))
    bpp = _CHANNELS[ctype]
    stride = width * bpp
    rows = []
    prev = bytearray(stride)
    pos = 0
    for _ in range(height):
        ftype = raw[pos]
        line = bytearray(raw[pos + 1:pos + 1 + stride])
        pos += 1 + stride
        for i in range(stride):
            a = line[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if ftype == 1:
                line[i] = (line[i] + a) & 255
            elif ftype == 2:
                line[i] = (line[i] + b) & 255
            elif ftype == 3:
                line[i] = (line[i] + ((a + b) >> 1)) & 255
            elif ftype == 4:
                line[i] = (line[i] + _paeth(a, b, c)) & 255
        rows.append(bytes(line))
        prev = line
    out = bytearray(width * height * 4)
    o = 0
    for line in rows:
        for x in range(width):
            if ctype == 6:
                out[o:o + 4] = line[x * 4:x * 4 + 4]
            elif ctype == 2:
                out[o:o + 4] = line[x * 3:x * 3 + 3] + b"\xff"
            elif ctype == 0:
                g = line[x]
                out[o:o + 4] = bytes((g, g, g, 255))
            elif ctype == 4:
                g = line[x * 2]
                out[o:o + 4] = bytes((g, g, g, line[x * 2 + 1]))
            else:
                idx = line[x]
                alpha = trns[idx] if idx < len(trns) else 255
                out[o:o + 4] = palette[idx * 3:idx * 3 + 3] + bytes((alpha,))
            o += 4
    return width, height, bytes(out)


def encode(width: int, height: int, pixels: bytes, channels: int = 3) -> bytes:
    """Encode RGB (channels=3) or RGBA (channels=4) bytes as a PNG."""
    if len(pixels) != width * height * channels:
        raise ValueError("pixel buffer size mismatch")
    stride = width * channels
    raw = b"".join(b"\0" + pixels[y * stride:(y + 1) * stride] for y in range(height))

    def chunk(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    ctype = 2 if channels == 3 else 6
    return (PNG_MAGIC + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, ctype, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
