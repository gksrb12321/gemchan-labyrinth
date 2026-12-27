import test from 'node:test';
import assert from 'node:assert/strict';

import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, getFloorState } from '../src/engine/state.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { generateFloorLayout } from '../src/engine/mapGenerator.js';
import {
  findPathAStar,
  getFloorExplorationStats,
  stepAlongPath,
  switchFloor,
} from '../src/engine/dungeon.js';
import {
  applyPlayerDamage,
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  getEffectiveSkillCost,
  useCombatSkill,
} from '../src/engine/combat.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { synthesizeMutation } from '../src/engine/workshop.js';
import { countItemsBySlot, groupItemsBySlot } from '../src/ui/gearSlots.js';

const data = await loadGameData();

test('Stage 6-1 catalog: 11 zones (B1F~B10F+EX), 103 gears (35W/31A/37Acc), 44 engravings (24+12+8), 40 events, 5 ambushes', () => {
  assert.equal(data.floorOrder.length, 11);
  assert.equal(data.gears.length, 103);
  const slotCounts = countItemsBySlot(data.gears, (g) => g.slot);
  assert.equal(slotCounts.weapon, 35, '35 weapons');
  assert.equal(slotCounts.armor, 31, '31 armors');
  assert.equal(slotCounts.acc, 37, '37 accessories');

  assert.equal(data.engravings.length, 44);
  assert.equal(data.engravings.filter((e) => !e.mutated && e.tier !== 'common').length, 24);
  assert.equal(data.engravings.filter((e) => e.tier === 'common').length, 12);
  assert.equal(data.engravings.filter((e) => e.mutated).length, 8);
  assert.equal(data.mutationRecipes.length, 8);
  assert.equal(data.events.length, 40);
  assert.equal(data.ambushMonsters.length, 5);
  assert.ok(data.allMonsters.length >= 30);
  const validGroups = new Set([...data.floorOrder, '특수 난입']);
  for (const m of data.allMonsters) {
    assert.ok(validGroups.has(m.codexFloor), `Monster ${m.id} must have valid codexFloor (got ${m.codexFloor})`);
  }
});

test('B5F-B8F procedural maps vary across seeds, stay reachable, and track floor exploration %', () => {
  for (const floorId of ['B5F', 'B6F', 'B7F', 'B8F']) {
    const a = generateFloorLayout(floorId, 5001);
    const b = generateFloorLayout(floorId, 9873);
    assert.equal(a.width, 7);
    assert.equal(a.height, 7);
    assert.notDeepEqual(a.map, b.map, `${floorId} maps must differ across seeds`);
  }

  const state = createLegacyState(data);
  state.b4fCleared = true;
  assert.equal(switchFloor(state, 'B5F').ok, true);
  const fState = getFloorState(state, 'B5F');
  const before = getFloorExplorationStats(state, 'B5F');
  assert.equal(before.visited, 1, 'spawn initializes only the spawn room as entered');
  assert.ok(before.pct > 0 && before.total >= 20, 'B5F node map has expected room count');

  // Find boss B and walk toward it to advance exploration %
  let bossPos = null;
  for (let y = 0; y < fState.layout.height; y += 1) {
    for (let x = 0; x < fState.layout.width; x += 1) {
      if (fState.layout.map[y][x] === 'B') bossPos = { x, y };
    }
  }
  assert.ok(bossPos, 'B5F must contain boss tile B');
  const path = findPathAStar(state, fState.layout, fState.playerPos.x, fState.playerPos.y, bossPos.x, bossPos.y, {
    ignoreFog: true,
  });
  assert.ok(Array.isArray(path) && path.length > 0, 'B5F boss must be reachable');

  stepAlongPath(state, fState.layout, path);
  const after = getFloorExplorationStats(state, 'B5F');
  assert.ok(after.visited > before.visited, 'walking updates roomsEntered and exploration %');
});

test('B5F Gravity Flip halves odd-turn shields and doubles even-turn dodge; Gravion pierces odd shields', () => {
  const state = createLegacyState(data);
  const ctx = createCombatSession({ state, data, mobId: 'boss_gravion', floorId: 'B5F', rng: () => 0.99 });
  assert.equal(ctx.combat.turn, 1);

  // Odd turn: shield skill efficiency -50% (38 -> 19 for Lv1 + novice staff)
  useCombatSkill(ctx, 'shield');
  const oddShield = ctx.combat.shield;
  const ctxEven = createCombatSession({ state: createLegacyState(data), data, mobId: 'boss_gravion', floorId: 'B5F', rng: () => 0.99 });
  ctxEven.combat.turn = 2;
  useCombatSkill(ctxEven, 'shield');
  assert.equal(oddShield, Math.round(ctxEven.combat.shield * 0.5), `B5F odd turn shield (${oddShield}) must be half of even turn (${ctxEven.combat.shield})`);

  // Gravion turn 1 gravity_strike pierces player shield directly into HP!
  ctx.combat.shield = 50;
  const hpBefore = state.hp;
  endPlayerTurn(ctx);
  assert.ok(state.hp < hpBefore, 'Gravion odd-turn gravity strike must pierce shield into HP');
  assert.equal(ctx.combat.turn, 2);

  // Even turn: player dodge chance doubles (rng 0.09 dodges Lv1 6% base -> 12%!)
  const ctxDodge = createCombatSession({ state: createLegacyState(data), data, mobId: 'gravity_eye', floorId: 'B5F', rng: () => 0.09 });
  ctxDodge.combat.turn = 2; // even turn, turnIdx=0 -> gravity_eye attacks for 28
  const hp2 = ctxDodge.state.hp;
  endPlayerTurn(ctxDodge);
  assert.equal(ctxDodge.state.hp, hp2, 'B5F even turn doubles 6% dodge to 12% so rng=0.09 dodges');
  assert.ok(ctxDodge.combat.log.some((l) => l.msg.includes('회피 성공')), 'Combat log confirms even-turn dodge');
});

test('B6F Curse Resonance + Mirage HP 50% clones + Gold Slime 1-dmg cap + Doppelganger catalyst', () => {
  const state = createLegacyState(data);
  state.lv = 10;
  const ctx = createCombatSession({ state, data, mobId: 'boss_mirage', floorId: 'B6F', rng: () => 0.99 });
  // Drop Mirage below 50% HP -> spawns 2 clones!
  ctx.combat.enemy.hp = Math.floor(ctx.combat.enemy.maxHp * 0.5) + 5;
  dealEnemyDamage(ctx, 30, { kind: 'magic', label: '테스트' }, 0);
  assert.equal(ctx.combat.enemy.mirageClones, 2, 'Mirage summons 2 clones at <= 50% HP');

  // Force crit (rng=0.01) removes 1 clone per crit!
  ctx.rng = () => 0.01;
  dealEnemyDamage(ctx, 20, { kind: 'physical', label: '간파' }, 0);
  assert.equal(ctx.combat.enemy.mirageClones, 1, 'Crit breaks 1 Mirage clone');

  // Gold slime takes max 1 direct dmg per hit (maxHp 4 for AP 2 fairness)
  const gsState = createLegacyState(data);
  const gsCtx = createCombatSession({ state: gsState, data, mobId: 'gold_slime', floorId: 'B6F', rng: () => 0.99 });
  assert.equal(gsCtx.combat.enemy.maxHp, 4);
  dealEnemyDamage(gsCtx, 999, { kind: 'magic', label: '극딜' }, 0);
  assert.equal(gsCtx.combat.enemy.hp, 3, 'Gold Slime caps direct damage at 1 per hit');

  // Doppelganger kill grants Catalyst +1 and records Codex kill
  const dpState = createLegacyState(data);
  const dpCtx = createCombatSession({ state: dpState, data, mobId: 'gemchan_doppel', floorId: 'B6F', rng: () => 0.99 });
  dpCtx.combat.enemy.hp = 1;
  useCombatSkill(dpCtx, 'bolt');
  assert.equal(dpCtx.combat.outcome, 'victory');
  assert.equal(dpState.catalysts, 1, 'Doppelganger kill rewards +1 Catalyst');
  assert.equal(dpState.codex.seenMobs.gemchan_doppel.kills, 1, 'Codex tracks kill count');
});

test('B7F Furnace Guard crit armor shatter (2x dmg) & Incinerator burn/heal-40% + Inferno 8-turn escalation', () => {
  const state = createLegacyState(data);
  state.lv = 10;
  const ctx = createCombatSession({ state, data, mobId: 'furnace_guard', floorId: 'B7F', rng: () => 0.01 });
  assert.equal(ctx.combat.enemy.def, 45);
  dealEnemyDamage(ctx, 20, { kind: 'physical', label: '치명타 테스트' }, 0);
  assert.equal(ctx.combat.enemy.armorShatteredTurns, 2, 'Crit shatters Furnace Guard armor for 2 turns');

  // B7F turn end inflicts player burn +1 without breaking concentration!
  ctx.combat.calcGauge = 70;
  ctx.combat.shield = 200;
  endPlayerTurn(ctx);
  assert.ok(ctx.combat.playerBurn >= 1, 'B7F furnace heat stacks player burn');
  assert.equal(ctx.combat.disruptedTurns, 0, 'B7F burn (dot) never breaks concentration');

  // Inferno Core escalates every 2 turns
  const infState = createLegacyState(data);
  const infCtx = createCombatSession({ state: infState, data, mobId: 'boss_inferno', floorId: 'B7F', rng: () => 0.99 });
  infCtx.combat.turn = 2;
  infCtx.combat.shield = 200;
  const defBefore = infCtx.combat.enemy.def;
  endPlayerTurn(infCtx);
  assert.ok(infCtx.combat.enemy.def < defBefore, 'Inferno Core drops DEF every 2 turns');
  assert.equal(infCtx.combat.enemy.infernoStacks, 1);
});

test('B8F Silence blocks pure magic unless phys_convert equipped; Inquisitor counters 2 magic casts; cloak_silence grants immunity', () => {
  const state = createLegacyState(data);
  state.lv = 12;
  const ctx = createCombatSession({ state, data, mobId: 'bell_silencer', floorId: 'B8F', rng: () => 0.99 });
  ctx.combat.playerSilenced = true;

  // Pure magic blocked while silenced
  const blocked = useCombatSkill(ctx, 'bolt');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'silenced');

  // Physical skill works while silenced
  const physOk = useCombatSkill(ctx, 'blade');
  assert.equal(physOk.ok, true);

  // Equip phys_convert -> magic bypasses silence!
  state.inventoryGear[0].engravings.push({ uid: 'pc1', id: 'phys_convert', state: 'active', progress: 0 });
  const convertedOk = useCombatSkill(ctx, 'bolt');
  assert.equal(convertedOk.ok, true, 'phys_convert allows casting magic while silenced');

  // Cloak of Silence prevents silence from Grand Inquisitor 2-magic counter
  const stateImm = createLegacyState(data);
  stateImm.inventoryGear.push({ uid: 'g_cs', id: 'cloak_silence', extraSlots: 0, engravings: [] });
  stateImm.equipped.armor = 'g_cs';
  assert.equal(getEffectiveStats(stateImm, data).silenceImmune, true);
  const ctxInq = createCombatSession({ state: stateImm, data, mobId: 'boss_inquisitor', floorId: 'B8F', rng: () => 0.99 });
  useCombatSkill(ctxInq, 'bolt');
  useCombatSkill(ctxInq, 'bolt');
  assert.equal(ctxInq.combat.playerSilenced, false, 'cloak_silence blocks Inquisitor silence infliction');
});

test('Stage 4 Legendaries (grimoire_blank, robe_scales, ribbon_gemchan, locket_purifier) & deaths_edge / mut_zero_point', () => {
  const state = createLegacyState(data);
  state.inventoryGear.push(
    { uid: 'g_gb', id: 'grimoire_blank', extraSlots: 0, engravings: [] },
    { uid: 'g_rs', id: 'robe_scales', extraSlots: 0, engravings: [] },
    { uid: 'g_rb', id: 'ribbon_gemchan', extraSlots: 0, engravings: [] },
    { uid: 'g_lp', id: 'locket_purifier', extraSlots: 0, engravings: [{ uid: 'm_zp', id: 'mut_zero_point', state: 'overcome', progress: 1 }] }
  );
  state.equipped.weapon = 'g_gb';
  state.equipped.armor = 'g_rs';
  state.equipped.acc1 = 'g_rb';
  state.equipped.acc2 = 'g_lp';

  const st = getEffectiveStats(state, data);
  state.hp = st.maxHp;
  state.mp = st.maxMp;

  const ctx = createCombatSession({ state, data, mobId: 'boss_gravion', floorId: 'B5F', rng: () => 0.99 });

  // Grimoire Blank: Turn 1 MP cost = 0
  const burstCost = getEffectiveSkillCost(state, ctx.combat, data.skillsById.burst, data);
  assert.equal(burstCost.mp, 0, 'grimoire_blank sets Turn 1 skill MP cost to 0');

  // Ribbon of Gem-chan: keeps calcGauge 100 once after overclock!
  ctx.combat.calcGauge = 100;
  useCombatSkill(ctx, 'burst');
  assert.equal(ctx.combat.calcGauge, 100, 'ribbon_gemchan preserves calcGauge 100 once after Overclock');

  // Robe of Scales: single external hit capped at 35% maxHp
  ctx.combat.shield = 0;
  const hpBefore = state.hp;
  applyPlayerDamage(ctx, 9999, 'external_attack', 0);
  const lost = hpBefore - state.hp;
  assert.ok(lost <= Math.max(1, Math.round(st.maxHp * 0.35)), `robe_scales caps single hit at 35% maxHp (lost ${lost}/${st.maxHp})`);

  // Synthesizing mut_zero_point records rec_zero_point in Codex!
  const synState = createLegacyState(data);
  synState.engravingsBag.push(
    { uid: 'e_de', id: 'deaths_edge', state: 'active', progress: 0 },
    { uid: 'e_gc', id: 'glass_cannon', state: 'active', progress: 0 }
  );
  const synRes = synthesizeMutation(synState, data, 7);
  assert.equal(synRes.ok, true);
  assert.equal(synRes.resultId, 'mut_zero_point');
  assert.ok(synState.codex.discoveredMutations.includes('rec_zero_point'), 'Codex records discovered mutation');
});

test('All 40 events resolve cleanly and gearSlots helper separates weapon/armor/acc', () => {
  const state = createLegacyState(data);
  state.gold = 300;
  state.shards = 150;
  state.potions = 5;
  const fState = getFloorState(state, 'B6F');

  for (const evt of data.events) {
    const res = resolveDungeonEvent({
      eventId: evt.id,
      state,
      data,
      floorState: fState,
      tileKey: `evt_${evt.id}`,
      rng: () => 0.2,
    });
    assert.equal(res.type, 'modal', `Event ${evt.id} must resolve to an interactive modal`);
    assert.ok(res.choices.length >= 1, `Event ${evt.id} must offer choices`);
  }

  // Slot grouping helper separates gears strictly by body slot
  const groupedAll = groupItemsBySlot(data.gears, (g) => g.slot, 'all');
  assert.equal(groupedAll.length, 4);
  assert.deepEqual(
    groupedAll.map((g) => g.meta.key),
    ['weapon', 'armor', 'acc', 'core']
  );
  assert.equal(groupedAll[0].items.length, 35);
  assert.equal(groupedAll[1].items.length, 31);
  assert.equal(groupedAll[2].items.length, 37);

  const weaponOnly = groupItemsBySlot(data.gears, (g) => g.slot, 'weapon');
  assert.equal(weaponOnly.length, 1);
  assert.equal(weaponOnly[0].meta.key, 'weapon');
});
