"""MMPX pixel-art magnification (2x per pass), vectorized with numpy.

Independent implementation of the rule set published in
  M. McGuire, M. Gagiu, "MMPX Style-Preserving Pixel-Art Magnification",
  Journal of Computer Graphics Techniques 10(2), 2021 (reference code: MIT license).
Not byte-verified against the reference implementation. Its invariants are tested in
tests/test_upscale.py on synthetic images:
  - the output contains only input colors, so ROM palettes are preserved;
  - flat regions and isolated pixels become plain 2x2 blocks;
  - transposed or flipped input gives a transposed or flipped result.

Each pixel E becomes 2x2 sub-pixels  J K  , chosen by ordered rules over the 5x5
                                     L M
neighbourhood:
        P
      A B C
    Q D E F R
      G H I
        S
Fully transparent pixels are normalized to (0, 0, 0, 0) first.

usage: python tools/upscale_mmpx.py IN.png OUT.png [--passes 2]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from log2re import png  # noqa: E402


def _luma(v: np.ndarray) -> np.ndarray:
    # Transparent pixels count as "brightest", so opaque outlines win against the background.
    v = v.astype(np.int64)
    return ((v & 255) + ((v >> 8) & 255) + ((v >> 16) & 255) + 1) * (256 - ((v >> 24) & 255))


def mmpx2x(rgba: np.ndarray) -> np.ndarray:
    """(h, w, 4) uint8 -> (2h, 2w, 4) uint8."""
    h, w = rgba.shape[:2]
    px = np.array(rgba, dtype=np.uint8, copy=True)
    px[px[..., 3] == 0] = 0
    c = np.ascontiguousarray(px).view("<u4")[..., 0]
    pad = np.pad(c, 3, mode="edge")

    def s(dx: int, dy: int) -> np.ndarray:
        return pad[3 + dy:3 + dy + h, 3 + dx:3 + dx + w]

    A, B, C = s(-1, -1), s(0, -1), s(1, -1)
    D, E, F = s(-1, 0), s(0, 0), s(1, 0)
    G, H, I = s(-1, 1), s(0, 1), s(1, 1)
    P, Q, R, S = s(0, -2), s(-2, 0), s(2, 0), s(0, 2)
    Bl, Dl, El, Fl, Hl = (_luma(x) for x in (B, D, E, F, H))

    def any3(x, a, b, c_): return (x == a) | (x == b) | (x == c_)
    def all2(x, a, b): return (x == a) & (x == b)
    def all3(x, a, b, c_): return (x == a) & (x == b) & (x == c_)
    def all4(x, a, b, c_, d): return (x == a) & (x == b) & (x == c_) & (x == d)
    def none2(x, a, b): return (x != a) & (x != b)
    def none4(x, a, b, c_, d): return (x != a) & (x != b) & (x != c_) & (x != d)

    J, K, L, M = E.copy(), E.copy(), E.copy(), E.copy()

    def put(dst, cond, val):
        np.copyto(dst, val, where=cond)

    # 1:1 slopes
    put(J, (D == B) & (D != H) & (D != F) & ((El >= Dl) | (E == A)) & any3(E, A, C, G)
        & ((El < Dl) | (A != D) | (E != P) | (E != Q)), D)
    put(K, (B == F) & (B != D) & (B != H) & ((El >= Bl) | (E == C)) & any3(E, A, C, I)
        & ((El < Bl) | (C != B) | (E != P) | (E != R)), B)
    put(L, (H == D) & (H != F) & (H != B) & ((El >= Hl) | (E == G)) & any3(E, A, G, I)
        & ((El < Hl) | (G != H) | (E != S) | (E != Q)), H)
    put(M, (F == H) & (F != B) & (F != D) & ((El >= Fl) | (E == I)) & any3(E, C, G, I)
        & ((El < Fl) | (I != H) | (E != R) | (E != S)), F)

    # Intersections
    cond = (E != F) & all4(E, C, I, D, Q) & all2(F, B, H) & (F != s(3, 0))
    put(K, cond, F); put(M, cond, F)
    cond = (E != D) & all4(E, A, G, F, R) & all2(D, B, H) & (D != s(-3, 0))
    put(J, cond, D); put(L, cond, D)
    cond = (E != H) & all4(E, G, I, B, P) & all2(H, D, F) & (H != s(0, 3))
    put(L, cond, H); put(M, cond, H)
    cond = (E != B) & all4(E, A, C, H, S) & all2(B, D, F) & (B != s(0, -3))
    put(J, cond, B); put(K, cond, B)
    cond = (Bl < El) & all4(E, G, H, I, S) & none4(E, A, D, C, F)
    put(J, cond, B); put(K, cond, B)
    cond = (Hl < El) & all4(E, A, B, C, P) & none4(E, D, G, I, F)
    put(L, cond, H); put(M, cond, H)
    cond = (Fl < El) & all4(E, A, D, G, Q) & none4(E, B, C, I, H)
    put(K, cond, F); put(M, cond, F)
    cond = (Dl < El) & all4(E, C, F, I, R) & none4(E, B, A, G, H)
    put(J, cond, D); put(L, cond, D)

    # 2:1 slopes
    hb = H != B
    c1 = hb & (H != A) & (H != E) & (H != C)
    put(L, c1 & all3(H, G, F, R) & none2(H, D, s(2, -1)), M)
    put(M, c1 & all3(H, I, D, Q) & none2(H, F, s(-2, -1)), L)
    c2 = hb & (B != I) & (B != G) & (B != E)
    put(J, c2 & all3(B, A, F, R) & none2(B, D, s(2, 1)), K)
    put(K, c2 & all3(B, C, D, Q) & none2(B, F, s(-2, 1)), J)
    fd = F != D
    c3 = fd & (D != I) & (D != E) & (D != C)
    put(J, c3 & all3(D, A, H, S) & none2(D, B, s(1, 2)), L)
    put(L, c3 & all3(D, G, B, P) & none2(D, H, s(1, -2)), J)
    c4 = fd & (F != E) & (F != A) & (F != G)
    put(K, c4 & all3(F, C, H, S) & none2(F, B, s(-1, 2)), M)
    put(M, c4 & all3(F, I, B, P) & none2(F, H, s(-1, -2)), K)

    out = np.empty((2 * h, 2 * w), dtype="<u4")
    out[0::2, 0::2], out[0::2, 1::2], out[1::2, 0::2], out[1::2, 1::2] = J, K, L, M
    return out.view(np.uint8).reshape(2 * h, 2 * w, 4)


def upscale(rgba: np.ndarray, passes: int = 2) -> np.ndarray:
    for _ in range(passes):
        rgba = mmpx2x(rgba)
    return rgba


def upscale_png_bytes(data: bytes, passes: int = 2) -> bytes:
    w, h, pixels = png.decode(data)
    out = upscale(np.frombuffer(pixels, np.uint8).reshape(h, w, 4), passes)
    return png.encode(out.shape[1], out.shape[0], out.tobytes(), 4)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--passes", type=int, default=2)
    a = ap.parse_args()
    Path(a.dst).write_bytes(upscale_png_bytes(Path(a.src).read_bytes(), a.passes))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
