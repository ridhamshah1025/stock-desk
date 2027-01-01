"""Offline UI regression test. Run with Playwright and a directory from scan.py --to."""
import csv
import json
import re
import statistics
import sys
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

web = Path(__file__).resolve().parents[1] / "web"
fixture = Path(sys.argv[1])
charts = json.loads((fixture / "charts.json").read_text())
summary = json.loads((fixture / "list.json").read_text())
reports = json.loads((fixture / "earn.json").read_text())
rows = summary["rows"]
errors = []
# The next morning, with every stock 1% higher than at the close.
live = {"asof": summary["asof"], "day": "", "at": "2099-01-02T11:30-05:00", "p": {t: [round(r["p"] * 1.01, 2), 1.0] for t, r in rows.items()}}  # its day is set in the test
summary.setdefault("bias", {"word": "mixed", "up": 1, "down": 1, "checks": [[1, "One"], [0, "Two"], [-1, "Three"]], "rose": 1, "fell": 2})


def serve(route):
    url = urlparse(route.request.url)
    assert url.hostname == "stock.test"
    name = url.path.lstrip("/") or "index.html"
    if name.startswith("fixture/"):
        ticker = name.split("/")[1]
        data = {"_list": summary, "_earn": reports, "_live": live}.get(ticker, charts.get(ticker))
        route.fulfill(json=data)
    elif name == "config.js":
        route.fulfill(body="window.CFG = {url:''}", content_type="text/javascript")
    elif name == "data.json" and (fixture / "public.json").exists():
        route.fulfill(path=fixture / "public.json")
    else:
        assert Path(name).name == name
        route.fulfill(path=web / name)


def check_layout(label):
    assert not errors, errors
    assert not page.locator("#jserr").count()
    assert not re.search(r"undefined|NaN|Infinity|\[object|\bnull\b", page.inner_text("#main")), label
    for width in (320, 390, 720, 768, 970, 1280, 1440):
        page.set_viewport_size({"width": width, "height": 920})
        overflow = page.evaluate("""() => {
          const w = document.documentElement.clientWidth;
          return [...document.querySelectorAll('main, main button, main select, main input, main article')]
            .filter(e => e.offsetWidth && !e.closest('.table-view') &&
              (e.getBoundingClientRect().right > w+1 || e.getBoundingClientRect().left < -1 ||
              (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2)))
            .map(e=>e.className+' '+e.innerText.slice(0,44)).slice(0,4);
        }""")
        if overflow:
            print("OVERFLOW", label, width, overflow)
            issues.append((label, width, overflow))
        if len(sys.argv) > 2 and width in (390, 1440):
            page.screenshot(path=Path(sys.argv[2]) / f"{label}-{width}.png")


def click(text, scope="#main"):
    page.locator(scope).get_by_role("button", name=text, exact=True).first.click()


def details():
    page.wait_for_selector(".scan-one")
    page.wait_for_function("document.querySelectorAll('.scan-two svg').length===2")
    assert page.locator(".scan-two .level-summary").count() == 2
    assert all("support" in el.inner_text().lower() for el in page.locator(".level-summary").all())
    assert page.locator(".scan-two .volume-average").count() >= 1
    assert "How good" in page.inner_text(".company-read")
    assert "Where is" in page.inner_text(".company-read")
    assert "RSI" in page.inner_text(".company-read")


issues = []
with sync_playwright() as pw:
    page = pw.chromium.launch(channel="chrome", headless=True).new_page(timezone_id="America/New_York")
    page.set_default_timeout(7000)
    page.on("pageerror", lambda e: (errors.append(str(e)), print(e.stack)))
    page.route("**/*", serve)
    page.goto("https://stock.test/?theme=dark#best")
    page.wait_for_function("typeof render === 'function'")
    page.evaluate("window.__signin=()=>{};render()")
    assert "Sign in" in page.inner_text("#main")
    page.evaluate("window.__user=true;window.__scan=k=>fetch('/fixture/'+k).then(r=>r.json());render()")
    page.wait_for_selector("#best-stocks .rank-row")
    assert page.locator(".rank-panel").count() == 6
    check_layout("best")
    assert page.evaluate("rankPct(48.74671)") == "+48.8%"
    assert page.evaluate("rankPct(781.24788)") == "+781.3%"
    assert page.evaluate("rankPct(null)") == "—"
    assert page.evaluate("!rankUp({move:.00448}) && rankUp({move:.0212})")
    for period, name in [("day","Today"), ("wtd","This week"), ("mtd","This month"), ("ytd","This year")]:
        if period != "day" and not summary.get("periodFrom"):
            continue
        click(name, ".rank-toolbar")
        eligible = {t:r.get("period",r)[period] for t,r in rows.items() if "5" in r.get("ix","") and
                    r["dv"] >= 20 and r.get("period",r).get(period) is not None}
        assert f"of {len(eligible)} eligible S&P 500 stocks up" in page.inner_text(".rank-dates")
        for side in ("", "worst-"):
            sel = f"#best-{side}stocks"
            actual = page.locator(sel+" .rank-row").evaluate_all("els=>els.map(e=>e.dataset.name)")
            assert [eligible[t] for t in actual] == sorted(eligible.values(),reverse=not side)[:10]
            for sector in page.locator(f"#best-{side}sectors .rank-row").all():
                group = sector.get_attribute("data-name")
                values = [v for t,v in eligible.items() if {"Consumer Cyclical":"Consumer Discretionary",
                           "Consumer Defensive":"Consumer Staples", "Financial Services":"Financials",
                           "Basic Materials":"Materials","Healthcare":"Health Care"}.get(rows[t]["sec"], rows[t]["sec"]) == group]
                assert abs(statistics.median(values)-float(sector.locator(".rank-return").inner_text()[:-1])) <= .05501
    click("Today",".rank-toolbar")
    # Verify basket medians, coverage and drilldowns under both liquidity policies.
    baskets = page.evaluate("MARKET_THEMES")
    assert len(baskets) == 33
    for policy in ("liquid", ""):
        page.select_option("#best-volume", policy)
        for side in ("", "worst-"):
            panel = page.locator(f"#best-{side}themes")
            if panel.locator(".rank-more").count():
                panel.locator(".rank-more").click()
        groups = page.locator('[data-kind="theme"]').evaluate_all(
            "els=>els.map(e=>[e.dataset.name,e.querySelector('.rank-return').textContent])")
        expected = {}
        for theme, tickers in baskets.items():
            values = [rows[t].get("period",rows[t])["day"] for t in tickers.split() if t in rows
                      and (not policy or rows[t]["dv"] >= 20) and rows[t].get("period",rows[t]).get("day") is not None]
            if len(values) >= 3:
                expected[theme] = statistics.median(values)
        assert len(expected) == len(groups) and set(expected) == {name for name,value in groups}
        for name, value in groups:
            assert abs(expected[name] - float(value[:-1])) <= .05501, name
        page.locator('[data-kind="theme"][data-name="Airlines"]').click()
        page.wait_for_selector(".rank-detail")
        assert {t for t in baskets["Airlines"].split() if t in rows and
                (not policy or rows[t]["dv"] >= 20) and rows[t].get("period",rows[t]).get("day") is not None} == set(
            page.locator(".rank-detail .rank-row").evaluate_all("els=>els.map(e=>e.dataset.name)"))
        click("← Best and worst")
    if rows.get("NIO",{}).get("themeOnly"):
        page.locator('[data-kind="theme"][data-name="Electric Vehicles"]').click()
        page.locator('.rank-detail [data-name="NIO"]').click()
        details()
        assert "Theme only" in page.inner_text(".company-read")
        page.go_back()
        page.wait_for_selector(".rank-detail")
        click("← Best and worst")
    third = page.locator("#best-stocks .rank-row").nth(2).get_attribute("data-name")
    page.evaluate("t => putStar('',t,true)", third)
    click("★ My stars")
    assert page.locator("#best-stocks .rank-row").count() == 1
    assert page.inner_text("#best-stocks .rank-num") == "3"
    click("★ My stars")
    page.evaluate("t => putStar('',t,false)", third)
    # Generate every group view and every stock read, even those outside the top 50.
    totals = page.evaluate("""() => {
      const all = Object.entries(scanList.rows).filter(([,r]) => Number.isFinite(rankMove(r)))
        .map(([name,r]) => ({name,r,move:rankMove(r)}));
      const previous = cur, groups = [];
      for (const kind of ['theme','sector','industry']){
        for (const group of groupRanks(all,kind)){
          cur = bestRoute(kind,group.name);
          const html = rankDetail(all);
          if (!html.includes('rank-row') || html.includes('NaN')) throw Error(cur);
          groups.push(cur);
        }
      }
      cur = previous;
      for (const {name,r} of all) {
        const html = businessRead(name,r)+scanSay(r,'D')+scanSay(r,'W');
        if (/NaN|Infinity|undefined/.test(html)) throw Error(name);
      }
      return [groups.length,all.length];
    }""")
    print("Checked", totals[0], "group views and", totals[1], "company summaries")
    page.locator("#best-stocks .rank-more").click()
    assert page.locator("#best-stocks .rank-row").count() == 50
    page.locator("#best-themes .rank-row").first.click()
    page.wait_for_selector(".rank-detail")
    check_layout("theme")
    page.locator(".rank-detail .rank-row").first.click()
    details()
    check_layout("detail")
    page.go_back()
    page.wait_for_selector(".rank-detail")
    page.go_back()
    page.locator("#best-worst-sectors .rank-row").first.click()
    click("All sector stocks")
    click("Sector industries")
    page.locator(".rank-detail .rank-row").first.click()
    click("Setups only")
    click("← Best and worst")
    click("All industry groups →")
    check_layout("industries")
    for scanner, name in [("scan","Breakout"),("falling","Falling Knife")]:
        click(name,".switch")
        page.wait_for_selector(".tile-chart svg")
        check_layout(scanner)
        page.locator(".tile-chart").first.click()
        details()
        page.go_back()
        page.wait_for_selector(".setup-grid")
        click("Table")
        click("Save view")
        assert page.evaluate("store.get('scanPrefs',{})['$'+cur].layout") == "table"
        with page.expect_download() as download:
            click("Export CSV")
        assert len(download.value.path().read_text().splitlines()) == page.evaluate("scanRows().length")+1
        for f, word in [("D","Daily"),("W","Weekly")]:
            click(word)
            stages = ["near","broke","conf","fail"] if scanner == "scan" else ["sup","down","broken"]
            for i,k in enumerate(stages):
                page.locator(".market-stages button").nth(i).click()
                assert page.evaluate("scanTab") == k
                assert page.evaluate("scanFrame") == f
                got = page.evaluate("scanRows().map(([t])=>t)")
                assert all(not rows[t].get("themeOnly") for t in got)
                if summary.get("periodFrom") and got:
                    money = lambda x: float(x.replace("$","").replace(",",""))
                    t = got[0]
                    data = rows[t][f]
                    event = data.get({"broke":"brk","conf":"brk","broken":"down"}.get(k,k),{})
                    key = {"broke":"target","conf":"confirmedAt","down":"target","broken":"confirmedAt",
                           "near":"lv","sup":"lo","fail":"lv"}[k]
                    expected = event[key]
                    table = page.locator(".scan-table tbody tr").first
                    assert money(table.locator("td").nth(2).locator("b").inner_text()) == expected
                    with page.expect_download() as download:
                        click("Export CSV")
                    with download.value.path().open() as stream:
                        header,*output = csv.reader(stream)
                    assert [row[0] for row in output] == got
                    assert float(output[0][4]) == expected
                    assert output[0][-1] == summary["weekClose" if f == "W" else "asof"]
                    click("Cards")
                    assert money(page.locator(".tile-data b").first.inner_text()) == expected
                    click("Table")
                assert int(page.locator(".market-stages button.on b").inner_text().replace(",","")) == len(got)
                if k == "fail":
                    page.locator('[aria-label="Failure type"] button').last.click()
                    assert all(rows[t][f]["fail"]["why"] != "Confirmed, did not hold" for t in page.evaluate("scanRows().map(([t])=>t)"))
                    page.locator('[aria-label="Failure type"] button').first.click()
                if k in ("down","broken"):
                    assert set(got) == {t for t,r in rows.items() if not r.get("themeOnly") and r[f].get("down",{}).get("s")==("warning" if k=="down" else "confirmed")}
        click("Daily")
        page.locator(".market-stages button").first.click()
        click("Filters ▾")
        page.select_option("#scan-momentum","up")
        assert page.evaluate("scanRows().every(([,r])=>r.up)")
        click("Clear filters")
        page.locator(".scan-table tbody tr").first.click()
        page.wait_for_selector(".more-row svg")
        check_layout(scanner+"-table")
        page.locator("#scan-find").fill("MU")
        page.locator("#scan-find").press("Enter")
        details()
        assert page.evaluate("cur") == "scan:MU"
        assert page.locator(".business-tests li").count() == 5
        page.go_back()
        page.wait_for_selector(".scan-table")
    click("Earnings",".switch")
    page.wait_for_selector(".report-grid")
    for part, label in [("soon","Coming up"),("later","After that"),("done","Reported")]:
        click(label)
        assert page.locator(".report-day").count() == 5
        assert page.evaluate("earnPart") == part
        assert page.evaluate("earnRows().every(([,e,r])=>r.cap>=1000)")
        check_layout("earn-"+part)
        click("Table")
        check_layout("earn-table-"+part)
        click("Calendar")
    click("Coming up")
    click("Clear filters")
    page.locator("#earn-search").fill("ZZZZZZ")
    assert page.locator(".report-cell").count() == 0
    page.locator("#earn-search").fill("")
    page.locator(".report-body").first.click()
    details()
    page.go_back()
    page.wait_for_selector(".report-grid")
    click("★ Stars",".switch")
    page.wait_for_selector(".stars-page")
    click("My stocks",".switch")
    check_layout("stocks")
    page.evaluate("go('home')")
    page.wait_for_selector("#home-news")
    page.wait_for_selector("#home-earnings .earn-day, #home-earnings .home-none")
    assert page.locator(".home-stage").count() == 6
    # The numbers and the stocks of the Today page are the ones of the scanner pages.
    for k, tab, name in [("near", "near", "scan"), ("conf", "conf", "scan"), ("broken", "broken", "falling")]:
        page.evaluate("go('home')")
        shown = page.evaluate("k=>homeList(k).map(x=>x.t).sort()", k)
        assert page.locator(f'[data-stage="{k}"] .stage-top > b').inner_text() == f"{len(shown):,}"
        if len(shown) > 5:
            page.locator(f'[data-stage="{k}"] .home-all').click()
            assert page.evaluate("[cur,scanTab]") == [name, tab]
            assert page.evaluate("k=>scanRows(k).map(([t])=>t).sort()", k) == shown
    page.evaluate("go('home')")
    # Live prices count only on their own day.
    assert not page.evaluate("liveOn()")
    page.evaluate("scanLive.day=TODAY;render()")
    assert page.evaluate("liveOn()")
    lonely = page.evaluate("homeList('broke')[0].t")
    page.evaluate("t=>{scanLive.p[t]=null;render()}", lonely)
    if page.evaluate("t=>homeList('broke').slice(0,5).some(x=>x.t===t)", lonely):
        assert "No trade yet" in page.locator("#home-scan").inner_text()
    page.evaluate("t=>{scanLive.p[t]=[1,0];homeFrame='W';render()}", lonely)
    assert "Can confirm today" not in page.locator(".home").inner_text()
    page.evaluate("homeFrame='D';scanLive.closed=true;render()")
    assert "new lists come this evening" in page.locator(".home-bar").inner_text()
    page.evaluate("scanLive.closed=false;render()")
    # An open fold and the place on the page stay when new prices come in.
    page.evaluate("document.querySelector('#more-today').open=true;scrollTo(0,700);render()")
    assert page.evaluate("document.querySelector('#more-today').open && Math.abs(scrollY-700)<3")
    page.evaluate("document.querySelector('#more-today').open=false")
    over = page.evaluate("homeList('near').filter(x=>x.hint).map(x=>x.t).sort()")
    want = [t for t in page.evaluate("homeList('near').map(x=>x.t)") if live["p"][t][0] >= rows[t]["D"]["near"].get("trigger", rows[t]["D"]["near"]["lv"])]
    assert over == sorted(want), (len(over), len(want))
    for size in [(1440, 900), (820, 1100), (390, 844)]:
        page.set_viewport_size({"width": size[0], "height": size[1]})
        assert page.evaluate("document.documentElement.scrollWidth") <= size[0], size
    # A page left open over the evening takes the new lists by itself.
    summary["asof"], live["asof"] = "2099-01-03", "2099-01-03"
    page.evaluate("loadLive()")
    page.wait_for_function("scanList.asof==='2099-01-03'")
    assert not errors, errors
    page.locator("#home-scan .home-row").first.click()
    assert "Back to Today" in page.locator("body").inner_text()
    assert not errors, errors
    assert not issues, issues[:3]
    print("Passed market UI tests on",len(rows),"stocks")
