"""Renders the 1200x630 link-preview images in public/og/ from scripts/share-meta.json.
Run after changing share-meta.json:  python scripts/og_images.py   (needs: pip install playwright)"""
import json, pathlib
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
meta = json.loads((root / 'scripts/share-meta.json').read_text(encoding='utf8'))
import base64
font = 'data:font/woff2;base64,' + base64.b64encode((root / 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2').read_bytes()).decode()
out = root / 'public/og'
out.mkdir(parents=True, exist_ok=True)

TEMPLATE = """<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url('%(font)s') format('woff2'); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; font-family: Geist, sans-serif; background: #f2efe8; color: #1e1b16; overflow: hidden; }
.wrap { position: relative; width: 100%%; height: 100%%; padding: 64px 72px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 16px; font-size: 34px; font-weight: 600; letter-spacing: -0.02em; }
.kicker { margin-top: 64px; display: inline-flex; align-self: flex-start; padding: 8px 18px; border-radius: 999px; background: #3d6b4f; color: #fff; font-size: 24px; font-weight: 500; }
h1 { margin-top: 24px; font-size: 68px; line-height: 1.04; letter-spacing: -0.045em; font-weight: 600; max-width: 640px; }
p { margin-top: 20px; font-size: 26px; line-height: 1.4; color: #4d463b; max-width: 620px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.url { margin-top: auto; font-size: 22px; color: #6b6355; }
.card { position: absolute; right: 72px; top: 80px; width: 330px; height: 470px; border-radius: 36px; background: #fffdf8; border: 2px solid #e5dfd3; box-shadow: 0 30px 80px rgba(30,27,22,.12); }
.stones { position: absolute; right: 107px; top: 120px; }
</style></head><body><div class="wrap">
<div class="brand"><svg width="56" height="56" viewBox="0 0 48 48"><rect width="48" height="48" rx="14" fill="#3d6b4f"/><ellipse cx="24" cy="35" rx="12" ry="4.6" fill="#fff"/><ellipse cx="24" cy="26.5" rx="9" ry="3.8" fill="#fff" opacity=".75"/><ellipse cx="24" cy="19" rx="6.4" ry="3.1" fill="#fff" opacity=".5"/><ellipse cx="24" cy="12.6" rx="4" ry="2.4" fill="#fff" opacity=".3"/></svg>Cairn</div>
<span class="kicker">%(kicker)s</span>
<h1>%(heading)s</h1>
<p>%(description)s</p>
<span class="url">cairn-tracker.vercel.app%(slug)s</span>
<div class="card"></div>
<svg class="stones" width="260" height="400" viewBox="0 0 200 300">
  <ellipse cx="100" cy="268" rx="88" ry="20" fill="#e4e1da"/>
  <ellipse cx="100" cy="226" rx="70" ry="19" fill="#cfe2d3"/>
  <ellipse cx="100" cy="186" rx="54" ry="17" fill="#f4b98f"/>
  <ellipse cx="100" cy="150" rx="40" ry="15" fill="#f3c9cf"/>
  <ellipse cx="100" cy="118" rx="27" ry="12" fill="#c9d8ef"/>
  <ellipse cx="100" cy="92" rx="16" ry="9" fill="#3d6b4f"/>
</svg>
</div></body></html>"""

def short(s, n=150):
    return s if len(s) <= n else s[:s.rfind(' ', 0, n)] + '...'

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={'width': 1200, 'height': 630})
    for m in meta['pages']:
        html = TEMPLATE % {'font': font, 'kicker': m['kicker'], 'heading': m['heading'], 'description': m.get('blurb', short(m['description'])), 'slug': '/' + m['path'] if m['path'] else ''}
        page.set_content(html)
        page.evaluate('document.fonts.ready'); page.wait_for_timeout(150)
        page.screenshot(path=str(out / f"{m['image']}.png"), type='png')
        print('wrote', out / f"{m['image']}.png")
    b.close()
