// node scripts/progression.mjs [seed] [--variant] [--plain] [--verbose] [--economy]
// Seeded, engine-only fresh campaign check. No direct assignment to player stats, drops or unlocks.
// The route planner can see the map. Combat chooses skills using the same previews as the UI.
import {measureEconomy} from './economy.mjs';
import assert from 'node:assert/strict';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState as createInitialState, isFloorUnlocked } from '../src/engine/state.js';
import { createSeededRng } from '../src/engine/mapGenerator.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  MOB_TILE_MAP, switchFloor, findPathAStar, stepOneTile, resolveFloorTileEvent,
  resolveTileStepIncident, advanceExDepth, returnToTown,
} from '../src/engine/dungeon.js';
import {
  createCombatSession, useCombatSkill, endPlayerTurn, previewPlayerSkillEffect, previewEnemyIncomingDamage,
} from '../src/engine/combat.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import {
  restInTown, useFieldPotion, equipGear, enhanceGear, buyShopItem, socketEngraving,
} from '../src/engine/workshop.js';
import { appraiseRelic } from '../src/engine/appraiser.js';
import { useSkillBook } from '../src/engine/library.js';
import { claimAllCodexRewards } from '../src/engine/codex.js';

const data = await loadGameData();
const requested = process.argv.slice(2).find(arg=>!arg.startsWith('--'));
const seeds = requested ? [Number(requested)] : [9711,9712,9713,9714,9715];
for (const seed of seeds) runCampaign(seed);
console.log('Completed',seeds.length,'seed(s) · ending + EX depth 2');

function runCampaign(seed) {
assert.ok(Number.isSafeInteger(seed) && seed > 0, 'Provide a positive integer seed.');
const rng = createSeededRng(seed);
const maps = Object.fromEntries(data.floorOrder.map((id,i)=>['seed'+id,seed+i*997]));
let state = createInitialState(data,maps);
assert.equal(state.lv, 1);
assert.equal('tacticalMode' in state,false);
const variants = process.argv.includes('--variant');
const stats = () => getEffectiveStats(state, data);
const count = { sorties: 0, wins: 0, defeats: 0, escapes: 0, appraisals: 0, upgrades: 0, rests: 0 };
const verbose = process.argv.includes('--verbose');
const hold = !process.argv.includes('--plain');

function fight(event) {
  const ctx = createCombatSession({ state, data, ...event, rng });
  const { combat } = ctx;
  for (let action = 0; action < 150 && !combat.resolved; action++) {
    if (combat.ap < 1) {
      endPlayerTurn(ctx, {hold});
      continue;
    }
    const hit = previewEnemyIncomingDamage(state, data, combat);
    const options = state.equippedSkills.map(id => ({ id, p: previewPlayerSkillEffect(state, combat, id, data) }))
      .filter(({ p }) => p.ok && !p.reflected && (p.totalDamage || p.shieldAbsorbed))
      .sort((a, b) => b.p.totalDamage + b.p.shieldAbsorbed - a.p.totalDamage - a.p.shieldAbsorbed);
    const best = options[0];
    let id = best?.id;
    if (best?.p.enemyHpAfter > 0 && hit.hpDamage >= Math.min(18, state.hp / 2) &&
        !hit.pierceShield && state.mp >= 12 && combat.skillsCastThisTurn === 0 &&
        combat.calcGauge < 100 && !combat.frozenSkillId) id = 'shield';
    if (combat.tactics && best?.p.enemyHpAfter !== 0) {
      const guard = previewPlayerSkillEffect(state,combat,'shield',data);
      const response = options.find(o => o.p.tactic?.responds);
      if (guard.ok && guard.tactic?.responds) id = 'shield';
      else if (response) id = response.id;
      else if (!guard.ok && id === 'shield') id = best?.id;
      if (hit.hpDamage >= state.hp && state.potions && state.hp + 25 < stats().maxHp) id = 'potion';
    }
    if (!id && state.unstableManaDrinks && state.hp > 10) id = 'unstable_mana_drink';
    if (!id && state.manaPotions) id = 'mana_potion';
    if (id) assert.ok(useCombatSkill(ctx, id).ok, id);
    else endPlayerTurn(ctx, {hold});
  }
  assert.ok(combat.resolved, event.mobId);
  if (combat.outcome === 'escaped') { count.escapes++; return false; }
  if (combat.outcome !== 'victory') {
    count.defeats++;
    if (verbose) console.log('  defeat', event.mobId, combat.enemy.hp);
    return false;
  }
  count.wins++;
  while (state.hp + 35 <= stats().maxHp && state.potions) assert.ok(useFieldPotion(state, data).ok);
  return true;
}

function walkTo(target) {
  const f = state.floorStates[state.currentFloor];
  const {x, y} = f.playerPos;
  const path = findPathAStar(state, f.layout, x, y, ...target, { ignoreFog: true });
  assert.ok(path, 'target must be connected');
  for (const step of path) {
    const result = stepOneTile(state, f.layout, step);
    assert.ok(result.moved);
    const args = { ...result, state, data, rng };
    let event = result.isMajorEvent ? resolveFloorTileEvent(args) : resolveTileStepIncident(args).combat;
    for (let n = 0; n < 5 && event?.type === 'modal'; n++) {
      const choices = event.choices.filter(choice => !choice.disabled);
      const variant = result.tile === 'B' && variants && state.currentFloor !== 'EX';
      const choice = ['B', 'E', 'H'].includes(result.tile) ? choices[variant ? 1 : 0]
        : choices.find(c => c.cls === 'pack-skip') || choices.at(-1);
      assert.ok(choice, 'must have a legal choice · ' + event.title);
      event = choice.action();
    }
    assert.notEqual(event?.type, 'modal');
    if (event?.type === 'combat' && !fight(event)) return false;
  }
  return true;
}

function score(item) {
  const db = data.gearsById[item.id];
  const s = db.stats;
  return s.atk * 6 + s.calc * 1.5 + s.agi + s.def * 1.2 + s.maxHp * 0.4 + s.maxMp * 0.35 +
    item.enhance * 2 + item.level + item.quality / 25 + (db.id === 'coat_phase' ? 10 : 0);
}
function prepare() {
  claimAllCodexRewards(state, data, rng);
  for (const id of [...state.skillBooks]) useSkillBook(state, data, id);
  if (restInTown(state, data).ok) count.rests++;
  for (const relic of [...state.unidentifiedRelics].reverse()) {
    if (state.gold < 60) break;
    if (appraiseRelic(state, data, relic.uid, rng, 0).ok) count.appraisals++;
  }
  for (const slot of ['weapon', 'armor', 'acc1', 'acc2']) {
    const type = slot.startsWith('acc') ? 'acc' : slot;
    const choices = state.inventoryGear.filter(item => state.lv >= item.reqLv && data.gearsById[item.id].slot === type &&
      (type !== 'acc' || item.uid !== state.equipped[slot === 'acc1' ? 'acc2' : 'acc1']));
    const item = choices.sort((a, b) => score(b)-score(a))[0];
    if (!item) continue;
    if (state.equipped[slot] !== item.uid) assert.ok(equipGear(state, data, item.uid, slot).ok);
    for (const engraving of [...state.engravingsBag]) {
      if (engraving.id.startsWith('c_') || ['glass_cannon', 'weakness_sight', 'wraith_step'].includes(engraving.id)) {
        socketEngraving(state, data, item.uid, engraving.uid);
      }
    }
    if (state.gold > 140 && item.enhance < 4 && enhanceGear(state, data, item.uid, {}, rng).ok) count.upgrades++;
  }
  if (restInTown(state, data).ok) count.rests++;
  if (state.gold >= 110 && !state.potions) buyShopItem(state, data, 'shop_potion');
  if (state.gold >= 110 && !state.unstableManaDrinks) buyShopItem(state, data, 'shop_unstable_mana_drink');
  if (state.gold >= 150) buyShopItem(state, data, 'shop_ward_charm');
  if (state.gold >= 200) buyShopItem(state, data, 'shop_mana_capsule');
}

function sortie(floorId, farm) {
  count.sorties++;
  prepare();
  assert.ok(switchFloor(state, floorId, {data}).ok);
  const f = state.floorStates[floorId];
  const positions = [];
  f.layout.map.forEach((row, y) => [...row].forEach((tile, x) => positions.push({ tile, xy: [x, y] })));
  const pos = tile => positions.find(p=>p.tile === tile).xy;
  if (farm) {
    for (const {tile, xy} of positions) if (MOB_TILE_MAP[tile] && !walkTo(xy)) return false;
    if (!walkTo(pos('E')) || !walkTo(pos('P')) || !walkTo(pos('H'))) return false;
  }
  return walkTo(pos('B')) && f.flags.bossDead;
}

console.log(variants ? 'Final variant bosses · seed' : 'Final original bosses · seed', seed);
for (const [index, floorId] of data.floorOrder.entries()) {
  const start = count.sorties;
  if (floorId !== 'EX') assert.equal(isFloorUnlocked(state, data.floorOrder[index + 1]), false);
  assert.ok(isFloorUnlocked(state, floorId));
  // Alternate a direct boss attempt, a sweep for gear and XP, then a return
  // to the previous floor. Every defeat is kept, and no state is rolled back.
  for (let attempt = 0; attempt < 60; attempt++) {
    const floor = attempt % 3 === 2 && index ? data.floorOrder[index - 1] : floorId;
    const farm = attempt % 3 !== 0;
    const won = sortie(floor, farm);
    if (verbose) console.log(floor, farm ? 'farm' : 'boss', won, state.lv, stats().atk, state.gold);
    if (state.inDungeon && floor !== 'EX') returnToTown(state);
    if (won && floor === floorId) break;
    if (state.inDungeon) returnToTown(state);
  }
  if (floorId === 'EX') {
    assert.equal(advanceExDepth(state, data).exDepth, 2);
  } else assert.ok(isFloorUnlocked(state, data.floorOrder[index + 1]), floorId);
  state = decodeSaveCode(encodeSaveCode(state), data);
  console.log(floorId, {
    sorties: count.sorties - start, lv: state.lv, atk: stats().atk, gold: state.gold,
    totalDefeats: count.defeats,
  });
  if (floorId === 'B10F') {
    assert.ok(state.endingCleared);
    assert.ok(state.codex.seenMobs[variants ? 'boss_null_crown' : 'boss_omega_bug'].kills > 0);
    console.log('Reached the ending', { ...count });
  }
}
assert.ok(state.endingCleared && state.exMaxDepth === 2);
console.log('Ending & EX depth 2', count);
if(process.argv.includes('--economy')) {
  returnToTown(state);
  measureEconomy({state,data,seed,rng,sortie,count});
}
}
