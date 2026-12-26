/**
 * Pure turn-based combat engine (Stage 1~5, B1F~B10F + EX):
 * - Strict damage tags (external_attack | self_curse | dot | reflect)
 * - EventBus 10 hooks + MAX_TRIGGER_DEPTH = 5 loop guard
 * - B2F~B8F gimmicks + B9F Golden Axioms/Automaton/Axiom + B10F Core Cycle/3-Phase Omega Bug + EX Depth Scaling
 * - Live Exact Incoming Damage Preview (`previewEnemyIncomingDamage`) + Last-Hit Feedback
 * - Codex Kill Mastery Bonus (+10%/+20% dmg) + Farming Drops
 */

import { EventBus, MAX_TRIGGER_DEPTH } from './eventBus.js';
import {
  findEquippedEngraving,
  getAllEquippedEngravings,
  hasActiveCursePenalty,
  hasGear,
  hasSkillBook,
  nextUid,
} from './state.js';
import { getRelicEyeMultiplier, grantUnidentifiedRelic, rollPrimaryRelicDrop } from './appraiser.js';
import { returnPlayerToFloorSpawn, returnToTown } from './dungeon.js';
import { calcMitigatedDamage, getEffectiveStats } from './stats.js';
import { registerCombatHooks, TELEGRAPH_INTENTS } from './engravingHooks.js';
import { getCodexMasteryBonus } from './codex.js';
import { tryDropSkillBook } from './library.js';
import { pickDialogue } from './dataLoader.js';
import { INN_BLESSINGS } from './workshop.js';

export const DAMAGE_SOURCE_TYPES = Object.freeze([
  'external_attack',
  'self_curse',
  'dot',
  'reflect',
]);

const VALID_SOURCE_SET = new Set(DAMAGE_SOURCE_TYPES);

const TIER_TO_DROP_SOURCE = Object.freeze({
  일반: 'normal',
  '특수 난입': 'ambush',
  정예: 'elite',
  수문장: 'guardian',
  '최종 보스': 'final',
});

export const B9F_AXIOMS = Object.freeze([
  { id: 'crit_focus', name: '치명타의 공리', desc: '치명타 피해 +30% / 비치명타 피해 -20%' },
  { id: 'tempo_limit', name: '절제의 공리', desc: '한 턴 3번째 스킬부터 MP +3 추가 소모' },
  { id: 'transparent_guard', name: '투명 방패의 공리', desc: '보호막 생성 +25% / 보호막 0일 때 받는 피해 +15%' },
]);

export function addCombatLog(combat, msg, cls = '') {
  if (!combat) return;
  combat.log.unshift({ msg, cls });
  if (combat.log.length > 65) combat.log.pop();
}

export function getEnemyIntent(combat) {
  const p = combat.enemy.pattern;
  return p[combat.enemy.turnIdx % p.length];
}

export function getOmegaPhase(enemy) {
  if (!enemy || enemy.passive !== 'omega_3phase') return 0;
  const ratio = enemy.hp / enemy.maxHp;
  if (ratio <= 0.33) return 3;
  if (ratio <= 0.66) return 2;
  return 1;
}

export function getAxiomPhase(enemy) {
  if (!enemy || enemy.passive !== 'axiom_decrees') return 0;
  const ratio = enemy.hp / enemy.maxHp;
  if (ratio <= 0.33) return 3;
  if (ratio <= 0.66) return 2;
  return 1;
}

export function getCoreCycleStage(combat) {
  if (!combat?.coreFieldActive) return 0;
  return ((combat.turn - 1) % 3) + 1; // 1: poison, 2: mp evap, 3: anti-magic
}

export function getEffectiveSkillCost(state, combat, skill, data = null) {
  const mcPenalty = data
    ? hasActiveCursePenalty(state, data, 'mana_compress')
    : (() => {
        const mc = findEquippedEngraving(state, 'mana_compress');
        return Boolean(mc && mc.state === 'active');
      })();
  let mpCost = skill.mp + (mcPenalty ? 3 : 0);

  // B9F Tempo Limit Axiom: 3rd+ skill this turn costs +3 MP
  if (combat?.b9fAxiom?.id === 'tempo_limit' && (combat.skillsCastThisTurn || 0) >= 2) {
    mpCost += 3;
  }

  // Grimoire Blank: Turn 1 all skills cost MP 0!
  if (combat.turn === 1 && hasGear(state, 'grimoire_blank')) {
    mpCost = 0;
  }
  // Death's Edge: HP <= 25% makes all skills MP 0!
  if (data && findEquippedEngraving(state, 'deaths_edge')) {
    const st = getEffectiveStats(state, data);
    if (state.hp <= st.maxHp * 0.25) mpCost = 0;
  }

  const usedChainFree = Boolean(combat?.chainFreeReady && skill.ap === 1);
  const apCost = usedChainFree ? 0 : skill.ap;
  return { ap: apCost, mp: mpCost, usedChainFree };
}

export function grantBonusAp(ctx, _source, logMsg = null) {
  const { combat, addLog } = ctx;
  if (!combat || combat.resolved) return 0;
  if (!combat.currentCastId || (combat.currentCastPaidAp || 0) <= 0) return 0;
  if (combat.lastRefundedCastId === combat.currentCastId) return 0;

  const allowed = Math.max(0, Math.min(1, 2 - (combat.bonusApGranted || 0), 4 - combat.ap));
  if (allowed <= 0) return 0;

  combat.ap += allowed;
  combat.bonusApGranted = (combat.bonusApGranted || 0) + allowed;
  combat.lastRefundedCastId = combat.currentCastId;
  if (logMsg) addLog(combat, logMsg, 'c-gold');
  return allowed;
}

function beginPlayerTurn(ctx, isFirstTurn = false) {
  const { state, data, combat, bus, addLog } = ctx;

  // Snapshot and consume carried-over AP reservations & penalties BEFORE resetting flags
  const hadAkashicReserve = Boolean(combat.akashicBonusApNextTurn);
  combat.akashicBonusApNextTurn = false;
  const hadCryoReserve = (combat.reservedBonusAp || 0) > 0;
  combat.reservedBonusAp = 0;
  const hadExhaust = Boolean(combat.overclockExhaustNextTurn);
  combat.overclockExhaustNextTurn = false;
  const hadApPenalty = (combat.apPenaltyNextTurn || 0) > 0;
  combat.apPenaltyNextTurn = 0;

  // Reset per-turn flags/counters (preserving cryoEmptyTurns & knightEmptyTurns!)
  combat.bonusApGranted = 0;
  combat.skillsCastThisTurn = 0;
  combat.paidSkillsCastThisTurn = 0;
  combat.magicCastCountThisTurn = 0;
  combat.freePotionUsedThisTurn = false;
  combat.rapierCritApUsedThisTurn = false;
  combat.bladeCritApUsedThisTurn = false;
  combat.gamblerApUsedThisTurn = false;
  combat.flashBreakApUsedThisTurn = false;
  combat.disruptAppliedThisTurn = false;
  combat.chainFreeReady = false;
  combat.chainFreeUsedThisTurn = false;
  combat.madChainProgressedThisTurn = false;
  combat.axiomCounterUsedThisTurn = false;
  combat.akashicStartFromReserveOnly = false;
  combat.currentCastId = 0;
  combat.currentCastPaidAp = 0;
  combat.lastRefundedCastId = 0;
  combat.currentCastDiceRoll = null;
  combat.guardFocus = false;

  const watchAp = combat.turn === 1 && hasGear(state, 'watch_broken') ? 1 : 0;
  const hasBlitz = Boolean(findEquippedEngraving(state, 'blitz_tempo'));
  const hasAkashic = Boolean(findEquippedEngraving(state, 'mut_akashic_accel'));
  const inherentAccelAp = (hasAkashic && combat.turn <= 2) || (hasBlitz && combat.turn === 1) ? 1 : 0;
  const accelAp = inherentAccelAp > 0 || (hasAkashic && hadAkashicReserve) ? 1 : 0;
  combat.akashicStartFromReserveOnly = Boolean(
    hasAkashic && hadAkashicReserve && inherentAccelAp === 0
  );
  const cryoAp = hadCryoReserve ? 1 : 0;

  const B = Math.min(2, watchAp + accelAp + cryoAp);
  const P = Math.min(1, (hadExhaust ? 1 : 0) + (hadApPenalty ? 1 : 0));
  const baseAp = data.statsConfig.baseStatsLv1.ap;
  combat.ap = Math.max(1, Math.min(4, baseAp + B - P));
  combat.bonusApGranted = B;

  if (watchAp > 0) addLog(combat, '⌚ [깨진 마력 회중시계] 첫 턴 AP +1!', 'c-gold');
  if (inherentAccelAp > 0) {
    addLog(combat, '⚡ [속전속결/아카식] 초반 가속 AP +1!', 'c-gold');
  } else if (combat.akashicStartFromReserveOnly) {
    addLog(combat, '★ [아카식 가속] 3회 시전 연쇄 유지 — AP +1!', 'c-gold');
  }
  if (cryoAp > 0) addLog(combat, '❄️ [영창 보존] 예약 AP +1 발동!', 'c-cyan');
  if (hadExhaust) addLog(combat, '💜 [폭주의 영창] 오버클럭 탈진 반동 — 이번 턴 AP -1!', 'c-purple');
  if (hadApPenalty) addLog(combat, '🧊 동결 여파로 이번 턴 AP -1!', 'c-cyan');

  if (combat.turn >= 4 && hasActiveCursePenalty(state, data, 'blitz_tempo')) {
    combat.blitzExtraDmgMult = Math.min(0.3, Number((0.1 * (combat.turn - 3)).toFixed(4)));
    addLog(
      combat,
      `💜 [속전속결] 장기전 페널티 — 외부 피격 +${Math.round(combat.blitzExtraDmgMult * 100)}%`,
      'c-purple'
    );
  } else {
    combat.blitzExtraDmgMult = 0;
  }

  const turnPayload = { ctx, turn: combat.turn, mpRegenApplied: 0 };
  bus.emit('onTurnStart', turnPayload, 0);

  if (!isFirstTurn) {
    const regenText =
      turnPayload.mpRegenApplied >= 0
        ? `+${turnPayload.mpRegenApplied}`
        : `${turnPayload.mpRegenApplied}`;
    addLog(combat, `--- ${combat.turn}턴 시작 (MP ${regenText}) ---`, 'c-cyan');
    addLog(combat, `적 예고: ${getEnemyIntent(combat).label}`, 'c-red');
  }
}

/**
 * Computes the EXACT raw & mitigated incoming damage of the enemy's current intent,
 * shared by both `previewEnemyIncomingDamage` (UI) and `endPlayerTurn` (execution).
 */
export function computeEnemyIntentSnapshot(state, data, combat) {
  const st = getEffectiveStats(state, data);
  const cc = data.statsConfig.combatConstants;
  const intent = getEnemyIntent(combat);
  const e = combat.enemy;

  let outgoingDmg = intent.dmg || 0;
  let pierceShield = Boolean(intent.pierceShield);
  let cantDodge = false;
  const extraTags = [];
  const warnings = [];

  if (intent.type === 'poison_detonate') {
    outgoingDmg += combat.playerPoison * (intent.perPoisonDmg || 6);
  } else if (intent.type === 'venoma_bloom') {
    outgoingDmg = combat.venomaMistLevel >= 3 ? intent.bloomDmg || 78 : intent.dmg || 36;
  } else if (intent.type === 'proto_beam' || intent.type === 'omega_beam') {
    outgoingDmg = e.calcGauge >= 100 ? intent.overclockDmg || 68 : intent.dmg || 34;
  } else if (intent.type === 'gravity_strike') {
    if (combat.turn % 2 === 1) pierceShield = true;
    else cantDodge = true;
  } else if (intent.type === 'axiom_judgment') {
    if (getAxiomPhase(e) === 2) pierceShield = true;
  } else if (intent.type === 'copy_counter') {
    outgoingDmg += (combat.lastSkillBaseAp || 1) * 10;
  } else if (intent.type === 'sever_calc') {
    if (combat.calcGauge >= 50) outgoingDmg += Math.round(combat.calcGauge * 0.5);
  }

  // B7F Inferno Core 11-turn Time Attack Enrage!
  const isInfernoEnrage = e.passive === 'inferno_8turn_race' && combat.turn >= 11;
  if (isInfernoEnrage) {
    outgoingDmg = 120;
  }

  // EX Infinite Depth attack scaling
  if (combat.exScale && combat.exScale > 1 && outgoingDmg > 0) {
    outgoingDmg = Math.round(outgoingDmg * combat.exScale);
  }

  // B10F Omega Bug Phase 3 copies player's active curses (+15% per active curse)!
  if (e.passive === 'omega_3phase' && getOmegaPhase(e) === 3 && st.activeCurses > 0 && outgoingDmg > 0) {
    outgoingDmg = Math.round(outgoingDmg * (1 + st.activeCurses * 0.15));
  }

  // Enemy damage scaling modifiers
  if (combat.reservoirFieldActive && st.activeCurses > 0 && outgoingDmg > 0) {
    outgoingDmg = Math.round(outgoingDmg * (1 + st.activeCurses * 0.1));
  }
  if (e.passive === 'curse_scaling_atk' && st.activeCurses > 0 && outgoingDmg > 0) {
    outgoingDmg = Math.round(outgoingDmg * (1 + st.activeCurses * 0.2));
  }
  if (e.passive === 'overseer_surge' && e.shield > 0 && outgoingDmg > 0) {
    outgoingDmg = Math.round(outgoingDmg * 1.3);
  }
  if (e.infernoStacks > 0 && outgoingDmg > 0 && !isInfernoEnrage) {
    outgoingDmg = Math.round(outgoingDmg * (1 + Math.min(4, e.infernoStacks) * 0.15));
  }
  if (e.berserk && outgoingDmg > 0) outgoingDmg = Math.round(outgoingDmg * 1.75);
  if (combat.enemyWeakened && outgoingDmg > 0) outgoingDmg = Math.round(outgoingDmg * 0.7);

  const effectiveDodge = cantDodge
    ? 0
    : combat.gravityFieldActive && combat.turn % 2 === 0
      ? Math.min(0.85, st.dodgeChance * 2)
      : st.dodgeChance;

  let mitigatedDmg = 0;
  let shieldAbsorbed = 0;
  let hpDamage = 0;
  if (outgoingDmg > 0) {
    let effectiveMult = st.dmgTakenMult + (combat.blitzExtraDmgMult || 0);
    if (combat.playerTempCurse) effectiveMult += 0.2;
    if (combat.b9fAxiom?.id === 'transparent_guard' && combat.shield <= 0) effectiveMult += 0.15;

    mitigatedDmg = calcMitigatedDamage(outgoingDmg, st.def, effectiveMult, cc.minEffectiveDef);
    if (hasGear(state, 'robe_scales')) {
      const cap = Math.max(1, Math.round(st.maxHp * 0.35));
      if (mitigatedDmg > cap) mitigatedDmg = cap;
    }
    shieldAbsorbed = pierceShield ? 0 : Math.min(combat.shield || 0, mitigatedDmg);
    hpDamage = Math.max(0, mitigatedDmg - shieldAbsorbed);
  }

  if (pierceShield && outgoingDmg > 0) extraTags.push('보호막 관통!');
  if (cantDodge && outgoingDmg > 0) extraTags.push('회피 불가!');
  if (intent.poison) extraTags.push(`독 +${intent.poison}`);
  if (intent.burn) extraTags.push(`화상 +${intent.burn}`);
  if (intent.silencePlayer) extraTags.push('침묵!');
  if (intent.tempCurse) extraTags.push('임시 저주');
  if (intent.mpDrain) extraTags.push(`MP -${intent.mpDrain}`);
  if (intent.freezeSlot && !st.cryoImmune) extraTags.push('스킬 동결');

  if (combat.cryoFieldActive && !st.cryoImmune && (combat.cryoEmptyTurns || 0) >= 1) {
    warnings.push('❄️ AP 0 종료 시 냉기 +1 (연속 2턴)');
  }
  if (e.passive === 'ap_exhaust_counter' && (combat.knightEmptyTurns || 0) >= 1) {
    warnings.push('⚖️ AP 0 종료 시 천칭 반격 예고 (원피해 16)');
  }
  if (
    getAxiomPhase(e) === 1 &&
    !combat.axiomCounterUsedThisTurn &&
    (combat.skillsCastThisTurn || 0) === 2
  ) {
    warnings.push('⚖️ 다음 3번째 시전 시 공리 반격 예고 (원피해 18)');
  }

  return {
    intent,
    hasAttack: outgoingDmg > 0,
    rawDmg: outgoingDmg,
    mitigatedDmg,
    shieldAbsorbed,
    hpDamage,
    pierceShield,
    cantDodge,
    effectiveDodge,
    dodgePct: Math.round(effectiveDodge * 100),
    isLethal: hpDamage >= state.hp && outgoingDmg > 0,
    extraTags,
    warnings,
  };
}

export function previewEnemyIncomingDamage(state, data, combat) {
  return computeEnemyIntentSnapshot(state, data, combat);
}

function recordCodexEncounter(state, mobId, killed = false) {
  if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [], claimedRewards: {} };
  if (!state.codex.seenMobs) state.codex.seenMobs = {};
  const entry = state.codex.seenMobs[mobId] || { encounters: 0, kills: 0 };
  if (!killed) entry.encounters += 1;
  else entry.kills += 1;
  state.codex.seenMobs[mobId] = entry;
}

export function createCombatSession({
  state,
  data,
  mobId,
  floorId = state.currentFloor || 'B1F',
  inToxicMist = false,
  onWin = null,
  onGem = null,
  rng = Math.random,
}) {
  const mob = data.floors?.[floorId]?.monstersById?.[mobId] || data.monstersById?.[mobId];
  if (!mob) throw new Error(`몬스터를 찾을 수 없습니다: ${mobId}`);

  recordCodexEncounter(state, mob.id, false);

  const maxDepth = data.statsConfig.combatConstants.maxTriggerDepth ?? MAX_TRIGGER_DEPTH;
  const toxicFieldActive = Boolean(inToxicMist || (floorId === 'B2F' && mob.id === 'boss_venoma'));
  const reactorFieldActive = floorId === 'B3F';
  const cryoFieldActive = floorId === 'B4F';
  const gravityFieldActive = floorId === 'B5F';
  const reservoirFieldActive = floorId === 'B6F';
  const furnaceFieldActive = floorId === 'B7F';
  const silenceFieldActive = floorId === 'B8F';
  const tribunalFieldActive = floorId === 'B9F';
  const coreFieldActive = floorId === 'B10F';
  const eternalFieldActive = floorId === 'EX';

  const b9fAxiom = tribunalFieldActive
    ? B9F_AXIOMS[Math.floor(rng() * B9F_AXIOMS.length)]
    : null;
  const exScale = eternalFieldActive ? 1 + ((state.exDepth || 1) - 1) * 0.18 : 1;
  const dropDepth = eternalFieldActive ? (state.exDepth || 1) : null;

  let blessingShield = 0;
  let blessingCalc = 0;
  let appliedBlessingName = null;
  if (state.runBlessing && state.runBlessing.remaining > 0) {
    const bCfg = INN_BLESSINGS[state.runBlessing.id];
    if (bCfg) {
      blessingShield = bCfg.shield || 0;
      blessingCalc = bCfg.calc || 0;
      appliedBlessingName = bCfg.name;
    }
    state.runBlessing.remaining -= 1;
    if (state.runBlessing.remaining <= 0) {
      state.runBlessing = null;
    }
  }

  const carryCalc =
    (state.carryCalcGauge || 0) +
    (eternalFieldActive ? 25 : 0) +
    (hasGear(state, 'compass_worldline') ? 25 : 0) +
    blessingCalc;
  if (state.carryCalcGauge > 0) state.carryCalcGauge = 0;

  const carryShield = state.carryShield || 0;
  if (carryShield > 0) state.carryShield = 0;

  // Doppelganger mirrors player HP slightly; EX scales with depth!
  const stNow = getEffectiveStats(state, data);
  let scaledHp = mob.passive === 'doppel_mirror_gem' ? Math.max(mob.maxHp, stNow.maxHp * 4) : mob.maxHp;
  if (exScale > 1) scaledHp = Math.round(scaledHp * exScale);

  const combat = {
    mobId,
    floorId,
    dropDepth,
    toxicFieldActive,
    reactorFieldActive,
    cryoFieldActive,
    gravityFieldActive,
    reservoirFieldActive,
    furnaceFieldActive,
    silenceFieldActive,
    tribunalFieldActive,
    coreFieldActive,
    eternalFieldActive,
    b9fAxiom,
    exScale,
    appliedBlessingName,
    venomaMistLevel: mob.passive === 'venoma_mist' ? 1 : 0,
    onWin,
    resolved: false,
    outcome: null,
    killedByDot: false,
    lastHitWasOverclock: false,
    lastPlayerHit: null,
    enemy: {
      id: mob.id,
      name: mob.name,
      tier: mob.tier,
      hp: scaledHp,
      maxHp: scaledHp,
      def: mob.def,
      shield: 0,
      reflect: false,
      poison: 0,
      burn: 0,
      calcGauge: mob.passive === 'boss_overclock_mirror' ? 20 : 0,
      iceShell: mob.shellHits || 0,
      mirageClones: 0,
      clonesTriggered: false,
      armorShatteredTurns: 0,
      infernoStacks: 0,
      omegaPhaseSeen: mob.passive === 'omega_3phase' ? 1 : 0,
      berserk: false,
      passive: mob.passive || null,
      passiveDesc: mob.passiveDesc || null,
      noRelicDrop: Boolean(mob.noRelicDrop),
      relicDropChance: mob.relicDropChance || 0,
      turnIdx: 0,
      pattern: mob.pattern,
      gold: Math.round(mob.gold * exScale),
      shards: Math.round(mob.shards * exScale),
      exp: Math.round(mob.exp * exScale),
    },
    turn: 1,
    ap: data.statsConfig.baseStatsLv1.ap,
    bonusApGranted: 0,
    calcGauge: Math.min(data.statsConfig.combatConstants.calcOverclockAt, carryCalc),
    shield:
      (hasGear(state, 'coat_phase') ? 18 : 0) +
      (hasGear(state, 'mantle_infinite') ? 32 : 0) +
      carryShield +
      blessingShield,
    playerPoison: 0,
    playerBurn: 0,
    playerChill: 0,
    playerSilenced: false,
    playerTempCurse: false,
    frozenSkillId: null,
    apPenaltyNextTurn: 0,
    reservedBonusAp: 0,
    hourglassSavedAp: 0,
    overclockExhaustNextTurn: false,
    akashicBonusApNextTurn: false,
    akashicStartFromReserveOnly: false,
    chainFreeReady: false,
    chainFreeUsedThisTurn: false,
    madChainProgressedThisTurn: false,
    axiomCounterUsedThisTurn: false,
    disruptAppliedThisTurn: false,
    cryoEmptyTurns: 0,
    knightEmptyTurns: 0,
    blitzExtraDmgMult: 0,
    enemyWeakened: false,
    enemyWeakenedThisHit: false,
    enemyGazeInterrupted: false,
    poisonedTurnsSurvived: 0,
    guardFocus: false,
    disruptedTurns: 0,
    disruptedUntilTurn: 0,
    restraintGuardUsed: false,
    ribbonKeepUsed: false,
    nextCritBonus: 0,
    nextMagicBonus: 0,
    freePotionUsedThisTurn: false,
    chantElixirTurns: 0,
    rapierCritApUsedThisTurn: false,
    bladeCritApUsedThisTurn: false,
    gamblerApUsedThisTurn: false,
    flashBreakApUsedThisTurn: false,
    charmReviveUsed: false,
    skillsCastThisTurn: 0,
    paidSkillsCastThisTurn: 0,
    magicCastCountThisTurn: 0,
    mpSpentThisCombat: 0,
    shieldBlockedThisCombat: 0,
    castSeq: 0,
    currentCastId: 0,
    currentCastPaidAp: 0,
    lastRefundedCastId: 0,
    currentCastDiceRoll: null,
    lastSkillId: null,
    lastSkillBaseAp: 1,
    critsThisCombat: 0,
    externalHpDamageTaken: 0,
    log: [],
  };

  const emitGem = (mood, text) => {
    if (typeof onGem === 'function') onGem(mood, text);
  };

  const bus = new EventBus({
    maxTriggerDepth: maxDepth,
    onLoopGuard: ({ eventName, triggerDepth, maxTriggerDepth }) => {
      addCombatLog(
        combat,
        `⚠️ [루프 차단기] ${eventName} 연쇄 깊이 ${triggerDepth} > ${maxTriggerDepth} — 무한 루프 방지로 중단`,
        'c-amber'
      );
    },
  });

  const ctx = {
    state,
    data,
    combat,
    bus,
    rng,
    addLog: addCombatLog,
    emitGem,
  };

  registerCombatHooks(bus, { applyPlayerDamage, dealEnemyDamage, grantBonusAp });

  addCombatLog(combat, `⚔️ ${mob.name}과(와) 조우했다!`, 'c-gold');
  if (mob.passiveDesc) addCombatLog(combat, `📌 적 특성: ${mob.passiveDesc}`, 'c-amber');
  const mastery = getCodexMasteryBonus(state, data, mob.id);
  if (mastery > 0) {
    addCombatLog(combat, `📖 [도감 숙련 보너스] 이 적에게 주는 피해 +${Math.round(mastery * 100)}%!`, 'c-gold');
  }
  if (toxicFieldActive) addCombatLog(combat, '☠️ [B2F 독안개 심부] 매 턴 독 +2중첩!', 'c-purple');
  if (reactorFieldActive) addCombatLog(combat, '⚡ [B3F 기관실] 3턴마다 MP 10 증발 + 과전류!', 'c-amber');
  if (cryoFieldActive) addCombatLog(combat, '❄️ [B4F 영창 보존고] 연속 2턴 AP 0 종료 시 냉기 +1!', 'c-cyan');
  if (gravityFieldActive) addCombatLog(combat, '🪐 [B5F 중력 관측실] 홀수 턴 보호막 -50% / 짝수 턴 회피 2배!', 'c-gold');
  if (reservoirFieldActive) addCombatLog(combat, '🌊 [B6F 기억 저수조] 활성 저주 공명 필드 활성화!', 'c-purple');
  if (furnaceFieldActive) addCombatLog(combat, '🔥 [B7F 소각 폐기장] 회복 -40% + 매 턴 화상 +1!', 'c-red');
  if (silenceFieldActive) addCombatLog(combat, '🔕 [B8F 무음 회랑] 짝수 턴 순수 마법 피해 -50%!', 'c-cyan');
  if (b9fAxiom) addCombatLog(combat, `⚖️ [B9F 황금 공리: ${b9fAxiom.name}] ${b9fAxiom.desc}`, 'c-gold');
  if (coreFieldActive) addCombatLog(combat, '🧬 [B10F 디버그 제로] 3턴 순환 기믹 활성! (독 → 마력증발 → 무음)', 'c-purple');
  if (eternalFieldActive) addCombatLog(combat, `🌌 [EX 영원회랑 심도 ${state.exDepth || 1}] 적 스탯 ×${exScale.toFixed(2)}, 시작 연산 +25!`, 'c-gold');
  if (appliedBlessingName) addCombatLog(combat, `✨ [여관 축복: ${appliedBlessingName}] 적용!`, 'c-gold');
  if (combat.calcGauge > 0) addCombatLog(combat, `⚡ 전투 시작 연산 게이지 ${combat.calcGauge}/100 충전!`, 'c-gold');
  if (combat.shield > 0) addCombatLog(combat, `🛡️ 전투 시작 보호막 +${combat.shield} 전개!`, 'c-cyan');
  addCombatLog(combat, `적 예고: ${getEnemyIntent(combat).label}`, 'c-red');

  beginPlayerTurn(ctx, true);

  if (mob.id === 'gemchan_doppel' || mob.passive === 'doppel_mirror_gem') {
    emitGem('overclock', pickDialogue(data, 'combat_start_doppel'));
  } else if (['수문장', '최종 보스'].includes(mob.tier)) {
    emitGem('overclock', pickDialogue(data, 'combat_start_boss'));
  } else if (mob.tier === '정예') {
    emitGem('panic', pickDialogue(data, 'combat_start_elite'));
  } else {
    emitGem('smug', pickDialogue(data, 'combat_start_normal'));
  }

  return ctx;
}

function gainCalcGauge(ctx, baseAmount) {
  const { state, combat, data } = ctx;
  const maxGauge = data.statsConfig.combatConstants.calcOverclockAt;
  let gain = baseAmount;
  if (hasGear(state, 'staff_crystal')) gain = Math.round(gain * 1.25);
  if (hasActiveCursePenalty(state, data, 'phys_convert')) gain = Math.max(1, Math.round(gain * 0.75));
  if (combat.disruptedTurns > 0) gain = Math.max(1, Math.floor(gain * 0.5));
  combat.calcGauge = Math.min(maxGauge, combat.calcGauge + gain);
  return gain;
}

function addPlayerChill(ctx, stacks) {
  const { state, data, combat, addLog, rng } = ctx;
  if (stacks <= 0) return;
  const st = getEffectiveStats(state, data);
  if (st.cryoImmune) {
    addLog(combat, '🧥 [냉동 서고의 외투] 냉기 완전 면역!', 'c-cyan');
    return;
  }
  if (st.silenceImmune && rng() < 0.5) {
    addLog(combat, '🧥 [무음의 결계 망토] 상태이상 저항 성공!', 'c-cyan');
    return;
  }
  combat.playerChill += stacks;
  addLog(combat, `❄️ 냉기 +${stacks}중첩 (현재 ${combat.playerChill}/3)`, 'c-cyan');
  if (combat.playerChill >= 3) {
    combat.playerChill = 0;
    combat.apPenaltyNextTurn = Math.min(1, (combat.apPenaltyNextTurn || 0) + 1);
    addLog(combat, '🧊 [동결 발동!!] 냉기 3중첩 도달 — 다음 턴 AP -1!', 'c-red');
  }
}

export function applyPlayerDamage(ctx, rawAmount, sourceType, triggerDepth = 0, opts = {}) {
  if (!VALID_SOURCE_SET.has(sourceType)) {
    throw new Error(`유효하지 않은 피해 태그(sourceType): ${sourceType}`);
  }
  const { state, data, combat, bus, rng, addLog, emitGem } = ctx;
  const cc = data.statsConfig.combatConstants;

  if (triggerDepth > bus.maxTriggerDepth) {
    bus.loopGuardHits += 1;
    addLog(
      combat,
      `⚠️ [루프 차단기] 피해 적용 연쇄 깊이 ${triggerDepth} > ${bus.maxTriggerDepth} — 중단`,
      'c-amber'
    );
    return { hpLoss: 0, blocked: 0, concentrationBroken: false, guardBlocked: true };
  }

  const st = getEffectiveStats(state, data);
  let finalDmg = Math.max(1, Math.round(rawAmount));
  let enemyCritted = false;

  if (sourceType === 'external_attack') {
    let rawWithCrit = rawAmount;
    if (st.enemyCritChanceBonus > 0 && rng() < st.enemyCritChanceBonus) {
      rawWithCrit = rawAmount * cc.critMultiplier;
      enemyCritted = true;
    }
    let effectiveMult = st.dmgTakenMult + (combat.blitzExtraDmgMult || 0);
    if (combat.playerTempCurse) effectiveMult += 0.2;
    if (combat.b9fAxiom?.id === 'transparent_guard' && combat.shield <= 0) effectiveMult += 0.15;
    finalDmg = calcMitigatedDamage(rawWithCrit, st.def, effectiveMult, cc.minEffectiveDef);

    // Golden Scales Robe: caps single external_attack damage at 35% maxHp!
    if (hasGear(state, 'robe_scales')) {
      const cap = Math.max(1, Math.round(st.maxHp * 0.35));
      if (finalDmg > cap) {
        finalDmg = cap;
        addLog(combat, `⚖️ [황금 천칭의 법의] 단일 피격 최대 HP 35% 상한(${cap}) 적용!`, 'c-gold');
      }
    }
  } else if (sourceType === 'dot') {
    if (st.plagueFixedDot && combat.playerPoison > 0) {
      finalDmg = 1;
    } else if (st.dotResistPct > 0) {
      finalDmg = Math.max(1, Math.round(finalDmg * (1 - st.dotResistPct / 100)));
    }
  }

  let blocked = 0;
  let hpLoss = 0;
  let playerShieldBroken = false;
  const shieldBypassed = Boolean(opts.pierceShield);

  if (sourceType === 'external_attack' && combat.shield > 0 && !shieldBypassed) {
    blocked = Math.min(combat.shield, finalDmg);
    combat.shield -= blocked;
    hpLoss = finalDmg - blocked;
    if (blocked > 0) addLog(combat, `🛡️ 보호막이 외부 피해 ${blocked} 흡수!`, 'c-cyan');
    if (blocked > 0 && hpLoss === 0) {
      emitGem('smug', pickDialogue(data, 'shield_block'));
    }
    if (combat.shield === 0) {
      playerShieldBroken = true;
      addLog(combat, '💢 내 보호막이 깨졌다!', 'c-amber');
      bus.emit(
        'onShieldBreak',
        { ctx, target: 'player', absorbed: blocked, overflow: hpLoss },
        triggerDepth + 1
      );
    }
  } else {
    if (shieldBypassed && combat.shield > 0) {
      addLog(combat, '🪐 [보호막 관통!!] 공격이 보호막을 뚫고 들어왔다!', 'c-red');
    }
    hpLoss = finalDmg;
  }

  if (sourceType === 'external_attack' || sourceType === 'reflect') {
    combat.lastPlayerHit = {
      raw: Math.round(rawAmount),
      mitigated: finalDmg,
      blocked,
      hpLoss,
      dodged: false,
      sourceType,
      enemyCritted,
      turn: combat.turn,
    };
  }

  let concentrationBroken = false;

  if (hpLoss > 0) {
    state.hp = Math.max(0, state.hp - hpLoss);
    const tagLabel =
      sourceType === 'self_curse'
        ? '자해 저주'
        : sourceType === 'dot'
          ? '지속 피해'
          : sourceType === 'reflect'
            ? '마법 반사'
            : enemyCritted
              ? '치명 피격!'
              : '피격';
    addLog(combat, `💥 [${tagLabel}] HP -${hpLoss}`, 'c-red');
    if (sourceType === 'self_curse') {
      emitGem('smug', pickDialogue(data, 'self_curse_trigger'));
    }

    // DESIGN.md ABSOLUTE RULE: ONLY external_attack breaking through shield into HP disrupts concentration!
    if (sourceType === 'external_attack') {
      combat.externalHpDamageTaken += hpLoss;
      if (combat.guardFocus) {
        combat.guardFocus = false;
        addLog(combat, '✨ 위상 결계 효과로 연산 집중 유지!', 'c-cyan');
      } else {
        const hasRestraint = hasGear(state, 'restraint_runaway');
        const penalty = hasRestraint
          ? Math.round(cc.concentrationBreakPenalty * 0.5)
          : cc.concentrationBreakPenalty;
        const gaugeLost = Math.min(combat.calcGauge, penalty);
        combat.calcGauge = Math.max(0, combat.calcGauge - penalty);
        if (hasRestraint && !combat.restraintGuardUsed) {
          combat.restraintGuardUsed = true;
          addLog(combat, `⛓️ [폭주 마력 구속구] 연산 하락 반감(-${gaugeLost}) + 흐트러짐 1회 무효!`, 'c-cyan');
        } else {
          combat.disruptedTurns = 1;
          combat.disruptedUntilTurn = combat.turn + 1;
          concentrationBroken = true;
          emitGem(
            'panic',
            pickDialogue(data, 'focus_break', {
              fallback: '으윽! 맨몸으로 맞아서 연산이 흔들렸잖아!! 반칙이야 반칙!!',
            })
          );
          addLog(combat, `⚡ 맨몸 피격! 연산 게이지 -${gaugeLost} (1턴 흐트러짐)`, 'c-red');
        }
      }
    }

    if (state.hp > 0 && state.hp <= st.maxHp * 0.25 && !concentrationBroken) {
      emitGem('panic', pickDialogue(data, 'low_hp'));
    }
  }

  if (hpLoss > 0 || blocked > 0) {
    bus.emit('onTakeDamage', { ctx, amount: hpLoss, blocked, sourceType }, triggerDepth + 1);
    if (hpLoss > 0 && sourceType === 'self_curse') {
      bus.emit('onSelfDamage', { ctx, amount: hpLoss, sourceType }, triggerDepth + 1);
    }
  }

  return {
    hpLoss,
    blocked,
    playerShieldBroken,
    concentrationBroken,
    enemyCritted,
    sourceType,
    guardBlocked: false,
  };
}

export function dealEnemyDamage(ctx, rawAmount, opts = {}, triggerDepth = 0) {
  const { state, data, combat, bus, rng, addLog, emitGem } = ctx;
  const cc = data.statsConfig.combatConstants;

  if (!combat || combat.resolved) {
    return { dealt: 0, isCrit: false, reflected: 0, guardBlocked: false };
  }

  if (triggerDepth > bus.maxTriggerDepth) {
    bus.loopGuardHits += 1;
    addLog(
      combat,
      `⚠️ [루프 차단기] 공격 연쇄 깊이 ${triggerDepth} > ${bus.maxTriggerDepth} — 중단`,
      'c-amber'
    );
    return { dealt: 0, isCrit: false, reflected: 0, guardBlocked: true };
  }

  const st = getEffectiveStats(state, data);
  const physConv = findEquippedEngraving(state, 'phys_convert');
  const isPureSpell = opts.kind === 'magic' && !physConv;
  const isSpell = opts.kind === 'magic';
  const isPhys = opts.kind === 'physical' || Boolean(isSpell && physConv);
  const intent = getEnemyIntent(combat);
  const isTelegraphed = TELEGRAPH_INTENTS.has(intent.type);

  // Magic reflection (bypassed when phys_convert converts magic to physical!)
  if (isPureSpell && combat.enemy.reflect) {
    const reflected = Math.max(1, Math.round(rawAmount * 0.65));
    addLog(combat, '🪞 거울 반사 발동! 마법이 젬쨩에게 튕겨 돌아왔다!', 'c-red');
    emitGem(
      'panic',
      pickDialogue(data, 'reflect_hit', {
        fallback: '어, 엇?! 내 마법이 왜 나한테 돌아와?! 물리 스킬이나 물리 변환 술식으로 깨야지!!',
      })
    );
    applyPlayerDamage(ctx, reflected, 'reflect', triggerDepth + 1);
    return { dealt: 0, isCrit: false, reflected, guardBlocked: false };
  }

  // B5F Rift Hound even-turn 60% evasion!
  if (
    combat.enemy.passive === 'even_turn_evasion' &&
    combat.turn % 2 === 0 &&
    !opts.forceCrit &&
    !opts.ignoreDef &&
    rng() < 0.6
  ) {
    addLog(combat, `💨 [차원 도약 사냥개] 짝수 턴 공간 도약 회피! (${opts.label || '공격'} 빗나감)`, 'c-amber');
    return { dealt: 0, isCrit: false, reflected: 0, evaded: true, guardBlocked: false };
  }

  // Gold Slime (all damage fixed to 1) & B4F Ice Golem 3-hit Shell
  if (combat.enemy.passive === 'gold_slime_fixed1') {
    combat.enemy.hp = Math.max(0, combat.enemy.hp - 1);
    addLog(combat, `✨ [황금 슬라임] 피해 1 고정! (남은 HP ${combat.enemy.hp})`, 'c-gold');
    bus.emit('onHit', { ctx, rawAmount, dealt: 1, isCrit: false, kind: opts.kind, label: opts.label, isFollowUp: !!opts.isFollowUp, appliedPoison: 0, isTelegraphed }, triggerDepth + 1);
    return { dealt: 1, isCrit: false, reflected: 0, guardBlocked: false };
  }

  if (combat.enemy.iceShell > 0 && !opts.ignoreDef) {
    combat.enemy.iceShell -= 1;
    combat.enemy.hp = Math.max(0, combat.enemy.hp - 1);
    addLog(combat, `🧊 [빙결 갑각] ${opts.label || '공격'} 피해 1 고정! (잔여 갑각 ${combat.enemy.iceShell}회)`, 'c-cyan');
    if (combat.enemy.iceShell === 0) addLog(combat, '💥 얼음 결정 골렘의 빙결 갑각이 산산조각 났다!!', 'c-gold');
    bus.emit('onHit', { ctx, rawAmount, dealt: 1, isCrit: false, kind: opts.kind, label: opts.label, isFollowUp: !!opts.isFollowUp, appliedPoison: 0, isTelegraphed }, triggerDepth + 1);
    return { dealt: 1, isCrit: false, reflected: 0, guardBlocked: false };
  }

  let mult = 1.0;
  if (isSpell && combat.calcGauge >= cc.calcThresholdHigh) mult += cc.calcHighSpellBonus;
  if (isSpell && !opts.isFollowUp && combat.nextMagicBonus > 0) {
    mult += combat.nextMagicBonus;
    combat.nextMagicBonus = 0;
  }
  if (opts.overclock) {
    mult *= st.overclockMultiplier;
    const rc = findEquippedEngraving(state, 'runaway_chant');
    if (rc) mult += rc.state === 'purified' ? 0.2 : 0.4;
    if (findEquippedEngraving(state, 'mut_infinite_core')) mult += 0.4;
  }

  // B6F Curse Resonance (+10% player damage per active curse)
  if (combat.reservoirFieldActive && st.activeCurses > 0) {
    mult += st.activeCurses * 0.1;
  }

  // Engraving & Gear damage multipliers
  const ov = findEquippedEngraving(state, 'overload');
  if (ov && isSpell) mult += ov.state === 'purified' ? 0.175 : 0.35;
  const mpMut = findEquippedEngraving(state, 'mut_perpetual');
  if (mpMut && isSpell) mult += 0.45;
  const greed = findEquippedEngraving(state, 'taboo_greed');
  if (greed) mult += st.activeCurses * (greed.state === 'purified' ? 0.075 : 0.15);
  if (hasGear(state, 'necklace_taboo')) mult += st.activeCurses * 0.12;
  const glass = findEquippedEngraving(state, 'glass_cannon');
  if (glass) mult += glass.state === 'purified' ? 0.15 : 0.3;

  const mc = findEquippedEngraving(state, 'mana_compress');
  if (mc && (opts.baseAp || 0) >= 2 && !opts.isFollowUp) mult += mc.state === 'purified' ? 0.225 : 0.45;

  const ev = findEquippedEngraving(state, 'executioner_verdict');
  if (ev) {
    const eRatio = combat.enemy.hp / combat.enemy.maxHp;
    if (eRatio <= 0.4) mult += ev.state === 'purified' ? 0.25 : 0.5;
    else if (hasActiveCursePenalty(state, data, 'executioner_verdict') && eRatio >= 0.8) {
      mult = Math.max(0.4, mult - 0.2);
    }
  }

  const bt = findEquippedEngraving(state, 'blitz_tempo');
  const ak = findEquippedEngraving(state, 'mut_akashic_accel');
  if (combat.turn <= 2 && (bt || ak)) {
    const btBonus = bt ? (bt.state === 'purified' ? 0.125 : 0.25) : 0;
    const akBonus = ak ? 0.3 : 0;
    mult += Math.max(btBonus, akBonus);
  }

  // Death's Edge (HP <= 25% -> 1.8x) & ★ Zero Point Burst (+1.5% per 1% missing HP)
  const de = findEquippedEngraving(state, 'deaths_edge');
  if (de && state.hp <= st.maxHp * 0.25) {
    mult *= de.state === 'purified' ? 1.4 : 1.8;
  }
  if (findEquippedEngraving(state, 'mut_zero_point')) {
    const missingPct = Math.max(0, (1 - state.hp / st.maxHp) * 100);
    mult *= 1 + missingPct * 0.015;
  }

  const sc = findEquippedEngraving(state, 'status_converter');
  const debuffStacks = (combat.playerPoison || 0) + (combat.playerBurn || 0) + (combat.playerChill || 0);
  if (sc && debuffStacks > 0) mult += Math.min(0.6, debuffStacks * (sc.state === 'purified' ? 0.06 : 0.12));

  if (hasActiveCursePenalty(state, data, 'toxin_inject') && !opts.isFollowUp) {
    mult = Math.max(0.35, mult - 0.25);
  }

  const ws = findEquippedEngraving(state, 'weakness_sight');
  let forceCritByWeakness = false;
  if (ws) {
    if (isTelegraphed) forceCritByWeakness = true;
    else if (hasActiveCursePenalty(state, data, 'weakness_sight') && !opts.isFollowUp) {
      mult = Math.max(0.4, mult - 0.15);
    }
  }

  if (hasGear(state, 'glasses_researcher') && isTelegraphed) mult += 0.15;

  // Gambler's Twin Dice (75% ~ 140% roll; AP +1 checked ONLY on first hit of cast, 1/turn)
  if (hasGear(state, 'dice_gambler') && !opts.isFollowUp) {
    if (opts.isFirstHit !== false) {
      const roll = 0.75 + rng() * 0.65;
      combat.currentCastDiceRoll = roll;
      mult *= roll;
      if (roll >= 1.2 && !combat.gamblerApUsedThisTurn) {
        const gained = grantBonusAp(
          ctx,
          'dice_gambler',
          `🎲 [도박사의 쌍두 주사위] 대박(${Math.round(roll * 100)}%)!! AP +1!`
        );
        if (gained > 0) combat.gamblerApUsedThisTurn = true;
      }
    } else if (combat.currentCastDiceRoll != null) {
      mult *= combat.currentCastDiceRoll;
    }
  }

  // B8F Silence Pulse (even turns pure magic -50%), Grand Inquisitor (-40%), B10F Core Cycle 3 (-40%)
  if (isPureSpell && !opts.isFollowUp) {
    if (combat.silenceFieldActive && combat.turn % 2 === 0) {
      mult *= 0.5;
      addLog(combat, '🔕 [B8F 무음 파동] 짝수 턴 순수 마법 피해 -50%!', 'c-cyan');
    }
    if (combat.coreFieldActive && getCoreCycleStage(combat) === 3) {
      mult *= 0.6;
      addLog(combat, '🧬 [B10F 코어 순환: 무음] 순수 마법 피해 -40%!', 'c-cyan');
    }
    if (combat.enemy.passive === 'inquisitor_anti_magic') {
      mult *= 0.6;
    }
  }

  // B9F Gold Automaton: odd turn pure magic -85% <-> even turn physical -85%
  if (combat.enemy.passive === 'immunity_switch' && !opts.ignoreDef) {
    if (combat.turn % 2 === 1 && isPureSpell) {
      mult *= 0.15;
      addLog(combat, '⚙️ [황금 자동인형: 홀수 턴 마법 면역] 순수 마법 피해 -85%!', 'c-amber');
    } else if (combat.turn % 2 === 0 && isPhys) {
      mult *= 0.15;
      addLog(combat, '⚙️ [황금 자동인형: 짝수 턴 물리 면역] 물리 피해 -85%!', 'c-amber');
    }
  }

  // Codex Kill Mastery Damage Bonus (+10% / +20% vs researched monsters!)
  const codexMastery = getCodexMasteryBonus(state, data, combat.enemy.id);
  if (codexMastery > 0) mult += codexMastery;

  // B6F Mirage Clones (-50% damage taken while clones > 0)
  if (combat.enemy.mirageClones > 0) {
    mult *= 0.5;
  }

  // B7F Furnace Guard armor shattered (takes 2x damage!)
  if (combat.enemy.armorShatteredTurns > 0) {
    mult *= 2.0;
  }

  // Crit check
  const nextBonus = !opts.isFollowUp ? combat.nextCritBonus || 0 : 0;
  if (!opts.isFollowUp && combat.nextCritBonus && !opts.keepNextCritBonus) combat.nextCritBonus = 0;
  const physGearCrit = isPhys && hasGear(state, 'dagger_mana') ? 0.15 : 0;
  const critRate = Math.min(0.95, st.critChance + physGearCrit + nextBonus);
  const isCrit = Boolean(opts.forceCrit || forceCritByWeakness || rng() < critRate);

  if (isCrit) {
    let critMult = st.critMultiplier;
    if (combat.b9fAxiom?.id === 'crit_focus') critMult += 0.3;
    if (getAxiomPhase(combat.enemy) === 3) critMult += 0.4;
    mult *= critMult;
  } else {
    if (combat.b9fAxiom?.id === 'crit_focus') mult *= 0.8;
    if (getAxiomPhase(combat.enemy) === 3) {
      mult *= 0.5;
      addLog(combat, '⚖️ [액시엄 3P 치명 공리] 비치명타 피해 -50%!', 'c-amber');
    }
  }

  let enemyEffDef = opts.ignoreDef ? 0 : combat.enemy.def;
  if (physConv) enemyEffDef = Math.round(enemyEffDef * (physConv.state === 'purified' ? 0.9 : 0.8));
  if (combat.turn === 1 && hasGear(state, 'grimoire_blank')) enemyEffDef = Math.round(enemyEffDef * 0.75);
  if (isCrit && hasGear(state, 'tome_overload')) enemyEffDef = Math.round(enemyEffDef * 0.85);

  let dmg = opts.ignoreDef
    ? Math.max(1, Math.round(rawAmount))
    : calcMitigatedDamage(rawAmount * mult, enemyEffDef, 1.0, cc.minEffectiveDef);

  // Enemy shield / reflect breaker multipliers
  if (combat.enemy.shield > 0 || combat.enemy.reflect) {
    if (opts.barrierMult) dmg = Math.round(dmg * opts.barrierMult);
    if (hasGear(state, 'hammer_rebel')) dmg = Math.round(dmg * 2.0);
    const brk =
      findEquippedEngraving(state, 'breaker_wedge') ||
      findEquippedEngraving(state, 'mut_flash_break');
    if (brk) {
      const bm = brk.state === 'purified' ? 1.75 : 2.5;
      dmg = Math.round(dmg * bm);
      addLog(combat, `🔨 [결계 파쇄] 보호막·결계에 ${bm}배 증폭!`, 'c-gold');
    }

    if (combat.enemy.shield > 0) {
      const shHit = Math.min(combat.enemy.shield, dmg);
      combat.enemy.shield -= shHit;
      dmg -= shHit;
      if (shHit > 0 && combat.enemy.shield > 0) {
        addLog(combat, `🛡️ 적 보호막 -${shHit} (잔여 ${combat.enemy.shield})`, 'c-cyan');
      }
      if (combat.enemy.shield === 0) {
        combat.enemy.reflect = false;
        addLog(combat, '💥 적의 결계·보호막을 산산조각 냈다!', 'c-gold');
        bus.emit(
          'onShieldBreak',
          { ctx, target: 'enemy', absorbed: shHit, isFollowUp: !!opts.isFollowUp },
          triggerDepth + 1
        );
      }
    } else if (combat.enemy.reflect && isPhys) {
      combat.enemy.reflect = false;
      addLog(combat, '⚔️ 물리 타격으로 반사 결계를 깨부쉈다!', 'c-gold');
      bus.emit(
        'onShieldBreak',
        { ctx, target: 'enemy', absorbed: 0, reflectOnly: true, isFollowUp: !!opts.isFollowUp },
        triggerDepth + 1
      );
    }
  }

  let hpDealt = 0;
  if (dmg > 0 && combat.enemy.hp > 0) {
    hpDealt = Math.min(combat.enemy.hp, dmg);
    combat.enemy.hp = Math.max(0, combat.enemy.hp - dmg);
    combat.lastHitWasOverclock = Boolean(opts.overclock);
    addLog(combat, `${isCrit ? '💥치명! ' : ''}${opts.label || '공격'} → 적 HP -${dmg}`, isCrit ? 'c-gold' : '');
    if (isCrit && !opts.overclock) {
      emitGem('smug', pickDialogue(data, 'crit_hit'));
    }

    // B10F Omega Bug 3-Phase transition alerts!
    if (combat.enemy.passive === 'omega_3phase' && combat.enemy.hp > 0) {
      const nowPhase = getOmegaPhase(combat.enemy);
      if (nowPhase > (combat.enemy.omegaPhaseSeen || 1)) {
        combat.enemy.omegaPhaseSeen = nowPhase;
        if (nowPhase === 2) {
          combat.enemy.calcGauge = Math.max(combat.enemy.calcGauge || 0, 50);
          addLog(combat, '🧬 [오메가 버그 2페이즈 돌입!!] 보스 오버클럭 회로 + 임시 저주 활성!', 'c-red');
          emitGem('overclock', '오메가 버그 2페이즈! 보스 연산 게이지 차오르기 전에 교란시켜 버려!!');
        } else if (nowPhase === 3) {
          combat.enemy.calcGauge = Math.min(100, (combat.enemy.calcGauge || 0) + 40);
          addLog(combat, '🔥 [오메가 버그 3페이즈 각성!!] 젬쨩의 활성 저주를 복사해 공격력 증폭!!', 'c-red');
          emitGem('panic', '으악!! 내 저주 세팅을 그대로 베껴서 공격력을 올리잖아?! 마지막 화력으로 끝장내!!');
        }
      }
    }
  }

  if (opts.applyEnemyPoison && combat.enemy.hp > 0) {
    combat.enemy.poison = (combat.enemy.poison || 0) + opts.applyEnemyPoison;
    addLog(combat, `☠️ 적에게 독 +${opts.applyEnemyPoison}중첩 (총 ${combat.enemy.poison})`, 'c-green');
  }

  if (opts.applyEnemyBurn && combat.enemy.hp > 0) {
    const burnAdd = opts.overclock ? opts.applyEnemyBurn * 2 : opts.applyEnemyBurn;
    combat.enemy.burn = (combat.enemy.burn || 0) + burnAdd;
    addLog(combat, `🔥 적에게 화상 +${burnAdd}중첩 (총 ${combat.enemy.burn})`, 'c-amber');
  }

  if (opts.drainEnemyCalc && combat.enemy.calcGauge > 0 && !combat.disruptAppliedThisTurn) {
    const drained = Math.min(combat.enemy.calcGauge, opts.drainEnemyCalc);
    if (drained > 0) {
      combat.disruptAppliedThisTurn = true;
      combat.enemy.calcGauge = Math.max(0, combat.enemy.calcGauge - drained);
      addLog(combat, `⚡ [술식 교란파] 적 연산 게이지 -${drained}!`, 'c-cyan');
    }
  }

  bus.emit(
    'onHit',
    {
      ctx,
      rawAmount,
      dealt: hpDealt,
      isCrit,
      kind: isPhys ? 'physical' : opts.kind,
      label: opts.label,
      isFollowUp: !!opts.isFollowUp,
      appliedPoison: opts.applyEnemyPoison || 0,
      isTelegraphed,
    },
    triggerDepth + 1
  );

  if (isCrit) {
    bus.emit(
      'onCrit',
      {
        ctx,
        dealt: hpDealt,
        kind: isPhys ? 'physical' : opts.kind,
        label: opts.label,
        critRefundAp: opts.critRefundAp || 0,
        isFollowUp: !!opts.isFollowUp,
      },
      triggerDepth + 1
    );
  }

  return { dealt: hpDealt, isCrit, reflected: 0, guardBlocked: false };
}

export function useCombatSkill(ctx, skillId) {
  const { state, data, combat, bus, addLog, emitGem } = ctx;
  if (!combat || combat.resolved || state.hp <= 0) return { ok: false, reason: 'inactive' };

  const st = getEffectiveStats(state, data);

  if (
    skillId === 'potion' ||
    skillId === 'antidote' ||
    skillId === 'mana_potion' ||
    skillId === 'ether_ampoule' ||
    skillId === 'chant_elixir'
  ) {
    const freeFlask = hasGear(state, 'flask_alchemist') && !combat.freePotionUsedThisTurn;
    const apCost = freeFlask ? 0 : 1;
    if (combat.ap < apCost) return { ok: false, reason: 'cost' };

    let healMult = 1.0;
    if (hasActiveCursePenalty(state, data, 'pain_circuit')) healMult *= 0.5;
    if (hasActiveCursePenalty(state, data, 'deaths_edge')) healMult *= 0.5;
    if (combat.furnaceFieldActive) healMult *= 0.6;

    if (skillId === 'potion') {
      if ((state.potions || 0) < 1) return { ok: false, reason: 'cost' };
      combat.ap -= apCost;
      if (freeFlask) combat.freePotionUsedThisTurn = true;
      state.potions -= 1;
      const heal = Math.max(1, Math.round(35 * healMult));
      state.hp = Math.min(st.maxHp, state.hp + heal);
      addLog(combat, `🧪 회복 포션 사용!${freeFlask ? ' (플라스크 AP 0!)' : ''} HP +${heal}`, 'c-green');
      emitGem(
        'happy',
        pickDialogue(data, 'use_hp_potion', {
          fallback: `회복 포션 꿀꺽! HP +${heal} 회복했어~`,
        })
      );
    } else if (skillId === 'antidote') {
      if ((state.antidotes || 0) < 1) return { ok: false, reason: 'cost' };
      combat.ap -= apCost;
      if (freeFlask) combat.freePotionUsedThisTurn = true;
      state.antidotes -= 1;
      combat.playerPoison = 0;
      combat.playerBurn = 0;
      combat.playerChill = 0;
      combat.playerSilenced = false;
      const heal = Math.max(1, Math.round(12 * healMult));
      state.hp = Math.min(st.maxHp, state.hp + heal);
      addLog(combat, `🌿 연금 해독제 사용! 모든 상태이상·침묵 해제 + HP +${heal}`, 'c-green');
      emitGem('happy', '크으~ 해독제로 상태이상 싹 날려 버렸어!');
    } else if (skillId === 'mana_potion') {
      if ((state.manaPotions || 0) < 1) return { ok: false, reason: 'cost' };
      combat.ap -= apCost;
      if (freeFlask) combat.freePotionUsedThisTurn = true;
      state.manaPotions -= 1;
      state.mp = Math.min(st.maxMp, state.mp + 20);
      addLog(combat, `💧 초급 마력 회복 포션 사용!${freeFlask ? ' (플라스크 AP 0!)' : ''} MP +20`, 'c-cyan');
      emitGem('happy', pickDialogue(data, 'use_mp_potion'));
    } else if (skillId === 'ether_ampoule') {
      if ((state.etherAmpoules || 0) < 1) return { ok: false, reason: 'cost' };
      combat.ap -= apCost;
      if (freeFlask) combat.freePotionUsedThisTurn = true;
      state.etherAmpoules -= 1;
      state.mp = Math.min(st.maxMp, state.mp + 38);
      addLog(combat, `⚗️ 고농축 에테르 앰플 사용!${freeFlask ? ' (플라스크 AP 0!)' : ''} MP +38`, 'c-cyan');
      emitGem('happy', pickDialogue(data, 'use_mp_potion'));
    } else if (skillId === 'chant_elixir') {
      if ((state.chantElixirs || 0) < 1) return { ok: false, reason: 'cost' };
      combat.ap -= apCost;
      if (freeFlask) combat.freePotionUsedThisTurn = true;
      state.chantElixirs -= 1;
      combat.chantElixirTurns = (combat.chantElixirTurns || 0) + 3;
      addLog(
        combat,
        `✨ 영창 가속 엘릭서 사용!${freeFlask ? ' (플라스크 AP 0!)' : ''} ${combat.chantElixirTurns}턴간 턴 시작 MP 회복 +6!`,
        'c-cyan'
      );
      emitGem('smug', pickDialogue(data, 'use_mp_potion'));
    }
    checkCombatEnd(ctx);
    return { ok: true, skillId };
  }

  if (skillId === 'unstable_mana_drink') {
    if ((state.unstableManaDrinks || 0) < 1) return { ok: false, reason: 'cost' };
    // Always AP 0 and never consumes freePotionUsedThisTurn!
    state.unstableManaDrinks -= 1;
    state.mp = Math.min(st.maxMp, state.mp + 30);
    const calcGain = gainCalcGauge(ctx, 20);
    addLog(
      combat,
      `⚡ 불안정 마력 드링크 사용! (AP 0) MP +30, 연산 게이지 +${calcGain}, 자해 6(self_curse)!`,
      'c-purple'
    );
    applyPlayerDamage(ctx, 6, 'self_curse', 0);
    if (state.hp > 0) {
      emitGem('overclock', pickDialogue(data, 'use_mp_potion'));
    }
    checkCombatEnd(ctx);
    return { ok: true, skillId };
  }

  const skill = data.skillsById[skillId];
  if (!skill) return { ok: false, reason: 'unknown_skill' };
  if (!state.equippedSkills.includes(skillId)) return { ok: false, reason: 'not_equipped' };
  if (combat.frozenSkillId === skillId) {
    emitGem('annoyed', `어라?! [${skill.name}] 슬롯이 얼어붙어 있잖아! 이번 턴은 다른 스킬 써!`);
    return { ok: false, reason: 'frozen' };
  }

  const hasPhysConvert = Boolean(findEquippedEngraving(state, 'phys_convert'));
  if (combat.playerSilenced && skill.kind === 'magic' && !hasPhysConvert) {
    emitGem('annoyed', '침묵 걸려서 순수 마법을 못 써! 물리 스킬이나 [물리 변환 술식]이 필요해!');
    return { ok: false, reason: 'silenced' };
  }

  const preCastAxiomPhase = getAxiomPhase(combat.enemy);
  const cost = getEffectiveSkillCost(state, combat, skill, data);
  if (combat.ap < cost.ap || state.mp < cost.mp) {
    if (combat.ap >= cost.ap && state.mp < cost.mp) {
      emitGem('panic', pickDialogue(data, 'mp_empty'));
    }
    return { ok: false, reason: 'cost' };
  }

  // Payment, free-ticket consume/expire, and single cast counter update
  combat.ap -= cost.ap;
  state.mp -= cost.mp;
  if (cost.usedChainFree) {
    combat.chainFreeReady = false;
    combat.chainFreeUsedThisTurn = true;
  } else if (combat.chainFreeReady && skill.ap >= 2) {
    combat.chainFreeReady = false;
    combat.chainFreeUsedThisTurn = true;
  }

  combat.skillsCastThisTurn = (combat.skillsCastThisTurn || 0) + 1;
  if (cost.ap > 0) combat.paidSkillsCastThisTurn = (combat.paidSkillsCastThisTurn || 0) + 1;
  combat.lastSkillId = skill.id;
  combat.lastSkillBaseAp = skill.ap || 1;
  combat.mpSpentThisCombat = (combat.mpSpentThisCombat || 0) + cost.mp;

  combat.castSeq = (combat.castSeq || 0) + 1;
  combat.currentCastId = combat.castSeq;
  combat.currentCastPaidAp = cost.ap;
  combat.currentCastDiceRoll = null;

  let isOverclock = false;
  try {
    const ocThreshold = data.statsConfig.combatConstants.calcOverclockAt;
    isOverclock = Boolean(skill.canOverclock && combat.calcGauge >= ocThreshold);
    const preCastGauge = combat.calcGauge;

    if (isOverclock) {
      combat.calcGauge = 0;
      emitGem(
        'overclock',
        pickDialogue(data, 'overclock', {
          fallback: `연산 100% 오버클럭!! 이 천재의 [${skill.name}] 맛 좀 봐라♡`,
        })
      );
    } else if (skill.calcGain) {
      gainCalcGauge(ctx, skill.calcGain);
    }

    bus.emit('onSkillCast', { ctx, skill, isOverclock, mpSpent: cost.mp, apPaid: cost.ap }, 0);
    if (state.hp <= 0 || combat.enemy.hp <= 0 || combat.resolved) {
      checkCombatEnd(ctx);
      return { ok: true, skillId, isOverclock };
    }

    // B9F Axiom Phase 1 decree: exactly 3rd skill in a single turn triggers counterattack (18) once/turn before main effect!
    if (
      preCastAxiomPhase === 1 &&
      combat.skillsCastThisTurn === 3 &&
      !combat.axiomCounterUsedThisTurn &&
      combat.enemy.hp > 0 &&
      state.hp > 0
    ) {
      combat.axiomCounterUsedThisTurn = true;
      addLog(combat, '⚖️ [액시엄 1P: 2행동 제한 공리 위반!] 즉시 심판 반격(18)!', 'c-red');
      applyPlayerDamage(ctx, 18, 'external_attack', 1);
      if (state.hp <= 0 || combat.enemy.hp <= 0 || combat.resolved) {
        checkCombatEnd(ctx);
        return { ok: true, skillId, isOverclock };
      }
    }

    if (skill.kind === 'defense') {
      let val = Math.round(
        st.atk * (skill.shieldAtkRatio || 0.9) + st.def * (skill.shieldDefRatio || 1.5)
      );
      const ip = findEquippedEngraving(state, 'iron_price');
      const rc = findEquippedEngraving(state, 'mut_reflect_citadel');
      if (ip) val = Math.round(val * (ip.state === 'purified' ? 1.225 : 1.45));
      if (rc) val = Math.round(val * 1.45);
      const commonShieldCount = getAllEquippedEngravings(state).filter(
        (e) => e.id === 'c_shield_1'
      ).length;
      if (commonShieldCount > 0) val = Math.round(val * (1 + 0.1 * commonShieldCount));
      if (combat.b9fAxiom?.id === 'transparent_guard') val = Math.round(val * 1.25);

      // B5F Gravity Observatory: odd turns halve shield generation!
      if (combat.gravityFieldActive && combat.turn % 2 === 1) {
        val = Math.max(1, Math.round(val * 0.5));
        addLog(combat, '🪐 [B5F 중력 반전] 홀수 턴 보호막 생성량 -50%!', 'c-amber');
      }

      combat.shield += val;
      if (skill.guardFocus) combat.guardFocus = true;
      const notes = [];
      if (skill.cleansePoison && combat.playerPoison > 0) {
        const r = Math.min(combat.playerPoison, skill.cleansePoison);
        combat.playerPoison -= r;
        notes.push(`독 -${r}`);
      }
      if (skill.cleanseChill && combat.playerChill > 0) {
        const r = Math.min(combat.playerChill, skill.cleanseChill);
        combat.playerChill -= r;
        notes.push(`냉기 -${r}`);
      }
      if (skill.nextTurnBonusAp) {
        const prevRes = combat.reservedBonusAp || 0;
        if (prevRes < 1) {
          combat.reservedBonusAp = 1;
          notes.push('다음 턴 AP +1');
        }
      }
      const extra = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      addLog(combat, `🛡️ [${skill.name}] 보호막 +${val}${extra}, 연산 붕괴 방어!`, 'c-cyan');
      emitGem(
        'smug',
        pickDialogue(data, 'shield_block', {
          fallback: '예고까지 다 보이는데 맞아 줄 리가 없잖아~?',
        })
      );
    } else if (skill.kind === 'utility') {
      if (skill.nextCritBonus) combat.nextCritBonus = (combat.nextCritBonus || 0) + skill.nextCritBonus;
      if (skill.nextMagicBonus) combat.nextMagicBonus = (combat.nextMagicBonus || 0) + skill.nextMagicBonus;
      addLog(combat, `⚡ [${skill.name}] 발동! 연산 게이지 ${combat.calcGauge}/100!`, 'c-cyan');
      emitGem(
        'smug',
        pickDialogue(data, 'skill_cast', {
          fallback: '흐응~ 다음 한 방은 계산 완벽히 끝났거든♡',
        })
      );
    } else {
      if (!isOverclock) {
        emitGem('smug', pickDialogue(data, 'skill_cast'));
      }
      let raw = st.atk * (skill.atkRatio || 1.0);
      if (skill.calcScaleBonus) {
        const gaugeForScale = isOverclock ? ocThreshold : preCastGauge;
        raw *= 1 + (gaugeForScale / 100) * skill.calcScaleBonus;
      }
      if (isOverclock && skill.overclockBonusCalcSplash) {
        raw *= 1 + skill.overclockBonusCalcSplash;
      }
      if (skill.shieldDamageRatio && combat.shield > 0) {
        raw += combat.shield * skill.shieldDamageRatio;
      }
      if (skill.detonateEnemyPoisonRatio && combat.enemy.poison > 0) {
        const stacks = combat.enemy.poison;
        raw += st.atk * skill.detonateEnemyPoisonRatio * stacks;
        addLog(combat, `💥 [맹독 기폭] 적 독 ${stacks}중첩 연쇄 폭발!`, 'c-gold');
      }
      if (skill.mpRestore) {
        state.mp = Math.min(st.maxMp, state.mp + skill.mpRestore);
        addLog(combat, `💧 [${skill.name}] 마력 회수 MP +${skill.mpRestore}!`, 'c-cyan');
      }

      const hits = skill.hits || 1;
      for (let h = 0; h < hits; h += 1) {
        if (combat.enemy.hp <= 0 || combat.resolved) break;
        dealEnemyDamage(
          ctx,
          raw,
          {
            kind: skill.kind,
            baseAp: skill.ap,
            overclock: isOverclock,
            critRefundAp: h === 0 ? skill.critRefundAp || 0 : 0,
            barrierMult: skill.barrierMult || 0,
            applyEnemyPoison: h === 0 ? skill.applyEnemyPoison || 0 : 0,
            applyEnemyBurn: h === 0 ? skill.applyEnemyBurn || 0 : 0,
            drainEnemyCalc: h === 0 ? skill.drainEnemyCalc || 0 : 0,
            keepNextCritBonus: h < hits - 1,
            isFirstHit: h === 0,
            label: isOverclock
              ? `⚡오버클럭 ${skill.name}`
              : hits > 1
                ? `${skill.name} (${h + 1}/${hits})`
                : skill.name,
          },
          0
        );
      }
    }
  } finally {
    combat.currentCastId = 0;
    combat.currentCastPaidAp = 0;
    combat.currentCastDiceRoll = null;
  }

  checkCombatEnd(ctx);
  if (!combat.resolved && state.hp > 0 && state.mp < 4) {
    emitGem('annoyed', pickDialogue(data, 'mp_empty'));
  }
  return { ok: true, skillId, isOverclock };
}

export function endPlayerTurn(ctx) {
  const { state, data, combat, bus, rng, addLog, emitGem } = ctx;
  if (!combat || combat.resolved) return { ended: true };

  // Snapshot ending AP before turn-end hooks modify or bank AP
  const endingAp = combat.ap;

  // 1. Player turn-end hooks
  bus.emit('onTurnEnd', { ctx, turn: combat.turn, endingAp }, 0);
  if (checkCombatEnd(ctx)) return { ended: true, outcome: combat.outcome };

  // B9F Scale Knight: 2 consecutive turns ending at AP 0 trigger balance counter (16)!
  if (combat.enemy.passive === 'ap_exhaust_counter' && combat.enemy.hp > 0 && state.hp > 0) {
    if (endingAp === 0) {
      combat.knightEmptyTurns = (combat.knightEmptyTurns || 0) + 1;
      if (combat.knightEmptyTurns >= 2) {
        combat.knightEmptyTurns = 0;
        addLog(combat, '⚖️ [심판의 천칭 기사] 연속 2턴 AP 0 소진 감지 — 천칭 반격(16)!', 'c-red');
        applyPlayerDamage(ctx, 16, 'external_attack', 1);
        if (checkCombatEnd(ctx)) return { ended: true, outcome: combat.outcome };
      } else {
        addLog(combat, '⚖️ [심판의 천칭 기사] AP 0 경고 (1/2) — 다음 턴도 0 종료 시 천칭 반격(16)!', 'c-amber');
      }
    } else {
      combat.knightEmptyTurns = 0;
    }
  }

  if (combat.disruptedTurns > 0 && combat.turn >= (combat.disruptedUntilTurn || 0)) {
    combat.disruptedTurns = 0;
    combat.disruptedUntilTurn = 0;
  }
  combat.frozenSkillId = null;
  combat.playerSilenced = false;

  // Field Gimmicks at Turn End
  const coreCycle = getCoreCycleStage(combat);
  if ((combat.toxicFieldActive || coreCycle === 1) && state.hp > 0) {
    combat.playerPoison += 2;
    addLog(
      combat,
      coreCycle === 1
        ? '🧬 [B10F 코어 순환: 독안개] 본인 독 +2중첩!'
        : '☠️ [독안개 심부] 짙은 포자가 스며들었다! 본인 독 +2중첩',
      'c-purple'
    );
  }
  if (((combat.reactorFieldActive && combat.turn % 3 === 0) || coreCycle === 2) && state.hp > 0) {
    const drainAmt = coreCycle === 2 ? 8 : 10;
    const beforeMp = state.mp;
    state.mp = Math.max(0, state.mp - drainAmt);
    addLog(
      combat,
      coreCycle === 2
        ? `🧬 [B10F 코어 순환: 마력 증발] MP -${beforeMp - state.mp} + 과전류!`
        : `⚡ [B3F 기관실 폭주] 3턴 마력 증발! MP -${beforeMp - state.mp} + 과전류!`,
      'c-amber'
    );
    applyPlayerDamage(ctx, drainAmt, 'dot', 0);
  }
  if (combat.cryoFieldActive && state.hp > 0) {
    if (endingAp === 0) {
      combat.cryoEmptyTurns = (combat.cryoEmptyTurns || 0) + 1;
      if (combat.cryoEmptyTurns >= 2) {
        combat.cryoEmptyTurns = 0;
        addPlayerChill(ctx, 1);
      } else {
        addLog(combat, '❄️ [B4F 영창 보존고] AP 0 경고 (1/2) — 다음 턴도 0 종료 시 냉기 +1!', 'c-cyan');
      }
    } else {
      combat.cryoEmptyTurns = 0;
      if (combat.playerChill > 0) {
        combat.playerChill = Math.max(0, combat.playerChill - 1);
        addLog(combat, `🔥 잔여 AP(${endingAp}) 유지로 냉기 -1 해동!`, 'c-cyan');
      }
    }
  }
  // Player Poison & Burn DoTs ('dot' tag — NEVER breaks concentration!)
  if (combat.playerPoison > 0 && state.hp > 0) {
    addLog(combat, `☠️ 플레이어 독 중첩(${combat.playerPoison}) 발동!`, 'c-purple');
    applyPlayerDamage(ctx, combat.playerPoison * 3, 'dot', 0);
    combat.playerPoison = Math.max(0, combat.playerPoison - 1);
  }
  if (combat.playerBurn > 0 && state.hp > 0) {
    addLog(combat, `🔥 플레이어 화상(${combat.playerBurn}) 발동!`, 'c-amber');
    applyPlayerDamage(ctx, combat.playerBurn * 4, 'dot', 0);
    combat.playerBurn = Math.max(0, combat.playerBurn - 1);
  }
  if (combat.furnaceFieldActive && state.hp > 0) {
    combat.playerBurn += 1;
    addLog(combat, '🔥 [B7F 소각 열기] 화상 +1중첩 누적! (다음 턴 지속 피해)', 'c-amber');
  }

  // Enemy Poison & Burn DoTs
  if (combat.enemy.poison > 0 && combat.enemy.hp > 0) {
    const ePoisonDmg = combat.enemy.poison * 4;
    combat.enemy.hp = Math.max(0, combat.enemy.hp - ePoisonDmg);
    addLog(combat, `☠️ 적 독 지속 피해! 적 HP -${ePoisonDmg}`, 'c-green');
    combat.enemy.poison = Math.max(0, combat.enemy.poison - 1);
    if (combat.enemy.hp <= 0) combat.killedByDot = true;
  }
  if (combat.enemy.burn > 0 && combat.enemy.hp > 0) {
    const eBurnDmg = combat.enemy.burn * 5;
    combat.enemy.hp = Math.max(0, combat.enemy.hp - eBurnDmg);
    addLog(combat, `🔥 적 화상 지속 피해! 적 HP -${eBurnDmg}`, 'c-amber');
    combat.enemy.burn = Math.max(0, combat.enemy.burn - 1);
    if (combat.enemy.hp <= 0) combat.killedByDot = true;
  }

  if (checkCombatEnd(ctx)) return { ended: true, outcome: combat.outcome };

  // 2. Enemy Turn — uses shared computeEnemyIntentSnapshot so actual dmg matches preview 100%!
  const st = getEffectiveStats(state, data);
  const snap = computeEnemyIntentSnapshot(state, data, combat);
  const intent = snap.intent;
  combat.enemy.reflect = false;
  if (combat.enemy.armorShatteredTurns > 0) combat.enemy.armorShatteredTurns -= 1;

  if (intent.type === 'escape') {
    combat.resolved = true;
    combat.outcome = 'escaped';
    addLog(combat, `💨 ${combat.enemy.name}이(가) 도망쳤다!`, 'c-amber');
    emitGem('annoyed', '으악, 저 녀석 튀었잖아! 다음엔 다단 타격으로 1턴 컷 내 버려야지...');
    return { ended: true, outcome: 'escaped' };
  }

  if (intent.shield) {
    combat.enemy.shield += intent.shield;
    addLog(combat, `🛡️ ${combat.enemy.name} 보호막 +${intent.shield}`, 'c-purple');
  }
  if (intent.reflect || intent.type === 'reflect_stance' || intent.type === 'reflect') {
    combat.enemy.reflect = true;
    addLog(combat, `🪞 ${combat.enemy.name}이(가) 마법 반사 결계를 펼쳤다!`, 'c-red');
  }

  // Trigger flavor logs & state side effects for special intent types
  if (intent.type === 'poison_detonate' && combat.playerPoison > 0) {
    addLog(combat, `🧪 [독 기폭!] 내 독 ${combat.playerPoison}중첩 폭발!`, 'c-red');
  } else if (intent.type === 'venoma_bloom' && combat.venomaMistLevel >= 3) {
    combat.venomaMistLevel = 1;
    addLog(combat, '🌺 [베노마: 맹독 개화!!] 독안개 3단계 폭발!', 'c-red');
    emitGem('panic', '으아악! 환기를 못 시켜서 맹독 개화가 터졌잖아!!');
  } else if ((intent.type === 'proto_beam' || intent.type === 'omega_beam') && combat.enemy.calcGauge >= 100) {
    combat.enemy.calcGauge = 0;
    addLog(combat, `⚡ [${combat.enemy.name} 오버클럭 광선!!] 보스 연산 100% 포격!`, 'c-red');
    emitGem('panic', '보스도 오버클럭을 쓰면 반칙이잖아!! 치명타나 술식 교란파로 끊으라고!!');
  } else if (intent.type === 'gravity_strike') {
    addLog(
      combat,
      combat.turn % 2 === 1
        ? '🪐 [그라비온: 홀수 턴 중력 반전] 보호막 무효화 강습!'
        : '🪐 [그라비온: 짝수 턴 중력 고정] 회피 불가 필중 강습!',
      'c-red'
    );
  } else if (intent.type === 'axiom_judgment' && snap.pierceShield) {
    addLog(combat, '⚖️ [액시엄 2P 공리] 보호막 관통 심판 강습!', 'c-red');
  } else if (intent.type === 'sever_calc' && combat.calcGauge >= 50) {
    const severed = combat.calcGauge;
    combat.calcGauge = 0;
    addLog(combat, `✂️ [술식 절단!] 연산 게이지 ${severed} 강제 초기화 + 절단 피해!`, 'c-red');
  } else if (intent.type === 'self_destruct') {
    addLog(combat, '💣 [과전압 톱니 드론] 코어 임계 자폭!!', 'c-red');
  }

  // B7F Inferno Core: every 2 turns DEF -6 & ATK +15% (max 4 stacks)
  if (combat.enemy.passive === 'inferno_8turn_race' && combat.turn % 2 === 0) {
    combat.enemy.def = Math.max(0, combat.enemy.def - 6);
    combat.enemy.infernoStacks = Math.min(4, (combat.enemy.infernoStacks || 0) + 1);
    addLog(
      combat,
      `🔥 [인페르노 코어 과열!] 적 DEF -6 (현재 ${combat.enemy.def}), 공격력 +15% 누적 (${combat.enemy.infernoStacks}/4)!`,
      'c-amber'
    );
  }
  if (combat.enemy.passive === 'inferno_8turn_race' && combat.turn >= 11) {
    addLog(combat, '🌋 [인페르노 코어: 11턴 타임오버 전면 소각!!] 120 초고열 폭격!', 'c-red');
  }

  combat.enemyWeakenedThisHit = false;
  if (combat.enemyWeakened && snap.rawDmg > 0) {
    combat.enemyWeakened = false;
    combat.enemyWeakenedThisHit = true;
  }

  const outgoingDmg = snap.rawDmg;
  const pierceShield = snap.pierceShield;
  const effectiveDodge = snap.effectiveDodge;

  if (outgoingDmg > 0) {
    if (rng() < effectiveDodge) {
      combat.lastPlayerHit = {
        raw: outgoingDmg,
        mitigated: 0,
        blocked: 0,
        hpLoss: 0,
        dodged: true,
        turn: combat.turn,
      };
      addLog(combat, `💨 회피 성공! ${combat.enemy.name}의 공격을 얄밉게 피해냈다!`, 'c-green');
      emitGem(
        'smug',
        pickDialogue(data, 'dodge', {
          fallback: '푸흡~ 그 느려터진 공격을 이 젬쨩님이 맞을 줄 알았어♡',
        })
      );
      bus.emit('onDodge', { ctx, intent }, 0);
    } else {
      const dmgRes = applyPlayerDamage(ctx, outgoingDmg, 'external_attack', 0, { pierceShield });
      const statusResist = st.silenceImmune && rng() < 0.5;
      if (dmgRes.hpLoss > 0 || dmgRes.blocked > 0) {
        if (intent.poison && dmgRes.hpLoss > 0 && !statusResist) {
          combat.playerPoison += intent.poison;
          addLog(combat, `☠️ 독 감염! 독 +${intent.poison}중첩`, 'c-purple');
        }
        if (intent.burn && dmgRes.hpLoss > 0 && !statusResist) {
          combat.playerBurn += intent.burn;
          addLog(combat, `🔥 화상 감염! 화상 +${intent.burn}중첩`, 'c-amber');
        }
        if (intent.mpDrain && dmgRes.hpLoss > 0) {
          const drained = Math.min(state.mp, intent.mpDrain);
          state.mp -= drained;
          if (intent.selfShield) combat.enemy.shield += intent.selfShield;
          addLog(combat, `⚡ [마력 강탈] MP -${drained}!`, 'c-amber');
        }
        if (intent.chill && dmgRes.hpLoss > 0) addPlayerChill(ctx, intent.chill);
        if (intent.type === 'frost_gaze') {
          if (combat.enemyGazeInterrupted) addLog(combat, '✨ 차단 효과로 동결 시선 무효화!', 'c-cyan');
          else if (!st.cryoImmune) {
            combat.apPenaltyNextTurn = Math.min(
              1,
              (combat.apPenaltyNextTurn || 0) + (intent.apPenaltyNextTurn || 1)
            );
            addLog(combat, '🧊 [동결의 시선] 다음 턴 AP -1 부여!', 'c-cyan');
          }
        }
      }
    }
  } else if (intent.type === 'charge') {
    addLog(combat, `⚠️ ${combat.enemy.name}이(가) 강력한 일격을 준비 중이다!`, 'c-red');
  }

  // Clear old temporary curse AFTER enemy attack, then apply new tempCurse if present
  combat.playerTempCurse = false;
  if (intent.tempCurse && combat.enemy.hp > 0) {
    combat.playerTempCurse = true;
    addLog(combat, '🧬 [임시 결함 저주] 1턴간 받는 외부 피해 +20%!', 'c-purple');
  }

  if (intent.type === 'self_destruct' && combat.enemy.hp > 0) combat.enemy.hp = 0;

  if (intent.silencePlayer && combat.enemy.hp > 0) {
    if (st.silenceImmune) {
      addLog(combat, '🧥 [무음의 결계 망토] 침묵 파동 완전 면역!', 'c-cyan');
    } else {
      combat.playerSilenced = true;
      addLog(combat, '🔕 [침묵 부여!] 다음 턴 순수 마법 사용 불가 (물리 스킬 사용 가능!)', 'c-cyan');
    }
  }

  if (intent.freezeSlot && combat.enemy.hp > 0 && state.equippedSkills.length > 0) {
    if (st.cryoImmune) {
      addLog(combat, '🧥 [냉동 서고의 외투] 스킬 슬롯 동결 완전 면역!', 'c-cyan');
    } else {
      const chosenId = state.equippedSkills[Math.floor(rng() * state.equippedSkills.length)];
      combat.frozenSkillId = chosenId;
      addLog(combat, `❄️ [글라시아: 금서 동결] 다음 턴 [${data.skillsById[chosenId]?.name || chosenId}] 동결 봉인!`, 'c-cyan');
    }
  }

  // Boss Calc Gauge gain (Prototype-03 & Omega Bug Phase 2/3)
  const omegaP = getOmegaPhase(combat.enemy);
  if (
    ((combat.enemy.passive === 'boss_overclock_mirror' && intent.bossCalcGain) ||
      (combat.enemy.passive === 'omega_3phase' && omegaP >= 2)) &&
    combat.enemy.hp > 0
  ) {
    const gain = intent.bossCalcGain || (omegaP === 3 ? 25 : 20);
    combat.enemy.calcGauge = Math.min(100, (combat.enemy.calcGauge || 0) + gain);
    addLog(combat, `⚙️ ${combat.enemy.name} 연산 게이지: ${combat.enemy.calcGauge}/100`, combat.enemy.calcGauge >= 100 ? 'c-red' : 'c-amber');
  }

  if (combat.enemy.passive === 'venoma_mist' && combat.enemy.hp > 0) {
    combat.venomaMistLevel = Math.min(3, (combat.venomaMistLevel || 0) + 1);
    addLog(combat, `🌫️ 베노마 독안개 농도: ${combat.venomaMistLevel}/3단계`, combat.venomaMistLevel >= 3 ? 'c-red' : 'c-amber');
  }

  combat.enemyGazeInterrupted = false;

  if (checkCombatEnd(ctx)) return { ended: true, outcome: combat.outcome };

  // 3. Advance to Next Player Turn (unified start-of-turn handler)
  combat.enemy.turnIdx += 1;
  combat.turn += 1;
  combat.shield = Math.floor(combat.shield * 0.3);
  beginPlayerTurn(ctx, false);

  return { ended: false };
}

export function fleeCombat(ctx) {
  const { state, data, combat, emitGem } = ctx;
  if (!combat || combat.resolved) return { fled: false, reason: 'inactive' };
  if (hasActiveCursePenalty(state, data, 'taboo_greed')) {
    emitGem('annoyed', '[금기의 탐욕] 저주 때문에 도주 불가거든?! 끝까지 싸워!');
    return { fled: false, reason: 'taboo_greed' };
  }
  combat.resolved = true;
  combat.outcome = 'fled';
  returnPlayerToFloorSpawn(state, combat.floorId);
  emitGem(
    'panic',
    pickDialogue(data, 'flee', {
      fallback: '후, 후퇴! 이건 도망이 아니라 전략적 워프 복귀라고 해 둬!',
    })
  );
  return { fled: true };
}

export function checkCombatEnd(ctx) {
  const { state, data, combat, bus, rng, emitGem } = ctx;
  if (!combat || combat.resolved) return true;

  const st = getEffectiveStats(state, data);
  const cc = data.statsConfig.combatConstants;

  if (combat.enemy.hp <= 0) {
    combat.resolved = true;
    combat.outcome = 'victory';
    state.winStreak = (state.winStreak || 0) + 1;
    recordCodexEncounter(state, combat.enemy.id, true);

    const greed = findEquippedEngraving(state, 'taboo_greed');
    let goldMult = greed ? 1 + st.activeCurses * (greed.state === 'purified' ? 0.15 : 0.3) : 1;
    const commonGoldCount = getAllEquippedEngravings(state).filter(
      (e) => e.id === 'c_gold_1'
    ).length;
    if (commonGoldCount > 0) goldMult += 0.1 * commonGoldCount;
    const gGain = Math.round(combat.enemy.gold * goldMult * 0.4);
    const sGain = Math.round(combat.enemy.shards * 0.4);

    state.gold += gGain;
    state.shards += sGain;
    state.exp += combat.enemy.exp;
    state.mp = Math.min(st.maxMp, state.mp + cc.mpPostCombatRegen);

    state.materials = state.materials || {};
    let materialKey = null;
    if (['정예', '수문장', '최종 보스'].includes(combat.enemy.tier)) {
      const matMap = {
        B2F: 'spore_core',
        B3F: 'power_coil',
        B4F: 'frost_prism',
        B5F: 'gravity_lens',
        B6F: 'memory_drop',
        B7F: 'ash_ember',
        B8F: 'silent_chime',
        B9F: 'golden_scale',
        B10F: 'debug_fragment',
        EX: 'eternal_shard',
      };
      const mKey = matMap[combat.floorId];
      if (mKey) {
        state.materials[mKey] = (state.materials[mKey] || 0) + 1;
        materialKey = mKey;
      }
    }

    let droppedRelicLabel = null;
    let droppedRelicRarity = null;
    if (!combat.enemy.noRelicDrop) {
      const dropSource = TIER_TO_DROP_SOURCE[combat.enemy.tier] || null;
      if (!dropSource) {
        console.warn(
          `[combat] Unregistered enemy tier for relic drop: ${combat.enemy.id} (${combat.enemy.tier})`
        );
      } else {
        const relicEyeMult = getRelicEyeMultiplier(state);
        const kind = rollPrimaryRelicDrop(dropSource, { rng, relicEyeMult });
        if (kind) {
          droppedRelicLabel =
            kind === 'gear'
              ? `${combat.floorId} 미감정 장비 유물`
              : `${combat.floorId} 미감정 각인 결정`;
          const relicMeta = {
            kind,
            source: dropSource,
            floorId: combat.floorId,
            label: droppedRelicLabel,
            mobId: combat.enemy.id,
          };
          if (combat.dropDepth !== null && combat.dropDepth !== undefined) {
            relicMeta.dropDepth = combat.dropDepth;
          }
          const granted = grantUnidentifiedRelic(state, relicMeta, rng);
          droppedRelicRarity = granted?.rolledRarity || '일반';
        }
      }
    }

    const droppedSkillBook = tryDropSkillBook(state, data, {
      floorId: combat.floorId,
      mobId: combat.enemy.id,
      tier: combat.enemy.tier,
      source: 'combat',
      rng,
    });
    if (droppedSkillBook) {
      addCombatLog(combat, `📘 [스킬북 획득!] [${droppedSkillBook.name}] 스킬북을 손에 넣었다!`, 'c-gold');
    }

    bus.emit(
      'onKill',
      { ctx, enemy: combat.enemy, goldGained: gGain, killedByDot: combat.killedByDot, droppedRelic: Boolean(droppedRelicLabel) },
      0
    );

    if (state.hp <= 0) state.hp = 1;

    const prevLv = state.lv;
    const prevStats = getEffectiveStats(state, data);
    let leveledUp = false;
    const grow = data.statsConfig.levelGrowth;
    while (state.exp >= state.lv * 50) {
      state.exp -= state.lv * 50;
      state.lv += 1;
      leveledUp = true;
      const nst = getEffectiveStats(state, data);
      state.hp = Math.min(nst.maxHp, state.hp + grow.maxHp);
      state.mp = Math.min(nst.maxMp, state.mp + grow.maxMp);
    }

    let levelUpStats = {};
    let newSkills = [];
    if (leveledUp) {
      const nextStats = getEffectiveStats(state, data);
      levelUpStats = {
        maxHp: { from: prevStats.maxHp, to: nextStats.maxHp },
        maxMp: { from: prevStats.maxMp, to: nextStats.maxMp },
        atk: { from: prevStats.atk, to: nextStats.atk },
        calc: { from: prevStats.calc, to: nextStats.calc },
        agi: { from: prevStats.agi, to: nextStats.agi },
        def: { from: prevStats.def, to: nextStats.def },
      };
      newSkills = (data.skills || [])
        .filter(
          (sk) =>
            !(state.unlockedSkills || []).includes(sk.id) &&
            (sk.reqLv || 1) > prevLv &&
            (sk.reqLv || 1) <= state.lv &&
            (!sk.requiresSkillBook || hasSkillBook(state, sk.id))
        )
        .map((sk) => sk.name);
    }

    if (typeof combat.onWin === 'function') {
      combat.onWin({
        goldGained: gGain,
        shardsGained: sGain,
        expGained: combat.enemy.exp,
        materialGained: materialKey,
        leveledUp,
        fromLv: prevLv,
        toLv: state.lv,
        levelUpStats,
        newSkills,
        droppedRelicLabel,
        droppedRelicRarity,
        droppedSkillBook,
      });
    }

    const relicNote = droppedRelicLabel
      ? ` + [${droppedRelicLabel}${droppedRelicRarity ? ` · ${droppedRelicRarity}` : ''}] 득템!`
      : '';
    const bookNote = droppedSkillBook ? ` + [📘 스킬북: ${droppedSkillBook.name}]!` : '';
    const finalStats = getEffectiveStats(state, data);
    if (leveledUp) {
      emitGem(
        'overclock',
        pickDialogue(data, 'level_up', {
          fallback: `레벨 업(Lv.${state.lv})!! 골드 +${gGain}, 파편 +${sGain}${relicNote}${bookNote} 역시 이 천재♡`,
        })
      );
    } else if (state.hp <= finalStats.maxHp * 0.4) {
      emitGem(
        'panic',
        pickDialogue(data, 'win_close', {
          fallback: `휴우... 아슬아슬하게 이겼네! 골드 +${gGain}, 파편 +${sGain}${relicNote}${bookNote}`,
        })
      );
    } else {
      emitGem(
        'happy',
        pickDialogue(data, 'win_easy', {
          fallback: `전투 승리! 골드 +${gGain}, 파편 +${sGain}${relicNote}${bookNote} 식은 죽 먹기지♡`,
        })
      );
    }

    return true;
  }

  if (state.hp <= 0) {
    combat.resolved = true;
    combat.outcome = 'defeat';
    state.winStreak = 0;
    state.hp = Math.round(st.maxHp * 0.5);
    state.mp = st.maxMp;
    state.gold = Math.max(0, state.gold - 15);
    returnToTown(state, 'hub');
    emitGem(
      'panic',
      pickDialogue(data, 'defeat', {
        fallback: '으아악! 강제 귀환당했어... 치료비 15골드 뜯겼잖아?! 도시에서 정비하고 복수하러 가자!',
      })
    );
    return true;
  }

  return false;
}
