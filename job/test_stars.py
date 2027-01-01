import contextlib
import datetime as dt
import io
import unittest
from unittest import mock

import stars
import tell
from sessions import ET

ASOF = '2026-12-29'                                          # a Tuesday
NOW = dt.datetime(2026, 12, 29, 16, 50, tzinfo=ET)
CLOSE = lambda d: dt.datetime.fromisoformat(d + 'T16:00').replace(tzinfo=ET)
AHEAD = ['2026-12-30', '2026-12-31', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13']


def row(new=None, p=101.0, dv=50, ok=3, cap=1000, rep=None, late=0, d=None, w=None):
    brk = {'brk': {'s': 'breakout', 'd': ASOF, 'lv': 100.0, 'late': late}}
    return {'p': p, 'dv': dv, 'ok': ['x'] * ok, 'cap': cap, 'rep': rep, 'day': 1.0, 'D': d or brk, 'W': w or {}, **({'new': new} if new else {})}


class Lists(unittest.TestCase):
    def test_a_list_can_be_switched_off(self):
        sets = {'tell': False, 'lists': [{'t': ['BBB', 'CCC'], 'tell': True}, {'t': ['DDD'], 'tell': False}, {'t': ['CCC', 'EEE']}]}
        self.assertEqual(stars.watched(sets, ['AAA', 'BBB']), ['BBB', 'CCC', 'EEE'])
        self.assertEqual(stars.watched(None, ['AAA', 'AAA']), ['AAA'])
        self.assertEqual(stars.watched({}, None), [])

    def test_every_change_in_words(self):
        rows = {'A': row({'D': 'broke'}), 'B': row({'D': 'near', 'W': 'down'}, p=95.0, d={'near': {'lv': 100.0}}, w={'down': {'lv': 99.0}}), 'C': row({'D': 'conf'}),
                'D': row({'D': 'fail'}, d={'fail': {'lv': 90.0}}), 'E': row(), 'F': row({'D': 'near'}, d={'near': {'lv': 100.99}})}
        got = stars.changes(['F', 'E', 'D', 'C', 'B', 'A', 'SPY'], rows)
        self.assertEqual([(x['t'], x['say']) for x in got], [
            ('C', 'confirmed its breakout over $100.00'), ('A', 'broke out over $100.00'),
            ('B', 'is close to breaking out. It needs a close over $100.00, 5.3% higher'), ('F', 'is close to breaking out. It needs a close over $100.99'),
            ('B', 'closed under its support $99.00 on the weeks chart'), ('D', 'failed. Its breakout over $90.00 did not hold')])


class Reports(unittest.TestCase):
    EARN = {'asof': ASOF, 'ahead': AHEAD, 'next': {'A': {'d': '2026-12-30', 's': 'b', 'x': 5.25}, 'B': {'d': '2026-12-31', 's': 'a'}, 'C': {'d': ASOF, 's': 'a'}, 'D': {'d': '2026-12-30', 's': None}}}

    def test_only_the_next_trading_day(self):
        self.assertEqual([x['t'] for x in stars.reports_soon(['A', 'B', 'C', 'D', 'Z'], self.EARN, ASOF)], ['C', 'A', 'D'])

    def test_on_the_last_day_of_a_week_the_whole_next_week(self):
        self.assertEqual(stars.report_limit('2026-12-29', AHEAD), '2026-12-30')
        self.assertEqual(stars.report_limit('2026-12-31', AHEAD[2:]), '2027-01-08')                # Friday is a holiday
        self.assertEqual(stars.report_limit('2026-12-24', ['2026-12-28', *AHEAD]), '2026-12-31')

    def test_an_older_report_list_is_not_used(self):
        self.assertEqual(stars.reports_soon(['A'], {**self.EARN, 'asof': '2026-12-28'}, ASOF), [])
        self.assertEqual(stars.reports_soon(['A'], None, ASOF), [])


class Best(unittest.TestCase):
    def test_the_order_is_the_one_of_the_page(self):
        new = {'D': 'broke'}
        rows = {'FIVE': row(new, ok=5), 'SOON': row(new, ok=5, rep='2027-01-02'), 'LATE': row(new, ok=6, late=2.5), 'BIG': row(new, ok=4, cap=9000), 'SMALL': row(new, ok=4),
                'LAST': row(new, ok=1), 'THIN': row(new, ok=6, dv=5), 'OLD': row(ok=6), 'NEAR': row({'D': 'near'}, ok=6, d={'near': {'lv': 1}})}
        got, count = stars.best_new(rows, NOW.date())
        self.assertEqual(([x['t'] for x in got], count), (['FIVE', 'LATE', 'BIG', 'SMALL', 'SOON'], 6))


class Run(unittest.TestCase):
    def go(self, mine, rows, now=NOW, earn=None, users=1, send=None, asof=ASOF):
        state = [{'user_id': f'user{u}', 'key': k, 'value': v} for u in range(users) for k, v in mine.items()]
        wrote, sent = [], []

        def db(path, body=None, prefer=None, method=None):
            if body is not None:
                return wrote.append(body)
            if path.startswith('user_state'):
                return state
            return [{'ticker': '_list', 'data': {'asof': asof, 'rows': rows}}] + ([{'ticker': '_earn', 'data': earn}] if earn else [])
        said = stars.run(db, send or sent.append, now, CLOSE)
        return said, sent, wrote

    def test_one_message_with_all_parts(self):
        said, sent, wrote = self.go({'stars': ['AAA', 'SPY']}, {'AAA': row({'D': 'broke'}), 'BBB': row({'D': 'broke'}, ok=6)}, earn={'asof': ASOF, 'ahead': AHEAD, 'next': {'AAA': {'d': '2026-12-30', 's': 'b', 'x': 5.25}}})
        self.assertEqual(tell.plain(sent[0]), """📊 The market today
Close of Tue, Dec 29

⭐ Your stars
🚀 AAA broke out over $100.00. Now $101.00.

📅 Your stars that report soon
• AAA Wed, Dec 30, before the open. Options expect ±5.2%.

🏆 New breakouts
1. BBB $101.00, over $100.00, 6 of 6 good signs
2. AAA $101.00, over $100.00, 3 of 6 good signs
Not tested. Many breakouts fail. This is not a list to buy.

Today · Breakouts · Falling knives · My stars""")
        self.assertIn('#scan:AAA">AAA</a>', sent[0])                                               # a tap opens the stock
        saved = wrote[0][0]
        self.assertEqual((saved['key'], saved['value']['asof'], saved['value']['items'][0]['t'], saved['value']['next'][0]['t']), ('starNow', ASOF, 'AAA', 'AAA'))
        self.assertNotIn('AAA', said)                                                              # the log is public

    def test_the_market_and_your_own_list(self):
        scan = {'bias': {'word': 'down', 'up': 1, 'down': 4, 'checks': [0] * 5, 'rose': 1200, 'fell': 2100}, 'since': '2026-12-28', 'spy': {'period': {'day': -.85, 'wtd': 1.2}},
                'rows': {'A': row({'D': 'broke'}), 'B': row({'D': 'conf'}), 'C': row(d={'freshSupport': 'down'})}}
        self.assertEqual(tell.plain(stars.market_part(scan)), """🧭 The market
🔴 Leans down, 1 of 5 checks point up and 4 down
S&P 500 🔴 −0.8% today, 🟢 +1.2% this week
1,200 stocks rose, 2,100 fell
🚀 1 broke out, 1 confirmed
🔪 1 broke down, 0 confirmed""")
        self.assertEqual(stars.market_part({'rows': {}}), '')
        text = stars.message(ASOF, [], [], [], 0, stars.changes(['A'], scan['rows']))
        self.assertIn('📋 Your stock list\n🚀 A broke out over $100.00', tell.plain(text))

    def test_check_only_stocks_are_not_your_list(self):
        rows = {'A': row({'D': 'broke'}), 'B': row({'D': 'broke'})}

        def db(path, body=None, prefer=None, method=None):
            if body is not None:
                return None
            if path.startswith('user_state'):
                self.assertIn('checkOnly', path)
                return [{'user_id': 1, 'key': 'starSets', 'value': {'best': False}}, {'user_id': 1, 'key': 'checkOnly', 'value': {'B': '2026-12-29'}}]
            return [{'ticker': 'A'}, {'ticker': 'B'}] if path.startswith('tickers') else [{'ticker': '_list', 'data': {'asof': ASOF, 'rows': rows}}]
        sent = []
        stars.run(db, sent.append, NOW, CLOSE)
        self.assertIn('A broke out', tell.plain(sent[0]))
        self.assertNotIn('B broke out', tell.plain(sent[0]))

    def test_one_message_per_close(self):
        self.assertEqual(self.go({'stars': ['AAA'], 'starNow': {'asof': ASOF}}, {'AAA': row({'D': 'broke'})})[1:], ([], []))
        self.assertEqual(len(self.go({'stars': ['AAA'], 'starNow': {'asof': '2026-12-28'}}, {'AAA': row({'D': 'broke'})})[1]), 1)

    def test_nothing_to_say_is_saved_but_not_sent(self):
        said, sent, wrote = self.go({'stars': ['AAA']}, {'AAA': row()})
        self.assertEqual((sent, wrote[0][0]['value']['items']), ([], []))

    def test_switched_off(self):
        self.assertEqual(self.go({'stars': ['AAA'], 'starSets': {'tell': False, 'best': False}}, {'AAA': row({'D': 'broke'})})[1], [])

    def test_no_message_for_an_old_close_or_two_accounts(self):
        rows = {'AAA': row({'D': 'broke'})}
        self.assertEqual(self.go({'stars': ['AAA']}, rows, now=NOW + dt.timedelta(hours=14))[1:], ([], []))
        self.assertEqual(self.go({'stars': ['AAA']}, rows, users=2)[1:], ([], []))
        self.assertEqual(self.go({}, rows)[1:], ([], []))

    def test_a_message_that_failed_is_tried_again(self):
        wrote = []
        with self.assertRaises(OSError):
            stars.run(lambda path, body=None, *a, **k: wrote.append(body) if body else [{'user_id': 1, 'key': 'stars', 'value': ['AAA']}] if path.startswith('user_state') else
                      [{'ticker': '_list', 'data': {'asof': ASOF, 'rows': {'AAA': row({'D': 'broke'})}}}], mock.Mock(side_effect=OSError), NOW, CLOSE)
        self.assertEqual(wrote, [])

    def test_the_log_does_not_show_an_address(self):
        with mock.patch('daily.db', side_effect=OSError('https://api.telegram.org/botSECRET')), self.assertRaises(SystemExit) as e, contextlib.redirect_stdout(io.StringIO()):
            stars.main()
        self.assertEqual(str(e.exception), 'Star message failed: OSError')


if __name__ == '__main__':
    unittest.main()
