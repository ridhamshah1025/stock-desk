"""How every Telegram message looks: a title, then short parts with an emoji, a bold name and one fact per line.

Telegram reads a little HTML. Each tag opens and closes on one line, so a long message can be cut between lines.
"""
import html
import re
from urllib.error import HTTPError

SITE = 'https://stock-desk-smoky.vercel.app/'
LIMIT = 3500                 # Telegram allows 4096 letters


def esc(text):
    return html.escape(str(text), quote=False)


def b(text):
    return f'<b>{esc(text)}</b>'


def stock(t, page=None):
    """The ticker in bold. A tap opens it in the app."""
    return f'<b><a href="{SITE}#{page or "scan:" + t}">{esc(t)}</a></b>'


def link(name, page):
    return f'<a href="{SITE}#{page}">{esc(name)}</a>'


def title(icon, name, when):
    return f'{icon} <b>{esc(name)}</b>\n{esc(when)}'


def part(icon, name, lines, note=''):
    """One block. The lines may hold tags, so the caller escapes them. Without lines there is no block."""
    lines = [x for x in lines if x]
    return '\n'.join([f'{icon} <b>{esc(name)}</b>', *lines, *([f'<i>{esc(note)}</i>'] if note else [])]) if lines else ''


def dots(lines):
    return [f'• {x}' for x in lines]


def join(*parts):
    return '\n\n'.join(p for p in parts if p)


def move(v, digits=1):
    """A change with its color, like 🟢 +1.2%."""
    v = round(v, digits)
    return f"{'🟢' if v > 0 else '🔴' if v < 0 else '⚪'} {'+' if v > 0 else '−' if v < 0 else ''}{abs(v):.{digits}f}%"


def plain(text):
    return html.unescape(re.sub(r'</?[a-z][^<>]*>', '', text))


def pieces(text, limit=LIMIT):
    """Cut between lines only. A single line over the limit loses its tags first."""
    out, now = [], ''
    for line in text.split('\n'):
        if len(line) > limit:
            line = esc(plain(line)[:limit // 2])
        if now and len(now) + 1 + len(line) > limit:
            out.append(now.strip('\n'))
            now = line
        else:
            now = f'{now}\n{line}' if now else line
    return [p for p in [*out, now.strip('\n')] if p]


def body(chat, text, rich=True):
    return {'chat_id': chat, 'text': text if rich else plain(text), **({'parse_mode': 'HTML'} if rich else {}),
            'link_preview_options': {'is_disabled': True}}


def post(http, url, chat, text):
    """Sends one piece. Telegram answers 400 when it cannot read the tags; nothing was sent then, so plain text is safe."""
    try:
        return http(url, body(chat, text))
    except HTTPError as e:
        if e.code != 400:
            raise
        return http(url, body(chat, text, rich=False))
