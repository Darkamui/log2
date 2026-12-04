import hashlib
import io
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
try:
    import numpy as np
    import filter_sprites as F
except ImportError:
    F = None


@unittest.skipIf(F is None, "numpy, scipy or Pillow not installed")
class FilterSprites(unittest.TestCase):
    def figure(self):
        p = np.zeros((32, 20, 4), np.uint8)
        p[2:29, 6:14] = (200, 40, 40, 255)          # body
        p[2:29, 6] = (140, 80, 30, 255)             # brown outline on the left
        p[10, 9] = (0, 0, 0, 255)                   # an eye
        p[28:31, 3:17] = (0, 0, 0, 255)             # disc
        return p

    def test_disc_is_found_and_the_rest_stays(self):
        m = F.shadow_mask(self.figure())
        self.assertEqual(int(m.sum()), 3 * 14)
        self.assertFalse(m[:28].any())

    def test_no_disc_for_small_things_or_coloured_feet(self):
        self.assertFalse(F.shadow_mask(self.figure()[20:]).any())
        p = self.figure()
        p[28:31] = 0
        self.assertFalse(F.shadow_mask(p).any())

    def test_only_the_brown_outline_gets_darker(self):
        out, disc = F.prepare(self.figure())
        self.assertEqual(out[10, 6].tolist(), [84, 48, 18, 255])
        self.assertEqual(out[10, 8].tolist(), [200, 40, 40, 255])
        self.assertFalse(out[disc].any())

    def test_soft_disc_is_behind_the_figure(self):
        out, disc = F.prepare(self.figure())
        big = out.repeat(F.K, 0).repeat(F.K, 1)
        end = F.finish(big, disc)
        solid = big[..., 3] == 255
        self.assertTrue((end[solid] == big[solid]).all())
        self.assertTrue(0 < end[29 * F.K, 10 * F.K, 3] <= round(255 * F.SHADOW))
        self.assertIs(F.finish(big, np.zeros_like(disc)), big)

    def test_only_the_checked_archive_is_unpacked(self):
        with tempfile.TemporaryDirectory() as d:
            archive = Path(d) / "p.tgz"
            with tarfile.open(archive, "w:gz") as t:
                info = tarfile.TarInfo("package/lib.js")
                info.size = 2
                t.addfile(info, io.BytesIO(b"ok"))
            good = hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertEqual((F.unpack(archive, f"{d}/a", good) / "lib.js").read_bytes(), b"ok")
            with self.assertRaises(SystemExit):
                F.unpack(archive, f"{d}/b", "0" * 64)
            self.assertFalse((Path(d) / "b").exists())


if __name__ == "__main__":
    unittest.main()
