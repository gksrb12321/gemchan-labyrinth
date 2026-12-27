// Taps through the built file on three phone sizes and compares the save after every step.
// npm run build && node scripts/check_ui.cjs [screenshot directory]
// Needs Playwright with Chromium. CHROMIUM_PATH picks another browser.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const SIZES = [[360, 640], [390, 844], [412, 915]];
const PAGE = 'http://game.test/index.html';
const html = readFileSync(path.resolve(__dirname, '../dist/index.html'));
const shots = process.argv[2];

/** A Lv.28 party with enough gear, relics and materials that every button has something to do. */
async function makeSave() {
  const { loadGameData } = await import('../src/engine/dataLoader.js');
  const { FLOOR_IDS, createInitialState } = await import('../src/engine/state.js');
  const { createGear } = await import('../src/engine/gear.js');
  const { grantUnidentifiedRelic } = await import('../src/engine/appraiser.js');
  const { SAVE_KEY, decodeSaveCode, encodeSaveCode } = await import('../src/engine/stage10.js');
  const data = await loadGameData();
  const s = createInitialState(data, {});
  const uid = (prefix) => `${prefix}${++s.uidSeq}`;
  const add = (id, extra = {}) => {
    const gear = Object.assign(createGear(uid('g'), id), extra);
    s.inventoryGear.push(gear);
    return gear.uid;
  };
  Object.assign(s, {
    gold: 90000, shards: 9000, catalysts: 9, metal: 30, stones: 40, potions: 6, manaPotions: 3, stabilizers: 3, suppressants: 2,
    skillBooks: ['purge_veil'],
  });
  for (const floor of FLOOR_IDS.slice(0, 7)) s[`${floor.toLowerCase()}Cleared`] = true;
  for (const m of s.party) Object.assign(m, { lv: 28, hp: 60, mp: 20 });
  s.party[0].equipped.weapon = add('book_bug_notes', { enhance: 9 });
  s.party[1].equipped.weapon = add('blade_steel', { enhance: 7 });
  for (const id of ['staff_hourglass', 'rapier_flash', 'coat_phase', 'ring_pain', 'pin_brass', 'staff_zero_point']) add(id);
  for (const id of ['glass_cannon', 'c_atk_2', 'wraith_step']) s.engravingsBag.push({ uid: uid('e'), id, state: 'active', progress: 0 });
  for (const kind of ['gear', 'engraving', 'gear']) grantUnidentifiedRelic(s, { kind, floorId: 'B5F', source: 'elite', label: '유물' }, () => 0.5, data);
  for (const mob of data.floors.B1F.monsters) s.codex.seenMobs[mob.id] = { encounters: 6, kills: 5 };
  decodeSaveCode(encodeSaveCode(s), data); // Refuses a fixture that the game itself would not load
  return [SAVE_KEY, JSON.stringify(s)];
}

/** Everything that sticks out sideways, and a dialogue strip that is not one 34px line. */
const findOverflow = () => {
  const width = document.documentElement.clientWidth;
  const main = document.getElementById('main-view');
  const bad = [];
  if (document.documentElement.scrollWidth > width || main.scrollWidth > main.clientWidth) bad.push('page scrolls sideways');
  for (const el of document.querySelectorAll('#app *')) {
    if (el.closest('.sr-only, .map-edges') || (el.closest('details:not([open])') && !el.closest('summary'))) continue;
    const box = el.getBoundingClientRect();
    if (box.width && box.height && (box.right > width + 0.5 || box.left < -0.5)) bad.push(`${el.tagName}.${el.className}`);
  }
  const strip = document.getElementById('dialogue-strip').getBoundingClientRect().height;
  if (Math.round(strip) !== 34) bad.push(`dialogue strip ${strip}px`);
  if (document.querySelector('img, image')) bad.push('picture found');
  return bad;
};

async function check(browser, [width, height], [key, save]) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (['error', 'warning'].includes(msg.type())) errors.push(msg.text()); });
  await page.route('**/*', (route) => (route.request().url() === PAGE ? route.fulfill({ body: html, contentType: 'text/html' }) : route.abort()));
  await page.addInitScript(([k, value]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, value); }, [key, save]);
  await page.goto(PAGE);
  await page.waitForSelector('#main-view .page');

  const read = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  const count = (css) => page.locator(css).count();
  const look = async (name) => {
    assert.deepEqual(await page.evaluate(findOverflow), [], `${width}px · ${name}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${width}-${name}.png`), animations: 'disabled' });
  };
  const closePopups = async () => {
    while (await count('.fx-bg')) {
      await page.waitForTimeout(380); // The popup ignores taps right after it opens
      await page.locator('.fx-bg .fx-ok').first().tap({ force: true });
      await page.waitForTimeout(240);
    }
  };
  const tap = async (css, index = 0) => {
    await page.locator(`${css}:not([disabled])`).nth(index).tap();
    assert.deepEqual(await page.evaluate(findOverflow), [], `${width}px · after ${css}`);
  };
  const choose = (label) => page.locator('#modal-choices button', { hasText: label }).first().tap();
  /** One tap has to change the save in the way `changed` describes. */
  const does = async (css, changed) => {
    const before = await read();
    await tap(css);
    await closePopups();
    assert.ok(changed(before, await read()), `${width}px · ${css}`);
  };

  // City, bag and workshop: every member keeps their own five slots
  await look('town');
  await tap('#nav-inventory');
  await look('bag');
  const worn = (state, i) => JSON.stringify(state.party[i].equipped);
  await does('[data-action=equip-gear]', (a, b) => worn(a, 0) !== worn(b, 0) && worn(a, 1) === worn(b, 1));
  await tap('[data-hero=gptchan]');
  assert.equal(await count('.slot-tile'), 5);
  await does('[data-action=transfer-gear]', (a, b) => worn(a, 0) !== worn(b, 0) && worn(a, 1) !== worn(b, 1));
  await tap('[data-action=inspect-item]');
  await look('bag-detail');
  for (const tab of ['engravings', 'relics', 'consumables', 'codex']) {
    await tap(`[data-inv-tab=${tab}]`);
    await look(`bag-${tab}`);
  }
  await tap('#nav-workshop');
  await tap('[data-hero=gemchan]');
  await look('workshop');
  await does('[data-action=enhance-gear]', (a, b) => b.stones < a.stones || b.gold < a.gold);
  await tap('[data-sub=engrave]');
  await look('workshop-engrave');
  await tap('[data-sub=expand]');
  await does('[data-action=expand-slot]', (a, b) => b.catalysts === a.catalysts - 1);
  await tap('[data-sub=engrave]');
  await does('[data-action=socket-eng]', (a, b) => b.engravingsBag.length === a.engravingsBag.length - 1);
  await tap('[data-sub=mutate]');
  await look('workshop-mutate');
  await tap('[data-sub=craft]');
  await does('[data-action=craft-targeted-relic]', (a, b) => b.unidentifiedRelics.length === a.unidentifiedRelics.length + 1);
  await tap('[data-sub=core]');
  await does('[data-action=craft-core]', (a, b) => b.inventoryGear.length === a.inventoryGear.length + 1);

  // City facilities
  for (const facility of ['library', 'shop', 'codex', 'appraiser']) {
    await tap('#nav-town');
    await tap(`#fac-${facility}`);
    await look(facility);
  }
  await does('[data-action=appraise-batch]', (a, b) => b.unidentifiedRelics.length < a.unidentifiedRelics.length);
  await tap('#nav-stats');
  await look('stats');

  // Sortie, map, scene, battle, reload, result
  await tap('#nav-dungeon');
  await look('sortie');
  await tap('[data-floor=B1F]');
  await tap('#btn-sortie');
  await look('map');
  for (let i = 0; i < 8 && !(await read()).run.battle; i += 1) {
    await tap('.map-node');
    await look('scene');
    await tap(await count('[data-choice=fight]') ? '[data-choice=fight]' : '.event-card .choice-list button');
    await closePopups();
  }
  assert.ok((await read()).run.battle, 'no battle within eight rooms');
  await look('battle');
  assert.deepEqual([await count('.turn-slot'), await count('.ally-card'), await count('.skill-card')], [3, 2, 4]);
  assert.equal(await page.locator('#bottom-nav').isVisible(), false);
  const screen = await page.locator('#main-view').innerHTML();
  await page.reload();
  await page.waitForSelector('.combat-wrap');
  assert.equal(await page.locator('#main-view').innerHTML(), screen, 'a reload changed the battle');
  for (const action of ['battle-order', 'battle-items', 'battle-log', 'battle-enemy']) {
    await tap(`[data-action=${action}]`);
    await look(action);
    await page.locator('#modal-close').tap();
  }
  for (let i = 0; i < 40 && (await read()).run?.battle; i += 1) {
    await tap(await count('.skill-card:not([disabled])') ? '.skill-card' : '[data-action=battle-hold]');
    if (await count('[data-action=battle-target]')) await tap('[data-action=battle-target]');
  }
  await closePopups();
  await look('battle-result');
  if ((await read()).run) {
    await tap('[data-action=run-return]');
    await choose('귀환한다');
  }
  assert.equal((await read()).run, null);

  // Backup code
  await tap('[data-view=system]');
  await look('system');
  const code = await page.locator('#save-code').inputValue();
  const before = await read();
  await page.locator('#save-code').fill(code);
  await tap('[data-action=import-save]');
  await choose('불러온다');
  assert.equal((await read()).gold, before.gold);

  assert.deepEqual(errors, [], `${width}px console`);
  await context.close();
  console.log(`${width}×${height} ok`);
}

(async () => {
  const save = await makeSave();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    await Promise.all(SIZES.map((size) => check(browser, size, save)));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
