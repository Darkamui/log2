import unittest
from tools.inspect_rom import inspect

class TestInspect(unittest.TestCase):
    def test_synthetic_header(self):
        b = bytearray(192)
        b[0xa0:0xac] = b'TESTROM00000'
        b[0xac:0xb0] = b'TEST'
        b[0xb2] = 0x96
        b[0xbd] = (-sum(b[0xa0:0xbd]) - 0x19) & 255
        result = inspect(b)
        self.assertEqual(result['game_code'], 'TEST')
        self.assertTrue(result['header_complement_valid'])
        self.assertTrue(result['fixed_header_byte_valid'])
        b[0xbd] ^= 1
        self.assertFalse(inspect(b)['header_complement_valid'])
    def test_short(self):
        with self.assertRaises(ValueError):
            inspect(b'123')

if __name__ == '__main__':
    unittest.main()
