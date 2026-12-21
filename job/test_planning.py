import unittest
from unittest.mock import patch
from test_options_desk import TODAY, stock, board
import options_desk as od
import planning as pl
import watch


class Planning(unittest.TestCase):
    def test_missing_conflict_or_stale(self):
        for kw in [dict(earn={}), dict(earn={'next':{'d':'2025-01-01'}}), dict(co={'next':'2026-12-20'}),
                   dict(market=[]), dict(market=[{'k':'SPY','t':'Up'}]),
                   dict(annualIV={'rank':60,'asOf':'2026-12-17'})]:
            self.assertNotEqual(od.build(stock(**kw), board(), TODAY)['verdict'], 'Setup ready', kw)
        self.assertEqual(od.build(stock(earn={},etf=True), board(), TODAY)['verdict'], 'Setup ready')

    def test_same_close_reselect_and_hour(self):
        d=stock()
        d['optSetup']=od.build(stock(annualIV={}), board(), TODAY)
        self.assertEqual(d['optSetup']['strategy'], 'Bull call spread')
        d['annualIV']={'rank':60,'asOf':str(TODAY)}
        self.assertEqual(pl.rebuild('ABC',d,TODAY)['main']['name'],'Bull put spread')
        rows=[[str(TODAY)+' 10:30',10,11,8,10]]*21+[['2026-12-21 10:30',10,11,8,10]]
        self.assertEqual(pl.completed_bars(rows,str(TODAY))['c'],[10]*21)
        self.assertIsNone(pl.completed_bars(rows,'2026-12-22'))

    def test_personal_private(self):
        d=stock(sector='Tech')
        raw={'options':{'board':board()}}
        state={'optSettings':{'account':1000,'risk':0.1}}
        public,private=pl.prepare('ABC',d,raw,TODAY,{'ABC':d},state)
        self.assertEqual(public['verdict'],'Setup ready')
        self.assertEqual(private['main']['size'],0)
        self.assertEqual(private['verdict'],'Skip')
        self.assertFalse(od.digest_lines({'ABC':{'optSetup':private}}))
        self.assertEqual(watch.paper_step({}, {'ABC':{'optSetup':private}}, TODAY,watch.Quotes(live=False))[0]['trades'],[])
        self.assertNotIn('portfolio',public)

    def test_caps_pause_and_unknown(self):
        d=stock(sector='Tech')
        entry={'t':'ABC','kind':'call','qty':1,'entry':1.99,'exit':''}
        for tick,sector,key in [('ABC','Tech','maxSymbol'),('Z','Tech','maxSector'),('Z','Other','maxOpen')]:
            st={'optSettings':{key:2},'journal':[dict(entry,t=tick)]}
            self.assertEqual(pl.budget('ABC',{'ABC':d,tick:{'sector':sector}},st,TODAY)[0],1)
        for trade in [dict(entry,kind='cc'),dict(entry,kind='multi'),dict(entry,kind='put')]:
            self.assertEqual(pl.budget('ABC',{'ABC':d},{'journal':[trade]},TODAY)[0],0)
        self.assertEqual(pl.budget('ABC',{'ABC':d},{'journal':[dict(entry,closedOn=str(TODAY),exit=0)]*3},TODAY)[0],0)

    def test_held_risk(self):
        put={'kind':'put','strike':100,'entry':2,'qty':1,'stop':4}
        self.assertEqual(pl.loss(put),9800)
        ls=[{'type':'P','strike':k,'side':s,'exp':'2027-01-15'} for k,s in [(100,-1),(95,1)]]
        credit=dict(kind='multi',entry=1,qty=2,net='credit',legs=ls)
        self.assertEqual(pl.loss(credit),800)
        self.assertIsNone(pl.loss(dict(credit,legs=ls[:1])))
        self.assertIsNone(pl.loss(dict(credit,legs=[ls[0],dict(ls[1],exp='2027-02-19')])))

    def test_unknown_quiet_and_stale(self):
        with patch('annual_iv.evaluate',side_effect=OSError()):
            d=stock(annualIV={'asOf':'2026-12-17','rank':80})
            pl.ensure_rank('ABC',d,None)
            self.assertNotIn('annualIV',d)
        self.assertFalse(pl.fresh_plan({'d':['2026-12-17'],'optSetup':{'asof':'2026-12-17'}},TODAY))
