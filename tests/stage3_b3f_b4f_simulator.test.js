import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { generateFloorLayout } from '../src/engine/mapGenerator.js';
import { findPathAStar } from '../src/engine/dungeon.js';
import {
  applyPlayerDamage,
  createCombatSession,
  endPlayerTurn,
  useCombatSkill,
} from '../src/engine/combat.js';
import { runBalanceSimulation } from '../src/engine/simulator.js';
import { synthesizeMutation } from '../src/engine/workshop.js';

const data = await loadGameData();

test('B3F Reactor & B4F Frozen Vault procedural maps vary across seeds and guarantee 100% A* reachability', () => {
  const b3Sigs = new Set();
  const b4Sigs = new Set();

  for (let i = 0; i < 10; i += 1) {
    const seed = 3000 + i * 131;
    const b3 = generateFloorLayout('B3F', seed);
    const b4 = generateFloorLayout('B4F', seed);

    assert.equal(b3.width, 7);
    assert.equal(b3.height, 7);
    assert.equal(b4.width, 7);
    assert.equal(b4.height, 7);
    assert.ok(Object.keys(b3.zoneTiles).length >= 5, 'B3F must include Overvolt Conduit rooms');
    assert.ok(Object.keys(b4.zoneTiles).length >= 6, 'B4F must include Cryo-Frost Sanctum rooms');

    b3Sigs.add(b3.map.join('|'));
    b4Sigs.add(b4.map.join('|'));

    for (const layout of [b3, b4]) {
      const st = createInitialState(data);
      st.floorStates[layout.floorId].layout = layout;
      let bossPos = null;
      for (let y = 0; y < layout.height; y += 1) {
        for (let x = 0; x < layout.width; x += 1) {
          if (layout.map[y][x] === 'B') bossPos = { x, y };
        }
      }
      assert.ok(bossPos);
      const path = findPathAStar(st, layout, layout.spawnPos.x, layout.spawnPos.y, bossPos.x, bossPos.y, {
        ignoreFog: true,
      });
      assert.ok(path && path.length > 0, `${layout.floorId} boss must be reachable via A*`);
    }
  }

  assert.ok(b3Sigs.size >= 6, 'B3F generates varied procedural layouts');
  assert.ok(b4Sigs.size >= 6, 'B4F generates varied procedural layouts');
});

test('B3F 3-turn MP evaporation deals dot without breaking concentration, and Prototype-03 calc gauge is disrupted by disrupt_ray & crits', () => {
  const state = createInitialState(data);
  state.unlockedSkills.push('spark_tap', 'disrupt_ray');
  state.equippedSkills = ['spark_tap', 'shield', 'disrupt_ray', 'burst'];
  state.mp = 40;

  const ctx = createCombatSession({
    state,
    data,
    mobId: 'boss_proto03',
    floorId: 'B3F',
    rng: () => 0.99,
  });

  // Jump to turn 3 to test 3-turn MP evaporation
  ctx.combat.turn = 3;
  ctx.combat.calcGauge = 70;
  ctx.combat.shield = 90; // block boss attack

  // Cast disrupt_ray against Prototype-03 (boss calc 60 -> drains 30 once/turn -> 30!)
  ctx.combat.enemy.calcGauge = 60;
  useCombatSkill(ctx, 'disrupt_ray');
  assert.equal(ctx.combat.enemy.calcGauge, 30, 'disrupt_ray must drain 30 calcGauge from Prototype-03');
  // 2nd cast same turn does not drain enemy calc again
  useCombatSkill(ctx, 'disrupt_ray');
  assert.equal(ctx.combat.enemy.calcGauge, 30, 'disrupt_ray drains enemy calc only once per turn');

  // Cast spark_tap (0 MP cost, +10 MP restore!)
  ctx.combat.ap = 1;
  const mpBeforeSpark = state.mp;
  useCombatSkill(ctx, 'spark_tap');
  assert.equal(state.mp, mpBeforeSpark + 10, 'spark_tap costs 0 MP and restores +10 MP');

  const gaugeBeforeEnd = ctx.combat.calcGauge;
  endPlayerTurn(ctx);
  // Turn 3 MP evaporation dealt 10 dot damage -> MUST NOT break concentration!
  assert.equal(ctx.combat.calcGauge, gaugeBeforeEnd, 'B3F 3-turn overvolt dot must NOT break concentration');
  assert.equal(ctx.combat.disruptedTurns, 0);
});

test('B4F AP=0 Chill freezes at 3 stacks, coat_cryo gives immunity, Ice Golem 2-hit shell stripped by triple_dart, and Glacia freezes 1 skill slot', () => {
  // 1. B4F 2 consecutive AP=0 turns -> 3rd chill stack -> Freeze -> next turn AP 1 (from base 2)!
  const state1 = createInitialState(data);
  const ctx1 = createCombatSession({
    state: state1,
    data,
    mobId: 'frost_skeleton',
    floorId: 'B4F',
    rng: () => 0.99,
  });
  ctx1.combat.shield = 120;
  ctx1.combat.playerChill = 2;
  ctx1.combat.ap = 0; // 1st AP=0 end: warning only, chill stays 2
  endPlayerTurn(ctx1);
  assert.equal(ctx1.combat.playerChill, 2, 'single AP=0 end does not add B4F field chill');
  assert.equal(ctx1.combat.cryoEmptyTurns, 1);
  ctx1.combat.shield = 120;
  ctx1.combat.ap = 0; // 2nd consecutive AP=0 end -> 3rd chill stack -> Freeze!
  endPlayerTurn(ctx1);
  assert.equal(ctx1.combat.playerChill, 0, 'chill resets after triggering Freeze');
  assert.equal(ctx1.combat.ap, 1, 'Freeze reduces next turn AP from 2 to 1');

  // 2. coat_cryo blocks chill completely
  const state2 = createInitialState(data);
  state2.inventoryGear.push({ uid: 'gcryo', id: 'coat_cryo', extraSlots: 0, engravings: [] });
  state2.equipped.armor = 'gcryo';
  const ctx2 = createCombatSession({
    state: state2,
    data,
    mobId: 'frost_skeleton',
    floorId: 'B4F',
    rng: () => 0.99,
  });
  ctx2.combat.shield = 120;
  ctx2.combat.ap = 0;
  endPlayerTurn(ctx2);
  ctx2.combat.shield = 120;
  ctx2.combat.ap = 0;
  endPlayerTurn(ctx2);
  assert.equal(ctx2.combat.playerChill, 0, 'coat_cryo grants complete chill immunity');

  // 3. Ice Golem 2-hit shell stripped in ONE cast of triple_dart (3 hits)
  const state3 = createInitialState(data);
  state3.unlockedSkills.push('triple_dart');
  state3.equippedSkills = ['triple_dart', 'shield', 'blade', 'burst'];
  const ctx3 = createCombatSession({
    state: state3,
    data,
    mobId: 'ice_golem',
    floorId: 'B4F',
    rng: () => 0.99,
  });
  assert.equal(ctx3.combat.enemy.iceShell, 2);
  const golemHpBefore = ctx3.combat.enemy.hp;
  useCombatSkill(ctx3, 'triple_dart');
  assert.equal(ctx3.combat.enemy.iceShell, 0, 'triple_dart 3 hits must strip all 2 Ice Shell stacks');
  assert.ok(ctx3.combat.enemy.hp < golemHpBefore - 2, 'first 2 hits deal 1 each, 3rd hit deals normal damage');

  // 4. Glacia freezes 1 equipped skill slot on freeze_slot intent
  const state4 = createInitialState(data);
  const ctx4 = createCombatSession({
    state: state4,
    data,
    mobId: 'boss_glacia',
    floorId: 'B4F',
    rng: () => 0.0, // picks index 0 ('bolt') to freeze
  });
  ctx4.combat.shield = 120;
  ctx4.combat.enemy.turnIdx = 1; // freeze_slot intent
  endPlayerTurn(ctx4);
  assert.equal(ctx4.combat.frozenSkillId, 'bolt');
  const blockedCast = useCombatSkill(ctx4, 'bolt');
  assert.equal(blockedCast.ok, false);
  assert.equal(blockedCast.reason, 'frozen');
});

test('Stage 3 build explosion synergies: vestment_blood, mut_reflect_citadel, mut_infinite_core, mad_chain, and charm_phase', () => {
  const state = createInitialState(data);
  state.inventoryGear.push(
    { uid: 'gvb', id: 'vestment_blood', extraSlots: 3, engravings: [] },
    { uid: 'gcp', id: 'charm_phase', extraSlots: 1, engravings: [] }
  );
  state.equipped.armor = 'gvb';
  state.equipped.acc1 = 'gcp';

  // Synthesize ★ Infinite Loop Core & ★ Reflect Citadel
  state.engravingsBag.push(
    { uid: 'ms', id: 'mana_siphon', state: 'active', progress: 0 },
    { uid: 'rc', id: 'runaway_chant', state: 'active', progress: 0 },
    { uid: 'cb', id: 'counter_barrier', state: 'active', progress: 0 },
    { uid: 'ip', id: 'iron_price', state: 'active', progress: 0 }
  );
  const syn1 = synthesizeMutation(state, data, 4); // mut_infinite_core
  const syn2 = synthesizeMutation(state, data, 5); // mut_reflect_citadel
  assert.equal(syn1.resultId, 'mut_infinite_core');
  assert.equal(syn2.resultId, 'mut_reflect_citadel');

  const infCore = state.engravingsBag.find((e) => e.id === 'mut_infinite_core');
  const refCit = state.engravingsBag.find((e) => e.id === 'mut_reflect_citadel');
  state.inventoryGear.find((g) => g.uid === 'gvb').engravings.push(infCore, refCit);

  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });

  // vestment_blood converts self_curse into 150% shield
  ctx.combat.shield = 0;
  applyPlayerDamage(ctx, 10, 'self_curse', 0);
  assert.equal(ctx.combat.shield, 15, 'vestment_blood grants 150% shield from self_curse');

  // mut_reflect_citadel reflects 100% shield-blocked damage back to enemy
  const eHpBefore = ctx.combat.enemy.hp;
  ctx.combat.shield = 30;
  applyPlayerDamage(ctx, 20, 'external_attack', 0);
  assert.ok(ctx.combat.enemy.hp < eHpBefore, 'mut_reflect_citadel must reflect blocked damage');

  // charm_phase saves player from lethal blow at HP 1 + shield 25
  ctx.combat.shield = 0;
  state.hp = 5;
  applyPlayerDamage(ctx, 80, 'external_attack', 0);
  assert.equal(state.hp, 1, 'charm_phase saves player at HP 1');
  assert.equal(ctx.combat.shield, 25, 'charm_phase grants 25 emergency shield');

  // mut_infinite_core refunds 100% MP & carries 50 calc gauge on Overclock kill!
  ctx.combat.calcGauge = 100;
  ctx.combat.enemy.hp = 5;
  state.mp = 20;
  useCombatSkill(ctx, 'bolt');
  assert.equal(ctx.combat.outcome, 'victory');
  assert.equal(state.carryCalcGauge, 50, 'mut_infinite_core carries 50 calc gauge to next combat');
});

test('1,000-fight balance & trigger stress simulator completes with zero anomalies and MAX_TRIGGER_DEPTH <= 5', () => {
  const report = runBalanceSimulation(data, { totalFights: 1000, baseSeed: 7777 });
  assert.equal(report.totalFights, 1000);
  assert.equal(report.anomalies, 0, 'zero NaN or numerical anomalies across 1,000 fights');
  assert.ok(report.peakTriggerDepth <= 5, 'trigger depth never exceeds MAX_TRIGGER_DEPTH = 5');
  assert.ok(report.totalEvents > 10000, 'simulator must exercise tens of thousands of EventBus hooks');

  // Verify healthy win rates across all floor presets (not unwinnable & not crashing)
  for (const sc of report.scenarios) {
    assert.ok(sc.winRatePct >= 50, `${sc.label} should be reliably winnable (got ${sc.winRatePct}%)`);
    assert.ok(sc.avgTurns >= 1 && sc.avgTurns <= 20, `${sc.label} avg turns ${sc.avgTurns} in sane range`);
  }
});
