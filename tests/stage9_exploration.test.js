import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, FLOOR_IDS } from '../src/engine/state.js';
import {
  advanceExDepth, getFloorExplorationStats, regenerateFloor, returnToTown, stepOneTile, switchFloor,
} from '../src/engine/dungeon.js';
import { getCodexExplorationSummary } from '../src/engine/exploration.js';
import { createCombatSession, endPlayerTurn } from '../src/engine/combat.js';
import { decodeSaveCode, encodeSaveCode, migrateSaveState } from '../src/engine/save.js';
import { renderCodexView } from '../src/ui/renderCodex.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderTownView } from '../src/ui/renderTown.js';

const data = await loadGameData();
const fresh = () => createInitialState(data, {});
const render = (view, state) => {
  const box = {};
  view(box, state, data);
  return box.innerHTML;
};

function walkFromSpawn(state) {
  const { layout } = state.floorStates[state.currentFloor];
  const start = `${layout.spawnPos.x},${layout.spawnPos.y}`;
  const edge = layout.links.find(({ a, b, gate }) => !gate && (a === start || b === start));
  const [x, y] = (edge.a === start ? edge.b : edge.a).split(',').map(Number);
  assert.equal(stepOneTile(state, layout, { x, y }).moved, true);
  return getFloorExplorationStats(state);
}

test('The codex counts each real room once, without credit for previews, walls, blocked moves or revisits', () => {
  const s = fresh();
  assert.equal(switchFloor(s, 'EX').ok, false);
  regenerateFloor(s, 'B1F', 600);
  assert.deepEqual(s.codex.floorExploration, {});
  assert.equal(getCodexExplorationSummary(s).avgPct, 0);

  switchFloor(s, 'B1F');
  const { layout } = s.floorStates.B1F;
  const total = layout.map.join('').replaceAll('#', '').length;
  assert.deepEqual(s.codex.floorExploration.B1F, { visited: 1, total, pct: Math.round(100 / total) });
  assert.equal(stepOneTile(s, layout, { x: -1, y: -1 }).moved, false);
  const run = walkFromSpawn(s);
  assert.deepEqual(run, { visited: 2, total, pct: Math.round(200 / total) });
  assert.deepEqual(s.codex.floorExploration, { B1F: run });
  assert.equal(stepOneTile(s, layout, layout.spawnPos).moved, true);
  assert.deepEqual(s.codex.floorExploration, { B1F: run });
});

test('Return, save code and reroll preserve the best run in both town views while the dungeon HUD starts over', () => {
  const s = fresh();
  switchFloor(s, 'B1F');
  const best = walkFromSpawn(s);
  returnToTown(s);
  assert.equal(getFloorExplorationStats(s).visited, 0);
  const loaded = decodeSaveCode(encodeSaveCode(s), data);
  assert.deepEqual(loaded.codex.floorExploration, { B1F: best });
  const before = structuredClone(loaded);
  const average = Math.round(best.pct / FLOOR_IDS.length);
  assert.ok(average > 0);
  assert.ok(render(renderTownView, loaded).includes(`탐사 ${average}%`));
  const html = render(renderCodexView, loaded);
  assert.ok(html.includes(`평균 ${average}%`));
  assert.ok(html.includes(`최고 탐사율 (2/${best.total}방)`));
  assert.deepEqual(loaded, before, 'reading the codex must not create records');

  switchFloor(loaded, 'B1F');
  const current = getFloorExplorationStats(loaded);
  assert.equal(current.visited, 1);
  assert.ok(render(renderDungeonView, loaded).includes(`id="ui-floor-exp">탐사 ${current.pct}%`));
  assert.deepEqual(loaded.codex.floorExploration.B1F, best);
  returnToTown(loaded);
  assert.deepEqual(loaded.codex.floorExploration.B1F, best);
});

test('Defeat and EX descent keep separate floor records, including the final room before regeneration', () => {
  const s = fresh();
  switchFloor(s, 'B1F');
  const b1 = walkFromSpawn(s);
  s.hp = 1;
  const ctx = createCombatSession({ state: s, data, mobId: 'mirror_warden', floorId: 'B1F', rng: () => 0.99 });
  endPlayerTurn(ctx);
  assert.equal(ctx.combat.outcome, 'defeat');
  assert.equal(s.inDungeon, false);
  assert.deepEqual(s.codex.floorExploration.B1F, b1);

  s.b10fCleared = true;
  switchFloor(s, 'EX');
  walkFromSpawn(s);
  const floor = s.floorStates.EX;
  const bossY = floor.layout.map.findIndex((row) => row.includes('B'));
  floor.flags.roomsEntered[`${floor.layout.map[bossY].indexOf('B')},${bossY}`] = true;
  floor.flags.bossDead = true;
  const ex = getFloorExplorationStats(s);
  assert.equal(advanceExDepth(s).ok, true);
  assert.equal(getFloorExplorationStats(s).visited, 1);
  assert.deepEqual(s.codex.floorExploration, { B1F: b1, EX: ex });
});

test('Record comparison uses the exact ratio and retains its original denominator across seeds', () => {
  const s = fresh();
  switchFloor(s, 'B1F');
  const floor = s.floorStates.B1F;
  function setRun(visited, total) {
    floor.layout.map = ['.'.repeat(total)];
    floor.flags.roomsEntered = Object.fromEntries(Array.from({ length: visited }, (_, i) => [`${i},0`, true]));
  }
  setRun(8, 25);
  s.codex.floorExploration.B1F = { visited: 7, total: 21, pct: 33 };
  const loaded = migrateSaveState(s, data);
  assert.deepEqual(loaded.codex.floorExploration.B1F, { visited: 7, total: 21, pct: 33 });
  setRun(10, 29);
  s.codex.floorExploration.B1F = { visited: 11, total: 32, pct: 34 };
  returnToTown(s);
  assert.deepEqual(s.codex.floorExploration.B1F, { visited: 10, total: 29, pct: 34 });
});

test('v8 restores provable progress without inventing records for generated or already reset floors', () => {
  const raw = fresh();
  regenerateFloor(raw, 'B2F', 700);
  switchFloor(raw, 'B1F');
  const live = walkFromSpawn(raw);
  raw.saveVersion = 8;
  delete raw.codex.floorExploration;
  raw.b2fCleared = true;
  const before = structuredClone(raw);
  const migrated = migrateSaveState(raw, data);
  assert.deepEqual(migrated.codex.floorExploration, { B1F: live });
  assert.deepEqual(raw, before);
  assert.deepEqual(migrateSaveState(migrated, data).codex.floorExploration, { B1F: live });
  returnToTown(raw);
  delete raw.codex.floorExploration;
  assert.deepEqual(migrateSaveState(raw, data).codex.floorExploration, {});
});

test('Legacy tile maps and damaged imports count valid rooms only and derive percentages from counts', () => {
  const raw = fresh();
  raw.saveVersion = 6;
  raw.floorStates.B1F.layout = { map: ['W#.', '..#'], spawnPos: { x: 0, y: 0 } };
  raw.floorStates.B1F.visitedTiles = { '0,0': true, '1,0': true, '1,1': true, '8,8': true };
  raw.codex.floorExploration = {
    UNKNOWN: { visited: 1, total: 1 }, B2F: { visited: 5, total: 20, pct: 500 },
    B3F: { visited: 11, total: 10 }, B4F: { visited: -1, total: 25 },
    B5F: { visited: 1.5, total: 10 }, EX: { visited: 1, total: '30' },
  };
  assert.deepEqual(migrateSaveState(raw, data).codex.floorExploration, {
    B1F: { visited: 2, total: 4, pct: 50 },
    B2F: { visited: 5, total: 20, pct: 25 },
  });
});
