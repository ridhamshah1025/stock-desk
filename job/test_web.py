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


if __name__ == '__main__':
    unittest.main()
