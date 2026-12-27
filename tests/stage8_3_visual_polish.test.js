import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getHitSides, playHitFx, readVitals } from '../src/ui/hitFx.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const vitals = (hp, enemyHp, enemyShield = 0) => ({ hp, enemyHp, enemyShield });

/** Just enough of an element to follow its class list. */
function fakeElement() {
  const names = new Set();
  return {
    names,
    offsetWidth: 0,
    classList: { add: (name) => names.add(name), remove: (name) => names.delete(name) },
  };
}

test('expansion styles follow base components and polish', async () => {
  const sheets = [...(await read('index.legacy.html')).matchAll(/<link rel="stylesheet" href="\.\/styles\/([\w.]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sheets, ['tokens.css', 'main.css', 'components.css', 'polish.css', 'events.css', 'tactics.css', 'skills.css', 'expansion.css']);
});

test('polish.css holds both hit effects and calms them for reduced motion', async () => {
  const [full, reduced] = (await read('styles/polish.css')).split('@media (prefers-reduced-motion: reduce)');
  for (const css of [full, reduced]) {
    assert.match(css, /\.fx-hit-shake/);
    assert.match(css, /\.fx-hurt-flash/);
  }
});

test('Only the side that was hit is marked, and a blow on the enemy shield counts', () => {
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(80, 41)), { enemy: true, player: false });
  assert.deepEqual(getHitSides(vitals(80, 60, 20), vitals(80, 60, 5)), { enemy: true, player: false });
  assert.deepEqual(getHitSides(vitals(80, 60), vitals(66, 60, 15)), { enemy: false, player: true });
  assert.deepEqual(getHitSides(vitals(50, 60), vitals(72, 70)), { enemy: false, player: false });
  assert.deepEqual(readVitals({ state: { hp: 80 }, combat: { enemy: { hp: 60 } } }), vitals(80, 60));
});

test('The effect does nothing without a document', () => {
  assert.equal(typeof document, 'undefined');
  assert.doesNotThrow(() => playHitFx(vitals(80, 60), vitals(60, 40)));
});

test('The effect classes go on after a hit, survive a second hit and then come off', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const enemy = fakeElement();
  const app = fakeElement();
  globalThis.document = {
    querySelector: (selector) => (selector === '.ck-enemy' ? enemy : null),
    getElementById: (id) => (id === 'app' ? app : null),
  };
  t.after(() => delete globalThis.document);

  playHitFx(vitals(80, 60), vitals(80, 41));
  assert.deepEqual([...enemy.names], ['fx-hit-shake']);
  assert.equal(app.names.size, 0);

  playHitFx(vitals(80, 41), vitals(66, 41));
  t.mock.timers.tick(300);
  playHitFx(vitals(66, 41), vitals(50, 41));
  t.mock.timers.tick(300);
  assert.deepEqual([...app.names], ['fx-hurt-flash'], 'the first timer must not cut the second flash short');
  t.mock.timers.tick(300);
  assert.equal(app.names.size + enemy.names.size, 0);
});

test('Using a skill and ending the turn both play the effect after the redraw', async () => {
  const main = await read('src/main.js');
  for (const action of ['use-skill', 'end-turn']) {
    const handler = main.split(`if (action === '${action}' && combatCtx) {`)[1].split('if (action === ')[0];
    assert.match(handler, /readVitals\(combatCtx\);[\s\S]*render\(\);\s+if \(combatCtx\) playHitFx\(/);
  }
});
