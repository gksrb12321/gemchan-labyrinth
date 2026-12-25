import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { calcMitigatedDamage, getEffectiveStats } from '../src/engine/stats.js';
import { EVENT_HOOKS, EventBus, MAX_TRIGGER_DEPTH } from '../src/engine/eventBus.js';
import {
  applyPlayerDamage,
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  useCombatSkill,
} from '../src/engine/combat.js';

const data = await loadGameData();

test('DESIGN.md Lv1 base stats & mitigation formula match specification exactly', () => {
  const state = createInitialState(data);
  // Unequip starting gear to inspect pure Lv1 unarmed stats
  state.equipped = { weapon: null, armor: null, acc1: null, acc2: null };
  const st = getEffectiveStats(state, data);

  assert.equal(st.maxHp, 80);
  assert.equal(st.maxMp, 50);
  assert.equal(st.ap, 2);
  assert.equal(st.atk, 18);
  assert.equal(st.calc, 20);
  assert.equal(st.agi, 12);
  assert.equal(st.def, 8);
  assert.ok(Math.abs(st.critChance - 0.15) < 1e-9);
  assert.ok(Math.abs(st.dodgeChance - 0.06) < 1e-9);

  // Lv1 DEF 8 mitigation: 100 / (100 + 8*2) = 100/116 ≈ 86.2%
  assert.equal(calcMitigatedDamage(100, 8, 1.0), 86);
  // minEffectiveDef = -40 cap check (DEF -999 behaves identical to DEF -40)
  assert.equal(calcMitigatedDamage(20, -999, 1.0), calcMitigatedDamage(20, -40, 1.0));
});

test('Damage tag separation: self_curse, dot, reflect NEVER break concentration', () => {
  const state = createInitialState(data);
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx.combat.calcGauge = 80;
  ctx.combat.shield = 0;

  let selfDamageEvents = 0;
  let takeDamageEvents = 0;
  ctx.bus.on('onSelfDamage', () => {
    selfDamageEvents += 1;
  });
  ctx.bus.on('onTakeDamage', () => {
    takeDamageEvents += 1;
  });

  // 1. self_curse MUST NOT break concentration and MUST fire onSelfDamage
  const rSelf = applyPlayerDamage(ctx, 10, 'self_curse', 0);
  assert.equal(rSelf.hpLoss, 10);
  assert.equal(rSelf.concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 80, 'self_curse must never reduce calcGauge');
  assert.equal(ctx.combat.disruptedTurns, 0, 'self_curse must never apply disrupted state');
  assert.equal(selfDamageEvents, 1);
  assert.equal(takeDamageEvents, 1);

  // 2. dot MUST NOT break concentration
  const rDot = applyPlayerDamage(ctx, 6, 'dot', 0);
  assert.equal(rDot.hpLoss, 6);
  assert.equal(rDot.concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 80, 'dot must never reduce calcGauge');
  assert.equal(ctx.combat.disruptedTurns, 0);

  // 3. reflect MUST NOT break concentration
  const rReflect = applyPlayerDamage(ctx, 12, 'reflect', 0);
  assert.equal(rReflect.hpLoss, 12);
  assert.equal(rReflect.concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 80, 'reflect must never reduce calcGauge');
  assert.equal(ctx.combat.disruptedTurns, 0);

  // 4. Invalid sourceType throws strictly
  assert.throws(() => applyPlayerDamage(ctx, 5, 'mystery_damage', 0));
});

test('Damage tag separation: external_attack breaks concentration ONLY when unguarded HP is lost', () => {
  const state = createInitialState(data);
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx.combat.calcGauge = 70;

  // Fully absorbed by shield -> concentration stays intact
  ctx.combat.shield = 40;
  const rBlocked = applyPlayerDamage(ctx, 15, 'external_attack', 0);
  assert.equal(rBlocked.hpLoss, 0);
  assert.equal(rBlocked.concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 70);
  assert.equal(ctx.combat.disruptedTurns, 0);

  // Shield 0, but guardFocus (위상 결계) active -> HP drops, concentration stays intact
  ctx.combat.shield = 0;
  ctx.combat.guardFocus = true;
  const rGuarded = applyPlayerDamage(ctx, 15, 'external_attack', 0);
  assert.ok(rGuarded.hpLoss > 0);
  assert.equal(rGuarded.concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 70);
  assert.equal(ctx.combat.disruptedTurns, 0);

  // Unprotected external_attack penetrating into HP -> calcGauge -30 and 1-turn disruption!
  const rHit = applyPlayerDamage(ctx, 15, 'external_attack', 0);
  assert.ok(rHit.hpLoss > 0);
  assert.equal(rHit.concentrationBroken, true);
  assert.equal(ctx.combat.calcGauge, 40);
  assert.equal(ctx.combat.disruptedTurns, 1);

  // While disrupted, calcGauge gain is halved (bolt normally +20 -> +10)
  useCombatSkill(ctx, 'bolt');
  assert.equal(ctx.combat.calcGauge, 50);
});

test('overload + pain_circuit combo: turn-end self_curse fuels MP & calcGauge without breaking concentration', () => {
  const state = createInitialState(data);
  state.inventoryGear[0].engravings.push({ uid: 'ov1', id: 'overload', state: 'active', progress: 0 });
  state.inventoryGear[1].engravings.push({ uid: 'pc1', id: 'pain_circuit', state: 'active', progress: 0 });
  state.mp = 20;

  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx.combat.calcGauge = 60;
  // Give a big shield so goblin's external_attack on enemy turn is fully absorbed
  ctx.combat.shield = 50;

  const hpBefore = state.hp;
  endPlayerTurn(ctx);

  // Overload dealt 6% maxHp self_curse -> HP dropped, pain_circuit fired ONCE (+8 MP, +15 calcGauge)
  assert.ok(state.hp < hpBefore, 'overload should deal self_curse HP damage');
  assert.equal(ctx.combat.calcGauge, 75, 'calcGauge should rise from 60 to 75 (never broken by self_curse)');
  assert.equal(ctx.combat.disruptedTurns, 0);
  // MP = 20 + 8 (pain_circuit) + 5 (next turn regen) = 33
  assert.equal(state.mp, 33);
});

test('EventBus enforces all 10 required hooks and MAX_TRIGGER_DEPTH = 5 infinite loop guard', () => {
  assert.equal(MAX_TRIGGER_DEPTH, 5);
  assert.deepEqual(EVENT_HOOKS, [
    'onTurnStart',
    'onSkillCast',
    'onHit',
    'onCrit',
    'onDodge',
    'onTakeDamage',
    'onSelfDamage',
    'onShieldBreak',
    'onKill',
    'onTurnEnd',
  ]);

  let guardEvents = 0;
  const bus = new EventBus({
    maxTriggerDepth: MAX_TRIGGER_DEPTH,
    onLoopGuard: () => {
      guardEvents += 1;
    },
  });

  const observedDepths = [];
  bus.on('onHit', (payload, meta) => {
    observedDepths.push(meta.triggerDepth);
    // Deliberately attempt infinite recursion!
    meta.bus.emit('onHit', payload, meta.nextDepth);
  });

  const res = bus.emit('onHit', { test: true }, 0);
  assert.equal(res.blocked, false);
  assert.deepEqual(observedDepths, [0, 1, 2, 3, 4, 5], 'must execute depths 0..5 and stop at depth 6');
  assert.equal(bus.loopGuardHits, 1);
  assert.equal(guardEvents, 1);
});

test('Live combat session stops adversarial infinite damage-trigger loop via MAX_TRIGGER_DEPTH = 5', () => {
  const state = createInitialState(data);
  state.hp = 80;
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });

  // Register adversarial loop: onSelfDamage triggers another self_curse hit!
  ctx.bus.on('onSelfDamage', (_payload, meta) => {
    applyPlayerDamage(ctx, 1, 'self_curse', meta.nextDepth);
  });

  applyPlayerDamage(ctx, 1, 'self_curse', 0);

  assert.ok(ctx.bus.loopGuardHits >= 1, 'loop guard must trigger on recursive damage');
  assert.ok(
    ctx.combat.log.some((entry) => entry.msg.includes('루프 차단기')),
    'combat log must record loop guard halt'
  );
  assert.ok(state.hp > 70, 'player HP must not be drained infinitely');
});

test('Magic reflection triggers reflect tag damage and preserves concentration', () => {
  const state = createInitialState(data);
  const ctx = createCombatSession({ state, data, mobId: 'mirror_slime', rng: () => 0.99 });
  ctx.combat.enemy.reflect = true;
  ctx.combat.calcGauge = 65;

  const hpBefore = state.hp;
  const res = dealEnemyDamage(ctx, 20, { kind: 'magic', label: '마력탄' }, 0);
  assert.ok(res.reflected > 0);
  assert.ok(state.hp < hpBefore);
  assert.equal(ctx.combat.calcGauge, 65, 'reflect damage must not disrupt concentration');
  assert.equal(ctx.combat.disruptedTurns, 0);
});

test('All 10 EventBus hooks fire across a combat flow (including onDodge & onSkillCast)', () => {
  const state = createInitialState(data);
  state.inventoryGear[0].engravings.push({ uid: 'ov', id: 'overload', state: 'active', progress: 0 });
  state.inventoryGear[1].engravings.push({ uid: 'ws', id: 'wraith_step', state: 'active', progress: 0 });

  // rng returns 0.0 -> guarantees crit & guarantees dodge!
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.0 });
  const fired = new Set();
  for (const hook of EVENT_HOOKS) {
    ctx.bus.on(hook, () => fired.add(hook));
  }

  // Trigger onShieldBreak on enemy
  ctx.combat.enemy.shield = 5;
  useCombatSkill(ctx, 'blade'); // triggers onSkillCast, onShieldBreak, onHit, onCrit

  // End turn -> triggers onTurnEnd, overload -> onSelfDamage + onTakeDamage, enemy attack -> onDodge -> next turn onTurnStart
  endPlayerTurn(ctx);

  // Finish enemy -> triggers onKill
  ctx.combat.enemy.hp = 1;
  useCombatSkill(ctx, 'bolt');

  for (const hook of EVENT_HOOKS) {
    assert.ok(fired.has(hook), `Expected EventBus hook '${hook}' to fire`);
  }
});
