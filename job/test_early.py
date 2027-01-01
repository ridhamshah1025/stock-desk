import datetime as dt
import unittest
from unittest.mock import patch

import rules
import watch
from sessions import ET

TODAY = dt.date(2026, 12, 21)


def line(level_tomorrow, slope=-1.0, n=100, **kw):
    """A falling line that is worth `level_tomorrow` on bar n (the next day)."""
    return {'A': 0, 'B': 50, 'a': level_tomorrow - slope * n, 'slope': slope, 'brk': None, 'touches': 3, **kw}


def wall(hi, n=2):
    return {'kind': 'R', 'lo': hi - 1, 'hi': hi, 'n': n}


class NearBreak(unittest.TestCase):
    def near(self, L=None, zs=(), px=100.0, atr=2.0, n=100):
        return rules.near_break(L, list(zs), [px], [atr], n)

    def test_line_value_is_for_the_next_day(self):
        got = self.near(line(103))                          # today's bar is still at 104
        self.assertEqual((got[0]['kind'], got[0]['level'], got[0]['atrs']), ('line', 103, 1.5))

    def test_two_atr_and_ten_percent_limits(self):
        self.assertTrue(self.near(line(104)))
        self.assertFalse(self.near(line(104.1)))
        self.assertTrue(self.near(line(110), atr=20))
        self.assertFalse(self.near(line(110.1), atr=20))

    def test_line_that_drops_under_the_price_tomorrow_is_the_nearest(self):
        got = self.near(line(99.5), zs=[wall(102)])         # today the line is at 100.5, still above the close
        self.assertEqual([(x['kind'], x['level'], x['atrs']) for x in got], [('line', 99.5, 0), ('flat', 102, 1.0)])

    def test_old_or_broken_line_is_skipped(self):
        self.assertFalse(self.near(line(103, stale=True)))
        self.assertFalse(self.near(line(103, brk=98)))
        self.assertFalse(self.near(None))

    def test_flat_level_is_the_top_of_the_nearest_wall(self):
        got = self.near(zs=[wall(103), wall(102), dict(wall(101), n=1), dict(wall(101.5), kind='S')])
        self.assertEqual([(x['kind'], x['level']) for x in got], [('flat', 102)])


class EarlyList(unittest.TestCase):
    def snap(self, atrs, n=2, **kw):
        return {'early': [{'kind': 'line', 'level': 50.0, 'gap': 1.0, 'atrs': atrs, 'n': n}], **kw}

    def test_best_five_smallest_distance_then_more_touches(self):
        snaps = {'A': self.snap(.5), 'B': self.snap(.1), 'C': self.snap(.5, 4), 'D': self.snap(.9), 'E': self.snap(.3),
                 'F': self.snap(1.9), 'K': self.snap(.01, knife=True), 'N': {'early': []}, 'O': {}}
        got = watch.early_list(snaps, TODAY)
        self.assertEqual([r['t'] for r in got], ['B', 'E', 'C', 'A', 'D'])
        self.assertEqual(got[0]['asof'], str(TODAY))

    def test_owner_rows_reads_the_list(self):
        seen = []

        def db(path):
            seen.append(path)
            return [{'user_id': 'u', 'key': 'earlyList', 'value': [1], 'updated_at': ''}]
        self.assertEqual(watch.owner_rows(db)[1]['earlyList'], [1])
        self.assertIn('earlyList', seen[0])


class EarlyAlerts(unittest.TestCase):
    def state(self, age=1):
        return {'earlyList': [{'t': 'XYZ', 'kind': 'line', 'level': 350.0, 'gap': 1.0, 'asof': str(TODAY - dt.timedelta(days=age))}]}

    def test_alert_text_and_key(self):
        k, once, text = watch.level_hits(self.state(), {'XYZ': {'p': 352.1}}, TODAY)[0]
        self.assertEqual((k, once), ('early|XYZ|line|2026-12-20', True))
        self.assertEqual(text, 'XYZ is over its line $350.00 (now $352.10). Early: not proven until the 4 PM close.')
        self.assertFalse(watch.level_hits(self.state(), {'XYZ': {'p': 350.0}}, TODAY))

    def test_old_list_is_ignored(self):
        self.assertTrue(watch.level_hits(self.state(4), {'XYZ': {'p': 352.1}}, TODAY))
        self.assertFalse(watch.level_hits(self.state(5), {'XYZ': {'p': 352.1}}, TODAY))

    def test_sent_once_and_only_on_a_live_quote(self):
        now, rows, sent = dt.datetime(2026, 12, 21, 11, 0, tzinfo=ET), dict(self.state(3)), []

        def db(path, body=None, prefer=None):
            if body is None:
                return [{'user_id': 'u', 'key': k, 'value': v, 'updated_at': ''} for k, v in rows.items()]
            rows[body[0]['key']] = body[0]['value']

        live = {'p': 352.1, 'state': 'REGULAR', 'at': now.isoformat(timespec='minutes')}
        with patch('daily.telegram', sent.append):
            self.assertEqual(watch.live_levels(db, {'XYZ': dict(live, state='PRE')}, now), 0)
            self.assertEqual(watch.live_levels(db, {'XYZ': live}, now), 1)
            self.assertEqual(watch.live_levels(db, {'XYZ': live}, now + dt.timedelta(minutes=15)), 0)
        self.assertEqual(len(sent), 1)

    def test_before_the_open(self):
        now = dt.datetime(2026, 12, 21, 8, 40, tzinfo=ET)
        q = lambda kind, mins: {'p': 340, 'ext': {'kind': kind, 'p': 353.0},
                                'at': (now - dt.timedelta(minutes=mins)).isoformat(timespec='minutes')}
        rows = {'XYZ': q('pre-market', 10), 'OLD': q('pre-market', 60), 'AH': q('after hours', 10), 'BAD': {}}
        self.assertEqual(watch.before_open({'quotes': rows}, now), {'XYZ': 353.0})
        saved = []

        def db(path, body=None, prefer=None):
            if body is None:
                return [{'user_id': 'u', 'key': k, 'value': v, 'updated_at': ''} for k, v in self.state(3).items()]
            saved.append(body[0]['key'])

        self.assertIsNone(watch.morning(db, {}, TODAY, {'XYZ': 349.0}))
        text = watch.morning(db, {}, TODAY, {'XYZ': 353.0})
        self.assertIn('Already above the line before the open', text)
        self.assertIn('<b>XYZ</b> $353.00, over its line $350.00', text)
        self.assertNotIn('act on', text)
        self.assertEqual(saved, ['watchSent'])


if __name__ == '__main__':
    unittest.main()
