import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, getFloorState, markTilesVisited } from '../src/engine/state.js';
import {
  ensureNodeFloor,
  getLinkState,
  isRoomEntered,
  resolveTileStepIncident,
  stepOneTile,
  switchFloor,
} from '../src/engine/dungeon.js';
import { createCombatSession, endPlayerTurn, fleeCombat } from '../src/engine/combat.js';

const data = await loadGameData();

function findRoom(layout, predicate) {
  for (let y = 0; y < layout.height; y += 1) {
    for (let x = 0; x < layout.width; x += 1) {
      if (predicate(layout.map[y][x], x, y)) return { x, y };
    }
  }
  return null;
}

test('markTilesVisited records only (x, y) and ensureNodeFloor does not leak fog from visitedTiles', () => {
  const state = createInitialState(data);
  const fState = getFloorState(state, 'B1F');
  const { x: sx, y: sy } = fState.layout.spawnPos;

  assert.deepEqual(Object.keys(fState.visitedTiles), [`${sx},${sy}`]);

  const target = findRoom(fState.layout, (ch, x, y) => ch !== '#' && (x !== sx || y !== sy));
  assert.ok(target, 'must find another room');
  fState.visitedTiles = {};
  markTilesVisited(fState, target.x, target.y);
  assert.deepEqual(Object.keys(fState.visitedTiles), [`${target.x},${target.y}`]);

  // Simulate a polluted legacy/stale visitedTiles map and re-run ensureNodeFloor
  const extra = findRoom(
    fState.layout,
    (ch, x, y) => ch !== '#' && (x !== sx || y !== sy) && (x !== target.x || y !== target.y)
  );
  assert.ok(extra, 'must find a third room');
  fState.visitedTiles[`${extra.x},${extra.y}`] = true;
  delete fState.flags.roomsEntered;
  delete fState.flags.mapVersion;

  fState.playerPos = { ...target };
  ensureNodeFloor(state, 'B1F');

  assert.equal(isRoomEntered(state, fState.layout, sx, sy), true);
  assert.equal(isRoomEntered(state, fState.layout, target.x, target.y), true);
  assert.equal(isRoomEntered(state, fState.layout, extra.x, extra.y), false);
  assert.deepEqual(
    Object.keys(fState.flags.roomsEntered).sort(),
    [`${sx},${sy}`, `${target.x},${target.y}`].sort()
  );
});

test('getLinkState and stepOneTile enforce link connectivity, shortcut lock, and hostile-room blocking', () => {
  const state = createInitialState(data, {});
  const fState = ensureNodeFloor(state, 'B1F');
  const { layout } = fState;

  const gate = layout.links.find((l) => l.gate);
  assert.ok(gate, 'B1F must contain one shortcut gate link');
  const [ax, ay] = gate.a.split(',').map(Number);
  const [bx, by] = gate.b.split(',').map(Number);
  assert.equal(getLinkState(state, layout, ax, ay, bx, by), 'locked');
  assert.equal(getLinkState(state, layout, -1, -1, ax, ay), null);

  // Move to one side of the locked shortcut -> stepOneTile must block crossing while locked
  fState.playerPos = { x: ax, y: ay };
  fState.flags.roomsEntered[gate.a] = true;
  fState.flags.mobsCleared[gate.a] = true;
  assert.equal(stepOneTile(state, layout, { x: bx, y: by }).moved, false);

  // Opening the gate allows crossing
  fState.flags.gateOpen = true;
  assert.equal(getLinkState(state, layout, ax, ay, bx, by), 'open');
  assert.equal(stepOneTile(state, layout, { x: bx, y: by }).moved, true);
  assert.deepEqual(fState.playerPos, { x: bx, y: by });

  // Unlinked jump must be rejected
  assert.equal(stepOneTile(state, layout, { x: 0, y: 0 }).moved, false || getLinkState(state, layout, bx, by, 0, 0) === 'open');

  // Hostile unbeaten monster room blocks advancing into unentered room, allows retreat to entered room
  const elite = findRoom(layout, (ch) => ch === 'E');
  const chest = findRoom(layout, (ch) => ch === 'P');
  assert.ok(elite && chest);
  const prevRoomLink = layout.links.find(
    (l) =>
      ((l.a === `${elite.x},${elite.y}` && l.b !== `${chest.x},${chest.y}`) ||
        (l.b === `${elite.x},${elite.y}` && l.a !== `${chest.x},${chest.y}`)) &&
      !l.gate
  );
  assert.ok(prevRoomLink, 'elite room must connect to a non-chest room');
  const prevKey = prevRoomLink.a === `${elite.x},${elite.y}` ? prevRoomLink.b : prevRoomLink.a;
  const [px, py] = prevKey.split(',').map(Number);

  fState.flags.eliteDead = false;
  fState.flags.roomsEntered = { [`${elite.x},${elite.y}`]: true, [prevKey]: true };
  fState.playerPos = { ...elite };
  assert.equal(stepOneTile(state, layout, chest).moved, false, 'unbeaten elite blocks entering chest room');
  assert.equal(stepOneTile(state, layout, { x: px, y: py }).moved, true, 'retreat to entered room stays allowed');
});

test('flee stays in dungeon at spawn; defeat returns to town with floor reset and quiet re-entry spawn', () => {
  // 1. Flee return
  const s1 = createInitialState(data);
  assert.equal(switchFloor(s1, 'B1F').ok, true);
  const f1 = ensureNodeFloor(s1, 'B1F');
  const spawn1 = f1.layout.spawnPos;
  const spawnKey1 = `${spawn1.x},${spawn1.y}`;
  const away1 = findRoom(f1.layout, (ch, x, y) => ch === '.' && (x !== spawn1.x || y !== spawn1.y));
  f1.playerPos = { ...away1 };
  delete f1.flags.stepIncidents[spawnKey1];

  const goldBeforeFlee = s1.gold;
  const shardsBeforeFlee = s1.shards;
  const relicsBeforeFlee = s1.unidentifiedRelics.length;

  const ctx1 = createCombatSession({ state: s1, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  const fleeRes = fleeCombat(ctx1);
  assert.equal(fleeRes.fled, true);
  assert.equal(s1.inDungeon, true);
  assert.deepEqual(f1.playerPos, spawn1);
  assert.equal(f1.flags.roomsEntered[spawnKey1], true);
  assert.equal(f1.flags.stepIncidents[spawnKey1], true);
  assert.equal(s1.gold, goldBeforeFlee);
  assert.equal(s1.shards, shardsBeforeFlee);
  assert.equal(s1.unidentifiedRelics.length, relicsBeforeFlee);

  const postFleeInc = resolveTileStepIncident({ state: s1, data, floorId: 'B1F', ...spawn1, rng: () => 0.05 });
  assert.equal(postFleeInc.quiet, true);
  assert.equal(s1.gold, goldBeforeFlee);
  assert.equal(s1.shards, shardsBeforeFlee);
  assert.equal(s1.unidentifiedRelics.length, relicsBeforeFlee);

  // 2. Defeat return (auto returnToTown + needsReroll)
  const s2 = createInitialState(data);
  assert.equal(switchFloor(s2, 'B1F').ok, true);
  const f2 = ensureNodeFloor(s2, 'B1F');
  const spawn2 = f2.layout.spawnPos;
  const away2 = findRoom(f2.layout, (ch, x, y) => ch === '.' && (x !== spawn2.x || y !== spawn2.y));
  f2.playerPos = { ...away2 };
  s2.gold = 60;
  s2.hp = 1;
  s2.winStreak = 3;

  const ctx2 = createCombatSession({ state: s2, data, mobId: 'mirror_warden', floorId: 'B1F', rng: () => 0.99 });
  ctx2.combat.shield = 0;
  endPlayerTurn(ctx2);
  assert.equal(ctx2.combat.outcome, 'defeat');
  assert.equal(s2.inDungeon, false);
  assert.equal(s2.view, 'town');
  assert.equal(s2.tab, 'town');
  assert.equal(s2.townFacility, 'hub');
  assert.equal(s2.floorStates.B1F.needsReroll, true);
  assert.equal(s2.gold, 45, 'defeat applies 15G hospital fee once without spawn rewards');
  assert.equal(s2.winStreak, 0);

  const shardsAfterDefeat = s2.shards;
  const relicsAfterDefeat = s2.unidentifiedRelics.length;
  assert.equal(switchFloor(s2, 'B1F').ok, true);
  const f2Reentered = ensureNodeFloor(s2, 'B1F');
  const postDefeatInc = resolveTileStepIncident({
    state: s2,
    data,
    floorId: 'B1F',
    ...f2Reentered.layout.spawnPos,
    rng: () => 0.05,
  });
  assert.equal(postDefeatInc.quiet, true);
  assert.equal(s2.gold, 45);
  assert.equal(s2.shards, shardsAfterDefeat);
  assert.equal(s2.unidentifiedRelics.length, relicsAfterDefeat);
});
