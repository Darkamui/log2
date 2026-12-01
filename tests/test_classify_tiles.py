"""Tile classifier rules and helpers on synthetic inputs (no ROM data)."""
import struct
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT))

from classify_tiles import cell_features, check, classify_cell, label_components, walk_grid  # noqa: E402

GRASS, DIRT, BARK, ROCK = (150, 170, 40), (210, 150, 100), (60, 40, 30), (150, 90, 60)


class ClassifyTests(unittest.TestCase):
    def test_layer_rules(self):
        self.assertEqual(classify_cell(1, 0.4, GRASS, False), "canopy")
        self.assertEqual(classify_cell(1, 0.0, GRASS, False), "empty")
        self.assertEqual(classify_cell(2, 0.2, GRASS, True), "deco")
        self.assertEqual(classify_cell(2, 1.0, ROCK, False), "cliff_face")
        self.assertEqual(classify_cell(2, 1.0, GRASS, True), "cliff_top")
        self.assertEqual(classify_cell(3, 1.0, GRASS, True), "ground")
        self.assertEqual(classify_cell(3, 1.0, DIRT, True), "path")
        self.assertEqual(classify_cell(3, 1.0, DIRT, False), "trunk")
        self.assertEqual(classify_cell(3, 1.0, BARK, False), "trunk")
        self.assertEqual(classify_cell(3, 1.0, (20, 60, 20), True), "shade")
        self.assertEqual(classify_cell(3, 1.0, (30, 60, 200), True), "water")

    def test_cell_features(self):
        img = np.zeros((16, 16, 4), np.uint8)
        img[:8, :8] = (10, 20, 30, 255)          # cell (0,0) fully opaque
        img[8:12, 8:16] = (100, 100, 100, 255)   # cell (1,1) half opaque
        opaque, rgb = cell_features(img, 2, 2)
        self.assertEqual(opaque.tolist(), [[1.0, 0.0], [0.0, 0.5]])
        self.assertEqual(rgb[0, 0].tolist(), [10, 20, 30])
        self.assertEqual(rgb[1, 1].tolist(), [100, 100, 100])

    def test_components_are_8_connected(self):
        m = np.array([[1, 0, 0, 1],
                      [0, 1, 0, 1],
                      [0, 0, 0, 0],
                      [1, 1, 0, 0]], bool)
        lab = label_components(m)
        self.assertEqual(lab.max(), 3)
        self.assertEqual(lab[0, 0], lab[1, 1])          # diagonal neighbours join
        self.assertNotEqual(lab[0, 0], lab[0, 3])
        self.assertEqual(lab[0, 0], 1)                   # raster order labelling

    def test_walk_grid_bit_layout(self):
        words = [0] * 2048
        words[8 * 3 + (40 >> 5)] |= 1 << (40 & 31)     # cell (40, 3) open
        grid = walk_grid(struct.pack("<2048I", *words), 64, 8)
        self.assertEqual(list(zip(*np.nonzero(grid))), [(3, 40)])

    def test_check_flags_unwalkable_classes(self):
        walk = np.array([[True, True]])
        good = {"class": {3: [["ground", "path"]], 2: [["empty", "deco"]]}}
        bad = {"class": {3: [["ground", "trunk"]], 2: [["cliff_face", "empty"]]}}
        self.assertEqual(check(good, walk), [])
        self.assertEqual(len(check(bad, walk)), 2)


if __name__ == "__main__":
    unittest.main()
