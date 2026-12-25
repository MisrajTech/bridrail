"""Draws the pictures in .github/assets.

    pip install fonttools brotli uharfbuzz playwright
    python3 .github/scripts/build-assets.py

Text becomes outlines from Alexandria and JetBrains Mono (both SIL Open Font License), so the pictures look the
same everywhere and need no font. The logo is copied from packages/brand/logo and never drawn again here.
The demo is a simulation. What it shows is what the router does: docs/examples/failover.mjs runs it.
"""
import json, math, re, sys, tempfile
from pathlib import Path
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.github/assets'
FONTS = ROOT / 'node_modules/@fontsource-variable'  # pnpm install brings them
BLUE, MINT, NAVY, DEEP, CHARCOAL, STONE, WAIT = '#0445F5', '#77FBA4', '#1E2856', '#151D3E', '#232323', '#EFEFEC', '#FFC98F'
PALE = '#B9C3EA'
num = lambda v: ('%.1f' % v).rstrip('0').rstrip('.') if '.' in '%.1f' % v else '%.1f' % v

# Text as outlines ------------------------------------------------------------------------------------------------
FILES = {'mono': 'jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2', **{f'alexandria-{part}': f'alexandria/files/alexandria-{part}-wght-normal.woff2' for part in ('latin', 'arabic')}}
_fonts = {}
def font(name, weight):
    if (name, weight) not in _fonts:
        with tempfile.NamedTemporaryFile(suffix='.ttf') as file:
            f = TTFont(FONTS / FILES[name]); f.flavor = None
            instantiateVariableFont(f, {'wght': weight}).save(file.name)
            _fonts[name, weight] = hb.Font(hb.Face(hb.Blob.from_file_path(file.name)))
    return _fonts[name, weight]

def shape_run(text, name, weight, rtl):
    f, buf = font(name, weight), hb.Buffer()
    buf.add_str(text); buf.guess_segment_properties(); buf.direction = 'rtl' if rtl else 'ltr'
    hb.shape(f, buf, {})
    missing = [text[i.cluster] for i in buf.glyph_infos if i.codepoint == 0]
    if missing: sys.exit(f'{name} has no glyph for {missing} in {text!r}')
    return f, list(zip(buf.glyph_infos, buf.glyph_positions)), sum(p.x_advance for p in buf.glyph_positions) / f.face.upem

ARABIC = r'\u0600-\u06ff'
def runs(text, mono):
    if mono or not re.search(f'[{ARABIC}]', text): return [(text, False)]
    # An Arabic sentence with a few Latin words, numbers and full stops, which come from the Latin font.
    return [(p, not re.match('[A-Za-z0-9.]', p)) for p in re.findall(r'[A-Za-z0-9]+|\.|[^A-Za-z0-9.]+', text)]

def text(string, x, y, size, fill, weight=500, anchor='start', mono=False, cls=''):
    parts = runs(string, mono); shaped = []
    for part, rtl in parts:
        shaped.append(shape_run(part, 'mono' if mono else 'alexandria-arabic' if rtl else 'alexandria-latin', weight, rtl))
    if any(rtl for _, rtl in parts): shaped.reverse()
    width = sum(w for *_, w in shaped) * size
    at = x - {'start': 0, 'middle': width / 2, 'end': width}[anchor]
    d = []
    for f, glyphs, _ in shaped:
        k = size / f.face.upem
        for info, pos in glyphs:
            ox, oy = at + pos.x_offset * k, y - pos.y_offset * k
            def put(*p): return ' '.join(num(v) for i in range(0, len(p), 2) for v in (ox + p[i] * k, oy - p[i + 1] * k))
            funcs = hb.DrawFuncs()
            funcs.set_move_to_func(lambda a, b, c: d.append('M' + put(a, b)))
            funcs.set_line_to_func(lambda a, b, c: d.append('L' + put(a, b)))
            funcs.set_quadratic_to_func(lambda a, b, e, g, c: d.append('Q' + put(a, b, e, g)))
            funcs.set_cubic_to_func(lambda a, b, e, g, i, j, c: d.append('C' + put(a, b, e, g, i, j)))
            funcs.set_close_path_func(lambda c: d.append('Z'))
            f.draw_glyph(info.codepoint, funcs)
            at += pos.x_advance * k
    return f'<path{f" class={chr(34)}{cls}{chr(34)}" if cls else ""} fill="{fill}" d="{"".join(d)}"/>'

def width_of(string, size, weight=500, mono=False):
    return sum(shape_run(p, 'mono' if mono else 'alexandria-arabic' if r else 'alexandria-latin', weight, r)[2] for p, r in runs(string, mono)) * size

# Dots -------------------------------------------------------------------------------------------------------------
def dots(points): return ''.join(f'M{num(x)} {num(y)}h0' for x, y in points)
def stroke(points, color, r, opacity=None, cls=''):
    return (f'<path{f" class={chr(34)}{cls}{chr(34)}" if cls else ""} d="{dots(points)}" stroke="{color}" stroke-width="{num(2 * r)}"'
            + (f' opacity="{opacity}"' if opacity is not None else '') + ' stroke-linecap="round" fill="none"/>')
def lattice(w, h, color, opacity, gap=20, r=1.3):
    return stroke([(x, y) for y in range(gap // 2, h, gap) for x in range(gap // 2, w, gap)], color, r, opacity)
smooth = lambda t: (lambda k: k * k * (3 - 2 * k))(min(1, max(0, t)))

def bend(points, radius):
    """The same line with round corners, so that both rails keep their distance."""
    out = [points[0]]
    for a, b, c in zip(points, points[1:], points[2:]):
        cut = min(radius, math.dist(a, b) / 2, math.dist(b, c) / 2)
        p, q = [tuple(b[i] + (o[i] - b[i]) * cut / math.dist(b, o) for i in (0, 1)) for o in (a, c)]
        out += [tuple((1 - t) ** 2 * p[i] + 2 * t * (1 - t) * b[i] + t * t * q[i] for i in (0, 1)) for t in [k / 12 for k in range(13)]]
    return out + [points[-1]]

def track(points, gauge, step=10, radius=60):
    """Pairs of dots along a line. `gauge` gives the width at each distance."""
    points = bend(points, radius)
    out, total, nxt = [], 0, 0
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        long = math.hypot(bx - ax, by - ay); dx, dy = (bx - ax) / long, (by - ay) / long
        while nxt <= total + long + 1e-6:
            x, y, g = ax + dx * (nxt - total), ay + dy * (nxt - total), gauge(nxt) / 2
            out.append((nxt, [(x - dy * g, y + dx * g), (x + dy * g, y - dx * g)])); nxt += step
        total += long
    return out, total

FACE = {'up': 'e/1f/1f/1f/e', 'down': '0/1f/1f/1f/0', 'taken': '0/1/12/14/8'}  # The same signals as on the site.
def face(name, cx, cy, pitch=9):
    return [(cx + (c - 2) * pitch, cy + (r - 2) * pitch) for r, row in enumerate(FACE[name].split('/')) for c in range(5) if int(row, 16) >> (4 - c) & 1]

def logo(name, x, y, scale):
    path = re.search(r'<path.*?/>', (ROOT / f'packages/brand/logo/{name}.svg').read_text())[0]
    return f'<g transform="translate({num(x)} {num(y)}) scale({scale})">{path}</g>'
def svg(w, h, title, desc, body, style='', extra=''):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="t d"{extra}>'
            f'<title id="t">{title}</title><desc id="d">{desc}</desc>{f"<style>{style}</style>" if style else ""}{body}</svg>\n')

# The demo ---------------------------------------------------------------------------------------------------------
W, H, T = 1000, 500, 16.0
roll = lambda t: 0 if t <= 0 else 1 if t >= 1 else t * t / .455 if t < .35 else 1 - (1 - t) ** 2 / .455 if t > .65 else .269 + (t - .35) * 1.538

EN = dict(
    lang='en', title='Simulation: a payment moves from provider A to provider B',
    desc='Your app asks for one payment. Provider A refuses the connection three times, so nothing was processed. The router goes on to provider B, which creates the payment. If an answer is lost instead, the router stops and asks nobody else.',
    app='Your app', sim='Simulation', provider='Provider', ready='Ready', refused='Refused', created='Payment created',
    captions=['Your app asks for one payment.', 'Provider A refuses the connection. Nothing was processed.', 'So the router may go on to provider B.',
              'Provider B creates it. One order, one payment.', 'If an answer is lost instead, the router asks nobody else.'],
    still='Provider A refuses the connection. Provider B gets the payment.')
AR = dict(
    lang='ar', title='محاكاة: تنتقل عملية الدفع من المزوّد A إلى المزوّد B',
    desc='يطلب تطبيقك عملية دفع واحدة. يرفض المزوّد A الاتصال ثلاث مرات، فلم يُنفَّذ شيء. ينتقل الموجّه إلى المزوّد B فينشئ العملية. أما إذا ضاع الجواب، فيتوقف الموجّه ولا يسأل أحدًا غيره.',
    app='تطبيقك', sim='محاكاة', provider='المزوّد', ready='جاهز', refused='رفض الاتصال', created='أنشأ العملية',
    captions=['يطلب تطبيقك عملية دفع واحدة.', 'يرفض المزوّد A الاتصال، فلم يُنفَّذ شيء.', 'لذلك يجوز للموجّه أن ينتقل إلى المزوّد B.',
              'ينشئ المزوّد B العملية. طلب واحد، وعملية دفع واحدة.', 'أما إذا ضاع الجواب، فيتوقف ولا يسأل أحدًا غيره.'],
    still='يرفض المزوّد A الاتصال، فتنتقل العملية إلى المزوّد B.')

def demo(words, moving):
    rtl = words['lang'] == 'ar'
    X = (lambda x: W - x) if rtl else (lambda x: x)
    flip = lambda pts: [(X(x), y) for x, y in pts]
    start, end = ('end', 'start') if rtl else ('start', 'end')
    y0, hub, stop = 240, 450, 700
    trunk, L = track([(150, y0), (hub, y0)], lambda s: 16)
    def branch(y, gauge):
        d = abs(y - y0); points = [(hub, y0), (hub + 24, y0), (hub + 24 + d, y), (stop, y)] if d else [(hub, y0), (stop, y0)]
        return track(points, lambda s: 16 + (gauge - 16) * smooth((s - 30) / 130))
    (a, La), (b, Lb), (c, Lc) = branch(120, 9), branch(240, 27), branch(360, 18)

    # Where the front of the train is, at each moment. It knocks three times, because the router tries three times.
    REACH = L + La - 14
    moves = [(.9, 2.7, 0, REACH)]
    for k in (0, 1): moves += [(2.95 + k * .75, 3.2 + k * .75, REACH, REACH - 34), (3.2 + k * .75, 3.5 + k * .75, REACH - 34, REACH)]
    back = (4.6, 5.5, REACH, L)
    onb = (5.8, 7.0, L, L + Lb)
    def front(t):
        for t0, t1, s0, s1 in moves + [back, onb]:
            if t0 <= t <= t1: return s0 + (s1 - s0) * roll((t - t0) / (t1 - t0))
        return 0 if t < .9 else L + Lb if t > 7 else L if t > 5.5 else REACH
    on_a = lambda t: t < 5.5
    TRAIN, fade_in = 58, lambda t, at, d=.25: min(1, max(0, (t - at) / d))
    def glow(s, kind, t):          # the train itself
        if t < .9: return 0
        if kind == 'a' and not on_a(t) or kind == 'b' and on_a(t): return 0
        f = front(t); tail = f - TRAIN
        if t > 7: return (1 - fade_in(t, 7.1, .5)) if tail <= s <= f else 0
        return 1 if tail - 1e-6 <= s <= f + 1e-6 else 0
    seen = {}
    def lit(s, kind, t):           # the line behind it
        f = front(t)
        if t < .9: return 0
        if kind == 'trunk': return 1 if s <= f else 0
        if kind == 'a': return 1 if on_a(t) and s <= max(f, REACH if 2.7 <= t <= 4.6 else 0) else 0
        return 1 if not on_a(t) and s <= f else 0
    def frames(value):
        """The value over time as few keyframes as it needs."""
        N = 400; v = [round(value(i / N * T), 2) for i in range(N + 1)]
        keep = [0] + [i for i in range(1, N) if v[i] != v[i - 1] or v[i] != v[i + 1]] + [N]
        return ''.join(f'{num(i / N * 100) if i % 4 == 0 else ("%.2f" % (i / N * 100))}%{{opacity:{("%g" % v[i])}}}' for i in keep), v[-1]

    css, body, names = [], [], {}
    def show(value, markup, still=None):
        """`markup(cls)` drawn so that it is visible when `value(t)` says so. The resting state is the last frame."""
        rule, last = frames(value); last = last if still is None else still
        if not moving: return markup('') if last else ''
        if rule not in names: names[rule] = f'k{len(names)}'; css.append(f'@keyframes {names[rule]}{{{rule}}}')
        n = names[rule]
        if (n, last) not in seen: seen[n, last] = f'{n}{"" if last else "o"}'; css.append(f'.{seen[n, last]}{{opacity:{last:g};animation-name:{n}}}')
        return markup(f'm {seen[n, last]}')

    body.append(f'<rect width="{W}" height="{H}" rx="28" fill="{NAVY}"/>' + lattice(W, 410, '#8FA2EE', .2))
    body.append(f'<path d="M0 410H{W}V{H - 28}a28 28 0 0 1-28 28H28a28 28 0 0 1-28-28z" fill="{DEEP}"/>')
    for pieces in (trunk, a, b, c): body.append(stroke(flip([p for _, pair in pieces for p in pair]), '#8FA2EE', 2.3, .75))
    for kind, pieces, base, tone in (('trunk', trunk, 0, MINT), ('a', a, L, WAIT), ('b', b, L, MINT)):
        for s, pair in pieces:
            if kind == 'a' and s < 40: tone = MINT  # still the shared line
            elif kind == 'a': tone = WAIT
            still = 1 if kind != 'a' else (1 if s <= La - 14 else 0)
            body.append(show(lambda t, s=s + base: lit(s, kind, t), lambda cls, p=pair: stroke(flip(p), tone, 3.4, cls=cls), still if not moving else None if kind != 'a' else None))
    for kind, pieces, base in (('trunk', trunk, 0), ('a', a, L), ('b', b, L)):
        for s, pair in pieces:
            if moving: body.append(show(lambda t, s=s + base: glow(s, kind, t), lambda cls, p=pair: stroke(flip(p), '#fff', 5, cls=cls)))

    # Who is who.
    block = [(80 + i * 12, y0 - 24 + j * 12) for i in range(5) for j in range(5)]
    body.append(stroke(flip(block), '#fff', 4.4))
    body.append(text(words['app'], X(104), 296, 22, '#fff', anchor='middle'))
    body.append(text('payments.create()', X(104) + (80 if rtl else -80), 190, 17, PALE, 400, 'end' if rtl else 'start', mono=True))
    lw = 196.4 * .82; body.append(logo('bridrail-logo-white', X(330) - lw / 2, 176, .82))
    body.append(text(words['sim'], X(40), 62, 22, MINT, anchor=start))
    look = lambda at, off=99: (lambda t: fade_in(t, at) * (1 - fade_in(t, off)))
    for name, y in (('A', 120), ('B', 240), ('C', 360)):
        body.append(text(f"{words['provider']} {name}", X(780), y - 6, 23, '#fff', anchor=start))
        state = lambda word, color: (lambda cls: text(word, X(780), y + 24, 19, color, 400, start, cls=cls))
        signal = lambda kind, color: (lambda cls: stroke(flip(face(kind, 742, y)), color, 3.9, cls=cls))
        if rtl: signal = lambda kind, color: (lambda cls: stroke([(px, py) for px, py in face(kind, X(742), y)], color, 3.9, cls=cls))
        if name == 'C':
            body += [signal('up', '#fff')(''), state(words['ready'], PALE)('')]; continue
        at, kind, tone, word = (2.7, 'down', WAIT, words['refused']) if name == 'A' else (7.0, 'taken', MINT, words['created'])
        body.append(show(lambda t: 1 if t < at else 0, signal('up', '#fff'))); body.append(show(lambda t: 1 - fade_in(t, at - .1, .2), state(words['ready'], PALE)))
        def flash(t):
            if name == 'A' and any(k <= t < k + .14 for k in (3.45, 4.2)): return .35
            return 1 if t >= at else 0
        body.append(show(flash, signal(kind, tone))); body.append(show(lambda t: fade_in(t, at, .2), state(word, tone)))
    # What is happening, in words.
    size = 27
    if moving:
        times = [(.05, 2.6), (2.75, 5.4), (5.6, 7.0), (7.15, 11.2), (11.4, 99)]
        for caption, (on, off) in zip(words['captions'], times):
            body.append(show(look(on, off - .0), lambda cls, s=caption: text(s, X(40), 465, size, '#fff', 400, start, cls=f'{cls} say')))
        body.append(text(words['still'], X(40), 465, size - 1, '#fff', 400, start, cls='still'))
    else: body.append(text(words['still'], X(40), 465, size - 1, '#fff', 400, start))
    style = ''
    if moving:
        # Three times round, then it rests on the last picture. With reduced motion there is only that picture.
        style = (f'.m{{animation-duration:{T:g}s;animation-iteration-count:3;animation-fill-mode:both;animation-timing-function:linear}}.still{{display:none}}'
                 + ''.join(css) + '@media (prefers-reduced-motion:reduce){.m{animation:none}.say{display:none}.still{display:inline}}')
    for s in words['captions'] + [words['still']]:
        if width_of(s, size, 400) > W - 80: sys.exit(f'too wide: {s}')
    return svg(W, H, words['title'], words['desc'], ''.join(body), style, ' lang="ar"' if rtl else '')

# The architecture -------------------------------------------------------------------------------------------------
ARCH_EN = dict(lang='en', title='How Bridrail is built',
    desc='JavaScript and TypeScript call Payments directly. REST for other languages, MCP for AI agents and the command line go through the engine, which checks permission, limits and approval and writes the audit log. The engine calls the same Payments client. Payments checks the request, keeps the idempotency key, retries, routes and fails over, and hands the call to one connector. Each of the 17 connectors speaks to its own provider, with your account and your keys.',
    ways=[('Your code', 'JavaScript, TypeScript'), ('REST', 'other languages'), ('MCP', 'AI agents'), ('Command line', 'people, scripts')],
    engine=('Engine', ['permission', 'limits', 'approval', 'audit log']), core=('Payments', ['checks', 'idempotency', 'retries', 'routing', 'failover']),
    server='On your server', out=('17 connectors', 'all Experimental'), end=['Your accounts', 'with the', 'providers'])
ARCH_AR = dict(lang='ar', title='كيف بُني Bridrail',
    desc='يستدعي كود JavaScript وTypeScript العميل Payments مباشرة. أما REST للغات الأخرى وMCP للوكلاء وسطر الأوامر فتمر بالمحرك الذي يفحص الإذن والحدود والموافقة ويكتب سجلّ التدقيق، ثم يستدعي Payments نفسه. يفحص Payments الطلب ويحفظ مفتاح منع التكرار ويعيد المحاولة ويوجّه ويحوّل عند العطل، ثم يسلّم الاستدعاء إلى وصلة واحدة. ولكل مزوّد وصلته، وهي 17 وصلة تعمل بحسابك ومفاتيحك.',
    ways=[('الكود عندك', 'JavaScript, TypeScript'), ('REST', 'اللغات الأخرى'), ('MCP', 'الوكلاء'), ('سطر الأوامر', 'الأشخاص والسكربتات')],
    engine=('المحرك', ['الإذن', 'الحدود', 'الموافقة', 'سجلّ التدقيق']), core=('Payments', ['فحص الطلب', 'منع التكرار', 'إعادة المحاولة', 'التوجيه', 'التحويل عند العطل']),
    server='على خادمك', out=('17 وصلة', 'كلها تجريبية'), end=['حساباتك', 'عند', 'المزوّدين'])

def architecture(words, dark):
    W, H = 1020, 560
    rtl = words['lang'] == 'ar'; X = (lambda x: W - x) if rtl else (lambda x: x); flip = lambda pts: [(X(x), y) for x, y in pts]
    start, end = ('end', 'start') if rtl else ('start', 'end')
    ground, ink, soft, dot, panel, zone = (DEEP, '#fff', PALE, '#8FA2EE', '#2B376C', NAVY) if dark else (STONE, CHARCOAL, '#55554F', NAVY, NAVY, '#fff')
    rect = lambda x, y, w, h, r, fill: f'<rect x="{num(X(x + w) if rtl else x)}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"/>'
    body = [f'<rect width="{W}" height="{H}" rx="28" fill="{ground}"/>', lattice(W, H, dot, .16), rect(268, 40, 446, 480, 28, zone)]
    body.append(text(words['server'], X(296), 82, 20, soft, 400, start))
    rows = [150, 270, 350, 430]
    line = BLUE if not dark else MINT
    # One gauge on this side, whoever calls.
    for (name, note), y in zip(words['ways'], rows):
        body.append(text(name, X(40), y - 1, 23, ink, anchor=start)); body.append(text(note, X(40), y + 24, 16, soft, 400, start))
        pieces, _ = track([(236, y), (500 if y == rows[0] else 286, y)], lambda s: 14)
        body.append(stroke(flip([p for _, pair in pieces for p in pair]), line, 2.9))
    pieces, _ = track([(456, 350), (500, 350)], lambda s: 14); body.append(stroke(flip([p for _, pair in pieces for p in pair]), line, 2.9))
    # The two parts on your server.
    body.append(rect(296, 220, 150, 260, 20, panel)); body.append(rect(510, 110, 176, 370, 20, BLUE))
    for (name, does), x, top in ((words['engine'], 318, 262), (words['core'], 532, 158)):
        body.append(text(name, X(x), top, 24, '#fff', anchor=start))
        for i, item in enumerate(does): body.append(text(item, X(x), top + 42 + i * (38 if x == 318 else 50), 17, '#fff', 400, start))
    # And a different gauge for every provider.
    gauges = [(130, 8, 2.2), (195, 26, 3.4), (260, 14, 2.6), (325, 34, 3), (390, 18, 3.8), (455, 10, 2.8)]
    for y, gauge, r in gauges:
        pieces, _ = track([(696, y), (836, y)], lambda s: 14 + (gauge - 14) * smooth((s - 16) / 80))
        body.append(stroke(flip([p for _, pair in pieces for p in pair]), line, r))
    body.append(text(words['out'][0], X(734), 72, 20, ink, anchor=start)); body.append(text(words['out'][1], X(734), 97, 16, soft, 400, start))
    for i, item in enumerate(words['end']): body.append(text(item, X(856), 288 + i * 30, 19 if i == 0 else 17, ink if i == 0 else soft, 500 if i == 0 else 400, start))
    return svg(W, H, words['title'], words['desc'], ''.join(body), extra=' lang="ar"' if rtl else '')

# The social preview -------------------------------------------------------------------------------------------------
def social():
    W, H = 1280, 640; body = [f'<rect width="{W}" height="{H}" fill="{BLUE}"/>', lattice(W, H, '#fff', .2, 20, 1.5)]
    # Tracks of other widths come in from the right, one after the other, and leave as one.
    y0 = 310
    main = [p for _, pair in track([(700, y0), (1290, y0)], lambda s: 24)[0] for p in pair]
    for y, gauge, r, meets, tone in [(218, 12, 3, 1010, '#fff'), (130, 38, 5, 930, MINT), (42, 20, 3.6, 850, '#fff'), (402, 32, 4.4, 970, '#fff'), (490, 14, 3.2, 890, '#fff'), (584, 44, 5.4, 810, '#fff')]:
        d = abs(y - y0); pieces, _ = track([(1290, y), (meets + d, y), (meets, y0)], lambda s, long=1290 - meets - d: gauge + (24 - gauge) * smooth((s - long) / 90))
        body.append(stroke([p for _, pair in pieces for p in pair if abs(p[1] - y0) > 20], tone, r))
        if tone == MINT: mint = meets
    body.append(stroke([p for p in main if p[0] > mint - 10], '#fff', 4.6)); body.append(stroke([p for p in main if p[0] <= mint - 10], MINT, 4.6))
    body.append(logo('bridrail-logo-white', 80, 254, 2.75))
    body.append(text('Open source payments SDK', 80, 432, 36, '#fff', 400)); body.append(text('for the Middle East', 80, 480, 36, '#fff', 400))
    body.append(text('17 connectors, all Experimental. Apache-2.0', 80, 548, 24, '#fff', 400))
    return svg(W, H, 'Bridrail', 'Open source payments SDK for the Middle East', ''.join(body))

def badge(label, value, tone, ink):
    size, pad = 13, 10; a, b = width_of(label, size, 500), width_of(value, size, 500); w = round(a + b + pad * 4)
    left = round(a + pad * 2)
    return svg(w, 28, f'{label}: {value}', f'{label}: {value}',
        f'<path d="M7 0H{left}V28H7a7 7 0 0 1-7-7V7a7 7 0 0 1 7-7z" fill="{NAVY}"/><path d="M{left} 0H{w - 7}a7 7 0 0 1 7 7V21a7 7 0 0 1-7 7H{left}z" fill="{tone}"/>'
        + text(label, pad, 18.7, size, '#fff') + text(value, left + pad, 18.7, size, ink))

if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    version = json.loads((ROOT / 'sdk/package.json').read_text())['version']
    files = {}
    for words, tail in ((EN, ''), (AR, '.ar')):
        files[f'demo{tail}.svg'] = demo(words, True); files[f'demo-still{tail}.svg'] = demo(words, False)
    for words, tail in ((ARCH_EN, ''), (ARCH_AR, '.ar')):
        files[f'architecture-light{tail}.svg'] = architecture(words, False); files[f'architecture-dark{tail}.svg'] = architecture(words, True)
    files['badge-licence.svg'] = badge('Licence', 'Apache-2.0', STONE, CHARCOAL)
    files['badge-node.svg'] = badge('Node.js', '20.19 or later', STONE, CHARCOAL)
    files['badge-status.svg'] = badge('Status', f'{version}, on npm', STONE, CHARCOAL)
    files['badge-connectors.svg'] = badge('Connectors', '17, Experimental', WAIT, CHARCOAL)
    for name, content in files.items(): (OUT / name).write_text(content); print(f'{name}  {len(content) / 1024:.1f} KB')
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(); page = browser.new_page(viewport={'width': 1280, 'height': 640})
        page.set_content(f'<style>body{{margin:0}}svg{{display:block}}</style>{social()}'); page.screenshot(path=str(OUT / 'social-preview.png')); browser.close()
    print(f"social-preview.png  {(OUT / 'social-preview.png').stat().st_size / 1024:.1f} KB")
