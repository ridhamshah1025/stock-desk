import datetime as dt
import unittest
from unittest.mock import patch

import earn_trade
import options_desk as od
import planning
import selection
import watch
from test_options_desk import TODAY, board, stock


def broke(level=97.0, stage='confirmed', days=3, **kw):
    """Weekly trend down, wide 40 days, a fresh daily breakout: the MSFT case of December 2026."""
    d = stock(weekly={'momentum': 'down', 'zones': []}, **kw)
    n = len(d['c'])
    return dict(d, h=d['h'][:-10] + [130] * 10, brk={'kind': 'line', 'stage': stage, 'level': level, 'i': n - 1 - days, 'conf': None})


class EarlyDirection(unittest.TestCase):
    def test_breakout_before_the_weekly_trend_is_early(self):
        info = od.direction(broke())
        self.assertEqual((info['bucket'], info['early'], info['wrong']), ('Up', True, 97.0))
        self.assertEqual(info['why'], 'Broke out, weekly trend not up yet')
        self.assertTrue(od.direction(broke(stage='breakout', days=0))['early'])

    def test_no_early_without_a_fresh_live_breakout(self):
        for d in (broke(stage='failed'), broke(days=16), broke(level=100.0), dict(broke(), brk=None), broke(knife=True)):
            info = od.direction(d)
            self.assertEqual((info['bucket'], info.get('early')), ("Don't know", None))
        self.assertTrue(od.direction(broke(days=15))['early'])

    def test_normal_reads_do_not_change(self):
        self.assertNotIn('early', od.direction(dict(stock(), brk=broke()['brk'])))
        calm = dict(stock(weekly={'momentum': 'down', 'zones': []}), brk=broke()['brk'])
        self.assertEqual(od.direction(calm)['bucket'], 'Range')


class EarlyBuild(unittest.TestCase):
    def test_every_check_passes_but_never_ready(self):
        x = od.build(broke(), board(), TODAY, account=10000, risk=0.04)
        self.assertTrue(all(c['ok'] for c in x['checks']), [c for c in x['checks'] if not c['ok']])
        self.assertEqual((x['verdict'], x['early'], x['bucket']), ('Early', True, 'Up'))

    def test_half_the_size_of_a_normal_setup(self):
        x = od.build(broke(), board(), TODAY, account=10000, risk=0.04)
        self.assertEqual(x['main']['size'], int(200 // x['main']['maxLoss']))
        self.assertIn('half risk $200', next(c['txt'] for c in x['checks'] if c['k'] == 'Size and exits'))
        self.assertFalse(od.build(stock(), board(), TODAY)['early'])

    def test_other_checks_still_block(self):
        soon = {'next': {'d': str(TODAY + dt.timedelta(days=10))}, 'rows': []}
        self.assertEqual(od.build(broke(earn=soon), board(), TODAY, risk=0.04)['verdict'], 'Wait')
        self.assertEqual(od.build(broke(), board(oi=50), TODAY, risk=0.04)['verdict'], 'Skip')
        self.assertEqual(od.build(broke(knife=True), board(), TODAY, risk=0.04)['verdict'], 'Skip')

    def test_no_sold_puts_or_share_trades(self):
        ctx = {'allowBuy': True, 'cash': 50000, 'pool': 50000, 'shares': 200, 'allowSell': True, 'basis': 0}
        x = od.build(broke(), board(), TODAY, account=10000, risk=0.04, ctx=ctx)
        self.assertTrue(all(not r['ok'] for r in x['ranking'] if r['name'] in selection.OWN))
        self.assertNotIn(x['main']['name'], selection.OWN)

    def test_the_users_own_view_replaces_the_early_read(self):
        x = od.build(broke(), board(), TODAY, risk=0.04, view='Up')
        self.assertFalse(x['early'])
        self.assertEqual(x['direction']['app'], 'Early up')
        self.assertEqual(x['direction']['wrong'], 93)

    def test_saved_quotes_stay_early(self):
        d = dict(broke(), t='TEST')
        d['optSetup'] = od.build(d, board(), TODAY, account=400, risk=1)
        x = planning.rebuild('TEST', d, TODAY, room=400)
        self.assertEqual((x['verdict'], x['main']['size']), ('Early', d['optSetup']['main']['size']))

    def test_not_a_reason_for_an_earnings_trade(self):
        report = {'d': str(TODAY + dt.timedelta(days=5)), 'session': 'after'}
        d = broke(earn={'next': report, 'rows': [{'day': m} for m in (3, 12, 3, 12)]})   # past moves give no answer
        b = [dict(board()[0], exp=str(TODAY + dt.timedelta(days=14)), days=14)]
        setup = {'bucket': 'Up', 'checks': [{'k': 'Reason', 'ok': True}]}
        move = lambda s: next(c['ok'] for c in earn_trade.plan(d, b, TODAY, 1000, s)['checks'] if c['k'] == 'Move')
        self.assertTrue(move(setup))
        self.assertFalse(move(dict(setup, early=True)))


class EarlyPaper(unittest.TestCase):
    def snaps(self, *kinds):
        make = {'early': lambda: broke(), 'ready': lambda: stock()}
        return {f'T{i}': dict(make[k](), optSetup=od.build(make[k](), board(), TODAY, account=400, risk=1)) for i, k in enumerate(kinds)}

    def test_saved_as_practice_and_counted_apart(self):
        paper, lines = watch.paper_step({}, self.snaps('early', 'ready'), TODAY, watch.Quotes(live=False))
        flags = {p['t']: p.get('early', False) for p in paper['trades']}
        self.assertEqual(flags, {'T0': True, 'T1': False})
        self.assertEqual((paper['stats']['open'], paper['early']['open']), (1, 1))
        self.assertEqual(sum(s['open'] for s in paper['byStrategy'].values()), 1)
        self.assertIn('not tested, counted apart', next(x for x in lines if ' T0 ' in x))
        self.assertNotIn('counted apart', next(x for x in lines if ' T1 ' in x))

    def test_close_under_the_level_ends_it_and_the_20_do_not_move(self):
        paper, _ = watch.paper_step({}, self.snaps('early'), TODAY, watch.Quotes(live=False))
        self.assertEqual(paper['trades'][0]['wrongLo'], 97.0)
        with patch.object(watch, 'value', return_value=1.0):
            paper, _ = watch.paper_step(paper, {'T0': {'c': [96.5]}}, TODAY + dt.timedelta(days=1), watch.Quotes(live=False))
        self.assertEqual(paper['trades'][0]['exitWhy'], 'level broke')
        self.assertEqual((paper['stats']['n'], paper['early']['n']), (0, 1))
        self.assertIn('1 closed, 0 open', watch.early_stats_line(paper['early']))

    def test_an_early_trade_does_not_block_a_normal_one(self):
        paper, _ = watch.paper_step({}, self.snaps('early'), TODAY, watch.Quotes(live=False))
        nxt = {'T0': dict(stock(), optSetup=self.snaps('ready')['T0']['optSetup'])}
        paper, _ = watch.paper_step(paper, nxt, TODAY + dt.timedelta(days=1), watch.Quotes(live=False))
        self.assertEqual([bool(p.get('early')) for p in paper['trades']], [True, False])


class NeverReady(unittest.TestCase):
    def test_no_telegram_ready_line(self):
        self.assertEqual(od.digest_lines({'T': {'optSetup': od.build(broke(), board(), TODAY, risk=0.04)}}), [])


if __name__ == '__main__':
    unittest.main()
