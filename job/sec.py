"""Official company numbers from SEC EDGAR (XBRL company facts). Free; the SEC asks for a contact
email in the User-Agent, taken from the SEC_USER_AGENT secret. Without it, nothing is requested."""
import datetime as dt
import gzip
import json
import os
import time
import urllib.request

TAGS = {
    'rev': ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet',
            'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense'],
    'ni': ['NetIncomeLoss', 'ProfitLoss'],
    'op': ['OperatingIncomeLoss'],
    'ocf': ['NetCashProvidedByUsedInOperatingActivities'],
    'capex': ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
}
_cik = {}


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': os.environ['SEC_USER_AGENT'], 'Accept-Encoding': 'gzip'})
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read()
    time.sleep(0.2)                 # SEC limit is 10 requests a second
    return json.loads(gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw)


def annual(facts, tags):
    """{fiscal year end: value}: full-year 10-K values; earlier tags win, later filings restate."""
    out = {}
    for tag in tags:
        rows = facts.get(tag, {}).get('units', {}).get('USD', [])
        got = {}
        for x in sorted(rows, key=lambda x: x.get('filed', '')):
            if not x.get('form', '').startswith('10-K') or 'start' not in x:
                continue
            days = (dt.date.fromisoformat(x['end']) - dt.date.fromisoformat(x['start'])).days
            if 350 <= days <= 380:
                got[x['end']] = x['val']
        for k, v in got.items():
            out.setdefault(k, v)
    return out


def company_id(ticker):
    if not _cik:
        for x in get('https://www.sec.gov/files/company_tickers.json').values():
            _cik[x['ticker']] = x['cik_str']
    return _cik.get(ticker.replace('.', '-'))


def company(ticker):
    """Up to 10 fiscal years, oldest first, or None (no email set, not a US filer, or an error)."""
    if not os.environ.get('SEC_USER_AGENT'):
        return None
    try:
        cik = company_id(ticker)
        if not cik:
            return None
        facts = get(f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json')['facts'].get('us-gaap', {})
        data = {k: annual(facts, v) for k, v in TAGS.items()}
        ends = sorted(set(data['rev']) | set(data['ni']))[-10:]
        return [{'d': e, **{k: data[k].get(e) for k in TAGS}} for e in ends] or None
    except Exception as e:
        print(ticker, 'SEC failed:', type(e).__name__, e)
        return None
