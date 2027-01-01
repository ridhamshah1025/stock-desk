import io
import re
import unittest
from unittest import mock
from urllib.error import HTTPError

import tell


class Look(unittest.TestCase):
    def test_a_message_has_a_title_and_short_parts(self):
        text = tell.join(tell.title('🌙', 'Your list', 'Fri, Jan 1'), tell.part('🎯', 'Ready', tell.dots(['A & B'.replace('&', '&amp;')]), 'Not tested.'), tell.part('🔔', 'Empty', []))
        self.assertEqual(tell.plain(text), '🌙 Your list\nFri, Jan 1\n\n🎯 Ready\n• A & B\nNot tested.')

    def test_text_from_outside_cannot_break_the_tags(self):
        self.assertEqual(tell.b('<AT&T>'), '<b>&lt;AT&amp;T&gt;</b>')
        self.assertEqual(tell.plain(tell.b('S&P <3')), 'S&P <3')

    def test_colors(self):
        self.assertEqual([tell.move(x) for x in (1.25, -.84, .01)], ['🟢 +1.2%', '🔴 −0.8%', '⚪ 0.0%'])

    def test_a_long_message_is_cut_between_lines(self):
        text = '\n'.join(f'<b>{i}</b> ' + 'x' * 90 for i in range(100))
        got = tell.pieces(text)
        self.assertGreater(len(got), 2)
        self.assertEqual('\n'.join(got), text)
        for p in got:
            self.assertLessEqual(len(p), tell.LIMIT)
            self.assertEqual(len(re.findall('<b>', p)), len(re.findall('</b>', p)))
        self.assertLessEqual(max(map(len, tell.pieces('<b>' + 'y' * 9000 + '</b>'))), tell.LIMIT)

    def test_plain_text_when_telegram_cannot_read_the_tags(self):
        bad = HTTPError('u', 400, 'bad', {}, io.BytesIO())
        http = mock.Mock(side_effect=[bad, {'ok': True}])
        tell.post(http, 'u', '1', '<b>Hi</b>')
        self.assertEqual(http.call_args.args[1]['text'], 'Hi')
        self.assertNotIn('parse_mode', http.call_args.args[1])
        http = mock.Mock(side_effect=HTTPError('u', 500, 'down', {}, io.BytesIO()))
        with self.assertRaises(HTTPError):
            tell.post(http, 'u', '1', 'Hi')                   # it may have arrived, so never twice
        self.assertEqual(http.call_count, 1)


if __name__ == '__main__':
    unittest.main()
