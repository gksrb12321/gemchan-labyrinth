import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import {
  createInitialState,
  getActiveCurseCount,
  getFloorState,
  getSealedCurseUid,
  hasActiveCursePenalty,
  isActiveCurse,
} from '../src/engine/state.js';
import { clampVitals, getEffectiveStats } from '../src/engine/stats.js';
import {
  B9F_AXIOMS,
  applyPlayerDamage,
  computeEnemyIntentSnapshot,
  createCombatSession,
  dealEnemyDamage,
  endPlayerTurn,
  fleeCombat,
  getEffectiveSkillCost,
  grantBonusAp,
  useCombatSkill,
} from '../src/engine/combat.js';
import { learnSkill, tryDropSkillBook, useSkillBook } from '../src/engine/library.js';
import { purifyEngraving, equipGear, unsocketEngraving } from '../src/engine/workshop.js';
import { resolveFloorTileEvent } from '../src/engine/dungeon.js';
import { migrateSaveState } from '../src/engine/save.js';

const data = await loadGameData();

function addGearAndEquip(state, uid, gearId, slotOverride = null, engravings = []) {
  const db = data.gearsById[gearId];
  assert.ok(db, `Unknown gear: ${gearId}`);
  const item = { uid, id: gearId, extraSlots: 4, engravings: [...engravings] };
  state.inventoryGear.push(item);
  if (slotOverride) {
    state.equipped[slotOverride] = uid;
  } else if (db.slot === 'acc') {
    if (!state.equipped.acc1) state.equipped.acc1 = uid;
    else state.equipped.acc2 = uid;
  } else {
    state.equipped[db.slot] = uid;
  }
  return item;
}

test('A1: AP 2 start bonuses (base / watch / watch+blitz / cryo_reserve x2) and penalty cap (-1)', () => {
  // Base Lv.1 -> AP 2
  const sBase = createInitialState(data);
  const cBase = createCombatSession({ state: sBase, data, mobId: 'goblin_raider', rng: () => 0.99 });
  assert.equal(cBase.combat.ap, 2);

  // watch_broken -> Turn 1 AP 3, Turn 2 AP 2
  const sWatch = createInitialState(data);
  addGearAndEquip(sWatch, 'gw', 'watch_broken', 'acc1');
  const cWatch = createCombatSession({ state: sWatch, data, mobId: 'goblin_raider', rng: () => 0.99 });
  assert.equal(cWatch.combat.ap, 3);
  cWatch.combat.shield = 100;
  endPlayerTurn(cWatch);
  assert.equal(cWatch.combat.ap, 2);

  // watch_broken + blitz_tempo -> Turn 1 AP 4, Turn 2 AP 2
  const sWB = createInitialState(data);
  addGearAndEquip(sWB, 'gw', 'watch_broken', 'acc1');
  sWB.inventoryGear[0].engravings.push({ uid: 'ebt', id: 'blitz_tempo', state: 'active', progress: 0 });
  const cWB = createCombatSession({ state: sWB, data, mobId: 'goblin_raider', rng: () => 0.99 });
  assert.equal(cWB.combat.ap, 4);
  cWB.combat.shield = 100;
  endPlayerTurn(cWB);
  assert.equal(cWB.combat.ap, 2);

  // cryo_reserve cast twice -> reservedBonusAp capped at 1, no duplicate log, next turn AP 3
  const sCryo = createInitialState(data);
  sCryo.unlockedSkills.push('cryo_reserve');
  sCryo.equippedSkills = ['cryo_reserve', 'shield', 'blade', 'bolt'];
  const cCryo = createCombatSession({ state: sCryo, data, mobId: 'goblin_raider', rng: () => 0.99 });
  useCombatSkill(cCryo, 'cryo_reserve');
  useCombatSkill(cCryo, 'cryo_reserve');
  assert.equal(cCryo.combat.reservedBonusAp, 1);
  const reserveLogs = cCryo.combat.log.filter((l) => l.msg.includes('다음 턴 AP +1'));
  assert.equal(reserveLogs.length, 1, 'second cryo_reserve must not emit duplicate reservation log');
  endPlayerTurn(cCryo);
  assert.equal(cCryo.combat.ap, 3);

  // Freeze + Frost Gaze + Exhaust -> total AP penalty capped at -1 (AP 1); with reserve +1 -> AP 2
  const sPen = createInitialState(data);
  const cPen = createCombatSession({ state: sPen, data, mobId: 'goblin_raider', rng: () => 0.99 });
  cPen.combat.shield = 100;
  cPen.combat.apPenaltyNextTurn = 1; // Freeze/Gaze
  cPen.combat.overclockExhaustNextTurn = true; // Exhaust
  endPlayerTurn(cPen);
  assert.equal(cPen.combat.ap, 1, 'stacked penalties cap at -1');

  cPen.combat.shield = 100;
  cPen.combat.apPenaltyNextTurn = 1;
  cPen.combat.overclockExhaustNextTurn = true;
  cPen.combat.reservedBonusAp = 1;
  endPlayerTurn(cPen);
  assert.equal(cPen.combat.ap, 2, 'reserve +1 with capped penalty -1 yields AP 2');
});

test('A2: Crit AP refund cap (blade priority, rapier preserved, triple_dart multi-hit, +2 start cap, free/follow-up excluded)', () => {
  const state = createInitialState(data);
  addGearAndEquip(state, 'grap', 'rapier_flash', 'weapon');
  state.unlockedSkills.push('triple_dart');
  state.equippedSkills = ['blade', 'triple_dart', 'bolt', 'shield'];
  state.mp = 100;
  const ctx = createCombatSession({ state, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.0 });
  ctx.combat.b9fAxiom = null;
  ctx.combat.enemy.hp = 5000;
  ctx.combat.enemy.maxHp = 5000;
  ctx.combat.ap = 2;

  // Cast 1: blade forced crit -> blade grants +1 (ap 2->1->2), rapier opportunity preserved!
  useCombatSkill(ctx, 'blade');
  assert.equal(ctx.combat.ap, 2);
  assert.equal(ctx.combat.bonusApGranted, 1);
  assert.equal(ctx.combat.bladeCritApUsedThisTurn, true);
  assert.equal(ctx.combat.rapierCritApUsedThisTurn, false);

  // Cast 2: triple_dart multi-hit crit -> rapier grants +1 ONCE across all 3 hits (ap 2->1->2)
  useCombatSkill(ctx, 'triple_dart');
  assert.equal(ctx.combat.ap, 2);
  assert.equal(ctx.combat.bonusApGranted, 2);
  assert.equal(ctx.combat.rapierCritApUsedThisTurn, true);

  // Cast 3: further crit grants 0
  useCombatSkill(ctx, 'bolt');
  assert.equal(ctx.combat.ap, 1);
  assert.equal(ctx.combat.bonusApGranted, 2);

  // Start bonus +2 -> refunds are all 0
  const sCap = createInitialState(data);
  const rapCap = addGearAndEquip(sCap, 'grap', 'rapier_flash', 'weapon');
  addGearAndEquip(sCap, 'gwat', 'watch_broken', 'acc1');
  rapCap.engravings.push({ uid: 'ebt', id: 'blitz_tempo', state: 'active', progress: 0 });
  const cCap = createCombatSession({ state: sCap, data, mobId: 'goblin_raider', rng: () => 0.0 });
  assert.equal(cCap.combat.ap, 4);
  assert.equal(cCap.combat.bonusApGranted, 2);
  cCap.combat.enemy.hp = 500;
  useCombatSkill(cCap, 'blade');
  assert.equal(cCap.combat.ap, 3, 'no refund when start bonus already used +2');
  assert.equal(cCap.combat.bonusApGranted, 2);

  // Free cast & follow-up cannot refund AP
  const sFree = createInitialState(data);
  addGearAndEquip(sFree, 'grap', 'rapier_flash', 'weapon');
  const cFree = createCombatSession({ state: sFree, data, mobId: 'goblin_raider', rng: () => 0.0 });
  cFree.combat.enemy.hp = 500;
  cFree.combat.chainFreeReady = true;
  useCombatSkill(cFree, 'blade'); // paid 0 AP
  assert.equal(cFree.combat.bonusApGranted, 0, 'free cast grants no AP refund');
  assert.equal(grantBonusAp(cFree, 'manual'), 0);
  dealEnemyDamage(cFree, 20, { kind: 'physical', forceCrit: true, isFollowUp: true }, 0);
  assert.equal(cFree.combat.bonusApGranted, 0, 'follow-up hit grants no AP refund');
});

test('A3: mad_chain free 3rd AP-1 skill, burst fails keeping ticket, 4th costs AP 1, MP 11/12 self_curse 6/0', () => {
  const state = createInitialState(data);
  state.inventoryGear[0].engravings.push({ uid: 'emc', id: 'mad_chain', state: 'active', progress: 0 });
  state.mp = 50;
  const ctx = createCombatSession({ state, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  ctx.combat.b9fAxiom = null;
  ctx.combat.enemy.hp = 5000;
  assert.equal(ctx.combat.ap, 2);

  useCombatSkill(ctx, 'bolt'); // paid #1
  useCombatSkill(ctx, 'bolt'); // paid #2 -> chainFreeReady = true
  assert.equal(ctx.combat.ap, 0);
  assert.equal(ctx.combat.chainFreeReady, true);

  // Attempt burst (AP 2) -> fails keeping chainFreeReady!
  const burstFail = useCombatSkill(ctx, 'burst');
  assert.equal(burstFail.ok, false);
  assert.equal(burstFail.reason, 'cost');
  assert.equal(ctx.combat.chainFreeReady, true, 'failed cast preserves chainFreeReady');

  // 3rd bolt costs AP 0 & advances progress
  assert.equal(getEffectiveSkillCost(state, ctx.combat, data.skillsById.bolt, data).ap, 0);
  const bolt3 = useCombatSkill(ctx, 'bolt');
  assert.equal(bolt3.ok, true);
  assert.equal(ctx.combat.chainFreeReady, false);
  assert.equal(state.inventoryGear[0].engravings[0].progress, 1, '3rd cast advances mad_chain progress');

  // 4th bolt requires AP 1
  assert.equal(getEffectiveSkillCost(state, ctx.combat, data.skillsById.bolt, data).ap, 1);
  const bolt4 = useCombatSkill(ctx, 'bolt');
  assert.equal(bolt4.ok, false);
  assert.equal(bolt4.reason, 'cost');

  // MP 11 turn end -> self_curse 6
  ctx.combat.shield = 200;
  state.mp = 11;
  const hpBefore11 = state.hp;
  endPlayerTurn(ctx);
  assert.equal(hpBefore11 - state.hp, 6, 'MP 11 triggers mad_chain self_curse 6');

  // MP 12 turn end -> self_curse 0
  ctx.combat.shield = 200;
  state.mp = 12;
  const hpBefore12 = state.hp;
  endPlayerTurn(ctx);
  assert.equal(hpBefore12 - state.hp, 0, 'MP 12 triggers no mad_chain self_curse');
});

test('A4: B4F consecutive AP 0 chill progression (0,1,1,2,2,0 -> T7 AP 1), 0-1-0 reset, coat_cryo full immunity', () => {
  const state = createInitialState(data);
  const ctx = createCombatSession({ state, data, mobId: 'frost_skeleton', floorId: 'B4F', rng: () => 0.99 });

  const chills = [];
  for (let i = 0; i < 6; i += 1) {
    ctx.combat.shield = 200;
    ctx.combat.ap = 0;
    endPlayerTurn(ctx);
    chills.push(ctx.combat.playerChill);
  }
  assert.deepEqual(chills, [0, 1, 1, 2, 2, 0]);
  assert.equal(ctx.combat.turn, 7);
  assert.equal(ctx.combat.ap, 1, 'Turn 7 AP reduced to 1 by Freeze');

  // 0, 1, 0 -> no B4F field chill
  const s2 = createInitialState(data);
  const c2 = createCombatSession({ state: s2, data, mobId: 'frost_skeleton', floorId: 'B4F', rng: () => 0.99 });
  for (const apVal of [0, 1, 0]) {
    c2.combat.shield = 200;
    c2.combat.ap = apVal;
    endPlayerTurn(c2);
  }
  assert.equal(c2.combat.playerChill, 0);

  // coat_cryo blocks chill, frost_gaze, freeze_slot, and preview freeze tag
  const sImm = createInitialState(data);
  addGearAndEquip(sImm, 'gcryo', 'coat_cryo', 'armor');
  const cImm = createCombatSession({ state: sImm, data, mobId: 'boss_glacia', floorId: 'B4F', rng: () => 0.99 });
  cImm.combat.enemy.turnIdx = 1; // freeze_slot intent
  const snap = computeEnemyIntentSnapshot(sImm, data, cImm.combat);
  assert.ok(!snap.extraTags.includes('스킬 동결'), 'cryoImmune hides 스킬 동결 preview tag');
  cImm.combat.shield = 200;
  cImm.combat.ap = 0;
  endPlayerTurn(cImm);
  assert.equal(cImm.combat.frozenSkillId, null, 'coat_cryo blocks freeze_slot');
  assert.equal(cImm.combat.playerChill, 0);
  cImm.combat.shield = 200;
  cImm.combat.ap = 0;
  endPlayerTurn(cImm);
  assert.equal(cImm.combat.playerChill, 0);
  assert.equal(cImm.combat.apPenaltyNextTurn, 0);

  // Explicit coat_cryo check against frost_skeleton's frost_gaze
  const sGaze = createInitialState(data);
  addGearAndEquip(sGaze, 'gcryo2', 'coat_cryo', 'armor');
  const cGaze = createCombatSession({ state: sGaze, data, mobId: 'frost_skeleton', floorId: 'B4F', rng: () => 0.99 });
  cGaze.combat.enemy.turnIdx = 1; // frost_gaze intent
  cGaze.combat.shield = 200;
  endPlayerTurn(cGaze);
  assert.equal(cGaze.combat.apPenaltyNextTurn, 0, 'coat_cryo blocks frost_gaze AP penalty');
  assert.equal(cGaze.combat.ap, 2, 'Turn 2 AP remains 2 with coat_cryo against frost_gaze');
});

test('A5: Scale Knight consecutive AP 0 sequence (0,0,0,1,0,0) counters raw 16 (14 at DEF 8) on Turns 2 & 6 only; death skips normal attack', () => {
  const state = createInitialState(data);
  // Lv 1 base DEF is 8; remove default robe_academy so DEF stays exactly 8
  state.equipped.armor = null;
  state.hp = getEffectiveStats(state, data).maxHp;
  assert.equal(getEffectiveStats(state, data).def, 8);

  const ctx = createCombatSession({ state, data, mobId: 'scale_knight', floorId: 'B9F', rng: () => 0.99 });
  ctx.combat.b9fAxiom = null;
  const counterHits = [];
  const seq = [0, 0, 0, 1, 0, 0];
  for (let i = 0; i < seq.length; i += 1) {
    // Keep enemy attack blocked ONLY after checking counter; actually use hp delta by setting enemy dmg=0 on turn
    const origPattern = ctx.combat.enemy.pattern;
    ctx.combat.enemy.pattern = [{ type: 'guard', dmg: 0, label: '대기' }];
    ctx.combat.shield = 0;
    ctx.combat.ap = seq[i];
    const hpBefore = state.hp;
    endPlayerTurn(ctx);
    counterHits.push(hpBefore - state.hp);
    ctx.combat.enemy.pattern = origPattern;
  }
  assert.deepEqual(counterHits, [0, 14, 0, 0, 0, 14]);

  // Death from counter skips normal enemy attack
  const sDie = createInitialState(data);
  sDie.equipped.armor = null;
  sDie.gold = 60;
  const cDie = createCombatSession({ state: sDie, data, mobId: 'scale_knight', floorId: 'B9F', rng: () => 0.99 });
  cDie.combat.b9fAxiom = null;
  cDie.combat.knightEmptyTurns = 1;
  cDie.combat.ap = 0;
  sDie.hp = 5;
  cDie.combat.shield = 0;
  endPlayerTurn(cDie);
  assert.equal(cDie.combat.outcome, 'defeat');
  assert.ok(cDie.combat.log.some((l) => l.msg.includes('연속 2턴 AP 0 소진 감지')));
  assert.equal(cDie.combat.log.filter((l) => l.msg.includes('[피격]')).length, 1, 'only counter hit landed');
  assert.equal(cDie.combat.lastPlayerHit?.raw, 16, 'normal attack skipped after counter death');
});

test('A6: Axiom 1P pinned 67% HP, tempo_limit, 4x bolt -> MP 4,4,7,7, counter 18 on 3rd only; 66% none; triple_dart=1 cast; death prevents hit', () => {
  const state = createInitialState(data);
  state.equipped.armor = null;
  state.hp = 80;
  state.mp = 100;
  const ctx = createCombatSession({ state, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  ctx.combat.b9fAxiom = B9F_AXIOMS.find((a) => a.id === 'tempo_limit');
  ctx.combat.shield = 0;
  ctx.combat.ap = 4;

  const mpCosts = [];
  const counters = [];
  for (let i = 0; i < 4; i += 1) {
    ctx.combat.enemy.hp = Math.ceil(ctx.combat.enemy.maxHp * 0.67);
    const mpBefore = state.mp;
    const hpBefore = state.hp;
    useCombatSkill(ctx, 'bolt');
    mpCosts.push(mpBefore - state.mp);
    counters.push(hpBefore - state.hp);
  }
  assert.deepEqual(mpCosts, [4, 4, 7, 7]);
  assert.deepEqual(counters, [0, 0, 16, 0], 'raw 18 mitigated at DEF 8 -> 16 on 3rd cast ONLY');

  // HP 66% (Phase 2) -> no counter
  const s2 = createInitialState(data);
  s2.mp = 100;
  const c2 = createCombatSession({ state: s2, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  c2.combat.b9fAxiom = B9F_AXIOMS.find((a) => a.id === 'tempo_limit');
  c2.combat.ap = 4;
  c2.combat.enemy.hp = Math.floor(c2.combat.enemy.maxHp * 0.66);
  const hp2Before = s2.hp;
  useCombatSkill(c2, 'bolt');
  useCombatSkill(c2, 'bolt');
  useCombatSkill(c2, 'bolt');
  assert.equal(s2.hp, hp2Before, 'no Axiom 1P counter at <= 66% HP');

  // triple_dart counts as 1 cast; counter death prevents main hit
  const s3 = createInitialState(data);
  s3.unlockedSkills.push('triple_dart');
  s3.equippedSkills = ['triple_dart', 'bolt', 'shield', 'blade'];
  s3.mp = 100;
  s3.hp = 50;
  const c3 = createCombatSession({ state: s3, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  c3.combat.b9fAxiom = null;
  c3.combat.ap = 4;
  const pinHp = Math.ceil(c3.combat.enemy.maxHp * 0.67);
  c3.combat.enemy.hp = pinHp;
  useCombatSkill(c3, 'triple_dart');
  assert.equal(c3.combat.skillsCastThisTurn, 1, 'triple_dart counts as 1 skill cast');
  c3.combat.enemy.hp = pinHp;
  useCombatSkill(c3, 'bolt');
  s3.hp = 5;
  c3.combat.shield = 0;
  c3.combat.enemy.hp = pinHp;
  useCombatSkill(c3, 'bolt'); // 3rd cast triggers counter 18 -> player dies BEFORE bolt damage!
  assert.equal(c3.combat.outcome, 'defeat');
  assert.equal(c3.combat.enemy.hp, pinHp, 'main hit must not happen when counter kills player');
});

test('A7: Ring of Abyss Seal priority ordering (weapon > armor > acc) and duplicate UID isolation', () => {
  const state = createInitialState(data);
  addGearAndEquip(state, 'ring', 'ring_abyss_seal', 'acc1');
  const w = state.inventoryGear.find((g) => g.uid === state.equipped.weapon);
  const a = state.inventoryGear.find((g) => g.uid === state.equipped.armor);

  // Ring + glass_cannon on weapon -> dmgTakenMult 1.00, activeCurses 1
  w.engravings.push({ uid: 'gc1', id: 'glass_cannon', state: 'active', progress: 0 });
  let st = getEffectiveStats(state, data);
  assert.equal(st.dmgTakenMult, 1.0);
  assert.equal(st.activeCurses, 1);

  // Add breaker_wedge on armor -> weapon glass_cannon still sealed -> 1.20, activeCurses 2
  a.engravings.push({ uid: 'bw1', id: 'breaker_wedge', state: 'active', progress: 0 });
  st = getEffectiveStats(state, data);
  assert.ok(Math.abs(st.dmgTakenMult - 1.2) < 1e-9);
  assert.equal(st.activeCurses, 2);

  // Swap: breaker_wedge on weapon, glass_cannon on armor -> breaker_wedge sealed -> 1.25
  w.engravings = [{ uid: 'bw1', id: 'breaker_wedge', state: 'active', progress: 0 }];
  a.engravings = [{ uid: 'gc1', id: 'glass_cannon', state: 'active', progress: 0 }];
  st = getEffectiveStats(state, data);
  assert.ok(Math.abs(st.dmgTakenMult - 1.25) < 1e-9);
  assert.equal(st.activeCurses, 2);

  // Two glass_cannon UIDs -> first sealed, second applies -> 1.25, activeCurses 2
  w.engravings = [{ uid: 'gc_a', id: 'glass_cannon', state: 'active', progress: 0 }];
  a.engravings = [{ uid: 'gc_b', id: 'glass_cannon', state: 'active', progress: 0 }];
  assert.equal(getSealedCurseUid(state, data), 'gc_a');
  st = getEffectiveStats(state, data);
  assert.ok(Math.abs(st.dmgTakenMult - 1.25) < 1e-9);
  assert.equal(st.activeCurses, 2);
});

test('A8: Sealed taboo_greed & overload, basic/mutated exclusion, purify/unequip retarget & clampVitals without free heal', () => {
  // 1. Sealed taboo_greed: enemyCrit 0, flee allowed, gold/dmg kept
  const s1 = createInitialState(data);
  addGearAndEquip(s1, 'ring', 'ring_abyss_seal', 'acc1');
  s1.inventoryGear[0].engravings.push({ uid: 'tg1', id: 'taboo_greed', state: 'active', progress: 0 });
  assert.equal(getEffectiveStats(s1, data).enemyCritChanceBonus, 0);
  assert.equal(getActiveCurseCount(s1, data), 1);
  assert.equal(hasActiveCursePenalty(s1, data, 'taboo_greed'), false);
  const c1 = createCombatSession({ state: s1, data, mobId: 'goblin_raider', rng: () => 0.99 });
  assert.equal(fleeCombat(c1).fled, true);
  const c1w = createCombatSession({ state: s1, data, mobId: 'goblin_raider', rng: () => 0.99 });
  const baseGold = c1w.combat.enemy.gold;
  const gBefore = s1.gold;
  c1w.combat.enemy.hp = 1;
  useCombatSkill(c1w, 'bolt');
  assert.equal(s1.gold - gBefore, Math.round(baseGold * 1.3 * 0.4), 'taboo_greed gold bonus preserved when sealed (0.4x economy)');

  // 2. Sealed overload: self-damage 0, onSelfDamage 0
  const s2 = createInitialState(data);
  addGearAndEquip(s2, 'ring', 'ring_abyss_seal', 'acc1');
  s2.inventoryGear[0].engravings.push({ uid: 'ov1', id: 'overload', state: 'active', progress: 0 });
  const c2 = createCombatSession({ state: s2, data, mobId: 'goblin_raider', rng: () => 0.99 });
  let selfDmgEvents = 0;
  c2.bus.on('onSelfDamage', () => { selfDmgEvents += 1; });
  c2.combat.shield = 200;
  const hpBefore = s2.hp;
  endPlayerTurn(c2);
  assert.equal(s2.hp, hpBefore, 'sealed overload deals zero self damage');
  assert.equal(selfDmgEvents, 0, 'sealed overload fires zero onSelfDamage hooks');

  // 3. Only common (basic) + mutated -> sealed UID is null
  const customData = {
    ...data,
    engravingsById: {
      ...data.engravingsById,
      mock_common: { id: 'mock_common', tier: 'common', mutated: false, curseDesc: '', target: 0 },
    },
  };
  const s3 = createInitialState(customData);
  addGearAndEquip(s3, 'ring', 'ring_abyss_seal', 'acc1');
  s3.inventoryGear[0].engravings.push(
    { uid: 'mc1', id: 'mock_common', state: 'active', progress: 0 },
    { uid: 'mp1', id: 'mut_perpetual', state: 'overcome', progress: 1 }
  );
  assert.equal(isActiveCurse(s3.inventoryGear[0].engravings[0], customData), false);
  assert.equal(getActiveCurseCount(s3, customData), 0);
  assert.equal(getSealedCurseUid(s3, customData), null);

  // 4. Purify & unequip retarget + clampVitals never free-heals
  const s4 = createInitialState(data);
  addGearAndEquip(s4, 'ring', 'ring_abyss_seal', 'acc1');
  s4.inventoryGear[0].engravings.push({ uid: 'ws1', id: 'wraith_step', state: 'active', progress: 0 });
  s4.inventoryGear[1].engravings.push({ uid: 're1', id: 'relic_eye', state: 'active', progress: 0 });
  s4.gold = 100;
  s4.shards = 100;
  assert.equal(getSealedCurseUid(s4, data), 'ws1');
  const mpBeforePurify = getEffectiveStats(s4, data).maxMp;
  assert.equal(mpBeforePurify, 40, 'wraith_step sealed so relic_eye -15 MP is active (55 - 15 = 40)');
  s4.mp = 20;
  purifyEngraving(s4, data, 'ws1');
  assert.equal(getSealedCurseUid(s4, data), 're1', 'seal retargets to relic_eye after wraith_step purified');
  assert.equal(getEffectiveStats(s4, data).maxMp, mpBeforePurify + 15, 'relic_eye now sealed so maxMp rises to 55');
  assert.equal(s4.mp, 20, 'maxMp increase must not free-heal current mp');
  s4.mp = 55;
  equipGear(s4, data, 'ring'); // unequip ring
  assert.equal(getSealedCurseUid(s4, data), null);
  assert.equal(getEffectiveStats(s4, data).maxMp, 40, 'unequipping ring restores relic_eye -15 MP');
  assert.equal(s4.mp, 40, 'clampVitals clamps current mp down to new maxMp');
  s4.hp = 10;
  unsocketEngraving(s4, data, s4.equipped.armor, 're1');
  clampVitals(s4, data);
  assert.equal(s4.hp, 10, 'clampVitals never free-heals');
});

test('Spec 1.1/1.3/1.4/1.5 mechanics: skills, B7F 11-turn/15% cap, doppel x4, akashic non-stacking, disruptedUntilTurn', () => {
  // Skills Spec 1.1 overrides
  assert.equal(data.skillsById.blight_burst.ap, 2);
  assert.equal(data.skillsById.blight_burst.atkRatio, 1.3);
  assert.equal(data.skillsById.phase_drain.ap, 1);
  assert.equal(data.skillsById.phase_drain.mp, 8);
  assert.equal(data.skillsById.phase_drain.atkRatio, 0.85);
  assert.equal(data.skillsById.phase_drain.shieldDamageRatio, 0.45);
  assert.equal(data.skillsById.phase_drain.mpRestore, 7);
  assert.equal(data.skillsById.disrupt_ray.ap, 1);
  assert.equal(data.skillsById.disrupt_ray.mp, 7);
  assert.equal(data.skillsById.disrupt_ray.atkRatio, 0.9);
  assert.equal(data.skillsById.disrupt_ray.drainEnemyCalc, 30);
  assert.equal(data.skillsById.disrupt_ray.calcGain, 12);

  // B7F Inferno Core 11-turn enrage & +15% max 4 stacks (not reapplied to 120)
  const sInf = createInitialState(data);
  const cInf = createCombatSession({ state: sInf, data, mobId: 'boss_inferno', floorId: 'B7F', rng: () => 0.99 });
  cInf.combat.turn = 10;
  cInf.combat.enemy.infernoStacks = 4;
  const snap10 = computeEnemyIntentSnapshot(sInf, data, cInf.combat);
  assert.ok(snap10.rawDmg < 120, 'Turn 10 is not enraged yet');
  cInf.combat.turn = 11;
  const snap11 = computeEnemyIntentSnapshot(sInf, data, cInf.combat);
  assert.equal(snap11.rawDmg, 120, 'Turn 11 enrage is exact raw 120 without stack re-multiplication');

  // Doppelganger HP floor = maxHp * 4
  const sDop = createInitialState(data);
  sDop.lv = 20;
  const stDop = getEffectiveStats(sDop, data);
  const cDop = createCombatSession({ state: sDop, data, mobId: 'gemchan_doppel', floorId: 'B6F', rng: () => 0.99 });
  assert.equal(cDop.combat.enemy.maxHp, stDop.maxHp * 4);

  // Akashic reserve-only turn blocks consecutive re-reserve
  const sAk = createInitialState(data);
  sAk.inventoryGear[0].engravings.push({ uid: 'ak1', id: 'mut_akashic_accel', state: 'overcome', progress: 1 });
  sAk.mp = 100;
  const cAk = createCombatSession({ state: sAk, data, mobId: 'boss_axiom', floorId: 'B9F', rng: () => 0.99 });
  cAk.combat.b9fAxiom = null;
  cAk.combat.shield = 200;
  assert.equal(cAk.combat.ap, 3); // Turn 1 inherent +1
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  assert.equal(cAk.combat.akashicBonusApNextTurn, true);
  endPlayerTurn(cAk); // Turn 2: inherent +1 takes priority over reserve -> can reserve Turn 3!
  assert.equal(cAk.combat.ap, 3);
  assert.equal(cAk.combat.akashicStartFromReserveOnly, false);
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  assert.equal(cAk.combat.akashicBonusApNextTurn, true, 'Turn 2 inherent +1 allows reserving Turn 3');
  cAk.combat.shield = 200;
  endPlayerTurn(cAk); // Turn 3: reserve-only +1 -> CANNOT re-reserve Turn 4!
  assert.equal(cAk.combat.ap, 3);
  assert.equal(cAk.combat.akashicStartFromReserveOnly, true);
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  useCombatSkill(cAk, 'bolt');
  assert.equal(cAk.combat.akashicBonusApNextTurn, false, 'reserve-only turn cannot re-reserve');

  // disruptedUntilTurn persists through next player turn
  const sDis = createInitialState(data);
  const cDis = createCombatSession({ state: sDis, data, mobId: 'goblin_raider', rng: () => 0.99 });
  cDis.combat.calcGauge = 50;
  applyPlayerDamage(cDis, 15, 'external_attack', 0);
  assert.equal(cDis.combat.disruptedTurns, 1);
  assert.equal(cDis.combat.disruptedUntilTurn, 2);
  cDis.combat.shield = 200;
  endPlayerTurn(cDis); // Turn 1 -> Turn 2
  assert.equal(cDis.combat.disruptedTurns, 1, 'disrupted persists through Turn 2');
  cDis.combat.shield = 200;
  endPlayerTurn(cDis); // Turn 2 -> Turn 3
  assert.equal(cDis.combat.disruptedTurns, 0, 'disrupted clears entering Turn 3');
});

test('Inventory skill books: library block, consumption, drops, and save migration', () => {
  const state = createInitialState(data);
  state.shards = 200;
  state.lv = 4;

  assert.equal(learnSkill(state, data, 'triple_dart').reason, 'use_skill_book');
  assert.equal(useSkillBook(state, data, 'triple_dart').reason, 'missing_skill_book');

  // Ice Golem kill drops triple_dart book (no dupes)
  const drop1 = tryDropSkillBook(state, data, { floorId: 'B4F', mobId: 'ice_golem', tier: '정예', source: 'combat' });
  assert.equal(drop1?.id, 'triple_dart');
  assert.deepEqual(state.skillBooks, ['triple_dart']);
  const dropDup = tryDropSkillBook(state, data, { floorId: 'B4F', mobId: 'boss_glacia', tier: '수문장', source: 'combat' });
  assert.equal(dropDup, null, 'duplicate skill book must not drop');

  // Inventory use consumes just the book, even below its old level gate.
  const learned = useSkillBook(state, data, 'triple_dart');
  assert.equal(learned.ok, true);
  assert.equal(learned.consumedBook, true);
  assert.equal(state.shards, 200);
  assert.ok(!state.skillBooks.includes('triple_dart'));
  assert.ok(state.unlockedSkills.includes('triple_dart'));

  // B7F purple chest drops flare_nova skill book
  const sChest = createInitialState(data);
  const f7 = getFloorState(sChest, 'B7F');
  f7.flags.chestOpen = false;
  resolveFloorTileEvent({ state: sChest, data, floorId: 'B7F', tile: 'P', x: 0, y: 0, rng: () => 0.99 });
  assert.ok(sChest.skillBooks.includes('flare_nova'));

  // Save migration backfills skillBooks & missing engraving UIDs
  const raw = {
    saveVersion: 5,
    inventoryGear: [
      { uid: 'g1', id: 'staff_novice', extraSlots: 0, engravings: [{ id: 'glass_cannon', state: 'active', progress: 0 }] },
    ],
    engravingsBag: [{ id: 'overload', state: 'active', progress: 0 }],
    skillBooks: ['flare_nova', 'flare_nova', 'nonexistent_skill'],
  };
  const migrated = migrateSaveState(raw, data);
  assert.deepEqual(migrated.skillBooks, ['flare_nova']);
  assert.ok(migrated.inventoryGear[0].engravings[0].uid, 'missing gear engraving uid backfilled');
  assert.ok(migrated.engravingsBag[0].uid, 'missing bag engraving uid backfilled');
});
