"""Browser smoke test for Cairn. Run through `npm run test:ui` (tests/ui.mjs starts the servers)."""
import json, os, re, sys, time, urllib.request
from playwright.sync_api import sync_playwright

BASE = os.environ.get('CAIRN_BASE', 'http://localhost:5173')
API = os.environ.get('CAIRN_API', 'http://localhost:8787/api')
SHOTS = os.environ.get('CAIRN_SHOTS', 'tests/.shots')
EMAIL = f'ui{int(time.time())}@example.com'
PW = 'quiet river lantern 42'

def req(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(API + path, data=data, headers={'content-type': 'application/json', 'x-cairn-client': '1'}, method='POST' if body is not None else 'GET')
    with urllib.request.urlopen(r) as f:
        return json.loads(f.read() or b'null')

errors, results = [], []
def ok(c, name):
    results.append((bool(c), name)); print(('ok  ' if c else 'FAIL') + ' ' + name, flush=True)
def shot(page, name, full=True):
    page.screenshot(path=os.path.join(SHOTS, f'{name}.png'), full_page=full)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1360, 'height': 860})
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    page.on('console', lambda m: errors.append(f'console: {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)

    # ── Public site ──
    page.goto(BASE + '/#/welcome'); page.wait_for_selector('.pub-hero')
    ok(page.locator('.storage-notice').is_visible(), 'storage notice shown on first visit')
    shot(page, 'landing')
    page.locator('.storage-notice button').click()
    page.reload(); page.wait_for_selector('.pub-hero'); page.wait_for_timeout(300)
    ok(page.locator('.storage-notice').count() == 0, 'storage notice remembered after "Got it"')
    for kind, title in [('privacy', 'Privacy notice'), ('terms', 'Terms of service'), ('cookies', 'Cookies & storage')]:
        page.goto(BASE + f'/#/{kind}'); page.wait_for_selector('.legal h1')
        shot(page, f'legal-{kind}')
        ok(page.locator('.legal h1').inner_text() == title and page.locator('.legal section').count() >= 4, f'{kind} page renders')
    ok(page.locator('.pub-foot a[href="#/cookies"]').count() == 1, 'footer links to cookie notice')
    ok(page.url == BASE + '/cookies', 'shareable pages get clean URLs (/cookies)')
    page.goto(BASE + '/terms'); page.wait_for_selector('.legal h1')
    ok(page.locator('.legal h1').inner_text() == 'Terms of service', 'clean URL /terms opens the terms')
    page.locator('.pub-nav a', has_text='Sign in').click(); page.wait_for_selector('input[type=email]')
    ok(page.url == BASE + '/login', 'navigating from a clean URL keeps URLs clean (/login)')
    page.goto(BASE + '/#/forgot'); page.wait_for_timeout(300)
    ok(page.url.endswith('/#/forgot'), 'non-shareable pages stay on hash routes')

    page.goto(BASE + '/#/download'); page.wait_for_selector('.dl-main'); page.wait_for_timeout(1000)
    ok(page.locator('.dl-main h1').count() == 1, 'download page renders')

    # ── Sign up: both confirmations are required ──
    page.goto(BASE + '/#/signup'); page.wait_for_selector('form')
    page.fill('input[type=email]', EMAIL)
    page.locator('input[type=password]').first.fill(PW)
    page.locator('input[autocomplete=name]').first.fill('Tester')
    submit = page.locator('form button.primary').last
    page.locator('.legal-checks input').nth(0).check()
    ok(submit.is_disabled(), 'signup blocked until age is confirmed')
    page.locator('.legal-checks input').nth(1).check()
    shot(page, 'signup', False)
    ok(submit.is_enabled(), 'signup enabled with terms + age')
    submit.click(); page.wait_for_timeout(1500)
    m = next((x for x in req('/dev/mail') if x['to'] == EMAIL and 'verify' in x['text']), None)
    ok(m is not None, 'verification email sent')
    token = re.search(r'token=([A-Za-z0-9_-]+)', m['text']).group(1)
    page.goto(BASE + f'/#/verify?token={token}'); page.wait_for_timeout(1500)

    # ── Sign in with "Keep me signed in" ──
    page.goto(BASE + '/#/login'); page.wait_for_selector('input[type=email]')
    ok(page.locator('label.remember input').is_checked(), '"Keep me signed in" shown and on by default')
    page.fill('input[type=email]', EMAIL)
    page.locator('input[type=password]').press('CapsLock')
    page.fill('input[type=password]', PW)
    page.locator('form button.primary').first.click()
    page.wait_for_timeout(2500)
    if page.locator('.dialog').count():
        btns = page.locator('.dialog button', has_text=re.compile('example', re.I))
        (btns.first if btns.count() else page.locator('.dialog button.primary').last).click()
        page.wait_for_timeout(1200)
    ok(page.locator('.sidebar').is_visible(), 'app shell with sidebar')
    cookies = {c['name']: c for c in ctx.cookies()}
    ok('cairn_session' in cookies and cookies['cairn_session'].get('expires', -1) > time.time() + 20 * 86400, 'remembered session cookie persists ~30 days')

    # ── Health consent ──
    page.goto(BASE + '/#/health'); page.wait_for_timeout(800)
    ok(page.locator('.consent-card').is_visible(), 'health asks for consent first')
    shot(page, 'health-consent')
    agree = page.locator('.consent-card button.primary')
    ok(agree.is_disabled(), 'consent needs the checkbox')
    page.locator('.consent-card input[type=checkbox]').check(); agree.click(); page.wait_for_timeout(600)
    ok(page.locator('.consent-card').count() == 0, 'health opens after consent')
    page.goto(BASE + '/#/fitness'); page.wait_for_timeout(600)
    ok(page.locator('.consent-card').count() == 0, 'consent covers fitness too')

    # ── Every page renders without errors ──
    for path in ['today', 'work', 'calendar', 'focus', 'health', 'fitness', 'selfcare', 'groceries', 'journal', 'notebook', 'rules', 'money', 'life', 'insights',
                 'focus?tab=goals', 'focus?tab=review', 'life?tab=countdowns', 'life?tab=people',
                 'settings?tab=profile', 'settings?tab=appearance', 'settings?tab=sections', 'settings?tab=security', 'settings?tab=notifications', 'settings?tab=integrations', 'settings?tab=data', 'settings?tab=about']:
        n = len(errors)
        page.goto(BASE + '/#/' + path); page.wait_for_timeout(700)
        shot(page, path.replace('?tab=', '-'))
        ok(len(errors) == n and page.locator('main.page .card, main.page h1').count() > 0, f'page {path}')
    ok(page.locator('text=Legal & privacy').count() == 1, 'settings → about lists legal documents')
    page.goto(BASE + '/#/privacy'); page.wait_for_selector('.legal h1')
    ok(page.locator('.legal h1').is_visible(), 'legal pages open while signed in')

    # ── Themes ──
    page.goto(BASE + '/#/settings?tab=appearance'); page.wait_for_timeout(400)
    ok(page.evaluate("document.documentElement.dataset.palette") == 'cairn', 'new default theme is Cairn')
    ok(page.locator('.theme-card').count() >= 15 and page.locator('.mode-card').count() == 4, 'theme gallery and modes')
    page.locator('.theme-card', has_text='Midnight').click(); page.wait_for_timeout(200)
    ok(page.evaluate("document.documentElement.dataset.palette") == 'midnight', 'palette switch')
    shot(page, 'theme-midnight')
    page.get_by_role('radio', name='Dark', exact=True).click(); page.wait_for_timeout(200)
    ok(page.evaluate("document.documentElement.dataset.theme") == 'dark', 'dark mode')
    for name in ['Ember', 'Forest', 'Cairn']:
        page.locator('.theme-card', has_text=name).click(); page.wait_for_timeout(150)
        page.goto(BASE + '/#/today'); page.wait_for_timeout(600); shot(page, f'today-{name.lower()}-dark', False)
        page.goto(BASE + '/#/settings?tab=appearance'); page.wait_for_timeout(300)
    page.locator('.mode-card', has_text='Time of day').click(); page.wait_for_timeout(200)
    hour = page.evaluate("new Date().getHours()")
    ok(page.evaluate("document.documentElement.dataset.theme") == ('dark' if hour < 7 or hour >= 19 else 'light'), 'time-of-day mode')

    # ── Journal, quick add, search, shortcuts ──
    page.goto(BASE + '/#/journal'); page.wait_for_selector('.journal-text')
    page.fill('.journal-text', 'Testing the journal today. It was a marvellous day.'); page.wait_for_timeout(1300)
    page.reload(); page.wait_for_selector('.journal-text'); page.wait_for_timeout(400)
    ok('marvellous' in page.input_value('.journal-text'), 'journal persists')

    page.keyboard.press('Control+k'); page.wait_for_timeout(250)
    page.keyboard.type('t water plants tomorrow 9am'); page.keyboard.press('Enter'); page.wait_for_timeout(500)
    page.goto(BASE + '/#/work'); page.wait_for_timeout(700)
    ok(page.locator('text=water plants').count() > 0, 'quick add task appears')

    page.goto(BASE + '/#/today'); page.wait_for_timeout(500)
    page.keyboard.press('/'); page.wait_for_selector('.palette input')
    page.keyboard.type('marvellous'); page.wait_for_timeout(300)
    hit = page.locator('.palette .res', has_text='Journal')
    ok(hit.count() > 0, 'search finds journal text')
    shot(page, 'search', False)
    hit.first.click(); page.wait_for_timeout(600)
    ok('journal' in page.url, 'search result opens the journal')
    # the Tasks widget's + button opens the palette ready to add a task
    page.goto(BASE + '/#/today'); page.wait_for_timeout(400)
    page.evaluate("window.dispatchEvent(new CustomEvent('cairn:palette', { detail: 't ' }))"); page.wait_for_selector('.palette input')
    ok(page.input_value('.palette input') == 't ' and page.evaluate("document.activeElement.selectionStart") == 2, 'widget + opens quick add with "t " and the cursor at the end')
    page.keyboard.type('widget test task'); page.keyboard.press('Enter'); page.wait_for_timeout(400)
    page.goto(BASE + '/#/work'); page.wait_for_timeout(600)
    ok(page.locator('text=widget test task').count() > 0, 'task added from widget quick add')
    page.goto(BASE + '/#/today'); page.wait_for_timeout(400)
    page.keyboard.press('?'); page.wait_for_timeout(300)
    ok(page.locator('.shortcuts').is_visible(), '? opens keyboard shortcuts')
    page.keyboard.press('Escape')

    # ── In-app update prompt (rendered in the browser; the native download is Android-only) ──
    page.goto(BASE + '/#/today'); page.wait_for_timeout(400)
    page.evaluate("""import('/src/lib/updates.ts').then((m) => m.showUpdate({ app: 'Cairn', versionName: '9.9.0', versionCode: 90900, size: 4200000,
        sha256: 'a'.repeat(64), url: 'https://example.invalid/apk', notes: ['Big update (9.9.0)', 'New thing', 'Fixed thing'], publishedAt: '', page: '' }))""")
    page.wait_for_selector('.update-notes')
    ok(page.locator('.dialog h2').inner_text() == 'Cairn 9.9.0 is out' and page.locator('.update-notes li').count() == 3, 'update prompt shows version and notes')
    shot(page, 'update-prompt', False)
    page.locator('.dialog button', has_text='Later').click(); page.wait_for_timeout(300)
    ok(page.locator('.update-notes').count() == 0 and page.evaluate("localStorage.getItem('cairn.updateDismissed')") == '90900', '"Later" closes and remembers the version')

    # ── Reopen where you left off ──
    page.goto(BASE + '/#/money'); page.wait_for_timeout(400)
    page.goto(BASE + '/'); page.wait_for_timeout(1500)
    ok(page.url.endswith('#/money'), 'reopens the last page')

    # ── Mobile ──
    mctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, storage_state=ctx.storage_state())
    mp = mctx.new_page()
    mp.on('pageerror', lambda e: errors.append(f'mobile pageerror: {e}'))
    for path in ['today', 'journal', 'settings?tab=appearance', 'privacy']:
        mp.goto(BASE + '/#/' + path); mp.wait_for_timeout(900)
        shot(mp, f'm-{path.replace("?tab=", "-")}', False)
    mp.goto(BASE + '/#/today'); mp.wait_for_timeout(600)
    ok(mp.locator('.bottom-nav').is_visible(), 'mobile bottom nav')
    mctx2 = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)
    mp2 = mctx2.new_page()
    mp2.goto(BASE + '/#/signup'); mp2.wait_for_timeout(800); shot(mp2, 'm-signup')
    mp2.goto(BASE + '/#/welcome'); mp2.wait_for_timeout(800); shot(mp2, 'm-landing', False)
    b.close()

if errors: print('\n'.join(sorted(set(errors)))[:4000])
passed = sum(1 for r in results if r[0]); failed = len(results) - passed
print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed or errors else 0)
