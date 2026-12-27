import test from 'node:test';
import assert from 'node:assert/strict';

import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION, createLegacyState, getFloorState } from '../src/engine/state.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  applyPlayerDamage,
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  fleeCombat,
  useCombatSkill,
} from '../src/engine/combat.js';
import { equipSkillToSlot, learnSkill, useSkillBook } from '../src/engine/library.js';
import { createSaveManager, decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { findPathAStar, getLinkState, resolveFloorTileEvent, stepAlongPath } from '../src/engine/dungeon.js';
import { purifyEngraving, restInTown, synthesizeMutation } from '../src/engine/workshop.js';

const data = await loadGameData();

test('Stage 9 data contains 103 gears (97+6 mythic), 44 engravings (24 cursed + 12 common + 8 mutated), and 56 skills', () => {
  const cursedEngs = data.engravings.filter((e) => !e.mutated && e.tier !== 'common');
  const commonEngs = data.engravings.filter((e) => e.tier === 'common');
  const mutEngs = data.engravings.filter((e) => e.mutated);
  assert.equal(cursedEngs.length, 24, '24 base cursed engravings');
  assert.equal(commonEngs.length, 12, '12 basic common engravings');
  assert.equal(mutEngs.length, 8, '8 hidden mutations');
  assert.equal(data.mutationRecipes.length, 8);
  assert.equal(data.gears.length, 103);
  assert.equal(data.skills.length, 56);
});

test('Stage 1 engravings (glass_cannon, unstable_amp, counter_barrier, mana_siphon) work via EventBus', () => {
  // 1. counter_barrier: DEF -6 curse + player shield break counter-attack + calc +20
  const state1 = createLegacyState(data);
  const baseDef = getEffectiveStats(state1, data).def;
  state1.inventoryGear[1].engravings.push({
    uid: 'cb1',
    id: 'counter_barrier',
    state: 'active',
    progress: 0,
  });
  assert.equal(getEffectiveStats(state1, data).def, baseDef - 6, 'counter_barrier applies fixed DEF -6');

  const ctx1 = createCombatSession({ state: state1, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx1.combat.shield = 10;
  ctx1.combat.calcGauge = 10;
  const enemyHpBefore = ctx1.combat.enemy.hp;
  applyPlayerDamage(ctx1, 20, 'external_attack', 0);
  assert.ok(ctx1.combat.enemy.hp < enemyHpBefore, 'counter_barrier must counter-attack when player shield breaks');

  // 2. unstable_amp: non-crit drains MP -4
  const state2 = createLegacyState(data);
  state2.inventoryGear[0].engravings.push({
    uid: 'ua1',
    id: 'unstable_amp',
    state: 'active',
    progress: 0,
  });
  state2.mp = 30;
  const ctx2 = createCombatSession({ state: state2, data, mobId: 'goblin_raider', rng: () => 0.99 });
  dealEnemyDamage(ctx2, 20, { kind: 'magic', label: '비치명타 테스트' }, 0);
  assert.equal(state2.mp, 26, 'non-crit hit with active unstable_amp drains MP -4');

  // 3. mana_siphon: suppresses turn-start MP regen AND restores MP+15 / HP+8 on kill
  const state3 = createLegacyState(data);
  state3.inventoryGear[0].engravings.push({
    uid: 'ms1',
    id: 'mana_siphon',
    state: 'active',
    progress: 0,
  });
  state3.hp = 50;
  state3.mp = 20;
  const ctx3 = createCombatSession({ state: state3, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx3.combat.shield = 50;
  endPlayerTurn(ctx3);
  assert.equal(state3.mp, 20, 'active mana_siphon suppresses natural turn-start MP regen');

  ctx3.combat.enemy.hp = 1;
  useCombatSkill(ctx3, 'bolt'); // spends 4 MP -> 16, then +8 +15 = 39
  assert.equal(ctx3.combat.outcome, 'victory');
  assert.equal(state3.hp, 58);
  assert.equal(state3.mp, 39);
  assert.equal(state3.winStreak, 1);

  restInTown(state3, data);
  assert.equal(state3.winStreak, 0);

  // 4. glass_cannon
  const state4 = createLegacyState(data);
  state4.inventoryGear[0].engravings.push({
    uid: 'gc1',
    id: 'glass_cannon',
    state: 'active',
    progress: 0,
  });
  assert.ok(Math.abs(getEffectiveStats(state4, data).dmgTakenMult - 1.25) < 1e-9);
  const ctx4 = createCombatSession({ state: state4, data, mobId: 'goblin_raider', rng: () => 0.99 });
  ctx4.combat.enemy.hp = 1;
  useCombatSkill(ctx4, 'bolt');
  assert.equal(state4.inventoryGear[0].engravings[0].progress, 1);
});

test('taboo_greed blocks flee while active, allows flee after force purification', () => {
  const state = createLegacyState(data);
  state.inventoryGear[0].engravings.push({
    uid: 'tg1',
    id: 'taboo_greed',
    state: 'active',
    progress: 0,
  });

  const ctx1 = createCombatSession({ state, data, mobId: 'goblin_raider' });
  const fleeBlocked = fleeCombat(ctx1);
  assert.equal(fleeBlocked.fled, false);
  assert.equal(fleeBlocked.reason, 'taboo_greed');

  const pRes = purifyEngraving(state, data, 'tg1');
  assert.equal(pRes.ok, true);
  assert.equal(state.inventoryGear[0].engravings[0].state, 'purified');
  const fleeAllowed = fleeCombat(ctx1);
  assert.equal(fleeAllowed.fled, true);
});

test('Hidden mutation synthesis combines overload + pain_circuit into mut_perpetual', () => {
  const state = createLegacyState(data);
  state.engravingsBag.push(
    { uid: 'e_ov', id: 'overload', state: 'active', progress: 0 },
    { uid: 'e_pc', id: 'pain_circuit', state: 'active', progress: 0 }
  );
  const res = synthesizeMutation(state, data, 0);
  assert.equal(res.ok, true);
  assert.equal(res.resultId, 'mut_perpetual');
  assert.ok(state.engravingsBag.some((e) => e.id === 'mut_perpetual' && e.state === 'overcome'));
});

test('Town Library unlocks skills, swaps 4-slot deck without duplicates, and combat uses new skills', () => {
  const state = createLegacyState(data);
  state.shards = 50;

  // venom_needle is book-only even with sufficient funds.
  const blockedRes = learnSkill(state, data, 'venom_needle');
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.reason, 'use_skill_book');
  assert.equal(state.shards, 50);

  state.skillBooks.push('venom_needle');
  const learnRes = useSkillBook(state, data, 'venom_needle');
  assert.equal(learnRes.ok, true);
  assert.equal(state.shards, 50);
  assert.ok(state.unlockedSkills.includes('venom_needle'));

  const eqRes = equipSkillToSlot(state, data, 0, 'venom_needle');
  assert.equal(eqRes.ok, true);
  assert.equal(state.equippedSkills[0], 'venom_needle');
  assert.equal(new Set(state.equippedSkills).size, 4, 'no duplicate skills in loadout');

  equipSkillToSlot(state, data, 1, 'venom_needle');
  assert.equal(state.equippedSkills[1], 'venom_needle');
  assert.equal(state.equippedSkills[0], 'shield');

  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  const castRes = useCombatSkill(ctx, 'venom_needle');
  assert.equal(castRes.ok, true);
  assert.equal(ctx.combat.enemy.poison, 3);

  const unequippedCast = useCombatSkill(ctx, 'bolt');
  assert.equal(unequippedCast.ok, false);
  assert.equal(unequippedCast.reason, 'not_equipped');
});

test('SaveManager handles blocked localStorage without throwing and migrates a v2 save to the current version', () => {
  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError: localStorage disabled in content://');
    },
    setItem() {
      throw new Error('SecurityError: localStorage disabled in content://');
    },
    removeItem() {
      throw new Error('SecurityError: localStorage disabled in content://');
    },
  };

  const sm = createSaveManager({ storage: brokenStorage, data });
  const state = createLegacyState(data);
  state.gold = 321;
  state.equippedSkills = ['focus_pulse', 'shield', 'blade', 'burst'];

  const saveRes = sm.save(state);
  assert.equal(saveRes.ok, false);
  assert.equal(saveRes.fallback, 'memory');
  assert.equal(sm.getStatus().storageAvailable, false);
  assert.equal(sm.getStatus().saveVersion, CURRENT_SAVE_VERSION);

  const loadRes = sm.load();
  assert.equal(loadRes.ok, true);
  assert.equal(loadRes.source, 'memory');
  assert.equal(loadRes.state.gold, 321);

  const code = encodeSaveCode(state);
  const decoded = decodeSaveCode(code, data);
  assert.equal(decoded.saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(decoded.gold, 321);
  assert.deepEqual(decoded.equippedSkills, ['focus_pulse', 'shield', 'blade', 'burst']);

  // Legacy v2 save migrates cleanly with all 11 procedural zones + Codex rewards + stepFeed
  const legacyV2Json = JSON.stringify({
    saveVersion: 2,
    tab: 'workshop',
    lv: 2,
    gold: 150,
    hp: 65,
    mp: 40,
  });
  const migrated = decodeSaveCode(legacyV2Json, data);
  assert.equal(migrated.saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(migrated.view, 'town');
  assert.equal(migrated.townFacility, 'workshop');
  assert.equal(migrated.gearSlotFilter, 'all');
  assert.ok(migrated.codex && typeof migrated.codex.claimedRewards === 'object');
  assert.ok(Array.isArray(migrated.stepFeed));
  assert.equal(migrated.exDepth, 1);
  assert.equal(migrated.floorStates.B1F.layout.map.length, 6);
  assert.ok(Array.isArray(migrated.floorStates.B1F.layout.links));
  for (const fId of ['B2F', 'B3F', 'B4F', 'B5F', 'B6F', 'B7F', 'B8F', 'B9F', 'B10F', 'EX']) {
    assert.equal(migrated.floorStates[fId].layout.map.length, 7, `${fId} migrated map height is 7`);
    assert.ok(Array.isArray(migrated.floorStates[fId].layout.links), `${fId} migrated layout has links`);
  }
});

test('A* pathfinding reaches procedural lever L, unlocks shortcut gate link, and steps along links', () => {
  const state = createLegacyState(data);
  const fState = getFloorState(state, 'B1F');
  const map = fState.layout.map;

  let leverPos = null;
  for (let y = 0; y < map.length; y += 1) {
    for (let x = 0; x < map[0].length; x += 1) {
      if (map[y][x] === 'L') leverPos = { x, y };
    }
  }
  assert.ok(leverPos, 'procedural B1F layout must contain lever L');

  const gateLink = fState.layout.links.find((l) => l.gate);
  assert.ok(gateLink, 'procedural B1F layout must contain one gated shortcut link');
  const [ax, ay] = gateLink.a.split(',').map(Number);
  const [bx, by] = gateLink.b.split(',').map(Number);

  const pathToLever = findPathAStar(
    state,
    fState.layout,
    fState.playerPos.x,
    fState.playerPos.y,
    leverPos.x,
    leverPos.y,
    { ignoreFog: true }
  );
  assert.ok(Array.isArray(pathToLever) && pathToLever.length > 0, 'lever L must be reachable via A*');

  assert.equal(
    getLinkState(state, fState.layout, ax, ay, bx, by),
    'locked',
    'closed shortcut link starts locked'
  );

  const leverRes = resolveFloorTileEvent({ state, data, floorId: 'B1F', tile: 'L', x: leverPos.x, y: leverPos.y });
  assert.equal(leverRes.type, 'message');
  assert.equal(fState.flags.gateOpen, true);
  assert.equal(
    getLinkState(state, fState.layout, ax, ay, bx, by),
    'open',
    'opened shortcut link becomes open'
  );

  const gatePath = findPathAStar(state, fState.layout, ax, ay, bx, by, { ignoreFog: true });
  assert.ok(Array.isArray(gatePath) && gatePath.length === 1, 'opened shortcut link has path length 1');

  const walk = stepAlongPath(state, fState.layout, pathToLever);
  assert.equal(walk.moved, true);
});
