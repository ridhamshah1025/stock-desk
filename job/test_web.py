import json
import os
import re
import shutil
import subprocess
import unittest

WEB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'web')
read = lambda name: open(os.path.join(WEB, name), encoding='utf-8').read()


class Names(unittest.TestCase):
    @unittest.skipUnless(shutil.which('node'), 'needs node')
    def test_no_name_is_used_by_two_scripts(self):
        """The page loads every script into one space: a name declared twice stops the whole second file."""
        page = read('index.html')
        parts = {name: read(name) for name in re.findall(r'<script src="([\w-]+\.js)"', page)}
        parts['index.html'] = re.search(r'<script type="text/stock" id="app">(.*?)</script>', page, re.S)[1]
        self.assertGreater(len(parts), 20)
        run = """const vm = require('vm'), parts = JSON.parse(require('fs').readFileSync(0, 'utf8')), all = [];
          for (const [name, code] of Object.entries(parts)){ all.push(code); try { new vm.Script(all.join('\\n;\\n')); } catch (e) { console.log(name + ': ' + e.message); all.pop(); } }"""
        got = subprocess.run(['node', '-e', run], input=json.dumps(parts), capture_output=True, text=True, check=True)
        self.assertEqual(got.stdout.strip(), '')

    def test_private_keys_are_the_same_in_both_files(self):
        keys = [re.findall(r'/\^\((optSettings\|[^)]*)\)\$/', read(name)) for name in ('index.html', 'loader.js')]
        self.assertEqual(keys[0], keys[1])
        self.assertEqual(len(keys[0]), 1)


class Lessons(unittest.TestCase):
    """The "What it means" pages: every page of the site has one, and every meaning is complete."""
    @unittest.skipUnless(shutil.which('node'), 'needs node')
    def test_every_page_has_a_lesson(self):
        run = """const exGauge = () => '', fs = require('fs'), [notes, page] = JSON.parse(fs.readFileSync(0, 'utf8'));
          const all = new Function(notes + ';return MEAN_NOTES')(), [list, pics] = new Function('innerWidth', 'exGauge', page + ';return [meanKeys, Object.keys(MEAN_PICS)]')(1440, exGauge), bad = [];
          for (const [name, rows] of Object.entries(all)) for (const [at, title, say, more = {}] of rows){
            if (!at || !title || !say || say.length < 12) bad.push(name + ': ' + at);
            if (more.pic && !pics.includes(more.pic)) bad.push(name + ': no picture ' + more.pic);
            if (/\u2014/.test(title + say + Object.values(more).join(' '))) bad.push(name + ': long dash in ' + title);
          }
          console.log(JSON.stringify({bad, list, notes:Object.keys(all)}));"""
        got = json.loads(subprocess.run(['node', '-e', run], input=json.dumps([read('mean-notes.js'), read('mean-page.js')]), capture_output=True, text=True, check=True).stdout)
        self.assertEqual(got['bad'], [])
        names = re.findall(r'(\w+):\'', re.search(r'const pages = \{(.*?)\};', read('index.html'))[1])
        self.assertGreater(len(names), 15)
        for name in names:
            self.assertIn(name, got['list'])
            self.assertIn(name, got['notes'])

    def test_the_example_is_made_up(self):
        data = json.loads(read('example.json'))
        self.assertTrue(data['scan']['_list'])
        for ticker, d in data['data'].items():
            self.assertTrue(d.get('etf') or ticker in ('LEMO', 'ROBB', 'SUNL', 'CLDY', 'OCRD', 'PLRH', 'BRDG', 'GMTN'), ticker)


if __name__ == '__main__':
    unittest.main()
