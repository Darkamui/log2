"""tools/build_hd_assets.py --art: improved pictures replace MMPX ones of the same path and size (made-up pictures)."""
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parents[1] / "tools")]
import build_hd_assets as hd  # noqa: E402


def picture(w: int, h: int, value: int) -> np.ndarray:
    return np.full((h, w, 4), value, np.uint8)


class OverlayTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root, self.art, self.outputs = Path(self.tmp.name) / "assets", Path(self.tmp.name) / "art", {}
        hd.save(self.root / "hd/ui/face.png", picture(8, 8, 10), self.outputs, self.root)
        hd.save(self.root / "hd/ui/font.png", picture(8, 8, 20), self.outputs, self.root)

    def test_replaces_only_what_is_there(self):
        before = dict(self.outputs)
        hd.save(self.art / "ui/face.png", picture(8, 8, 99), {}, self.art)
        self.assertEqual(hd.overlay(self.art, self.root, self.outputs), ["ui/face.png"])
        self.assertEqual(hd.load(self.root / "hd/ui/face.png")[0, 0, 0], 99)
        self.assertEqual(hd.load(self.root / "hd/ui/font.png")[0, 0, 0], 20)
        self.assertNotEqual(before["hd/ui/face.png"], self.outputs["hd/ui/face.png"])
        self.assertEqual(before["hd/ui/font.png"], self.outputs["hd/ui/font.png"])

    def test_twice_the_size_is_allowed(self):
        hd.save(self.art / "ui/face.png", picture(16, 16, 99), {}, self.art)
        self.assertEqual(hd.overlay(self.art, self.root, self.outputs), ["ui/face.png"])
        self.assertEqual(hd.load(self.root / "hd/ui/face.png").shape, (16, 16, 4))

    def test_wrong_size_is_refused(self):
        hd.save(self.art / "ui/face.png", picture(16, 8, 99), {}, self.art)
        with self.assertRaises(SystemExit):
            hd.overlay(self.art, self.root, self.outputs)

    def test_unknown_picture_is_refused(self):
        hd.save(self.art / "ui/new.png", picture(8, 8, 99), {}, self.art)
        with self.assertRaises(SystemExit):
            hd.overlay(self.art, self.root, self.outputs)


if __name__ == "__main__":
    unittest.main()
