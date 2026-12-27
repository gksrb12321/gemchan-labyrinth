/** Run after build-stage10-ui.mjs. Read the actual portable game without rebuilding it. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as source from '../src/engine/stage10.js';
import { createPartyBattle } from '../src/engine/partyCombat.js';
import { perform } from '../src/engine/partySkills.js';
import { mobPool } from '../src/engine/nodeGraph.js';
import { gameSnapshot } from '../src/engine/save.js';

const file = new URL('../dist/Gemchan-Stage10-UI.html', import.meta.url);
const bundle = await readFile(file);
for (const path of ['index.html', 'dist/index.html']) {
  const entry = await readFile(new URL('../' + path, import.meta.url));
  assert.ok(entry.equals(bundle), `${path} differs from dist/Gemchan-Stage10-UI.html. Run npm run build:stage10.`);
}
const html = bundle.toString('utf8');
const js = html.match(/<script type="module">([\s\S]+?)<\/script>/)?.[1];
assert.match(js, /yb\(\);\s*$/, 'Cannot locate Stage 10 UI startup');
// Keep the compiled catalogue loader and combat code. Replace only the DOM startup call.
const game = runInNewContext(js.replaceAll('import.meta.url', JSON.stringify(file.href))
  .replace(/yb\(\);\s*$/, `({ loadGameData:Td, createInitialState:sa, startRun:So,
    createPartyBattle:ss, scaleEnemy:Va, incoming:yt, preview:wr, applyAction:wu })`),
  { URL, structuredClone, TextEncoder, TextDecoder }, { filename: file.pathname, timeout: 5000 });
const data = await source.loadGameData();
const bundled = await game.loadGameData();
// Copy values across realms so prototype identity doesn't affect comparisons.
const check = (actual, expected, label) => assert.deepEqual(structuredClone(actual), expected, label);
check(bundled.enemyRules, data.enemyRules, 'enemy rules');
check(bundled.skillsById, data.skillsById, 'skill catalogue');

let scaled = 0, battles = 0, incoming = 0, previews = 0;
function start(engine, db, floor) {
  const state = engine.createInitialState(db, {});
  for (const id of db.floorOrder) {
    if (id === floor) break;
    state[id.toLowerCase() + 'Cleared'] = true;
  }
  assert.ok(engine.startRun(state, db, floor, { seed: 315 }).ok);
  return state;
}

// UI-only fields describe the instant after the skill, before the next actor moves.
function expectedPreview(state, cmd) {
  const result = source.preview(state, data, cmd);
  if (!result.valid) return result;
  const draft = gameSnapshot(state), b = draft.run.battle;
  b.actionSeq++;
  perform(draft, data, b, cmd, source.quoteAction(state, data, cmd), true);
  result.enemyShieldAfter = b.enemy.shield;
  result.allies = Object.fromEntries(draft.party.map(({ id, hp, mp }) => {
    const { shield, gauge } = b.unit[id];
    return [id, { hp, mp, shield, gauge }];
  }));
  return result;
}

function verifyBattle(floor, mobId, kind, opener) {
  const label = [floor, kind, mobId, opener].join(' / ');
  const s = start(source, data, floor), ui = start(game, bundled, floor);
  const options = { mobId, kind, opener, seed: 832, after: { receiptId: 'verify' }, practice: true };
  createPartyBattle(s, data, options);
  game.createPartyBattle(ui, bundled, options);
  battles++;
  for (let slot = 0; slot < 2; slot++) {
    const b = s.run.battle, shown = ui.run.battle;
    check(shown, b, label + ' battle');
    for (const hero of s.party) {
      check(game.incoming(ui, bundled, shown, hero.id), source.incoming(s, data, b, hero.id),
        label + ' incoming ' + hero.id);
      incoming++;
    }
    const actor = source.member(s, b.actor);
    for (const id of actor.equippedSkills) {
      const target = data.skillsById[id].target === 'ally' ? actor.id : undefined;
      const cmd = source.commandFor(s, 'cast', id, target);
      const prediction = game.preview(ui, bundled, cmd);
      check(prediction, expectedPreview(s, cmd), label + ' preview ' + id);
      if (prediction.valid) previews++;
    }
    const end = source.commandFor(s, 'end');
    check(game.applyAction(ui, bundled, end), source.applyAction(s, data, end), label + ' end slot');
  }
  check(ui.run.battle, s.run.battle, label + ' next intent');
  check(ui.party, s.party, label + ' party after enemy action');
}

for (const floor of data.floorOrder) {
  for (const kind of ['battle', 'elite', 'boss', 'pursuer']) {
    const mobs = kind === 'pursuer' ? [data.chasersByFloor[floor]].filter(Boolean) : mobPool(data, floor, kind);
    for (const { id } of mobs) {
      const options = { kind, depth: floor === 'EX' ? 3 : 1, contracts: ['fury', 'fortified'] };
      check(game.scaleEnemy(bundled, id, floor, options), source.scaleEnemy(data, id, floor, options),
        floor + ' scaling ' + id);
      scaled++;
      if (['B1F', 'B2F', 'B3F'].includes(floor)) {
        for (const opener of ['none', 'ambush', 'scout']) verifyBattle(floor, id, kind, opener);
      }
    }
  }
}
console.log(`Stage 10 UI verified: ${scaled} scaled enemies, ${battles} B1–B3 battles, ${incoming} damage forecasts, ${previews} skill previews`);
