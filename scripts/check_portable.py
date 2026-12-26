from playwright.sync_api import sync_playwright
import json
from pathlib import Path
import tempfile,os
out=Path(tempfile.mkdtemp(prefix='stage9-final-'))
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory='dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as play:
 b=play.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),headless=True)
 p=b.new_page(viewport={'width':390,'height':844},locale='ko-KR')
 p.set_default_timeout(4000)
 errors=[]
 network=[]
 p.on('request',lambda req: network.append(req.url) if req.url.startswith('http') and req.url!=url else None)
 print('Chromium',b.version)
 p.on('pageerror',lambda err:errors.append(err))
 p.on('console',lambda msg: print('problem',msg.text[:120]) if msg.type=='error' else 0)
 p.goto(url)
 p.wait_for_selector('.town-screen')
 def state(): return p.evaluate('JSON.parse(localStorage.gemchan_labyrinth_save_v9)')
 def setup(s):
  p.evaluate('s=>localStorage.setItem("gemchan_labyrinth_save_v9", JSON.stringify(s))',s)
  p.reload()
  p.wait_for_selector('#main-view > *')
 try:
  p.click('#fac-codex')
  p.click('.survey-list summary')
  assert p.locator('.survey-list').first.locator('.survey-grid span').count()==10
  assert 'EX 0/10' in p.locator('#codex-tab-floors').inner_text()
  p.screenshot(path=out/'codex.png')
  p.click('#nav-town')
  p.click('#nav-system')
  p.click('#btn-run-sim')
  p.wait_for_function("document.querySelector('#btn-run-sim').textContent.includes('/1000')")
  p.click('#btn-run-sim')
  p.wait_for_function("document.querySelector('#btn-run-sim').textContent.includes('실행')")
  p.click('#nav-town')
  s=state()
  old=json.loads(json.dumps(s))
  del old['rulesRevision']
  old['lv']=5
  old['tacticalMode']=True
  setup(old)
  assert 'tacticalMode' not in state()
  p.click('#fac-workshop')
  p.click('#ws-menu-fusion')
  p.click('#modal-choices button:enabled')
  p.locator('#modal-choices button').filter(has_text='무상 재단조 1회 사용').click()
  p.reload()
  assert not state()['inventoryGear'][0]['freeReforge'] and state()['inventoryGear'][0]['itemLv']==2
  print('ok: codex and one-time free reforge after migration')
  from copy import deepcopy
  check=deepcopy(s)
  check['stones']=2
  check['inventoryGear'][0]['enhance']=5
  setup(check)
  p.click('#fac-workshop')
  p.click('#ws-menu-enhance')
  before=state()
  p.click('[data-action=enhance-gear]')
  after=state()
  assert (after['stones'], after['shards'], after['gold'])==(1,before['shards'],before['gold'])
  g=after['inventoryGear'][0]
  assert g['enhance']==6 or (g['enhance']==5 and g['stability']==5)
  print('ok: +6 spends one stone only')
  s.update(gold=1500,shards=1500,metal=4)
  s['inventoryGear'].append({**s['inventoryGear'][0],'uid':'g3','id':'ux_brush_blade','level':6,'quality':70,'enhance':3})
  setup(s)
  p.click('#fac-workshop')
  p.click('#ws-menu-fusion')
  p.click('#modal-choices button:enabled')
  p.click('#modal-choices button:enabled')
  promotions=p.locator('#modal-choices button').filter(has_text='승급 · [')
  assert promotions.count()==2
  p.screenshot(path=out/'promotions.png')
  promotions.first.click()
  p.locator('#modal-choices button').filter(has_text='도면 그대로 승급').click()
  assert state()['metal']==0 and len(state()['inventoryGear'])==2
  print('ok: two choices and promotion')
  setup(s)
  p.click('#fac-workshop')
  p.click('#ws-menu-fusion')
  p.click('#modal-choices button:enabled')
  p.click('#modal-choices button:enabled')
  p.locator('#modal-choices button').filter(has_text='계승 및 이식 · 먹빛').click()
  p.screenshot(path=out/'ui-confirm.jpg')
  p.click('#modal-choices button:first-child')
  p.reload()
  p.wait_for_selector('#ws-menu-fusion')
  assert state()['inventoryGear'][0]['inscription']=='px_ink'
  assert state()['gold']==1285 and state()['shards']==1315
  print('ok: simulation cancel, fusion, reload')
  p.click('#nav-system')
  backup=p.locator('#save-code').input_value()
  room=json.loads(Path('scripts/fixtures/room.json').read_text())
  x,y=room['target'].split(',')
  setup(room['s'])
  p.screenshot(path=out/'map.png')
  p.click(f'.map-node[data-x="{x}"][data-y="{y}"]')
  p.wait_for_selector('.skill-grid')
  p.screenshot(path=out/'ui-battle.jpg')
  for _ in range(24):
   if not p.locator('.skill-grid').count(): break
   blade=p.locator('button[data-skill-id="blade"]:enabled')
   if blade.count():blade.click()
   else: p.click('[data-action="end-turn"]')
  assert state()['floorStates']['B1F']['flags']['mobsCleared'][room['target']]
  print('ok: battle, reward, map')
  p.reload()
  p.click('#nav-system')
  p.locator('#save-code').fill(backup)
  p.click('[data-action="import-save"]')
  assert state()['inventoryGear'][0]['inscription']=='px_ink'
  print('ok: backup restore')
  room=json.loads(Path('scripts/fixtures/room7.json').read_text())
  x,y=room['target'].split(',')
  for w,h in [(320,568),(390,844),(844,390)]:
   p.set_viewport_size(dict(width=w,height=h))
   for plain in [False,True]:
    setup(room['s'])
    p.click(f'.map-node[data-x="{x}"][data-y="{y}"]')
    p.wait_for_selector('.end-turn-btn[data-hold="yes"]')
    assert p.locator('#app.in-combat .gem-strip').bounding_box()['height']==34
    assert p.locator('[data-action=set-tactics]').count()==0
    p.screenshot(path=out/f'hold{w}.jpg',animations='disabled')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if plain:
     p.click('button[data-ck-toggle="battle"]')
     p.locator('button[data-action="end-turn"]').filter(has_text='보류 없이').click()
    else: p.click('.end-turn-btn')
    p.wait_for_function("!document.querySelector('.ck-enemy') || document.querySelector('.ck-enemy-meta').textContent.includes('2턴')")
   print('ok: field action and alternate turn end',w,h,flush=True)
  assert not errors,errors
  assert not network,network
  print('ok: 34px, no extra requests, no page errors')
 except:
  p.screenshot(path=out/'ui-error.jpg')
  print(errors,p.locator('body').inner_text()[:290])
  raise
 finally:b.close()
