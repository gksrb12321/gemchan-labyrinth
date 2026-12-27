import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, getFloorState } from '../src/engine/state.js';
import { generateFloorLayout } from '../src/engine/mapGenerator.js';
import {
  advanceExDepth,
  findPathAStar,
  resolveFloorTileEvent,
  resolveTileStepIncident,
  stepOneTile,
  switchFloor,
} from '../src/engine/dungeon.js';
import {
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  getAxiomPhase,
  getCoreCycleStage,
  getOmegaPhase,
  previewEnemyIncomingDamage,
  useCombatSkill,
} from '../src/engine/combat.js';
import {
  claimAllCodexRewards,
  claimCodexReward,
  getClaimableCodexRewards,
  getCodexMasteryBonus,
  getMobMilestones,
} from '../src/engine/codex.js';
import { buyShopItem } from '../src/engine/workshop.js';

const data = await loadGameData();

test('Stage 5 Endgame catalog: 11 zones (B1F~B10F + EX), B9F/B10F/EX procedural maps reachable, all monsters tagged', () => {
  assert.deepEqual(data.floorOrder, [
    'B1F',
    'B2F',
    'B3F',
    'B4F',
    'B5F',
    'B6F',
    'B7F',
    'B8F',
    'B9F',
    'B10F',
    'EX',
  ]);
  assert.ok(data.allMonsters.length >= 38, `Expected >= 38 monsters, got ${data.allMonsters.length}`);
  const validGroups = new Set([...data.floorOrder, '특수 난입']);
  for (const m of data.allMonsters) {
    assert.ok(validGroups.has(m.codexFloor), `Monster ${m.id} must have valid codexFloor`);
  }

  for (const floorId of ['B9F', 'B10F', 'EX']) {
    const a = generateFloorLayout(floorId, 9001);
    const b = generateFloorLayout(floorId, 12345);
    assert.equal(a.width, 7);
    assert.equal(a.height, 7);
    assert.notDeepEqual(a.map, b.map, `${floorId} procedural layouts must vary across seeds`);

    const state = createLegacyState(data);
    const fState = getFloorState(state, floorId);
    let bossPos = null;
    for (let y = 0; y < fState.layout.height; y += 1) {
      for (let x = 0; x < fState.layout.width; x += 1) {
        if (fState.layout.map[y][x] === 'B') bossPos = { x, y };
      }
    }
    assert.ok(bossPos, `${floorId} must have a boss tile B`);
    const path = findPathAStar(
      state,
      fState.layout,
      fState.playerPos.x,
      fState.playerPos.y,
      bossPos.x,
      bossPos.y,
      { ignoreFog: true }
    );
    assert.ok(Array.isArray(path) && path.length > 0, `${floorId} boss must be reachable`);
  }
});

test('Legacy shop sells only expedition supplies, party shop adds floor-gated gear and buffs carry into combat', () => {
  assert.ok(data.legacy.shopItems.length >= 4);
  for (const item of data.legacy.shopItems) {
    assert.notEqual(item.kind, 'gear', `Shop must not sell gear (${item.id})`);
    assert.notEqual(item.kind, 'engraving', `Shop must not sell engravings (${item.id})`);
  }
  for (const item of data.shopItems) {
    assert.notEqual(item.kind, 'engraving');
    if (item.kind === 'gear') assert.equal(item.unlockFloor, data.gearsById[item.targetId].unlockFloor);
  }

  const state = createLegacyState(data);
  state.gold = 200;
  state.mp = 20;

  const capRes = buyShopItem(state, data, 'shop_mana_capsule');
  assert.equal(capRes.ok, true);
  assert.ok(state.mp > 20, 'Mana capsule restores MP');
  assert.equal(state.carryCalcGauge, 30, 'Mana capsule charges next combat calcGauge');

  const wardRes = buyShopItem(state, data, 'shop_ward_charm');
  assert.equal(wardRes.ok, true);
  assert.equal(state.carryShield, 28, 'Ward charm prepares starting shield for next combat');

  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  assert.equal(ctx.combat.calcGauge, 30, 'carryCalcGauge applies at combat start');
  assert.equal(ctx.combat.shield, 28, 'carryShield applies at combat start');
  assert.equal(state.carryShield, 0, 'carryShield consumed on combat start');
});

test('Step-by-step room movement triggers first-visit incidents on plain rooms and flavour-only on revisit', () => {
  const state = createLegacyState(data);
  const fState = getFloorState(state, 'B1F');
  const start = { ...fState.playerPos };

  // Find a linked neighbor room
  let neighbor = null;
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const nx = start.x + dx;
    const ny = start.y + dy;
    const stepRes = stepOneTile(state, fState.layout, { x: nx, y: ny });
    if (stepRes.moved) {
      neighbor = { x: nx, y: ny };
      break;
    }
  }
  assert.ok(neighbor, 'Must find an adjacent linked room');

  // Collect 5 actual plain rooms ('.') from the generated node map
  const plainRooms = [];
  for (let y = 0; y < fState.layout.height; y += 1) {
    for (let x = 0; x < fState.layout.width; x += 1) {
      if (fState.layout.map[y][x] === '.') plainRooms.push({ x, y });
    }
  }
  assert.ok(plainRooms.length >= 5, `Expected >= 5 plain rooms, got ${plainRooms.length}`);

  const lootInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[0], rng: () => 0.1 });
  assert.equal(lootInc.kind, 'loot');
  assert.ok(lootInc.text.length > 0);

  const buffInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[1], rng: () => 0.55 });
  assert.equal(buffInc.kind, 'buff');

  const hazardInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[2], rng: () => 0.72 });
  assert.equal(hazardInc.kind, 'hazard');

  const relicInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[3], rng: () => 0.88 });
  assert.equal(relicInc.kind, 'relic');
  assert.ok(state.unidentifiedRelics.length >= 1, 'Relic room find adds an unidentified relic');

  const ambushInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[4], rng: () => 0.98 });
  assert.equal(ambushInc.kind, 'ambush');
  assert.equal(ambushInc.haltWalk, true);
  assert.equal(ambushInc.combat.type, 'combat');

  // Revisiting an already stepped plain room must be flavour-only with zero resource change
  const snap = {
    gold: state.gold,
    shards: state.shards,
    hp: state.hp,
    mp: state.mp,
    carryCalcGauge: state.carryCalcGauge,
    relics: state.unidentifiedRelics.length,
  };
  const revisitInc = resolveTileStepIncident({ state, data, floorId: 'B1F', ...plainRooms[0], rng: () => 0.2 });
  assert.equal(revisitInc.kind, 'lore');
  assert.equal(revisitInc.quiet, true);
  assert.ok(revisitInc.text.length > 0, 'Revisited room still yields a flavour line');
  assert.deepEqual(
    {
      gold: state.gold,
      shards: state.shards,
      hp: state.hp,
      mp: state.mp,
      carryCalcGauge: state.carryCalcGauge,
      relics: state.unidentifiedRelics.length,
    },
    snap,
    'Revisited room must not grant or alter any resource'
  );
  assert.ok(state.stepFeed.length >= 6, 'Every room incident is pushed to state.stepFeed');
});

test('Codex kill milestones grant tiered rewards, prevent duplicate claims, and unlock +10%/+20% combat mastery damage', () => {
  const state = createLegacyState(data);
  const mob = data.monstersById.goblin_raider;
  const milestones = getMobMilestones(mob);
  assert.equal(milestones.length, 3);
  assert.deepEqual(
    milestones.map((m) => m.killsReq),
    [1, 3, 5]
  );

  // Baseline damage against goblin_raider at 0 kills
  const ctxBase = createCombatSession({ state: createLegacyState(data), data, mobId: 'goblin_raider', rng: () => 0.99 });
  const baseHit = dealEnemyDamage(ctxBase, 50, { kind: 'magic', label: '기준' }, 0);

  // Record 5 kills -> unlocks all 3 milestones + 20% mastery bonus!
  state.codex.seenMobs.goblin_raider = { encounters: 5, kills: 5 };
  assert.equal(getCodexMasteryBonus(state, data, 'goblin_raider'), 0.2);

  const claimable = getClaimableCodexRewards(state, data);
  assert.equal(claimable.length, 3, 'All 3 kill milestones should be claimable at 5 kills');

  const goldBefore = state.gold;
  const c0 = claimCodexReward(state, data, 'goblin_raider', 0);
  assert.equal(c0.ok, true);
  assert.ok(state.gold > goldBefore, 'Tier 0 claim grants gold');

  const dup = claimCodexReward(state, data, 'goblin_raider', 0);
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'already_claimed');

  const relicsBefore = state.unidentifiedRelics.length;
  const shardsBefore = state.shards;
  const allRes = claimAllCodexRewards(state, data);
  assert.equal(allRes.ok, true);
  assert.equal(allRes.count, 2, 'Batch claim picks up remaining 2 milestones');
  assert.equal(state.unidentifiedRelics.length, relicsBefore, 'Regular codex milestones grant no relics');
  assert.equal(state.gold, goldBefore + 54, 'Regular mob total 14+16+24 = 54G');
  assert.equal(state.shards, shardsBefore + 20, 'Tiers 1 & 2 add 8+12 = 20 shards (total 26 with tier 0)');
  assert.equal(getClaimableCodexRewards(state, data).length, 0);

  // Mastery damage bonus (+20%) visibly increases actual combat damage!
  const ctxMastery = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  const masteryHit = dealEnemyDamage(ctxMastery, 50, { kind: 'magic', label: '숙련' }, 0);
  assert.ok(
    masteryHit.dealt > baseHit.dealt,
    `Mastery +20% hit (${masteryHit.dealt}) must exceed baseline (${baseHit.dealt})`
  );
});

test('previewEnemyIncomingDamage matches actual endPlayerTurn HP loss & shield absorption exactly across states', () => {
  // Case 1: Normal unshielded hit vs shielded hit
  const state1 = createLegacyState(data);
  const ctx1 = createCombatSession({ state: state1, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  const prevUnshielded = previewEnemyIncomingDamage(state1, data, ctx1.combat);
  assert.equal(prevUnshielded.hasAttack, true);
  assert.ok(prevUnshielded.hpDamage > 0);
  assert.equal(prevUnshielded.shieldAbsorbed, 0);

  // Cast Shield -> preview dynamically drops HP damage!
  useCombatSkill(ctx1, 'shield');
  const prevShielded = previewEnemyIncomingDamage(state1, data, ctx1.combat);
  assert.ok(prevShielded.shieldAbsorbed > 0, 'Shield updates preview shieldAbsorbed live');
  assert.equal(prevShielded.hpDamage, Math.max(0, prevShielded.mitigatedDmg - prevShielded.shieldAbsorbed));

  const hpBefore = state1.hp;
  endPlayerTurn(ctx1);
  assert.equal(hpBefore - state1.hp, prevShielded.hpDamage, 'Actual HP lost matches previewed hpDamage exactly');
  assert.ok(ctx1.combat.lastPlayerHit && ctx1.combat.lastPlayerHit.hpLoss === prevShielded.hpDamage);

  // Case 2: B5F Gravion odd-turn shield pierce + temporary curse + robe_scales 35% cap
  const state2 = createLegacyState(data);
  state2.lv = 15;
  state2.inventoryGear.push({ uid: 'g_rs', id: 'robe_scales', extraSlots: 0, engravings: [] });
  state2.equipped.armor = 'g_rs';
  state2.hp = 200;
  const ctx2 = createCombatSession({ state: state2, data, mobId: 'boss_gravion', floorId: 'B5F', rng: () => 0.99 });
  ctx2.combat.shield = 99;
  ctx2.combat.playerTempCurse = true;

  const prevPierce = previewEnemyIncomingDamage(state2, data, ctx2.combat);
  assert.equal(prevPierce.pierceShield, true);
  assert.equal(prevPierce.shieldAbsorbed, 0, 'Pierce attack ignores shield in preview');
  const hp2Before = state2.hp;
  endPlayerTurn(ctx2);
  assert.equal(hp2Before - state2.hp, prevPierce.hpDamage, 'Pierced + tempCurse + robe_scales actual HP loss matches preview exactly');
});

test('Stage 5 B9F/B10F/EX gimmicks: Automaton switch, Scale Knight counter, Axiom 3P, Core Cycle, Omega 3P Ending, EX Depth', () => {
  // 1. B9F Scale Knight 2-consecutive AP-0 counter at turn end
  const s9 = createLegacyState(data);
  s9.lv = 16;
  s9.hp = 220;
  const ctxSk = createCombatSession({ state: s9, data, mobId: 'scale_knight', floorId: 'B9F', rng: () => 0.99 });
  ctxSk.combat.ap = 1;
  ctxSk.combat.shield = 0;
  useCombatSkill(ctxSk, 'bolt'); // drops AP to 0
  assert.equal(ctxSk.combat.ap, 0);
  endPlayerTurn(ctxSk);
  assert.ok(
    !ctxSk.combat.log.some((l) => l.msg.includes('연속 2턴 AP 0 소진 감지')),
    'Scale Knight does not counter on first AP 0 turn'
  );
  assert.equal(ctxSk.combat.knightEmptyTurns, 1);
  ctxSk.combat.ap = 0;
  endPlayerTurn(ctxSk);
  assert.ok(
    ctxSk.combat.log.some((l) => l.msg.includes('연속 2턴 AP 0 소진 감지')),
    'Scale Knight counters on 2nd consecutive AP 0 turn'
  );

  // 2. B9F Gold Automaton odd magic -85% vs even phys -85%
  const sAuto = createLegacyState(data);
  sAuto.lv = 16;
  const ctxAuto = createCombatSession({ state: sAuto, data, mobId: 'gold_automaton', floorId: 'B9F', rng: () => 0.99 });
  ctxAuto.combat.turn = 1;
  const oddMagic = dealEnemyDamage(ctxAuto, 100, { kind: 'magic', label: '홀수마법' }, 0).dealt;
  const oddPhys = dealEnemyDamage(ctxAuto, 100, { kind: 'physical', label: '홀수물리' }, 0).dealt;
  assert.ok(oddPhys > oddMagic * 3, `Odd turn: physical (${oddPhys}) must dwarf -85% magic (${oddMagic})`);
  ctxAuto.combat.turn = 2;
  const evenMagic = dealEnemyDamage(ctxAuto, 100, { kind: 'magic', label: '짝수마법' }, 0).dealt;
  const evenPhys = dealEnemyDamage(ctxAuto, 100, { kind: 'physical', label: '짝수물리' }, 0).dealt;
  assert.ok(evenMagic > evenPhys * 3, `Even turn: magic (${evenMagic}) must dwarf -85% physical (${evenPhys})`);

  // 3. B9F Boss Axiom 3 Phases
  const ctxAx = createCombatSession({ state: sAuto, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  assert.equal(getAxiomPhase(ctxAx.combat.enemy), 1);
  ctxAx.combat.enemy.hp = Math.floor(ctxAx.combat.enemy.maxHp * 0.5);
  assert.equal(getAxiomPhase(ctxAx.combat.enemy), 2);
  ctxAx.combat.enemy.hp = Math.floor(ctxAx.combat.enemy.maxHp * 0.2);
  assert.equal(getAxiomPhase(ctxAx.combat.enemy), 3);

  // 4. B10F Core Cycle & Bug Apostle tempCurse (never breaks concentration) & Omega Bug 3-Phase + Ending
  const s10 = createLegacyState(data);
  s10.lv = 20;
  s10.hp = 260;
  s10.mp = 100;
  const ctxB10 = createCombatSession({ state: s10, data, mobId: 'bug_apostle', floorId: 'B10F', rng: () => 0.99 });
  assert.equal(getCoreCycleStage(ctxB10.combat), 1);
  ctxB10.combat.shield = 200;
  ctxB10.combat.calcGauge = 60;
  endPlayerTurn(ctxB10);
  assert.equal(ctxB10.combat.playerTempCurse, true, 'Bug Apostle applies 1-turn temp curse');
  assert.ok(ctxB10.combat.playerPoison >= 1, 'Core Cycle 1 inflicts poison');
  assert.equal(ctxB10.combat.disruptedTurns, 0, 'Core Cycle DoT & temp curse never break concentration');
  assert.equal(getCoreCycleStage(ctxB10.combat), 2);

  // Omega Bug phases + Ending flag via B10F boss tile modal -> combat
  const f10Layout = getFloorState(s10, 'B10F').layout;
  let b10BossPos = null;
  for (let y = 0; y < f10Layout.height; y += 1) {
    for (let x = 0; x < f10Layout.width; x += 1) {
      if (f10Layout.map[y][x] === 'B') b10BossPos = { x, y };
    }
  }
  assert.ok(b10BossPos, 'B10F must have a boss room B');
  const bossModal = resolveFloorTileEvent({
    state: s10,
    data,
    floorId: 'B10F',
    tile: 'B',
    x: b10BossPos.x,
    y: b10BossPos.y,
  });
  assert.equal(bossModal.type, 'modal');
  const bossEvt = bossModal.choices[0].action();
  assert.equal(bossEvt.type, 'combat');
  assert.equal(bossEvt.mobId, 'boss_omega_bug');
  const ctxOm = createCombatSession({
    state: s10,
    data,
    mobId: 'boss_omega_bug',
    floorId: 'B10F',
    onWin: bossEvt.onWin,
    rng: () => 0.99,
  });
  assert.equal(getOmegaPhase(ctxOm.combat.enemy), 1);
  ctxOm.combat.enemy.hp = Math.floor(ctxOm.combat.enemy.maxHp * 0.5);
  assert.equal(getOmegaPhase(ctxOm.combat.enemy), 2);
  ctxOm.combat.enemy.hp = 1;
  assert.equal(getOmegaPhase(ctxOm.combat.enemy), 3);
  useCombatSkill(ctxOm, 'bolt');
  assert.equal(ctxOm.combat.outcome, 'victory');
  assert.equal(s10.b10fCleared, true);
  assert.equal(s10.endingCleared, true, 'Defeating Omega Bug unlocks Ending');
  assert.equal(s10.pendingEndingModal, true);

  // 5. EX Eternal Warden defeat sets bossDead; advanceExDepth advances exDepth & scales higher-depth enemy HP
  const sEx = createLegacyState(data);
  sEx.lv = 22;
  sEx.b10fCleared = true;
  assert.equal(switchFloor(sEx, 'EX').ok, true);
  const ex1Ctx = createCombatSession({ state: sEx, data, mobId: 'ex_eternal_warden', floorId: 'EX', rng: () => 0.99 });
  const hpDepth1 = ex1Ctx.combat.enemy.maxHp;
  const fExLayout = getFloorState(sEx, 'EX').layout;
  let exBossPos = null;
  for (let y = 0; y < fExLayout.height; y += 1) {
    for (let x = 0; x < fExLayout.width; x += 1) {
      if (fExLayout.map[y][x] === 'B') exBossPos = { x, y };
    }
  }
  assert.ok(exBossPos, 'EX must have a boss room B');
  const exModal = resolveFloorTileEvent({
    state: sEx,
    data,
    floorId: 'EX',
    tile: 'B',
    x: exBossPos.x,
    y: exBossPos.y,
  });
  assert.equal(exModal.type, 'modal');
  const exEvt = exModal.choices[0].action();
  assert.equal(exEvt.type, 'combat');
  exEvt.onWin();
  assert.equal(sEx.exDepth, 1, 'onWin alone must not advance exDepth');
  assert.equal(sEx.floorStates.EX.flags.bossDead, true);
  const adv = advanceExDepth(sEx);
  assert.equal(adv.ok, true);
  assert.equal(sEx.exDepth, 2, 'advanceExDepth advances exDepth to 2');
  assert.equal(sEx.exMaxDepth, 2);
  const ex2Ctx = createCombatSession({ state: sEx, data, mobId: 'ex_eternal_warden', floorId: 'EX', rng: () => 0.99 });
  assert.ok(ex2Ctx.combat.enemy.maxHp > hpDepth1, `EX Depth 2 HP (${ex2Ctx.combat.enemy.maxHp}) must exceed Depth 1 (${hpDepth1})`);
});
