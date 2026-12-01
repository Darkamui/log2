"""MMPX invariants on synthetic images (no ROM data)."""
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT))

from upscale_mmpx import mmpx2x, upscale, upscale_png_bytes  # noqa: E402
from log2re import png  # noqa: E402

WHITE = (255, 255, 255, 255)
BLACK = (0, 0, 0, 255)


def image(rows, colors):
    return np.array([[colors[ch] for ch in row] for row in rows], dtype=np.uint8)


def random_image(seed, h=24, w=20, ncolors=4):
    rng = np.random.default_rng(seed)
    pal = rng.integers(0, 256, size=(ncolors, 4), dtype=np.uint8)
    pal[:, 3] = 255
    pal[0] = 0  # one transparent entry
    # Blocky noise produces many slopes and corners.
    idx = rng.integers(0, ncolors, size=(h // 2, w // 2)).repeat(2, 0).repeat(2, 1)
    idx[rng.random(idx.shape) < 0.15] = rng.integers(0, ncolors)
    return pal[idx]


class MmpxTests(unittest.TestCase):
    def test_flat_image_is_nearest(self):
        img = np.full((5, 7, 4), (10, 20, 30, 255), np.uint8)
        out = mmpx2x(img)
        self.assertEqual(out.shape, (10, 14, 4))
        self.assertTrue((out == img.repeat(2, 0).repeat(2, 1)).all())

    def test_isolated_pixel_stays_a_block(self):
        img = image(["....", ".#..", "....", "...."], {".": WHITE, "#": BLACK})
        self.assertTrue((mmpx2x(img) == img.repeat(2, 0).repeat(2, 1)).all())

    def test_output_palette_is_subset_of_input(self):
        for seed in range(6):
            img = random_image(seed)
            out = upscale(img, 2)
            colors_in = {tuple(p) for p in img.reshape(-1, 4)}
            colors_out = {tuple(p) for p in out.reshape(-1, 4)}
            self.assertLessEqual(colors_out, colors_in)

    def test_diagonal_edge_is_smoothed(self):
        n = 12
        yy, xx = np.mgrid[0:n, 0:n]
        img = np.where(((xx + yy) < n)[..., None], np.array(BLACK, np.uint8), np.array(WHITE, np.uint8))
        out = mmpx2x(img)
        nearest = img.repeat(2, 0).repeat(2, 1)
        black = lambda a: int((a[..., 0] == 0).sum())
        self.assertGreater(black(out), black(nearest))  # the staircase steps got filled
        # Interior of the diagonal is a clean 2x-resolution 45-degree edge through the outer
        # staircase corners (the darker colour wins the corner sub-pixel).
        Y, X = np.mgrid[0:2 * n, 0:2 * n]
        inner = (X > 3) & (X < 2 * n - 4) & (Y > 3) & (Y < 2 * n - 4)
        expect = (X + Y) <= 2 * n
        self.assertTrue(((out[..., 0] == 0) == expect)[inner].all())

    def test_symmetry_under_transpose_and_flips(self):
        for seed in range(8):
            img = random_image(seed + 100)
            out = mmpx2x(img)
            self.assertTrue((mmpx2x(img.transpose(1, 0, 2)) == out.transpose(1, 0, 2)).all(), f"transpose {seed}")
            self.assertTrue((mmpx2x(img[:, ::-1]) == out[:, ::-1]).all(), f"hflip {seed}")
            self.assertTrue((mmpx2x(img[::-1]) == out[::-1]).all(), f"vflip {seed}")

    def test_transparent_pixels_normalized(self):
        img = np.zeros((3, 3, 4), np.uint8)
        img[..., 0] = 200  # invisible garbage under alpha 0
        self.assertTrue((mmpx2x(img) == 0).all())

    def test_png_round_trip_deterministic(self):
        img = random_image(7)
        data = png.encode(img.shape[1], img.shape[0], img.tobytes(), 4)
        a, b = upscale_png_bytes(data), upscale_png_bytes(data)
        self.assertEqual(a, b)
        w, h, _ = png.decode(a)
        self.assertEqual((w, h), (img.shape[1] * 4, img.shape[0] * 4))


if __name__ == "__main__":
    unittest.main()
