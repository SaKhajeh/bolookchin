#!/usr/bin/env python3
"""Pictures of the ready homes (web/img/h), made with the site's own realistic view.
Run again after changing HOMES in web/index.html or the look of web/real.js:
    pip install playwright pillow && python3 tools/home-pictures.py [--force] [--only PREFIX]
Needs Chrome (set CHROME to its path if it is not found). About 4 seconds for each picture without a graphics card."""
import base64, functools, http.server, io, json, os, pathlib, sys, threading, time
from PIL import Image
from playwright.sync_api import sync_playwright

WEB = pathlib.Path(__file__).resolve().parent.parent / 'web'
OUT = WEB / 'img' / 'h'
ENVS = ['beach', 'forest', 'city', 'mountain', 'desert', 'meadow']

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(WEB)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{s.server_port}/'

def open_page(p, url):
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    g = b.new_page(viewport={'width': 960, 'height': 600})
    page = (WEB / 'index.html').read_text().replace('let pl=null,', 'window.EV=c=>eval(c);let pl=null,', 1)
    real = (WEB / 'real.js').read_text().replace('W=a>=1?1920:Math.round(1920*a),Hh=a>=1?Math.round(1920/a):1920', 'W=960,Hh=600')
    g.route('**/', lambda q: q.fulfill(body=page, content_type='text/html'))
    g.route('**/real.js*', lambda q: q.fulfill(body=real, content_type='text/javascript'))
    st = dict(u=2, lang='en', b=[dict(id=1, t='living', x=4, z=4, r=0, l=0)], x={}, f=0, view='house', clad='wood', mat={}, night=False, env='meadow', saves=[], seq=50, qz=1, tg=1, user=dict(n='a', t='1', c=''))
    g.add_init_script("localStorage.setItem('block-house-1',%s)" % json.dumps(json.dumps(st)))
    g.goto(url + '#build'); g.wait_for_timeout(1500)
    g.click('#go'); g.wait_for_selector('#rl', state='hidden', timeout=170000)
    g.click('#rv [data-v=out]'); g.wait_for_timeout(4000)
    return g

zoom = 1
def shoot(g, home, x, env, path):
    global zoom
    # one floor on the ground: a little closer; two floors on pillars: a little further
    two = any(len(b) > 4 and b[4] for b in home['b'])
    want = (1.12 if two else 1) if x.get('p') else (1 if two else .82)
    if want != zoom:
        g.evaluate("d=>document.querySelector('#rvc canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:d,bubbles:true,cancelable:true}))", (want / zoom - 1) / .0008)
        zoom = want
    g.evaluate("""([b,x,clad,env])=>{window.HM=[b,x,clad,env];EV("(S.b=renum(place(mk(HM[0]))||mk(HM[0])).b,S.x=HM[1],S.clad=HM[2],S.env=HM[3],S.cur=null,ui(),0)")}""", [home['b'], x, home['clad'], env])
    t = time.time(); g.wait_for_timeout(200)
    while not g.evaluate("EV('RV._dbg.idle()')") and time.time() - t < 60: g.wait_for_timeout(200)
    d = g.evaluate("""async()=>{const R=EV('RV');R._dbg.pn=11;const b=await R.photo(()=>{},()=>{},()=>false);return new Promise(q=>{const f=new FileReader();f.onload=()=>q(f.result);f.readAsDataURL(b)})}""")
    im = Image.open(io.BytesIO(base64.b64decode(d.split(',')[1]))).convert('RGB').resize((640, 400), Image.LANCZOS)
    im.save(path, quality=66, method=6)

if __name__ == '__main__':
    only = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else ''
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        g = open_page(p, serve())
        homes = g.evaluate("EV('HOMES.map(h=>({key:h.key,b:h.b,clad:h.clad}))')")
        jobs = [(h, {'p': a, 'g': r}, e) for h in homes for a in (0, 1) for r in (0, 1) for e in ENVS]
        jobs += [({'key': 's-' + k, 'b': b, 'clad': 'wood'}, {}, e) for k, b in g.evaluate("EV('Object.entries(SET0).map(([k,v])=>[k,v.b])')") for e in ENVS]
        jobs.sort(key=lambda j: ENVS.index(j[2]), reverse=True)
        for h, x, e in jobs:
            f = OUT / (h['key'] + (f"-{x['p']}{x['g']}" if x else '') + f'-{e}.webp')
            if not f.name.startswith(only) or (f.exists() and '--force' not in sys.argv): continue
            shoot(g, h, x, e, f); print(f.name, f.stat().st_size, flush=True)
