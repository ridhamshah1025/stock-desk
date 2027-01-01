"""All scripts of the site share one space, so two functions with one name break a page."""
import re
import unittest
from collections import defaultdict
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / 'web'


class Names(unittest.TestCase):
    def test_every_global_name_is_used_once(self):
        seen = defaultdict(list)
        for file in [*WEB.glob('*.js'), WEB / 'index.html']:
            for line in file.read_text().splitlines():
                m = re.match(r'(?:async )?function (\w+)|(?:const|let|var) (\w+)\s*=', line)
                if m:
                    seen[m[1] or m[2]].append(file.name)
        self.assertEqual({k: v for k, v in seen.items() if len(v) > 1}, {})


if __name__ == '__main__':
    unittest.main()
