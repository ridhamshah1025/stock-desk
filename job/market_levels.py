"""Market scanners for completed candles. Personal charts and backtests keep their own rules."""
from bisect import bisect_right
from datetime import date, timedelta

from extra import candles
from rules import BACK, HOLD_DAYS, NOT_HELD, STRONG_VOLUME, atr14, pivots, sma

BREAK = .01
RECLAIM = .02
RESISTANCE_WATCH = .10  # relative to the close
SUPPORT_WATCH = .07     # relative to support
DROP_DAYS = 15         # calendar days, including holidays
CONFIRM_DAYS = 20      # trading sessions, independent of the personal chart
FAIL_DAYS = 15
PIVOT = 3
MIN_SPAN = 20
LOOKBACK = 250


def follow(closes, extreme, level, k, up, dates=None, weekly=False, sessions=None):
    """Wait for a second close. A new confirmed drop lasts for one candle.
    A confirmed breakout stays through the rest of its seven-day window.
    Count calendar days for breakdowns and trading sessions for breakouts.
    """
    direction = 1 if up else -1
    timeout = CONFIRM_DAYS if up else DROP_DAYS
    target = extreme * (1 + direction * BREAK)
    confirmed = None
    for i in range(k + 1, len(closes)):
        if confirmed is not None:
            elapsed = (dates[i] - dates[confirmed]).days if dates else i - confirmed
            if not up or weekly or elapsed >= HOLD_DAYS:
                return None
        if direction * (closes[i] - level(i) * (1 - direction * RECLAIM)) < 0:
            return ('failed', confirmed, i, NOT_HELD if confirmed else BACK) if up else None
        if confirmed is None:
            age = (i - k) * (5 if weekly else 1)
            if not up:
                # A drop has 15 calendar days. Confirming on the deadline counts.
                age = (dates[i] - dates[k]).days if dates else (i - k) * (7 if weekly else 1)
            elif weekly and sessions and sessions[k] > 0:
                age = sessions[i] - sessions[k]
            if age <= timeout and direction * (closes[i] - target) >= 0:
                confirmed = i
            elif age >= timeout:
                return None  # An expired setup did not necessarily reverse.
    return ('confirmed' if confirmed else 'breakout' if up else 'warning', confirmed, None, None)


def tested_lines(prices, closes, up, weekly=False):
    """Project each tested swing pair, rejecting lines already broken before they were knowable.

    A swing needs at least three bars on each side. A line needs at least 20 bars from
    its first swing and have a second observed touch.
    Allow small intrabar overshoots but never overlook an earlier 1% closing break.
    """
    last = len(closes) - 1
    swings = [i for i in pivots(prices, up, PIVOT) if i > last - LOOKBACK]
    # Require a full trading week on each side of a daily support retest.
    retest = 5 if not up and not weekly else PIVOT
    tests = set(pivots(prices, up, retest)) if retest != PIVOT else None
    direction = 1 if up else -1
    factor = 1 + direction * BREAK
    # Intrabar ranges are wider on a weekly candle. A confirmed intervening
    # swing outside the line is stronger evidence than one stray wick.
    tolerance = BREAK * (2 if weekly else 1)
    for pos, a in enumerate(swings):
        if last - a < MIN_SPAN:
            break
        origin = prices[a]
        # Weeks: no higher high (or lower low) in the five weeks before it.
        if weekly and any(direction * (p - origin) > 0 for p in prices[max(0, a - 5):a]):
            continue
        for j in range(pos + 1, len(swings)):
            b = swings[j]
            slope = (prices[b] - origin) / (b - a)
            if direction * slope > 0:
                break
            if b - a < (5 if weekly else 10) or (tests is not None and b not in tests):
                continue
            if any(direction * (prices[i] - (origin + slope * (i - a))) > tolerance * prices[i]
                   for i in swings[pos + 1:j]):
                continue
            current = origin + slope * (last - a)
            if current < .01:
                continue
            known = max(a + MIN_SPAN, b + retest)
            cross = None
            for i in range(a + 1, last + 1):
                y = origin + slope * (i - a)
                if direction * (closes[i] - y * factor) >= 0:
                    cross = i
                    break
                if direction * (prices[i] - y) > 4 * tolerance * y:
                    cross = -1
                    break
            if cross is not None and (cross < known or last - cross > CONFIRM_DAYS + HOLD_DAYS + FAIL_DAYS):
                continue
            # A long projection needs a further test to remain relevant.
            if not weekly and (cross if cross is not None else last) - b > 2 * (b - a):
                if not any(b < i < (cross if cross is not None else last) - PIVOT
                           and abs(prices[i] - (origin + slope * (i - a))) <= BREAK * prices[i]
                           for i in swings[j+1:]):
                    continue
            yield a, b, slope, current, cross, swings


def watch_start(closes, level, known, up):
    """The first close of this visit to the line: near it on every close since then."""
    i = len(closes) - 1
    while i > known and (level(i - 1) <= closes[i - 1] * (1 + RESISTANCE_WATCH) if up
                         else closes[i - 1] <= level(i - 1) * (1 + SUPPORT_WATCH)):
        i -= 1
    return i


def market_read(d, h, l, c, v, live, weekly=False, opens=None, daily_dates=None):
    """Keep the original line and confirmation target attached to the setup."""
    h, l, c, v = (a[:live] for a in (h, l, c, v))
    atr, avg = atr14(h, l, c), sma(v, 50)
    dates = list(map(date.fromisoformat, d[:live]))
    sessions = None
    if weekly and daily_dates:
        sessions = [bisect_right(daily_dates, str(day + timedelta(days=4 - day.weekday()))) for day in dates]
        # Weekly bars are labelled by their opening date. Expiry runs from
        # the actual closing session, including weeks cut short by holidays.
        dates = [date.fromisoformat(daily_dates[i - 1]) if i and daily_dates[i - 1] >= d[j] else day
                 for j, (i, day) in enumerate(zip(sessions, dates))]
    price, last = c[-1], live - 1
    out = {}

    def volume(i):
        return round(v[i] / avg[i], 2) if avg[i] else None

    for up, prices in ((True, h), (False, l)):
        direction = 1 if up else -1
        active, failed, distant = [], [], []
        retired = {}
        for a, b, slope, current, k, swings in tested_lines(prices, c, up, weekly):
            def level(i):
                return prices[a] + slope * (i - a)

            if k is None:
                state = None
            else:
                state = follow(c, prices[k], level, k, up, dates, weekly, sessions)
                if not state:
                    # After a breakdown finishes, wait for a new pivot rather than
                    # showing another line drawn from the same pre-break lows.
                    if not up and (dates[last] - dates[k]).days <= DROP_DAYS:
                        retired[a] = max(retired.get(a, -1), k)
                    continue
            record = dict(k='line' if slope else 'flat', lv=round(current, 2), slope=round(slope, 6),
                          span=last - a, first=d[a], second=d[b])
            if state:
                stage, conf, end, why = state
                record.update(s=stage, at=round(level(k), 2), d=d[k], conf=d[conf] if conf else None,
                              target=round(prices[k] * (1 + direction * BREAK), 2), vol=volume(k))
                if up:
                    record['late'] = round((price - current) / atr[-1], 1) if atr[-1] else 0
                else:
                    record['heavy'] = bool(avg[k] and v[k] >= STRONG_VOLUME * avg[k])
                    if not conf:
                        record['expires'] = str(dates[k] + timedelta(days=DROP_DAYS))
                if end is not None:
                    if (dates[last] - dates[end]).days < FAIL_DAYS:
                        record.update(why=why, end=d[end])
                        failed.append(record)
                        retired[a] = max(retired.get(a, -1), k)
                    continue
                if conf:
                    record.update(confirmedAt=round(c[conf], 2), confVol=volume(conf))
            else:
                gap = max(0, direction * (current - price))
                count = sum(a <= i and abs(prices[i] - level(i)) <= prices[i] * BREAK for i in swings)
                record.update(n=count, atrs=round(gap / atr[-1], 2) if atr[-1] else 0, vol=volume(last),
                              trigger=round(current * (1 + direction * BREAK), 2))
                if up:
                    record['gap'] = round(gap / price * 100, 2)
                else:
                    record.update(lo=record['lv'], hi=record['lv'], watch=price <= current * (1 + SUPPORT_WATCH))
                if up or record['watch']:
                    record['in'] = d[watch_start(c, level, max(a + MIN_SPAN, b + PIVOT), up)]
                if up and current > price * (1 + RESISTANCE_WATCH):
                    distant.append(record)
                    continue
            active.append(record)

        if not up:
            # A very distant historical floor should not hide an established
            # nearby one. Keep it for the chart when it is the only level.
            floor = (price - 3 * atr[-1]) / (1 + SUPPORT_WATCH)
            relevant = [x for x in active if 's' in x or x['lv'] >= floor]
            active = relevant or active
        if retired:
            active = [x for x in active if 's' in x or last - x['span'] not in retired
                      or x['second'] > d[retired[last - x['span']]]]
        # Use the first established pair. On weekly support, prefer widely
        # spaced tests over a long extrapolation from two nearby lows.
        if weekly and not up:
            chosen = max(active, key=lambda x: (bisect_right(d, x['second']) - bisect_right(d, x['first']), x['span']), default=None)
        elif weekly:
            chosen = max(active, key=lambda x: (x['span'], 's' in x, x['second']), default=None)
        else:
            chosen = min(active, key=lambda x: (x['first'], x['second']), default=None)
        if chosen and 's' in chosen:
            out['brk' if up else 'down'] = chosen
        elif up and failed and not chosen:
            out['fail'] = max(failed, key=lambda x: (x['end'], x['span']))
        if chosen and 's' not in chosen:
            out['near' if up else 'sup'] = chosen
        elif distant:
            far = min(distant, key=lambda x: abs(x['lv'] - price))
            out['res'] = dict(lo=far['lv'], hi=far['lv'], n=far['n'])

    support = out.get('sup')
    if support and support['watch'] and opens is not None:
        for candle in reversed(candles(opens[:live], h, l, c, atr, look=3)):
            i = candle['i']
            y = support['lv'] + support['slope'] * (i - last)
            # A later close under its low means the buyers left again.
            if candle['d'] > 0 and abs(l[i] - y) <= atr[i] / 2 and min(c[i:]) >= l[i]:
                support['bounce'] = {'name': candle['k'], 'd': d[i], 'vol': volume(i),
                                     'ok': None if i == last else c[i + 1] > h[i]}
                break
    return out
