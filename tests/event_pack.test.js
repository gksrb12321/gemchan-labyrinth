import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { getRelicCandidates } from '../src/engine/appraiser.js';
import { FLOOR_IDS, createLegacyState, createFloorRunState } from '../src/engine/state.js';
import { createCombatSession, checkCombatEnd, fleeCombat } from '../src/engine/combat.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { placeEventPacks, installEventPacks, resolvePackedEvent, VENT_ID } from '../src/engine/eventPack.js';
import { isGuaranteedFloorEvent } from '../src/engine/mapGenerator.js';
import { chestRarity, rollChestId } from '../src/engine/gradedChest.js';
import {
  switchFloor, advanceExDepth, stepOneTile, getRoomOrb, isMistTile,
  FLOOR_BASE_CHARS, getTileChar, resolveFloorTileEvent, resolveTileStepIncident,
  resumePackedEvent, returnToTown,
} from '../src/engine/dungeon.js';
import roomPack from '../data/events.room.json' with { type: 'json' };
import tilePack from '../data/events.tile.json' with { type: 'json' };

const data = await loadGameData();
const base = createLegacyState(data, { seedB1F: 14, seedB2F: 3 });
const fresh = (floorId = 'B1F') => {
  const s = structuredClone(base);
  for (const f of FLOOR_IDS.slice(0, -1)) s[f.toLowerCase() + 'Cleared'] = true;
  assert.ok(switchFloor(s, floorId, { data }).ok);
  return s;
};
const reload = (s) => decodeSaveCode(encodeSaveCode(s), data);
const position = (key) => {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
};
const noRoll = () => assert.fail('Unexpected random draw');

test('The catalogue rejects duplicates, free permanent rewards, bad costs and malformed skip actions', () => {
  assert.equal(Object.keys(data.packedEventsById).length, 100);
  for (const change of [
    (pack) => { pack.events[1].id = pack.events[0].id; },
    (pack) => { delete pack.events[0].choices[0].cost; },
    (pack) => { pack.events[0].choices[0].cost.gold = -1; },
    (pack) => { pack.events[0].choices[1].reward.mp = 1; },
    (pack) => { pack.events[0].choices[2].reward = { gold: 100 }; },
  ]) {
    const bad = structuredClone(roomPack);
    change(bad);
    assert.throws(() => installEventPacks({ ...data }, bad, tilePack));
  }
});

test('Every declared event branch settles once. Costs, failed checks, skip and appraisals are playable', () => {
  let actionCount = 0;
  let skipCount = 0;
  let failureCount = 0;
  const start = structuredClone(base);
  Object.assign(start, { inDungeon: true, hp: 36, mp: 32, gold: 120, shards: 100, manaPotions: 3 });
  for (const event of Object.values(data.packedEventsById)) {
    for (const [index, choice] of event.choices.entries()) {
      if (choice.skip) skipCount++;
      else actionCount++;
      for (const fail of choice.check ? [true, false] : [false]) {
        const state = structuredClone(start);
        state.currentFloor = event.floors[0];
        const floorState = state.floorStates[state.currentFloor];
        const tileKey = '2,2';
        floorState.layout.packedMap = { [tileKey]: event.id };
        floorState.playerPos = position(tileKey);
        const opts = { state, floorState, tileKey, data, rng: choice.skip ? noRoll : () => fail ? 0.999 : 0 };
        const btn = resolvePackedEvent(opts).choices[index];
        assert.equal(btn.disabled, false, event.id);
        const outcome = btn.action();
        assert.equal(outcome.type, 'message', event.id);
        assert.equal(outcome.gem.text, fail ? choice.check.failLine : choice.skip ? choice.label : choice.line);
        if (fail) failureCount++;
        const amounts = {};
        for (const [key, n] of Object.entries(choice.cost || {})) amounts[key] = -n;
        for (const [key, n] of Object.entries(fail ? choice.check.loss : choice.reward || {})) {
          const field = {shield:'carryShield', calc:'carryCalcGauge'}[key] || key;
          amounts[field] = (amounts[field] || 0) + (fail ? -n : n);
        }
        const grants = !fail && (choice.reward?.gear || choice.reward?.engraving);
        assert.equal(state.unidentifiedRelics.length, grants ? 1 : 0);
        for (const relic of state.unidentifiedRelics) {
          assert.equal(relic.source, 'event');
          assert.equal(relic.floorId, state.currentFloor);
          assert.ok(getRelicCandidates(relic, data).length > 0);
        }
        for (const key of ['gold', 'shards', 'potions', 'manaPotions', 'antidotes', 'carryShield', 'carryCalcGauge', 'hp', 'mp']) {
          const cap = { hp: 80, mp: 55 }[key] || Infinity;
          assert.equal(state[key], Math.min(cap, start[key] + (amounts[key] || 0)), event.id + ' ' + key);
        }
        assert.equal(state.carryEnemyShield, !fail && choice.aftermath?.enemyShield || 0);
        assert.match(state.stepFeed[0].text, new RegExp('^' + event.title.replace(/[()]/g, '.')));
        assert.equal(btn.action().type, 'none');
        assert.equal(resolvePackedEvent(opts).type, 'none');
      }
    }
  }
  assert.deepEqual([actionCount, skipCount, failureCount], [163, 100, 75]);
});

test('Every new floor preserves landmarks, places two rooms, three tile events and one chest with no collisions', () => {
  const plain = new Set([...FLOOR_BASE_CHARS].filter((ch) => ch !== 'W'));
  const seen = new Set();
  for (const floor of FLOOR_IDS) {
    for (let i = 1; i <= 24; i++) {
      const f = createFloorRunState(floor, i * 101);
      placeEventPacks(f, data, plain);
      const { packedMap, map, eventMap } = f.layout;
      const values = Object.values(packedMap);
      assert.equal(new Set(values).size, values.length);
      assert.equal(values.filter((v) => v.startsWith('room_')).length, 2);
      assert.equal(values.filter((v) => v.startsWith('tile_')).length, 3);
      assert.equal(values.filter(chestRarity).length, 1);
      for (const [key, id] of Object.entries(packedMap)) {
        const {x,y} = position(key);
        if (id.startsWith('tile_') || chestRarity(id)) assert.ok(plain.has(map[y][x]));
        else assert.ok(eventMap[key] && !isGuaranteedFloorEvent(floor, eventMap[key]));
        if (id === VENT_ID || chestRarity(id)) continue;
        assert.ok(data.packedEventsById[id].floors.includes(floor));
        seen.add(id);
      }
      placeEventPacks(f, data, plain);
      assert.deepEqual(f.layout.packedMap, packedMap);
    }
  }
  assert.equal(seen.size, 100);
  const ex = fresh('EX');
  const old = ex.floorStates.EX;
  old.flags.bossDead = true;
  assert.ok(advanceExDepth(ex, data).ok);
  assert.notDeepEqual(ex.floorStates.EX.layout.packedMap, old.layout.packedMap);
});

test('Seed 14 reopens a pending event after restore, keeps settled events quiet, and preserves old maps', () => {
  const s = fresh();
  const res = stepOneTile(s, 'B1F', { x: 3, y: 5 });
  assert.equal(res.tile, '?');
  const modal = resolveFloorTileEvent({state: s, data, ...res, rng: noRoll});
  assert.equal(modal.title, '실습용 허수아비의 사직서');
  assert.match(modal.choices[0].label, /출력 67%/);
  const restored = reload(s);
  const pending = resumePackedEvent(restored, data);
  assert.equal(pending.title, modal.title);
  const oldMp = restored.mp;
  pending.choices[1].action();
  assert.equal(restored.mp, oldMp - 10);
  assert.equal(restored.potions, 3);
  assert.equal(resumePackedEvent(reload(restored), data), null);
  assert.notEqual(getTileChar(restored, 'B1F', 3, 5), '?');
  returnToTown(s);
  assert.equal(modal.choices[1].action().type, 'none');

  const legacy = fresh();
  delete legacy.floorStates.B1F.layout.packedMap;
  const old = reload(legacy);
  assert.equal(resumePackedEvent(old, data), null);
  assert.equal(old.floorStates.B1F.layout.packedMap, undefined);
  returnToTown(old);
  switchFloor(old, 'B1F', { data });
  assert.ok(old.floorStates.B1F.layout.packedMap);
});

test('Enemy shield debt stacks through town, reload and flee. It expires after victory and defeat', () => {
  const s = fresh();
  const res = stepOneTile(s, 'B1F', {x: 4, y: 4});
  const modal = resolveFloorTileEvent({state: s, data, ...res, rng: noRoll});
  assert.equal(modal.title, '귀뚜라미의 보초 교대');
  modal.choices[0].action();
  assert.equal(s.carryEnemyShield, 8);
  assert.equal(s.carryShield, 17);
  const incident = resolveTileStepIncident({state: s, data, x: 4, y: 4, rng: () => 0});
  assert.equal(incident.quiet, true);
  s.hp = 1;
  const spring = resolveFloorTileEvent({state: s, data, tile: 'H', x: 3, y: 1});
  spring.choices[0].action();
  spring.choices[0].action();
  assert.equal(s.carryEnemyShield, 20);
  returnToTown(s);
  for (const victory of [true, false]) {
    const state = reload(s);
    switchFloor(state, 'B1F', { data });
    const fight = () => createCombatSession({state, data, mobId:'goblin_raider', rng: () => 0.99});
    const first = fight();
    assert.equal(first.combat.enemy.shield, 20);
    assert.ok(fleeCombat(first).fled);
    assert.equal(state.carryEnemyShield, 20);
    const second = fight();
    assert.equal(second.combat.enemy.shield, 20);
    if (victory) second.combat.enemy.hp = 0;
    else state.hp = 0;
    checkCombatEnd(second);
    assert.equal(state.carryEnemyShield, 0);
  }
});

test('Capped benefits and unaffordable losses disable choices without charging, rolling or clearing', () => {
  const state = fresh();
  const floorState = state.floorStates.B1F;
  const tileKey = '3,5';
  floorState.playerPos = position(tileKey);
  const pick = () => resolvePackedEvent({state, data, floorState, tileKey, rng: noRoll}).choices[0];
  state.hp = 7;
  assert.ok(pick().disabled);
  assert.equal(pick().action().type, 'none');
  assert.ok(!floorState.flags.clearedTiles[tileKey]);
  floorState.layout.packedMap[tileKey] = 'tile_mirror_fleck';
  state.hp = 80;
  assert.ok(pick().disabled);
  state.activeContracts = ['famine'];
  state.hp = 50;
  assert.match(pick().label, /HP \+8/);
  state.hp = 76;
  assert.match(pick().label, /HP \+4/);
  pick().action();
  assert.equal(state.hp, 80);
  assert.equal(state.mp, 51);
});

test('Both quiz answers are priced identically and event combat grants are idempotent', () => {
  const state = fresh();
  const floorState = state.floorStates.B1F;
  for (const eventId of ['evt_whisper_statue', 'evt_inverted_clock', 'evt_exam_trap']) {
    const modal = resolveDungeonEvent({state, data, floorState, tileKey: eventId, eventId});
    assert.equal(modal.choices[0].cls, modal.choices[1].cls);
    for (const choice of modal.choices.slice(0,2)) {
      assert.match(choice.label, /MP −5/);
      assert.doesNotMatch(choice.label, /✅|❌/);
    }
    const mp = state.mp;
    modal.choices[1].action();
    modal.choices[0].action();
    assert.equal(state.mp, mp - 5);
  }
  const fight = resolveDungeonEvent({state, data, floorState, tileKey:'knight', eventId:'evt_cursed_knight'}).choices[0].action();
  fight.onWin();
  fight.onWin();
  assert.equal(state.catalysts, 1);

  const ambush = resolveDungeonEvent({state, data, floorState, tileKey:'case', eventId:'evt_relic_case', rng: () => 0}).choices[0].action();
  assert.equal(ambush.mobId, 'gremlin_thief');
  assert.equal(state.unidentifiedRelics.length, 0);
  ambush.onWin();
  ambush.onWin();
  assert.equal(state.unidentifiedRelics.length, 1);
});

test('The ghost librarian can find unlearned books beyond the two original clues and clears tracking', () => {
  const state = fresh('B10F');
  const floorState = state.floorStates.B10F;
  state.unlockedSkills.push('triple_dart', 'flare_nova');
  state.trackedBook = 'spark_tap';
  state.bookWins = { spark_tap: 3 };
  state.gold = 140;
  const visit = (tileKey, value) => resolveDungeonEvent({
    state, data, floorState, tileKey, eventId: 'evt_ghost_librarian', rng: () => value,
  }).choices[0].action();
  assert.match(visit('clue', 0.9).gem.text, /B2F/);
  assert.equal(state.trackedBook, 'spark_tap');
  visit('grant', 0);
  assert.ok(state.skillBooks.includes('spark_tap'));
  assert.equal(state.trackedBook, null);
  assert.deepEqual(state.bookWins, {});
  assert.equal(state.gold, 0);
});

test('B2F ventilation changes opposite sectors on the same seed, persists and excludes Venoma', () => {
  for (const [choice, mist] of [[0, [true,false]], [1,[false,true]], [2,[true,true]]]) {
    let state = fresh('B2F');
    const f = state.floorStates.B2F;
    const key = Object.keys(f.layout.packedMap).find(k => f.layout.packedMap[k] === VENT_ID);
    f.playerPos = position(key);
    const modal = resumePackedEvent(state, data);
    assert.equal(modal.title, '온실의 두 허파');
    assert.ok(modal.body.ventMap.sides.west.includes('2,3'));
    modal.choices[choice].action();
    state = reload(state);
    assert.equal(resumePackedEvent(state, data), null);
    const current = state.floorStates.B2F;
    assert.deepEqual([isMistTile(current, 2, 3), isMistTile(current, 4, 4)], mist);
    current.playerPos = position(choice === 1 ? '4,4' : '2,3');
    const battle = createCombatSession({state, data, mobId:'spore_vine', inToxicMist: true});
    assert.equal(battle.combat.mistPoisonPerTurn, choice === 2 ? 2 : 3);
    const boss = createCombatSession({state, data, mobId:'boss_venoma'});
    assert.equal(boss.combat.mistPoisonPerTurn, 2);
    assert.ok(boss.combat.toxicFieldActive);
  }
});

test('All 1,000 chest slots match the four depth tables', () => {
  for (const [floor, expected] of [
    ['B1F', [600,300,90,10,0,0]], ['B4F',[400,350,190,55,5,0]],
    ['B7F',[250,330,280,110,28,2]], ['B10F',[150,280,320,180,60,10]], ['EX',[150,280,320,180,60,10]],
  ]) {
    const counts = [0,0,0,0,0,0];
    for (let n = 0; n < 1000; n++) counts[Number(rollChestId(floor, () => (n + 0.5) / 1000).at(-1))]++;
    assert.deepEqual(counts, expected);
  }
});

test('A graded chest charges only once, a guardian pays on victory only, and neither consumes the purple chest', () => {
  for (let grade = 0; grade < 6; grade++) {
    const state = fresh('B10F');
    const floorState = state.floorStates.B10F;
    const tileKey = Object.keys(floorState.layout.packedMap).find(k => chestRarity(floorState.layout.packedMap[k]));
    floorState.playerPos = position(tileKey);
    assert.equal(getRoomOrb(state, 'B10F', floorState.playerPos.x, floorState.playerPos.y), 'reward');
    const modal = resumePackedEvent(reload(state), data);
    assert.match(modal.title, /등급 상자/);
    floorState.layout.packedMap[tileKey] = 'chest_' + grade;
    const choose = () => resolvePackedEvent({state, data, floorState, tileKey}).choices[0];
    if (grade >= 2) {
      state.hp = state.mp = 1;
      assert.ok(choose().disabled);
      assert.equal(choose().action().type, 'none');
      state.hp = 80;
      state.mp = 55;
    }
    const action = choose().action;
    const outcome = action();
    assert.equal(action().type, 'none');
    if (grade >= 4) assert.equal(outcome.type, 'combat');
    if (outcome.type === 'combat') {
      assert.equal(state.shards, 25);
      assert.ok(data.monstersById[outcome.mobId]);
      outcome.onWin();
    }
    const snapshot = structuredClone(state);
    outcome.onWin?.();
    assert.deepEqual(state, snapshot);
    assert.equal(state.shards, 25 + [4,9,16,22,28,40][grade]);
    assert.equal(state.hp, 80 - [0,0,0,0,12,20][grade]);
    assert.equal(state.mp, 55 - [0,0,8,12,0,0][grade]);
    assert.equal(floorState.flags.chestOpen, false);
    assert.ok(floorState.flags.clearedTiles[tileKey]);
    assert.ok(floorState.flags.stepIncidents[tileKey]);
    if (grade >= 3) {
      assert.equal(state.inventoryGear.length, 3);
      const gear = state.inventoryGear.at(-1);
      assert.ok(data.gearsById[gear.id]);
      assert.equal(gear.itemLv, state.lv + 3);
      assert.deepEqual(reload(state).inventoryGear.at(-1), gear);
    }
  }
});

test('A seeded epic chest can drop a new book or trigger a mimic. Reloading cannot reroll or reclaim it', () => {
  for (const seed of [9,10]) {
    const s = fresh('B10F');
    const f = s.floorStates.B10F = createFloorRunState('B10F', seed);
    placeEventPacks(f, data, new Set([...FLOOR_BASE_CHARS].filter(c => c !== 'W')));
    f.playerPos = position(Object.keys(f.layout.packedMap).find(k => f.layout.packedMap[k] === 'chest_3'));
    for (const state of [s, structuredClone(s)].map(reload)) {
      const outcome = resumePackedEvent(state, data).choices[0].action();
      assert.equal(resumePackedEvent(reload(state), data), null);
      assert.equal(state.mp, 43);
      if (seed === 9) {
        assert.equal(outcome.type, 'message');
        const [id] = state.skillBooks;
        assert.ok(data.skillsById[id] && !state.unlockedSkills.includes(id));
        assert.notEqual(data.skillsById[id].rarity, '신화');
      } else {
        assert.equal(outcome.mobId, 'mimic_greed');
        assert.equal(state.inventoryGear.length, 2);
        returnToTown(state);
        outcome.onWin();
        assert.equal(state.inventoryGear.length, 2);
      }
    }
  }
});
