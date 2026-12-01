import unittest

from tools.gate1a_layout import survey


class TestLayoutSurvey(unittest.TestCase):
    def test_embedded_header_and_truncated_candidate(self):
        header = bytearray(0xc0)
        header[4:0xa0] = bytes(range(156))  # Synthetic, not a Nintendo logo.
        header[0xa0:0xac] = b'TESTROM00000'
        header[0xac:0xb0] = b'TEST'
        header[0xb2] = 0x96
        header[0xbd] = (-sum(header[0xa0:0xbd]) - 0x19) & 255
        data = bytes(header + bytearray(64) + header + header[:0xa0])
        result = survey(data)
        self.assertEqual([h['offset_hex'] for h in result['logo_matched_header_candidates']],
                         ['0x0', '0x100'])
        self.assertTrue(all(h['header_complement_valid']
                            for h in result['logo_matched_header_candidates']))
        self.assertEqual(result['aligned_8mib_windows'], [])

    def test_8mib_windows_skip_partial_tail(self):
        data = b'\xff' * (8 * 1024 * 1024 + 100)
        # Make the first logo unique so the scanner does not find millions of matches.
        data = data[:4] + bytes(range(156)) + data[0xa0:]
        result = survey(data)
        self.assertEqual(len(result['aligned_8mib_windows']), 1)
        self.assertEqual(result['aligned_8mib_windows'][0]['offset_hex'], '0x0')
