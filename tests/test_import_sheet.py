"""import_sheet.py on made-up figures. Needs cv2 (run with .build/venv-ai); skipped without it."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
try:
    import numpy as np
    import import_sheet as sheet
except ImportError:
    sheet = None


@unittest.skipIf(sheet is None, "cv2 not installed")
class ImportSheet(unittest.TestCase):
    def test_finds_a_mirrored_frame(self):
        cells = np.zeros((64, 64), bool)
        cells[40:50, 40:44] = cells[46:50, 40:52] = True
        frame = np.zeros((32, 16), bool)
        frame[2:12, 2:14] = cells[40:50, 40:52][:, ::-1]
        self.assertEqual(sheet.find_frame(frame, cells), (1, 1, True))
        self.assertIsNone(sheet.find_frame(np.ones((5, 5), bool), cells))

    def test_background_goes_and_figure_is_solid(self):
        img = np.full((60, 60, 4), (253, 253, 253, 190), np.uint8)
        img[10:50, 20:40] = (20, 10, 60, 240)
        img[20:30, 26:34] = (252, 252, 252, 200)                # shut in by the figure, dark around it
        cut = sheet.cut_out(img)
        self.assertEqual(cut[5, 5, 3], 0)
        self.assertEqual(cut[25, 30, 3], 0)
        self.assertEqual(cut[40, 30, 3], 255)

    def test_stands_on_the_same_feet(self):
        shape = np.zeros((32, 16), bool)
        shape[4:32, 5:11] = True
        part = np.zeros((35, 9, 4), np.float32)
        part[...] = 255
        out = sheet.place(part, shape, 28 / 35 * sheet.ZOOM)[..., 3] > 128
        ys, xs = np.where(out)
        self.assertEqual(ys.max(), 32 * sheet.ZOOM - 1)
        self.assertAlmostEqual((xs.min() + xs.max() + 1) / 2, 8 * sheet.ZOOM, delta=1)


if __name__ == "__main__":
    unittest.main()
