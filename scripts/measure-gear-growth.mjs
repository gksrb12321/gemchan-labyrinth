// node scripts/measure-gear-growth.mjs [checkout-or-engine-dir] > growth.json
// Use the same script against each checkout so only the engine and data vary.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = process.argv[2] ?? fileURLToPath(new URL('../src/engine/', import.meta.url));
const engine = existsSync(resolve(dir, 'stage10.js')) ? dir : resolve(dir, 'src/engine');
const load = name => import(pathToFileURL(resolve(engine, name)));
const game = await load('stage10.js');
const { nextUid } = await load('state.js');
const { createGear } = await load('gear.js');
const { getEnhanceBonus } = await load('stats.js');
const { mitigate } = await load('partyEnemy.js');
const data = await game.loadGameData();
const traits = { itemLv: 1, quality: 100, affixId: null };
const seed = 322, floor = 'B1F', node = 'B1F/1/1/0', enemy = 'goblin_raider';
const skills = {
  gemchan: ['bolt', 'burst', 'shield'],
  gptchan: ['gp_bash', 'gp_finish', 'gp_wall'],
};
function expect(result) {
  assert.ok(result.ok, result.reason);
}

// Replace only the tested slot. Compare rested characters even when the new
// armor raises maximum HP. Changing gear in the game does not heal the wearer.
function measure(hero, id, enhance) {
  const state = game.createInitialState(data, {});
  const { name, rarity, slot } = data.gearsById[id];
  const wearer = game.member(state, hero);
  let item = state.inventoryGear.find(g => g.uid === wearer.equipped[slot]);
  if (item.id !== id) {
    item = createGear(nextUid(state, 'g'), id, traits);
    state.inventoryGear.push(item);
    expect(game.equip(state, data, hero, slot, item.uid, state.revision));
  }
  item.enhance = enhance;
  assert.equal(item.itemLv, traits.itemLv);
  assert.equal(item.quality, traits.quality);
  assert.equal(item.affixId, null);
  const { maxHp, atk, def, dmgTakenMult } = game.getEffectiveStats(state, data, hero);
  game.member(state, hero).hp = maxHp;
  expect(game.startRun(state, data, floor, { seed }));
  expect(game.move(state, data, node, state.revision));
  expect(game.chooseOption(state, data, state.run.pending.receiptId, 'fight', null, state.revision));
  if (hero === 'gptchan') expect(game.applyAction(state, data, game.commandFor(state, 'end')));
  const battle = state.run.battle;
  assert.equal(battle.actor, hero);
  assert.equal(battle.round, 1);
  assert.equal(battle.unit[hero].ap, 2);
  assert.equal(battle.enemy.id, enemy);
  assert.equal(battle.enemy.shield, 0);

  // Three alternative non-critical forecasts, each from exactly the same
  // action point. No skill is cast before previewing the next candidate.
  function forecast(skill, target) {
    const cmd = game.commandFor(state, 'cast', skill, target);
    const p = game.preview(state, data, cmd, { details: true });
    assert.ok(p.valid, skill + ' ' + p.reason);
    assert.equal(p.actor, hero);
    assert.ok(p.cost.ap <= battle.unit[hero].ap);
    return p;
  }
  const [basic, finisher, ward] = skills[hero];
  const damage = skill => battle.enemy.hp - forecast(skill, 'enemy').enemyHpAfter;
  const basicDamage = damage(basic), finisherDamage = damage(finisher);
  const shield = forecast(ward, hero).allies[hero].shield - battle.unit[hero].shield;
  const hit100 = mitigate(100 * dmgTakenMult, def);
  // Only report the actual target's hit. The 100-power reference above lets
  // us compare defenses even when the character is not the intended target.
  const openingHpLoss = game.targetsOf(state, battle).includes(hero)
    ? game.incoming(state, data, battle, hero).maxLoss : null;
  return { hero, id, name, rarity, enhance, maxHp, atk, def, hit100, openingHpLoss,
    basicDamage, finisherDamage, shield };
}

const rows = [
  ...[0, 1, 5].map(n => measure('gemchan', 'staff_novice', n)),
  ...[0, 1, 5].map(n => measure('gemchan', 'exp_sentry_weapon', n)),
  measure('gemchan', 'staff_silver', 0),
  measure('gemchan', 'staff_crystal', 0),
  measure('gptchan', 'gp_training_plate', 0),
  ...[0, 1, 5].map(n => measure('gptchan', 'gp_rivets', n)),
];
const pieces = data.gears.filter(db => db.slot !== 'core');
const unchangedByStep = Array(10).fill(0);
for (const db of pieces) {
  const item = createGear('g1', db.id, traits);
  let before = getEnhanceBonus(db, item);
  for (let level = 1; level <= unchangedByStep.length; level++) {
    item.enhance = level;
    const after = getEnhanceBonus(db, item);
    if (Object.keys(before).every(key => after[key] === before[key])) unchangedByStep[level - 1]++;
    before = after;
  }
}
const enhancement = {
  pieces: pieces.length, steps: pieces.length * unchangedByStep.length,
  unchanged: unchangedByStep.reduce((total, count) => total + count, 0), unchangedByStep,
};
console.error('Hero / item / enhancement / HP / ATK / DEF / hit from 100 / basic / finisher / self shield');
for (const r of rows) {
  console.error(r.hero, r.id, '+' + r.enhance, r.maxHp, r.atk, r.def, r.hit100, r.basicDamage, r.finisherDamage, r.shield);
}
console.error('No stat gain in %d of %d enhancement steps.', enhancement.unchanged, enhancement.steps);
console.log(JSON.stringify({ seed, floor, node, enemy, traits, skills, rows, enhancement }, null, 2));
