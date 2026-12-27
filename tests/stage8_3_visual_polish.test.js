import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { getHitSides, playHitFx, readVitals } from '../src/ui/hitFx.js';
import { bootApp } from './fakeDom.js';
import { createTownParty, takeStep } from './partyFixture.js';
import { startRun } from '../src/engine/nodeRun.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const vitals = (gemchan, enemyHp, enemyShield = 0, gptchan = 90) => ({ enemyHp, enemyShield, party: { gemchan, gptchan } });

/** Just enough of an element to follow its class list. */
function fakeElement() {
  const names = new Set();
  return {
    names,
    offsetWidth: 0,
    classList: { add: (name) => names.add(name), remove: (name) => names.delete(name) },
  };
}

test('Tokens come first, then the shell, the shared parts and the screens; every sheet is linked once', async () => {
  const sheets = [...(await read('index.html')).matchAll(/<link rel="stylesheet" href="\.\/styles\/([\w.]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sheets, ['tokens.css', 'main.css', 'components.css', 'combat.css', 'screens.css']);
  assert.deepEqual((await readdir(new URL('../styles/', import.meta.url))).sort(), [...sheets].sort());
});

test('components.css holds both hit effects and calms them for reduced motion', async () => {
  const [full, reduced] = (await read('styles/components.css')).split('@media (prefers-reduced-motion: reduce)');
  for (const css of [full, reduced]) {
    assert.match(css, /\.fx-hit-shake/);
    assert.match(css, /\.fx-hurt-flash/);
  }
});

test('Only the side that was hit is marked, and a blow on the enemy shield counts', () => {
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(80, 41)), { enemy: true, party: [] });
  assert.deepEqual(getHitSides(vitals(80, 60, 20), vitals(80, 60, 5)), { enemy: true, party: [] });
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(66, 60, 15)), { enemy: false, party: ['gemchan'] });
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(80, 60, 0, 71)), { enemy: false, party: ['gptchan'] });
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(66, 60, 0, 71)), { enemy: false, party: ['gemchan', 'gptchan'] });
  assert.deepEqual(getHitSides(vitals(50, 60), vitals(72, 70)), { enemy: false, party: [] });
  const state = { party: [{ id: 'gemchan', hp: 80 }, { id: 'gptchan', hp: 90 }], run: { battle: { enemy: { hp: 60 } } } };
  assert.deepEqual(readVitals(state), vitals(80, 60));
});

test('The effect does nothing without a document', () => {
  assert.equal(typeof document, 'undefined');
  assert.doesNotThrow(() => playHitFx(vitals(80, 60), vitals(60, 40)));
});

test('The effect classes go on after a hit, survive a second hit and then come off', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const enemy = fakeElement();
  const card = fakeElement();
  const elements = { '.enemy-card.targeted': enemy, '.ally-card[data-hero="gemchan"]': card };
  globalThis.document = { querySelector: (selector) => elements[selector] ?? null };
  t.after(() => delete globalThis.document);

  playHitFx(vitals(80, 60), vitals(80, 41));
  assert.deepEqual([...enemy.names], ['fx-hit-shake']);
  assert.equal(card.names.size, 0);

  playHitFx(vitals(80, 41), vitals(66, 41));
  t.mock.timers.tick(300);
  playHitFx(vitals(66, 41), vitals(50, 41));
  t.mock.timers.tick(300);
  assert.deepEqual([...card.names], ['fx-hurt-flash'], 'the first timer must not cut the second flash short');
  t.mock.timers.tick(300);
  assert.equal(card.names.size + enemy.names.size, 0);
});

test('Using a skill marks the enemy card, and the effect starts after the redraw', async (t) => {
  const data = await loadGameData();
  const s = createTownParty(data);
  assert.ok(startRun(s, data, 'B1F', { seed: 3 }).ok);
  takeStep(s, data, { fight: true });
  s.run.battle.enemy.reflect = false;
  const app = await bootApp(t, data, s);
  const marked = [];
  document.querySelector = (selector) => {
    // The hit has to be on the screen already, otherwise the redraw would drop the effect
    marked.push([selector, app.html.includes(`>${app.load().run.battle.enemy.hp} / `)]);
    return null;
  };
  const skill = s.run.battle.actor === 'gemchan' ? 'bolt' : 'gp_bash';
  app.click('data-action="battle-skill"', `data-skill-id="${skill}"`);
  assert.deepEqual(marked[0], ['.enemy-card.targeted', true]);
});
