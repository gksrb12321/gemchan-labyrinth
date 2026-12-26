import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, getFloorState } from '../src/engine/state.js';
import { getDetailedStatsBreakdown, getEffectiveStats } from '../src/engine/stats.js';
import { generateFloorLayout } from '../src/engine/mapGenerator.js';
import { findPathAStar, regenerateFloor } from '../src/engine/dungeon.js';
import {
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  useCombatSkill,
} from '../src/engine/combat.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { appraiseRelic, dismantleGear } from '../src/engine/appraiser.js';
import { synthesizeMutation } from '../src/engine/workshop.js';

const data = await loadGameData();

test('Procedural node maps differ structurally between B1F (6x6) and B2F (7x7) AND across seeds with 100% link reachability', () => {
  const b1fSignatures = new Set();
  const b2fSignatures = new Set();

  for (let i = 0; i < 12; i += 1) {
    const seed = 100 + i * 97;
    const b1 = generateFloorLayout('B1F', seed);
    const b2 = generateFloorLayout('B2F', seed);

    assert.equal(b1.width, 6);
    assert.equal(b1.height, 6);
    assert.equal(b2.width, 7);
    assert.equal(b2.height, 7);
    assert.ok(Object.keys(b2.mistTiles).length >= 6, 'B2F must have Toxic Mist Bio-Dome rooms');

    b1fSignatures.add(b1.map.join('|'));
    b2fSignatures.add(b2.map.join('|'));

    // Verify boss B is reachable via links on both floors even with shortcut gate closed
    for (const layout of [b1, b2]) {
      const dummyState = createInitialState(data);
      dummyState.floorStates[layout.floorId].layout = layout;
      let bossPos = null;
      for (let y = 0; y < layout.height; y += 1) {
        for (let x = 0; x < layout.width; x += 1) {
          if (layout.map[y][x] === 'B') bossPos = { x, y };
        }
      }
      assert.ok(bossPos, `${layout.floorId} seed ${seed} must place boss B`);
      const path = findPathAStar(
        dummyState,
        layout,
        layout.spawnPos.x,
        layout.spawnPos.y,
        bossPos.x,
        bossPos.y,
        { ignoreFog: true }
      );
      assert.ok(path && path.length > 0, `${layout.floorId} boss must be reachable via A*`);
    }
  }

  assert.ok(b1fSignatures.size >= 8, 'B1F seeds must generate varied map structures');
  assert.ok(b2fSignatures.size >= 8, 'B2F seeds must generate varied map structures');

  // regenerateFloor produces a new distinct layout
  const state = createInitialState(data, { seedB1F: 500, seedB2F: 700 });
  const before = getFloorState(state, 'B2F').layout.map.join('|');
  regenerateFloor(state, 'B2F', 9999);
  const after = getFloorState(state, 'B2F').layout.map.join('|');
  assert.notEqual(before, after, 'regenerateFloor must change the floor map layout');
});

test('B2F Toxic Mist field gimmick applies dot poison without breaking concentration, mitigated by Alchemist Cape & Plague Alchemist', () => {
  const state = createInitialState(data);
  state.inventoryGear.push({ uid: 'g_cape', id: 'cape_alchemist', extraSlots: 0, engravings: [] });
  state.equipped.armor = 'g_cape';

  const ctx = createCombatSession({
    state,
    data,
    mobId: 'spore_vine',
    floorId: 'B2F',
    inToxicMist: true,
    rng: () => 0.99,
  });
  ctx.combat.calcGauge = 70;
  ctx.combat.shield = 60; // absorb spore_vine's external_attack

  const hpBefore = state.hp;
  endPlayerTurn(ctx);

  // Toxic mist added 2 poison -> raw dot 2*3 = 6 -> Cape cuts 50% -> 3 HP loss, concentration UNBROKEN!
  assert.equal(state.hp, hpBefore - 3, 'Alchemist Cape should halve poison dot damage (6 -> 3)');
  assert.equal(ctx.combat.calcGauge, 70, 'B2F toxic mist dot must NEVER break concentration');
  assert.equal(ctx.combat.disruptedTurns, 0);

  // Test ★ Plague Alchemist: caps poison dot to 1 AND spreads poison to enemy!
  const state2 = createInitialState(data);
  state2.engravingsBag.push(
    { uid: 'sc', id: 'status_converter', state: 'active', progress: 0 },
    { uid: 'ti', id: 'toxin_inject', state: 'active', progress: 0 }
  );
  const syn = synthesizeMutation(state2, data, 3);
  assert.equal(syn.ok, true);
  assert.equal(syn.resultId, 'mut_plague_alchemist');
  state2.inventoryGear[0].engravings.push(state2.engravingsBag.pop());

  const ctx2 = createCombatSession({
    state: state2,
    data,
    mobId: 'corroded_homunculus',
    floorId: 'B2F',
    inToxicMist: true,
    rng: () => 0.99,
  });
  ctx2.combat.playerPoison = 4;
  ctx2.combat.shield = 80;
  const hp2Before = state2.hp;
  endPlayerTurn(ctx2);

  assert.equal(state2.hp, hp2Before - 1, 'Plague Alchemist caps player poison dot damage to 1');
  assert.ok(ctx2.combat.enemy.poison >= 3, 'Plague Alchemist spreads player poison stacks onto enemy');
});

test('B2F Boss Venoma mist escalates and ventilates to 0 when barrier shield is broken', () => {
  const state = createInitialState(data);
  const ctx = createCombatSession({
    state,
    data,
    mobId: 'boss_venoma',
    floorId: 'B2F',
    inToxicMist: true,
    rng: () => 0.99,
  });
  assert.equal(ctx.combat.venomaMistLevel, 1);

  ctx.combat.venomaMistLevel = 3;
  ctx.combat.enemy.shield = 10;
  ctx.combat.enemy.reflect = true;

  // Break Venoma's barrier with physical skill -> triggers onShieldBreak -> ventilates mist to 0!
  dealEnemyDamage(ctx, 25, { kind: 'physical', label: '마력 칼날' }, 0);
  assert.equal(ctx.combat.enemy.shield, 0);
  assert.equal(ctx.combat.enemy.reflect, false);
  assert.equal(ctx.combat.venomaMistLevel, 0, 'breaking Venoma shield must ventilate mist to 0');
});

test('Special Ambush Mobs: Gremlin drops gold on hit & escapes turn 3; Curse Mass overcomes 1 curse; Mimic drops relics', () => {
  // 1. Gremlin Thief
  const stateG = createInitialState(data);
  const goldBefore = stateG.gold;
  const ctxG = createCombatSession({ state: stateG, data, mobId: 'gremlin_thief', rng: () => 0.99 });
  useCombatSkill(ctxG, 'bolt');
  assert.equal(stateG.gold, goldBefore + 3, 'hitting gremlin thief drops +3 gold immediately');
  ctxG.combat.enemy.turnIdx = 2; // escape intent
  endPlayerTurn(ctxG);
  assert.equal(ctxG.combat.outcome, 'escaped');

  // 2. Curse Mass instantly overcomes an equipped active curse on kill
  const stateC = createInitialState(data);
  stateC.inventoryGear[0].engravings.push({ uid: 'ov1', id: 'overload', state: 'active', progress: 0 });
  const ctxC = createCombatSession({ state: stateC, data, mobId: 'curse_mass', rng: () => 0.99 });
  ctxC.combat.enemy.hp = 1;
  useCombatSkill(ctxC, 'bolt');
  assert.equal(ctxC.combat.outcome, 'victory');
  assert.equal(stateC.inventoryGear[0].engravings[0].state, 'overcome', 'Curse Mass kill must immediately overcome 1 active curse');

  // 3. Mimic Greed uses unified 'ambush' primary table (10% gear / 5% engraving / 85% none)
  for (const [rollVal, expectedKind] of [
    [0.05, 'gear'],
    [0.12, 'engraving'],
    [0.99, null],
  ]) {
    const stateM = createInitialState(data);
    const ctxM = createCombatSession({ state: stateM, data, mobId: 'mimic_greed', rng: () => rollVal });
    ctxM.combat.enemy.hp = 1;
    useCombatSkill(ctxM, 'bolt');
    assert.equal(ctxM.combat.outcome, 'victory');
    if (expectedKind) {
      assert.equal(stateM.unidentifiedRelics.length, 1);
      assert.equal(stateM.unidentifiedRelics[0].source, 'ambush');
      assert.equal(stateM.unidentifiedRelics[0].kind, expectedKind);
    } else {
      assert.equal(stateM.unidentifiedRelics.length, 0);
    }
  }
});

test('All Stage 2+ random events resolve cleanly and Whisper Statue quiz rewards correct answer', () => {
  assert.ok(data.events.length >= 15, 'Catalog has at least 15 random events (25 in Stage 4)');
  const state = createInitialState(data);
  const fState = getFloorState(state, 'B2F');

  for (const evt of data.events) {
    const res = resolveDungeonEvent({
      eventId: evt.id,
      state,
      data,
      floorState: fState,
      tileKey: '5,5',
      rng: () => 0.1,
    });
    assert.equal(res.type, 'modal', `Event ${evt.id} must resolve to a modal`);
    assert.ok(res.choices.length >= 1, `Event ${evt.id} must have choices`);
  }

  // Answer Whisper Statue quiz correctly -> gold +50, shards +20, +1 unidentified relic
  const goldBefore = state.gold;
  const quiz = resolveDungeonEvent({
    eventId: 'evt_whisper_statue',
    state,
    data,
    floorState: fState,
    tileKey: '6,6',
  });
  quiz.choices[0].action();
  assert.equal(state.gold, goldBefore + 50);
  assert.equal(state.unidentifiedRelics.length, 1);
});

test('Appraiser identifies relics and Dismantle safely returns socketed engravings', () => {
  const state = createInitialState(data);
  state.gold = 200;
  state.unidentifiedRelics.push(
    { uid: 'r1', kind: 'gear', source: 'normal', floorId: 'B2F', label: '테스트 장비 유물', rolledRarity: '일반' },
    { uid: 'r2', kind: 'engraving', source: 'normal', floorId: 'B2F', label: '테스트 각인 결정', rolledRarity: '고급' }
  );

  const gBefore = state.inventoryGear.length;
  const a1 = appraiseRelic(state, data, 'r1', () => 0.1);
  assert.equal(a1.ok, true);
  assert.equal(state.inventoryGear.length, gBefore + 1);

  const eBefore = state.engravingsBag.length;
  const a2 = appraiseRelic(state, data, 'r2', () => 0.1);
  assert.equal(a2.ok, true);
  assert.equal(state.engravingsBag.length, eBefore + 1);

  // Equipped gear cannot be dismantled
  const eqFail = dismantleGear(state, data, state.equipped.weapon);
  assert.equal(eqFail.ok, false);
  assert.equal(eqFail.reason, 'equipped');

  // Put an engraving inside the newly appraised unequipped gear and dismantle -> engraving safely returned!
  const spareGear = state.inventoryGear[state.inventoryGear.length - 1];
  spareGear.engravings.push({ uid: 'safe_eng', id: 'overload', state: 'overcome', progress: 15 });
  const bagBefore = state.engravingsBag.length;
  const disRes = dismantleGear(state, data, spareGear.uid);
  assert.equal(disRes.ok, true);
  assert.equal(disRes.returnedEngravings, 1);
  assert.equal(state.engravingsBag.length, bagBefore + 1);
  assert.ok(state.engravingsBag.some((e) => e.uid === 'safe_eng'));
});

test('Detailed stats breakdown matches effective stats identically', () => {
  const state = createInitialState(data);
  state.lv = 3;
  const bd = getDetailedStatsBreakdown(state, data);
  const eff = getEffectiveStats(state, data);
  assert.deepEqual(bd.final, eff);
  assert.equal(bd.base.maxHp + bd.growth.maxHp + bd.gearBonus.maxHp, eff.maxHp);
  assert.equal(bd.base.atk + bd.growth.atk + bd.gearBonus.atk, eff.atk);
});
