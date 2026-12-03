"""tools/extract_items.py with a made-up ROM."""
import struct
import sys
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parents[1] / "tools")]
import extract_items as it  # noqa: E402
from extract_scene import Rom  # noqa: E402


class ItemsTest(unittest.TestCase):
    def test_rows(self):
        palette = struct.pack("<4H", 0, 31, 31 << 5, 31 << 10)
        data = bytearray(128)                                  # 16x8
        data[0], data[7], data[16] = 1, 2, 3
        out = it.rows_to_rgba(bytes(data), 16, 8, palette)
        px = lambda x, y: tuple(out[4 * (y * 16 + x):4 * (y * 16 + x) + 4])  # noqa: E731
        self.assertEqual([px(0, 0), px(7, 0), px(0, 1), px(1, 0)], [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (0, 0, 0, 0)])

    def test_record(self):
        base = 0x08000000
        rom = bytearray(max(it.TABLE, it.STRINGS) - base + 4096)
        rec = it.TABLE + it.SIZE - base
        rom[rec:rec + 16] = struct.pack("<4B2H2I", 1, 0, 1, 5, 0, 1, 16, 32)
        text = len(rom) - 64
        rom[text:text + 16] = b"Pear\0A pear\0".ljust(16, b"\0")
        rom[it.STRINGS - base:it.STRINGS - base + 8] = struct.pack("<2I", base + text, base + text + 5)
        r = it.record(Rom(bytes(rom)), 1)
        self.assertEqual((r["name"], r["text"], r["stored"], r["hold_up"], r["max"], r["w"], r["h"]), ("Pear", "A pear", 1, 1, 5, 16, 32))


if __name__ == "__main__":
    unittest.main()
