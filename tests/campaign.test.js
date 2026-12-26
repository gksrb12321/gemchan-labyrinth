import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, isFloorUnlocked } from '../src/engine/state.js';
import { createSeededRng } from '../src/engine/mapGenerator.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  switchFloor, findPathAStar, stepOneTile, resolveFloorTileEvent, resolveTileStepIncident,
  advanceExDepth, returnToTown,
} from '../src/engine/dungeon.js';
import { createCombatSession, useCombatSkill, endPlayerTurn, previewPlayerSkillEffect } from '../src/engine/combat.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/save.js';
import { restInTown } from '../src/engine/workshop.js';

const data = await loadGameData();

// Progression fixture, not a balance benchmark. A returning high-level character
// starts with strengthened starter gear but no floor unlocks or clears.
function veteran(tacticalMode) {
  const state = createInitialState(data, { seedB1F: 14 });
  state.tacticalMode = tacticalMode;
  state.lv = 60;
  state.inventoryGear.forEach(item => { item.enhance = 20; });
  const stats = getEffectiveStats(state, data);
  state.hp = stats.maxHp;
  state.mp = stats.maxMp;
  return state;
}

function fight(state, event, rng) {
  const ctx = createCombatSession({ state, data, ...event, rng });
  const { combat } = ctx;
  for (let action = 0; action < 100 && !combat.resolved; action++) {
    const options = state.equippedSkills.map(id => ({ id, p: previewPlayerSkillEffect(state, combat, id, data) }))
      .filter(({ p }) => p.ok && !p.reflected && (p.totalDamage || p.shieldAbsorbed))
      .sort((a, b) => b.p.totalDamage + b.p.shieldAbsorbed - a.p.totalDamage - a.p.shieldAbsorbed);
    if (!options.length) endPlayerTurn(ctx);
    else assert.ok(useCombatSkill(ctx, options[0].id).ok);
  }
  assert.equal(combat.outcome, 'victory', event.mobId);
}

function walkTo(state, target, rng) {
  const f = state.floorStates[state.currentFloor];
  const {x, y} = f.playerPos;
  // The test knows the map, but every movement must obey links, gates and hostile rooms.
  const path = findPathAStar(state, f.layout, x, y, ...target, { ignoreFog: true });
  assert.ok(path, 'target must be connected');
  for (const step of path) {
    const result = stepOneTile(state, f.layout, step);
    assert.ok(result.moved);
    const args = { ...result, state, data, rng };
    let event = result.isMajorEvent ? resolveFloorTileEvent(args) : resolveTileStepIncident(args).combat;
    for (let n = 0; n < 5 && event?.type === 'modal'; n++) {
      const choices = event.choices.filter(choice => !choice.disabled);
      const isBoss = result.tile === 'B';
      const choice = isBoss || result.tile === 'E'
        ? choices[Number(isBoss && state.tacticalMode && state.currentFloor !== 'EX')]
        : choices.find(c => c.cls === 'pack-skip') || choices.at(-1);
      assert.ok(choice, 'must have a legal choice · ' + event.title);
      event = choice.action();
    }
    assert.notEqual(event?.type, 'modal');
    if (event?.type === 'combat') fight(state, event, rng);
  }
}

for (const tacticalMode of [false, true]) {
  test(`Campaign · ${tacticalMode ? 'variant' : 'original'} bosses, event rooms, gates, EX and save round trips`, () => {
    let state = veteran(tacticalMode);
    const rng = createSeededRng(9711);
    for (const [index, floorId] of data.floorOrder.entries()) {
      assert.ok(isFloorUnlocked(state, floorId));
      const next = data.floorOrder[index + 1];
      if (next) assert.equal(isFloorUnlocked(state, next), false);
      assert.ok(switchFloor(state, floorId, { data }).ok);
      const f = state.floorStates[floorId];
      const pos = (tile) => {
        const y = f.layout.map.findIndex(row => row.includes(tile));
        return [f.layout.map[y].indexOf(tile), y];
      };
      const packed = Object.entries(f.layout.packedMap);
      for (const type of ['room_', 'tile_']) {
        const [key] = packed.find(([, id]) => id.startsWith(type));
        walkTo(state, key.split(',').map(Number), rng);
        assert.ok(f.flags.clearedTiles[key], floorId + ' · ' + key);
      }
      walkTo(state, pos('L'), rng);
      assert.ok(f.flags.gateOpen);
      if (floorId === 'EX') assert.equal(advanceExDepth(state, data).reason, 'boss_alive');
      walkTo(state, pos('B'), rng);
      assert.ok(f.flags.bossDead);
      if (next) {
        assert.ok(isFloorUnlocked(state, next));
        returnToTown(state);
        restInTown(state, data);
      } else {
        assert.equal(advanceExDepth(state, data).exDepth, 2);
        assert.ok(Object.keys(state.floorStates.EX.layout.packedMap).length >= 5);
      }
      state = decodeSaveCode(encodeSaveCode(state), data);
      assert.equal(state.tacticalMode, tacticalMode);
      assert.ok(state.codex.floorExploration[floorId].pct > 0);
    }
    assert.equal(state.endingCleared, true);
    assert.equal(state.exDepth, 2);
    assert.equal(state.exMaxDepth, 2);
    assert.equal(state.currentFloor, 'EX');
    assert.equal(state.codex.seenMobs[tacticalMode ? 'boss_null_crown' : 'boss_omega_bug'].kills, 1);
  });
}
