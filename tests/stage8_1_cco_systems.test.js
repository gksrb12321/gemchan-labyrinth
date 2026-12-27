import test from 'node:test';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderAppraiserView } from '../src/ui/renderAppraiser.js';
import assert from 'node:assert/strict';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import {
  addProficiencyXp, createLegacyState, LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION, FLOOR_MATERIAL_KEYS, getFloorState, getProficiencyLevel, proficiencyPrice,
} from '../src/engine/state.js';
import {
  appraiseBatch, appraiseRelic, dismantleBatch, dismantleGear, getAppraisalCost,
  getPrimaryDropDistribution, getRelicCandidates, getTargetedGearWeights, grantUnidentifiedRelic,
  rollPrimaryRelicDrop, toggleGearLock, PRIMARY_DROP_TABLES, BUCKET_TO_RARITY,
} from '../src/engine/appraiser.js';
import {
  applyPreset, craftTargetedRelic, deletePreset, enhanceGear, ENHANCE_TABLE, equipGear,
  expandGearSlot, getEnhanceQuote, savePreset, socketEngraving, synthesizeMutation, useFieldPotion,
} from '../src/engine/workshop.js';
import {
  advanceExDepth, canEnterRoom, resolveFloorTileEvent, resolveTileStepIncident, returnToTown, stepOneTile, switchFloor,
} from '../src/engine/dungeon.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import {
  createCombatSession, checkCombatEnd, computeEnemyIntentSnapshot, endPlayerTurn, fleeCombat, previewPlayerSkillEffect, useCombatSkill,
} from '../src/engine/combat.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { createSaveManager, decodeSaveCode, encodeSaveCode, migrateSaveState, SAVE_KEY, LEGACY_SAVE_KEYS } from '../src/engine/legacySave.js';

const data = await loadGameData();
const fresh = () => createLegacyState(data, { seedB1F: 17 });
const roundTrip = (s) => decodeSaveCode(encodeSaveCode(s), data);
const noRoll = () => assert.fail('unexpected RNG call');
const gear = (uid, id = 'staff_novice', extra = {}) => ({ uid, id, enhance: 0, locked: false, engravings: [], ...extra });
const relic = (uid, rolledRarity = '일반', kind = 'gear') => ({ uid, rolledRarity, kind, source: 'event', floorId: 'B2F' });

function rejected(s, reason, command) {
  const before = structuredClone(s);
  const result = command();
  assert.equal(result.ok, false);
  assert.equal(result.reason, reason);
  assert.deepEqual(s, before);
}

function stocked(level = 0) {
  const s = fresh();
  Object.assign(s, { gold: 5000, shards: 5000, catalysts: 10, stabilizers: 1 });
  for (const key of Object.values(FLOOR_MATERIAL_KEYS)) s.materials[key] = 10;
  s.inventoryGear[0].enhance = level;
  return s;
}

test('L1 lock belongs to one UID and takes precedence over equipped', () => {
  const s = fresh();
  s.inventoryGear.push(gear('spare'));
  s.inDungeon = true;
  assert.deepEqual(toggleGearLock(s, 'g1'), { ok: true, gearUid: 'g1', locked: true });
  assert.equal(s.inventoryGear[2].locked, false);
  rejected(s, 'in_dungeon', () => dismantleGear(s, data, 'g1'));
  s.inDungeon = false;
  rejected(s, 'locked', () => dismantleGear(s, data, 'g1'));
  assert.deepEqual(dismantleBatch(s, data).skipped[0], { index: 0, uid: 'g1', reason: 'locked' });
  assert.equal(toggleGearLock(s, 'g1').locked, false);
  s.inventoryGear.push(gear('g1'));
  for (const id of ['g1', ' ', undefined, 3]) rejected(s, 'invalid_uid', () => toggleGearLock(s, id));
  rejected(s, 'not_found', () => toggleGearLock(s, 'gone'));
});

test('L2 lock allows upgrade, socket, equip and unequip, batch alone protects +1', () => {
  const s = fresh();
  s.inventoryGear.push(gear('spare'));
  s.shards=50;
  toggleGearLock(s, 'spare');
  assert.ok(enhanceGear(s, data, 'spare', { expectedLevel: 0 }, noRoll).ok);
  assert.ok(socketEngraving(s, data, 'spare', 'e1').ok);
  assert.ok(equipGear(s, data, 'spare').ok);
  assert.ok(equipGear(s, data, 'g1').ok);
  assert.equal(toggleGearLock(s, 'spare').locked, false);
  assert.equal(dismantleBatch(s, data).skipped[2].reason, 'enhanced');
  assert.equal(dismantleGear(s, data, 'spare').returnedEngravings, 1);
});

test('A1 unaffordable relic does not block cheaper entries', () => {
  const s = fresh();
  s.gold = 55;
  s.unidentifiedRelics = [relic('a', '희귀'), relic('b'), relic('c', '고급')];
  s.selectedInvItem = 'relic:c';
  let calls = 0;
  const r = appraiseBatch(s, data, {}, () => (++calls, 0));
  assert.deepEqual(r.skipped, [{ index: 0, uid: 'a', reason: 'insufficient_gold' }]);
  assert.deepEqual(r.results.map(x => x.relicUid), ['b', 'c']);
  assert.deepEqual([r.count, r.totalGoldSpent, s.gold, s.proficiencies.appraisal, calls], [2, 55, 0, 6, 2]);
  assert.deepEqual(s.unidentifiedRelics, [relic('a', '희귀')]);
  assert.equal(s.selectedInvItem, null);
  assert.equal(s.inventoryGear.at(-1).locked, false);
});

test('A2 malformed relics and duplicates are preserved, box rolls and pays exactly once', () => {
  const s = stocked();
  const bad = [relic('a', '일반', '?'), relic('b', '?'), relic('c', '신화'), relic('d'), relic('d')];
  s.unidentifiedRelics = [...structuredClone(bad), { ...relic('box', '고급', 'relic_box'), source: 'purple' }];
  let calls = 0;
  const r = appraiseBatch(s, data, {}, () => (++calls, 0));
  assert.deepEqual(r.skipped.map(x => x.reason), ['invalid_kind', 'invalid_rarity', 'empty_pool', 'invalid_uid', 'invalid_uid']);
  assert.deepEqual(s.unidentifiedRelics, bad);
  assert.deepEqual([calls, r.count, s.gold, s.shards, s.catalysts, s.proficiencies.appraisal], [3, 1, 4965, 5018, 11, 3]);
  assert.deepEqual([r.results[0].shardsBonus, r.results[0].gotCatalyst], [18, true]);
});

test('A3 batch recalculates price after each success just like single appraisal', () => {
  const s = fresh();
  s.gold = 39;
  s.proficiencies.appraisal = 18;
  s.unidentifiedRelics = [relic('a'), relic('b')];
  const manual = structuredClone(s);
  const r = appraiseBatch(s, data, {}, () => 0);
  assert.deepEqual(r.results.map(x => x.goldSpent), [20, 19]);
  assert.deepEqual(r.results, ['a', 'b'].map(uid => appraiseRelic(manual, data, uid, () => 0)));
  assert.deepEqual(s, manual);
  assert.equal(s.proficiencies.appraisal, 24);
});

test('A4 empty, fully skipped, invalid cap and city-only batches', () => {
  const s = fresh();
  assert.deepEqual(appraiseBatch(s, data, {}, noRoll), { ok: true, count: 0, totalGoldSpent: 0, results: [], skipped: [] });
  for (const fn of [appraiseBatch, dismantleBatch]) {
    rejected(s, 'invalid_max_rarity', () => fn(s, data, { maxRarity: '?' }, noRoll));
  }
  rejected(s, 'invalid_max_rarity', () => dismantleBatch(s, data, { maxRarity: null }));
  s.unidentifiedRelics = [null, relic(' '), relic(2), relic('a', '고급')];
  const before = structuredClone(s);
  const r = appraiseBatch(s, data, { maxRarity: '일반' }, noRoll);
  assert.deepEqual(r.skipped.map(x => x.reason), ['invalid_uid', 'invalid_uid', 'invalid_uid', 'above_max_rarity']);
  assert.equal(r.skipped[0].uid, null);
  assert.deepEqual(s, before);
  s.inDungeon = true;
  for (const fn of [appraiseBatch, dismantleBatch]) rejected(s, 'in_dungeon', () => fn(s, data, {}, noRoll));
});

test('D1 only unprotected spare gear is paid for, sockets move intact in order', () => {
  const s = fresh();
  s.inventoryGear.pop();
  s.equipped.armor = null;
  const gems = ['a', 'b', 'c'].map((uid, progress) => ({ uid, id: 'overload', state: 'active', progress }));
  s.inventoryGear.push(gear('x', undefined, { engravings: gems.slice(0, 2) }),
    gear('keep', undefined, { locked: true }), gear('y', 'staff_silver', { engravings: gems.slice(2) }),
    gear('plus', undefined, { enhance: 1 }), gear('rare', 'staff_crystal'));
  s.selectedInvItem = 'gear:y';
  s.selectedWorkshopGearUid = 'x';
  const r = dismantleBatch(s, data);
  assert.deepEqual(r.dismantledUids, ['x', 'y']);
  assert.deepEqual(r.skipped.map(x => [x.index, x.reason]), [[0,'equipped'], [2,'locked'], [4,'enhanced'], [5,'above_max_rarity']]);
  assert.deepEqual([r.count, r.totalGold, r.totalShards, r.returnedEngravings, s.gold, s.shards], [2, 15, 8, 3, 75, 33]);
  assert.deepEqual(s.engravingsBag.slice(-3), gems);
  assert.deepEqual([s.inventoryGear.length, s.selectedInvItem, s.selectedWorkshopGearUid], [4, null, null]);
});

test('D2 missing DB, duplicate gear and corrupt sockets cannot generate rewards', () => {
  const s = fresh();
  s.inventoryGear.push(gear('bad', '?'), gear('clash', undefined, { engravings: [{ uid: 'e1' }] }),
    gear('ok'), gear('dup'), gear('dup'), gear('broken', undefined, { engravings: {} }));
  rejected(s, 'invalid_gear', () => dismantleGear(s, data, 'bad'));
  rejected(s, 'invalid_engravings', () => dismantleGear(s, data, 'clash'));
  const r = dismantleBatch(s, data);
  assert.deepEqual(r.dismantledUids, ['ok']);
  assert.deepEqual(r.skipped.slice(2).map(x => x.reason), ['invalid_gear', 'invalid_engravings', 'invalid_uid', 'invalid_uid', 'invalid_engravings']);
  const before = structuredClone(s);
  assert.equal(dismantleBatch(s, data).totalGold, 0);
  assert.deepEqual(s, before);
});

test('P1 preset copies are independent and accessory swaps are idempotent', () => {
  const s = fresh();
  s.inventoryGear.push(gear('a', 'ring_pain', { locked: true }), gear('b', 'ring_abyss_seal'));
  Object.assign(s.equipped, { acc1: 'b', acc2: 'a' });
  const saved = savePreset(s, 0, '  💍  ');
  saved.preset.equipped.acc1 = null;
  saved.preset.equippedSkills.reverse();
  const original = structuredClone(s.presets[0]);
  assert.equal(original.name, '💍');
  Object.assign(s.equipped, { acc1: 'a', acc2: 'b' });
  s.equippedSkills.reverse();
  for (let i = 0; i < 2; i++) {
    const r = applyPreset(s, data, 0);
    assert.deepEqual([r.skippedGear, r.skippedSkills], [[], []]);
    r.equipped.acc1 = null;
    r.equippedSkills.reverse();
    assert.deepEqual(s.equipped, original.equipped);
    assert.deepEqual(s.equippedSkills, original.equippedSkills);
    assert.deepEqual(s.presets[0], original);
  }
});

test('P2 missing items fall back after reservation, explicit null unequips, fewer than four aborts', () => {
  const s = fresh();
  s.equipped.armor = null;
  savePreset(s, 0, 'one');
  s.inventoryGear.push(gear('replacement'));
  Object.assign(s.equipped, { weapon: 'replacement', armor: 'g2' });
  assert.ok(dismantleGear(s, data, 'g1').ok);
  s.unlockedSkills.shift();
  s.hp = s.mp = 1000;
  const r = applyPreset(s, data, 0);
  assert.deepEqual(r.skippedGear, [{ slot: 'weapon', uid: 'g1', reason: 'missing_gear' }]);
  assert.deepEqual(r.skippedSkills, [{ index: 0, id: 'bolt', reason: 'not_unlocked' }]);
  assert.deepEqual([s.equipped.weapon, s.equipped.armor], ['replacement', null]);
  assert.deepEqual(new Set(s.equippedSkills), new Set(['focus_pulse', 'shield', 'blade', 'burst']));
  assert.ok(!s.unlockedSkills.includes('bolt'));
  const st = getEffectiveStats(s, data);
  assert.deepEqual([s.hp, s.mp], [st.maxHp, st.maxMp]);
  s.unlockedSkills.pop();
  rejected(s, 'invalid_loadout', () => applyPreset(s, data, 0));
});

test('P3 preset validation, unicode names and idempotent deletion', () => {
  const s = fresh();
  for (const i of [-1, 3, 0.5]) rejected(s, 'invalid_index', () => savePreset(s, i, 'x'));
  for (const name of [' ', '💎'.repeat(21)]) rejected(s, 'invalid_name', () => savePreset(s, 1, name));
  assert.ok(savePreset(s, 1, '💎'.repeat(20)).ok);
  assert.equal(deletePreset(s, 1).deleted, true);
  assert.equal(deletePreset(s, 1).deleted, false);
  rejected(s, 'empty_preset', () => applyPreset(s, data, 1));
  s.inDungeon = true;
  for (const command of [() => savePreset(s, -1, ''), () => applyPreset(s, data, 0), () => deletePreset(s, 1)]) {
    rejected(s, 'in_dungeon', command);
  }
});

test('X1 thresholds, cap, invalid increments and rounded minimum prices', () => {
  const s = stocked(9);
  for (const key of ['alchemy', 'appraisal', 'explore']) {
    for (const [xp, lv] of [[19, 0], [20, 1], [60, 2], [120, 3], [200, 4], [300, 5], [301, 5]]) {
      s.proficiencies[key] = xp;
      assert.equal(getProficiencyLevel(s, key), lv);
      assert.equal(s.proficiencies[key], xp);
    }
    s.proficiencies[key] = 299;
    for (const n of [0, -1, 0.5, '1']) assert.equal(addProficiencyXp(s, key, n).afterXp, 299);
    assert.deepEqual(addProficiencyXp(s, key, 10), { beforeXp: 299, afterXp: 300, beforeLevel: 4, afterLevel: 5 });
  }
  assert.equal(getProficiencyLevel(s, '?'), 0);
  assert.equal(addProficiencyXp(s, '?', 10), null);
  s.gold = 516;
  const q = getEnhanceQuote(s, data, 'g1');
  assert.equal(q.cost.gold, 516);
  assert.ok(q.canEnhance);
  assert.equal(getAppraisalCost('신화', s), 298);
  assert.equal(getAppraisalCost('신화'), 350);
  assert.equal(getAppraisalCost('?', s), null);
  assert.equal(proficiencyPrice(s, 'appraisal', 4), 5);
});

test('X2 alchemy XP only on paid attempts, expansion and successful mutation', () => {
  const base = stocked(9);
  for (const [roll, outcome] of [[0, 'success'], [0.5, 'protected'], [0.6, 'failure'], [0.7, 'fracture']]) {
    const s = structuredClone(base);
    const opts = { expectedLevel: 9, useStabilizer: outcome === 'protected' };
    const q = getEnhanceQuote(s, data, 'g1', opts);
    assert.deepEqual(s, base);
    assert.deepEqual([q.cost.shards, q.rates.success], [360, 45]);
    const draws=[roll,outcome === 'failure' ? 0.3 : 0.1];
    assert.equal(enhanceGear(s,data,'g1',opts,()=>draws.shift()).outcome,outcome);
    assert.deepEqual([s.proficiencies.alchemy, s.gold, s.shards], [5, 4484, 4640]);
  }
  base.materials.outer_rivet = 0;
  rejected(base, 'insufficient_materials', () => enhanceGear(base, data, 'g1', { expectedLevel: 9 }, noRoll));
  assert.ok(expandGearSlot(base, data, 'g1').ok);
  assert.equal(base.proficiencies.alchemy, 10);
  base.engravingsBag[0].id = data.mutationRecipes[0].a;
  base.engravingsBag[1].id = data.mutationRecipes[0].b;
  assert.ok(synthesizeMutation(base, data, 0).ok);
  assert.equal(base.proficiencies.alchemy, 20);
});

function adjacentRoom(s, tile) {
  const f = getFloorState(s);
  const { x, y } = f.playerPos;
  const here = [x, y].join(',');
  const key = f.layout.links.flatMap(({ a, b }) => a === here ? [b] : b === here ? [a] : [])
    .find(k => canEnterRoom(s, f.layout, x, y, ...k.split(',').map(Number)));
  const [tx, ty] = key.split(',').map(Number);
  const row = [...f.layout.map[ty]];
  row[tx] = tile;
  f.layout.map[ty] = row.join('');
  return { x: tx, y: ty };
}

test('X3 first empty room levels exploration before trap, revisits and cleared mobs pay nothing', () => {
  const s = fresh();
  switchFloor(s, 'B1F');
  const start = { ...getFloorState(s).playerPos };
  const room = adjacentRoom(s, '.');
  s.inventoryGear[0].engravings.push({ uid: 'd', id: 'c_dodge_1', state: 'active' });
  s.proficiencies.explore = 19;
  assert.ok(stepOneTile(s, 'B1F', room).moved);
  assert.equal(s.proficiencies.explore, 20);
  assert.equal(getEffectiveStats(s, data).dodgeChance, 0.1);
  const trap = (state, chance) => {
    const rolls = [0.75, chance];
    return resolveTileStepIncident({ state, data, ...room, rng: () => rolls.shift() }).kind;
  };
  assert.equal(trap(structuredClone(s), 0.48), 'hazard');
  const high = structuredClone(s);
  high.lv = 999;
  high.proficiencies.explore = 300;
  assert.equal(trap(structuredClone(high), 0.8499), 'buff');
  assert.equal(trap(high, 0.85), 'hazard');
  assert.equal(trap(s, 0.4799), 'buff');
  for (const state of [s, roundTrip(s)]) {
    assert.ok(stepOneTile(state, 'B1F', start).moved);
    assert.ok(stepOneTile(state, 'B1F', room).moved);
    assert.equal(state.proficiencies.explore, 20);
  }
  stepOneTile(s, 'B1F', start);
  const flags = getFloorState(s).flags;
  const key = [room.x, room.y].join(',');
  delete flags.roomsEntered[key];
  delete flags.stepIncidents[key];
  flags.mobsCleared[key] = true;
  const move = stepOneTile(s, 'B1F', adjacentRoom(s, 'm'));
  assert.equal(move.tile, '.');
  assert.equal(s.proficiencies.explore, 20);
});

test('X4 first five guaranteed upgrades spend 520G regardless of proficiency', () => {
  const s = stocked();
  for (const [expectedLevel, price] of [48,68,96,132,176].entries()) {
    assert.equal(getEnhanceQuote(s, data, 'g1').cost.gold, price);
    assert.ok(enhanceGear(s, data, 'g1', { expectedLevel }, noRoll).ok);
  }
  const prices = Object.values(ENHANCE_TABLE).map(r => r.gold);
  assert.equal(prices.slice(0, 5).reduce((a, b) => a + b), 520);
  assert.equal(prices.slice(5,9).reduce((a,b)=>a+b), 0);
  assert.deepEqual([5000 - s.gold, 5000 - s.shards, s.proficiencies.alchemy], [520, 325, 25]);
});

function event(state, eventId, rng = noRoll) {
  return resolveDungeonEvent({ state, data, eventId, rng, floorState: getFloorState(state), tileKey: eventId });
}

test('Alchemy stone quotes and deductions agree, smith only pays XP on expansion', () => {
  for (const [id, level, cost] of [['evt_field_anvil', 4, 15], ['evt_heat_press', 5, 44]]) {
    const s = stocked(level);
    s.proficiencies.alchemy = 20;
    const choice = event(s, id).choices[0];
    assert.ok(choice.label.includes(cost + 'G'));
    choice.action();
    assert.deepEqual([s.gold, s.proficiencies.alchemy], [5000 - cost, 25]);
  }
  const s = stocked();
  event(s, 'evt_ancient_smith').choices[0].action();
  assert.equal(s.proficiencies.alchemy, 10);
});

test('T1 invalid target, floor, funds and empty common pool never roll or consume', () => {
  const s = fresh();
  s.b1fCleared = true;
  const fail = (why, slot = 'armor', floor = 'B2F', db = data) =>
    rejected(s, why, () => craftTargetedRelic(s, db, slot, floor, noRoll));
  fail('invalid_slot', 'acc1');
  fail('invalid_floor', 'acc', 'B99F');
  fail('floor_locked', 'armor', 'B3F');
  fail('insufficient_metal', 'armor', 'B1F');
  fail('insufficient_metal');
  s.materials.spore_core = 1;
  s.metal = 1;
  s.shards = 14;
  fail('insufficient_shards');
  s.shards++;
  s.gold = 39;
  fail('insufficient_gold');
  s.gold++;
  fail('empty_pool', 'armor', 'B2F', { gearsById: {} });
  s.inDungeon = true;
  fail('in_dungeon', 'acc1');
});

test('T2 B2F armor moves 80 weight to uncommon and charges exactly once before appraisal', () => {
  const s = fresh();
  Object.assign(s, { b1fCleared: true, gold: 40, shards: 15 });
  s.materials.spore_core = 1;
  s.metal = 1;
  const w = getTargetedGearWeights(data, 'armor', 'B2F');
  assert.deepEqual([w.commonGear, w.uncommonGear, w.rareGear, w.epicGear, w.legendaryGear], [5500, 4180, 320, 0, 0]);
  let rolls = 0;
  const r = craftTargetedRelic(s, data, 'armor', 'B2F', () => (++rolls, 0.9999));
  assert.deepEqual(r.cost, {metal:1,shards:15,gold:40});
  assert.deepEqual([s.gold, s.shards, s.metal, s.materials.spore_core, rolls, s.proficiencies.alchemy], [0, 0, 0, 1, 1, 0]);
  assert.equal(r.relic.rolledRarity, '희귀');
  assert.deepEqual(s.unidentifiedRelics, [r.relic]);
  assert.ok(event(s, 'evt_relic_roulette').choices[0].disabled);
  const collision = structuredClone(s);
  collision.gold = 20;
  collision.unidentifiedRelics.push(relic(r.relic.uid));
  event(collision, 'evt_relic_roulette', () => 0.99).choices[0].action();
  assert.deepEqual(collision.unidentifiedRelics, [r.relic]);
  s.gold = 60;
  rejected(s, 'empty_pool', () => appraiseRelic(s, { gearsById: {} }, r.relic.uid, noRoll));
  const result = appraiseRelic(s, data, r.relic.uid, () => 0);
  assert.equal(data.gearsById[result.itemId].slot, 'armor');
  assert.equal(s.gold, 0);
});

test('T3 both endpoints of every positive bucket across 11 floors × 3 slots survive a save', () => {
  const s = fresh();
  assert.equal(Object.keys(FLOOR_MATERIAL_KEYS).length, 11);
  for (const floorId of Object.keys(FLOOR_MATERIAL_KEYS)) {
    for (const targetSlot of ['weapon', 'armor', 'acc']) {
      const meta = { floorId, targetSlot, kind: 'gear', source: 'event', label: 'test' };
      let cursor = 0;
      for (const [bucket, weight] of Object.entries(getTargetedGearWeights(data, targetSlot, floorId))) {
        if (!weight) continue;
        for (const n of [cursor, cursor + weight - 1]) {
          const item = grantUnidentifiedRelic(s, meta, () => n / 10000, data);
          assert.equal(item.rolledRarity, BUCKET_TO_RARITY[bucket]);
          assert.notEqual(item.rolledRarity, '신화');
        }
        cursor += weight;
      }
      assert.equal(cursor, 10000);
    }
  }
  const loaded = roundTrip(s);
  assert.deepEqual(loaded.unidentifiedRelics, s.unidentifiedRelics);
  for (const item of loaded.unidentifiedRelics) {
    const pool = getRelicCandidates(item, data);
    assert.ok(pool.length);
    for (const { itemId } of pool) {
      assert.equal(data.gearsById[itemId].slot, item.targetSlot);
      assert.equal(data.gearsById[itemId].rarity, item.rolledRarity);
    }
  }
});

function expedition(contracts, floor = 'B1F') {
  const s = fresh();
  Object.assign(s, { b1fCleared: true, b6fCleared: true, b7fCleared: true, b10fCleared: true });
  assert.ok(switchFloor(s, floor, { contracts }).ok);
  return s;
}

const battle = (state, options = {}) =>
  createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99, ...options });

test('C1 contracts validate before spending a blessing and last through flee, EX depth and load', () => {
  const s = fresh();
  s.pendingBlessing = 'meal';
  getFloorState(s).flags.bossDead = true;
  rejected(s, 'contract_locked', () => switchFloor(s, 'B1F', { contracts: ['fury'] }));
  s.b1fCleared = true;
  for (const [contracts, why] of [['fury', 'invalid_contracts'], [['fury', 'fury'], 'duplicate_contract'],
    [['famine', 'fury', 'fortified'], 'too_many_contracts'], [['typo'], 'invalid_contract']]) {
    rejected(s, why, () => switchFloor(s, 'B1F', { contracts }));
  }
  s.b10fCleared = true;
  const contracts = ['famine', 'fury'];
  const result = switchFloor(s, 'EX', { contracts });
  assert.ok(result.ok);
  result.activeContracts.pop();
  contracts.pop();
  assert.ok(fleeCombat(battle(s)).fled);
  getFloorState(s).flags.bossDead = true;
  assert.equal(advanceExDepth(s).exDepth, 2);
  const loaded = roundTrip(s);
  assert.deepEqual(loaded.activeContracts, ['famine', 'fury']);
  returnToTown(s);
  assert.deepEqual(s.activeContracts, []);
  assert.deepEqual(switchFloor(s, 'B1F').activeContracts, []);
  const ctx = battle(loaded);
  loaded.hp = 0;
  checkCombatEnd(ctx);
  assert.equal(ctx.combat.outcome, 'defeat');
  assert.deepEqual(loaded.activeContracts, []);
});

test('C2 fortified and fury round after EX scaling and apply once using the combat snapshot', () => {
  const s = expedition(['fortified', 'fury'], 'EX');
  s.exDepth = 2;
  const mob = { ...data.monstersById.goblin_raider, id: 'probe', maxHp: 100, pattern: [{ type: 'attack', dmg: 20 }] };
  const db = { ...data, monstersById: { ...data.monstersById, probe: mob } };
  assert.deepEqual(battle(s, { floorId: 'B1F' }).combat.contracts, []);
  const ctx = battle(s, { data: db, mobId: 'probe' });
  s.activeContracts.length = 0;
  const { combat } = ctx;
  assert.deepEqual([combat.enemy.hp, combat.enemy.maxHp], [148, 148]);
  const snap = computeEnemyIntentSnapshot(s, db, combat);
  assert.equal(snap.rawDmg, 28);
  const hp = s.hp;
  endPlayerTurn(ctx);
  assert.equal(hp - s.hp, snap.hpDamage);
  assert.deepEqual([mob.maxHp, mob.pattern[0].dmg], [100, 20]);
});

test('C3 famine affects combat items, leech preview and kill healing but leaves MP intact', () => {
  const s = expedition(['famine']);
  s.inventoryGear.push(gear('leech', 'bracelet_leech'));
  s.equipped.acc1 = 'leech';
  s.inventoryGear[0].engravings.push({ uid: 'sy', id: 'mana_siphon', state: 'active', progress: 0 });
  const ctx = battle(s);
  const { combat } = ctx;
  s.activeContracts = [];
  s.potions = s.antidotes = 1;
  s.hp = 1;
  assert.ok(useCombatSkill(ctx, 'potion').ok);
  assert.equal(s.hp, 27);
  assert.ok(useCombatSkill(ctx, 'antidote').ok);
  assert.equal(s.hp, 36);
  combat.enemy.poison = 1;
  ctx.bus.emit('onHit', { ctx, dealt: 100 }, 0);
  assert.equal(s.hp, 44);
  combat.ap = 3;
  const preview = previewPlayerSkillEffect(s, combat, data.skillsById.bolt, data);
  assert.ok(useCombatSkill(ctx, 'bolt').ok);
  assert.ok(s.hp > 44);
  assert.equal(s.hp - 44, preview.hpRestored);
  s.hp = s.mp = 1;
  ctx.bus.emit('onKill', { ctx }, 0);
  assert.deepEqual([s.hp, s.mp], [7, 16]);
  const b7 = expedition(['famine'], 'B7F');
  b7.hp = 1;
  assert.ok(useCombatSkill(battle(b7), 'potion').ok);
  assert.equal(b7.hp, 17);
});

test('Famine outside combat applies to field potion, room, spring, pool, bath and altar, never town', () => {
  const s = expedition(['famine']);
  s.hp = 1;
  s.potions = 2;
  assert.equal(useFieldPotion(s, data).heal, 26);
  const room = adjacentRoom(s, '.');
  resolveTileStepIncident({ state: s, data, ...room, rng: () => 0.65 });
  assert.equal(s.hp, 32);
  const st = getEffectiveStats(s, data);
  for (const [id, i, hp, mp] of [
    ['evt_purify_pool', 1, 23, 20], ['evt_warm_spring', 0, Math.round(st.maxHp * 0.3), Math.round(st.maxMp * 0.4)],
    ['evt_tithe_altar', 0, Math.round(st.maxHp * 0.35 * 0.75), 0],
    ['H', 0, Math.round(st.maxHp * 0.375), Math.round(st.maxMp * 0.5)],
  ]) {
    s.hp = s.mp = 1;
    const modal = id === 'H' ? resolveFloorTileEvent({ state: s, data, tile: 'H', ...room }) : event(s, id);
    modal.choices[i].action();
    assert.deepEqual([s.hp, s.mp], [hp + 1, mp + 1], id);
  }
  returnToTown(s);
  s.hp = 1;
  assert.equal(useFieldPotion(s, data).heal, 35);
});

test('C4 all 45 combat distributions sum to 10000 and the roll uses the same cutoffs', () => {
  for (const source of ['normal', 'ambush', 'elite', 'guardian', 'final']) {
    for (const relicEyeMult of [1, 1.2, 1.4]) {
      for (const contractCount of [0, 1, 2]) {
        const opts = { relicEyeMult, contractCount };
        const dist = getPrimaryDropDistribution(source, opts);
        const base = PRIMARY_DROP_TABLES[source];
        const m = Math.round(relicEyeMult * 100) + contractCount * 15;
        const cap = ['normal', 'ambush'].includes(source) ? 500 : 10000;
        assert.equal(dist.gear, Math.round(base.gear * m / 100));
        assert.equal(dist.engraving, Math.min(cap, Math.round(base.engraving * m / 100)));
        assert.equal(Object.values(dist).reduce((a,b) => a+b), 10000);
        const roll = n => rollPrimaryRelicDrop(source, { ...opts, rng: () => (n + 0.5) / 10000 });
        assert.equal(roll(dist.gear - 1), 'gear');
        assert.equal(roll(dist.gear), 'engraving');
        assert.equal(roll(dist.gear + dist.engraving), null);
      }
    }
  }
  for (const source of ['purple', 'chest', 'event']) {
    assert.deepEqual(getPrimaryDropDistribution(source, { relicEyeMult: 1.4, contractCount: 2 }), PRIMARY_DROP_TABLES[source]);
  }
});

test('C5 victory pays once without intermediate rounding or a forbidden relic roll', () => {
  const s = expedition(['fortified', 'fury']);
  const wins = [];
  let draws=0;
  const ctx = battle(s, { onWin: result => wins.push(result), rng: () => {draws++;return 0.99;} });
  Object.assign(ctx.combat.enemy, { hp: 0, gold: 31, shards: 12, noRelicDrop: true });
  const kills = [];
  ctx.bus.on('onKill', e => kills.push(e));
  s.activeContracts = [];
  checkCombatEnd(ctx);
  checkCombatEnd(ctx);
  assert.equal(draws,1,'only the local skill book rolls');
  assert.equal(ctx.combat.log.filter(e => e.msg.includes('골드 +16, 파편 +6')).length, 1);
  for (const events of [wins, kills]) {
    assert.equal(events.length, 1);
    assert.deepEqual([events[0].goldGained, events[0].shardsGained], [16, 6]);
  }
  assert.deepEqual([s.gold, s.shards, s.unidentifiedRelics.length], [76, 31, 0]);
});

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freezeTree);
  }
  return value;
}

test('S1 frozen v1–7 migrate once, deterministic old rolls and exact v7 expedition state', () => {
  const base = fresh();
  base.pendingBlessing = 'meal';
  switchFloor(base, 'B1F');
  getFloorState(base, 'B2F').needsReroll = true;
  base.unidentifiedRelics = [relic('r1', '신화'), relic('r2', 'damaged')];
  base.inventoryGear[0].locked = true;
  delete base.inventoryGear[1].engravings;
  let expected;
  for (let saveVersion = 1; saveVersion <= 7; saveVersion++) {
    const raw = freezeTree({ ...base, saveVersion });
    const before = JSON.stringify(raw);
    const m = migrateSaveState(raw, data);
    assert.equal(JSON.stringify(raw), before);
    assert.equal(m.saveVersion, CURRENT_SAVE_VERSION);
    assert.deepEqual(m.presets, [null, null, null]);
    assert.deepEqual(m.proficiencies, { alchemy: 0, appraisal: 0, explore: 0 });
    assert.deepEqual(m.activeContracts, []);
    assert.ok(m.inventoryGear.every(g => g.locked === false && Array.isArray(g.engravings)));
    assert.equal(m.uidSeq, base.uidSeq);
    if (saveVersion < 7) {
      expected ??= structuredClone(m.unidentifiedRelics);
      assert.deepEqual(m.unidentifiedRelics, expected);
      assert.ok(expected.every(r => getAppraisalCost(r) !== null));
    } else {
      assert.equal(m.seedMode, 'fixed');
      assert.equal(m.inDungeon, true);
      assert.deepEqual(m.runBlessing, base.runBlessing);
      assert.ok(m.runBlessing);
      assert.equal(getFloorState(m, 'B2F').needsReroll, true);
      assert.equal(getFloorState(m).seed, getFloorState(base).seed);
      assert.deepEqual(m.unidentifiedRelics, base.unidentifiedRelics);
    }
    assert.deepEqual(roundTrip(m), m);
  }
  for (const saveVersion of [0, 1.1, CURRENT_SAVE_VERSION + 1, '9']) assert.throws(() => migrateSaveState({ saveVersion }, data));
});

test('S2 v8 features restore valid slots without applying them and keep broken targets blocked', () => {
  const s = stocked();
  s.b1fCleared = s.b10fCleared = true;
  toggleGearLock(s, 'g1');
  savePreset(s, 1, 'A');
  savePreset(s, 2, 'B');
  s.equipped.armor = null;
  s.proficiencies = { alchemy: 10, appraisal: 30, explore: 50 };
  s.metal=1;
  const target = craftTargetedRelic(s, data, 'acc', 'B2F', () => 0).relic;
  switchFloor(s, 'EX', { contracts: ['fortified', 'famine'] });
  const loaded = roundTrip(s);
  for (const key of ['inventoryGear', 'presets', 'proficiencies', 'activeContracts', 'unidentifiedRelics', 'equipped', 'uidSeq']) {
    assert.deepEqual(loaded[key], s[key]);
  }
  for (const activeContracts of [['fury', 'fury'], ['?'], ['fury', 'fortified', 'famine']]) {
    assert.deepEqual(migrateSaveState({ ...s, activeContracts }, data).activeContracts, []);
  }
  assert.deepEqual(migrateSaveState({ ...s, currentFloor: '?' }, data).activeContracts, []);
  s.inDungeon = false;
  s.inventoryGear[0].locked = 'true';
  s.proficiencies = { alchemy: -1, appraisal: 60.9, explore: 999 };
  s.presets.push(s.presets[1]);
  delete s.presets[2].equipped.weapon;
  s.presets[1].equipped.weapon = 'gone';
  s.presets[1].equippedSkills[0] = 'unknown';
  target.targetSlot = null;
  s.gold = 0;
  const m = roundTrip(s);
  assert.equal(m.inventoryGear[0].locked, false);
  assert.deepEqual(m.proficiencies, { alchemy: 0, appraisal: 60, explore: 300 });
  assert.deepEqual(m.presets, [null, s.presets[1], null]);
  assert.deepEqual(m.activeContracts, []);
  assert.deepEqual(getRelicCandidates(m.unidentifiedRelics[0], data), []);
  rejected(m, 'invalid_target', () => appraiseRelic(m, data, target.uid, noRoll));
});

test('S3 v9 wins over legacy keys, storage failure preserves original and in-memory migration', () => {
  assert.equal(SAVE_KEY, 'gemchan_labyrinth_save_v9');
  const oldKey = 'gemchan_labyrinth_save_v7';
  assert.deepEqual(LEGACY_SAVE_KEYS.slice(0, 2), ['gemchan_labyrinth_save_v8', oldKey]);
  assert.deepEqual(LEGACY_SAVE_KEYS.slice(-2), ['gemchan_labyrinth_save_v1', 'gemchan_labyrinth_b1f_v1']);
  const legacy = JSON.stringify({ ...fresh(), saveVersion: 7, gold: 42 });
  const records = new Map([[oldKey, legacy]]);
  const storage = {
    getItem: k => records.get(k) ?? null,
    setItem: (k, v) => records.set(k, v),
    removeItem: k => records.delete(k),
  };
  const sm = createSaveManager({ storage, data });
  assert.equal(sm.load().state.gold, 42);
  assert.equal(JSON.parse(records.get(SAVE_KEY)).saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(records.get(oldKey), legacy);
  assert.ok(sm.save({ ...fresh(), gold: 999 }).ok);
  assert.equal(sm.load().state.gold, 999);
  sm.clear();
  assert.equal(records.size, 0);
  records.set(oldKey, legacy);
  storage.setItem = () => { throw Error('quota'); };
  const blocked = createSaveManager({ storage, data });
  assert.equal(blocked.load().state.gold, 42);
  assert.equal(blocked.getStatus().lastError, 'quota');
  assert.equal(records.get(oldKey), legacy);
  storage.getItem = () => { throw Error('offline'); };
  const backup = blocked.load();
  assert.equal(backup.source, 'memory');
  assert.equal(backup.state.gold, 42);
});

test('Inventory and appraiser show the payable quote, locked spares cannot be selected for dismantling', () => {
  const s = fresh();
  s.proficiencies.appraisal = 300;
  s.unidentifiedRelics.push(relic('r'));
  s.inventoryTab = 'relics';
  s.selectedInvItem = 'relic:r';
  s.gold = 17;
  const view = {};
  renderInventoryView(view, s, data);
  assert.match(view.innerHTML, /감정료 17G/);
  renderAppraiserView(view, s, data);
  assert.match(view.innerHTML, /data-relic-uid="r"\s*>감정 <span class="mono">17G</);
  s.inventoryGear.push(gear('spare', undefined, { locked: true }));
  s.appraiserSubView = 'dismantle';
  renderAppraiserView(view, s, data);
  assert.match(view.innerHTML, /data-gear-uid="spare" disabled/);
});
