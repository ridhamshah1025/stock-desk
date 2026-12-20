import unittest
from daily import iv_history90


class TestIVHistory(unittest.TestCase):
    def test_nearest_valid_and_repeat_close(self):
        def snap(day, quotes):
            return {'d': [day], 'opt': {'atm': [{'days': days, 'iv': iv} for days, iv in quotes]}}
        a = snap('2026-12-16', [(7, 99), (30, 60), (90, None), (93, 40), (75, 38)])
        b = snap('2026-12-17', [(60, 36), (95, 32), (365, 22)])
        b['iv90History'] = iv_history90(a, b)
        self.assertEqual(b['iv90History'], {'2026-12-16': 40, '2026-12-17': 32})
        self.assertEqual(iv_history90(b, b), b['iv90History'])
        self.assertEqual(iv_history90(b, snap('2026-12-18', [(30, 60), (121, 33)])), b['iv90History'])
        self.assertEqual(iv_history90(b, snap('2026-12-17', [(90, 31)]))['2026-12-17'], 31)
