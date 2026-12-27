// Optional UI check. Run from the project root with Playwright and Chromium.
// Only local game files are served, in a disposable browser context.
const assert = require('node:assert/strict');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const origin = 'http://game.test:58321';
const sizes = [[320,568], [360,640], [390,780], [844,390], [740,360],
  [667,375], [568,320], [640,360], [740,412]];

async function run() {
  const { loadGameData } = await import('../src/engine/dataLoader.js');
  const { createInitialState } = await import('../src/engine/state.js');
  const { SAVE_KEY } = await import('../src/engine/save.js');
  const data = await loadGameData();
  const state = createInitialState(data);
  // Fixture only. Below 15% after payment, with exactly two practice fees plus 20.
  Object.assign(state, { shards:100, hp:24, mp:30, view:'town', tab:'town',
    townFacility:'library', librarySubView:'decode' });
  state.townUpgrades.library = 5;
  for (let n = 1; n <= 9; n++) state['b' + n + 'fCleared'] = true;
  const executablePath = process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless:true, executablePath });
  try {
    const page = await browser.newPage({
      viewport: { width:360, height:640 }, hasTouch:true, isMobile:true, serviceWorkers:'block',
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, decodeURIComponent(url.pathname.slice(1)));
      if (url.origin !== origin || !file.startsWith(root + path.sep)) return route.abort();
      await route.fulfill({ path:file }).catch(() => route.abort());
    });
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
      { key:SAVE_KEY, value:state });
    await page.goto(origin + (process.argv.includes('--portable') ? '/dist/index.legacy.html' : '/index.legacy.html'));
    await page.waitForSelector('.library-screen');
    await page.evaluate(() => { Math.random = () => 0.99; });
    const tap = selector => page.locator(selector).first().tap();
    const text = selector => page.locator(selector).innerText();
    const cast = () => tap('[data-skill-id=bolt].skill-btn');
    async function enter() {
      await tap('[data-action=practice-arena]');
      await tap('#modal-choices button');
      await tap('#modal-choices button');
      await tap('#modal-choices .btn-primary');
      assert.match(await text('#ui-loc-badge'), /B1F 모의전/);
    }
    await enter();
    assert.equal(await text('#ui-shards'), '60');
    await tap('[data-action=toggle-blood-chant]');
    await cast();
    assert.equal(await text('#ui-hp'), '24/80');
    assert.match(await text('.chant-ready'), /다시 눌러 확정/);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const metrics = await page.evaluate(() => {
        const view = document.querySelector('#main-view');
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const buttons = [...document.querySelectorAll('.skill-btn,.ck-actions .btn,.ck-chant')];
        return {
          gem:rect('.gem-strip').height, extraWidth:view.scrollWidth - view.clientWidth,
          extraHeight:view.scrollHeight - view.clientHeight, visible:rect('.ck-actions').bottom <= innerHeight,
          clipped:buttons.some(btn => btn.scrollWidth > btn.clientWidth),
        };
      });
      assert.deepEqual(metrics, { gem:34, extraWidth:0, extraHeight:0, visible:true, clipped:false },
        width + '×' + height);
      console.log(width + '×' + height + ' · 34px · no overflow');
    }
    await cast();
    assert.equal(await text('#ui-hp'), '12/80');
    assert.match(await text('.ck-chant'), /사용 완료/);
    await tap('[data-action=flee-combat]');
    assert.equal(await text('#ui-hp'), '24/80');
    assert.equal(await text('#ui-shards'), '60');
    await enter();
    await cast();
    await cast();
    await tap('[data-action=end-turn]:visible');
    await cast();
    await cast();
    await page.waitForSelector('.library-screen');
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
    assert.deepEqual([saved.hp, saved.mp, saved.shards], [24,30,20]);
    assert.equal(saved.codex.seenMobs.goblin_raider, undefined);
    assert.deepEqual(errors, []);
    console.log('Two-tap guard, practice exit, victory, fees and save isolation verified.');
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
