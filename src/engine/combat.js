import { benefit, curse, convertsMagic, recoveryRate } from './engravingEffects.js';
import { modifyEngravedHit, postureBonus, gainFromShields, goldFromEngravings, enemyDotRates,
  forbiddenFocusDamage, activateIronVow } from './engravingCombat.js';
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
  healingMultiplier,
  findEquippedEngraving,
  getAllEquippedEngravings,
  hasActiveCursePenalty,
  hasGear,
  nextUid,
} from './state.js';
import { getRelicEyeMultiplier, grantUnidentifiedRelic, rollPrimaryRelicDrop } from './appraiser.js';
import {
  createChaser, beginChaserTurn, chaserDefense, chaserHold, chaserIncoming, chaserIntent,
  chaserPower, grantChaserRewards, holdOffChaser, afterChaserIntent,
} from './chasers.js';
import {
  startWave, waveFor, wavePower, damageTarget, waveHold, prepareWave, waveBreak, interruptWave,
  waveIntent, waveAttacks, finishWaveTurn, SWARM, CORE,
} from './waves.js';
import { makeNoise, pursuer, rollFloorMaterial, settleDefeat } from './expeditionRisk.js';
import { returnPlayerToFloorSpawn, returnToTown } from './dungeon.js';
import { calcMitigatedDamage, getEffectiveStats, getSkillBasePower } from './stats.js';
import { registerCombatHooks, TELEGRAPH_INTENTS } from './engravingHooks.js';
import { getCodexMasteryBonus } from './codex.js';
import { getVisibleDecodeSkills, tryDropSkillBook } from './library.js';
import { bloodChantQuote, chantBlocked } from './bloodChant.js';
export { toggleBloodChant } from './bloodChant.js';
import { skillElement, planElementCombo } from './elements.js';
import { gainSkillMastery, resolveSkill, settleLibraryMastery } from './skillMastery.js';
import { pickDialogue } from './dataLoader.js';
import { innMenu } from './workshop.js';
import { townEffects } from './town.js';
import {
  beginTacticalTurn, createTactics, finishTacticalCast, planTacticalCast,
  resolveTacticalBreak, scaleTacticalIntent, scaleTelegraph,
} from './tactics.js';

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
  const base = combat.tactics?.reason ? combat.tactics.move : p[combat.enemy.turnIdx % p.length];
  return chaserIntent(combat, waveIntent(combat, base));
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
  return ((combat.turn - 1 - (combat.chaser?.cycleDelay || 0)) % 3) + 1; // 1: poison, 2: mp evap, 3: anti-magic
}

export function getEffectiveSkillCost(state, combat, skill, data = null) {
  skill = resolveSkill(state, skill, combat, data);
  const compressor = findEquippedEngraving(state,'mana_compress');
  const extra = data ? curse(state,data,'mana_compress','skillMpAdd') + curse(state,data,'ff_mana_singularity','allSkillMpAdd')
    : compressor?.state === 'active' ? 3 : 0;
  let mpCost = skill.mp + extra;

  // B9F Tempo Limit Axiom: 3rd+ skill this turn costs +3 MP
  if (combat?.b9fAxiom?.id === 'tempo_limit' && (combat.skillsCastThisTurn || 0) >= 2) {
    mpCost += 3;
  }

  // Grimoire Blank: Turn 1 all skills cost MP 0!
  if (combat.turn === 1 && hasGear(state, 'grimoire_blank')) {
    mpCost = 0;
  }
  const edge = findEquippedEngraving(state,'deaths_edge');
  const martyr = findEquippedEngraving(state,'ff_martyr_circuit');
  if (data && (edge || martyr) && mpCost > 0) {
    const pct = state.hp * 100 / getEffectiveStats(state, data).maxHp;
    if (edge && pct <= benefit(data,edge,'thresholdHpPct')) mpCost = Math.ceil(mpCost*(1-benefit(data,edge,'mpDiscountPct')/100));
    else if (martyr && pct <= benefit(data,martyr,'thresholdHpPct'))
      mpCost = Math.max(benefit(data,martyr,'minSkillMpAfterDiscount'),Math.ceil(mpCost*(1-benefit(data,martyr,'mpDiscountPct')/100)));
  }

  const usedChainFree = Boolean(combat?.chainFreeReady && skill.ap === 1);
  const apCost = usedChainFree ? 0 : skill.ap;
  if (combat.bloodChantActive) {
    const chant = bloodChantQuote(state, combat, data, skill);
    if (chant) return {
      ap: apCost, mp: chant.reason ? mpCost : data.stage9Pack.bloodChant.cost.mpCostOverride,
      usedChainFree, chant,
    };
  }
  return { ap: apCost, mp: mpCost, usedChainFree };
}

export function grantBonusAp(ctx, _source, logMsg = null) {
  const { combat, addLog } = ctx;
  if (!combat || combat.resolved) return 0;
  if (!combat.currentCastId || (combat.currentCastPaidAp || 0) <= 0) return 0;
  if (combat.blockChantRefund || combat.lastRefundedCastId === combat.currentCastId) return 0;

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

  if (combat.chaser) beginChaserTurn(combat);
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
  combat.heldAction = null;
  combat.bloodChantActive = false;
  combat.bloodChantConfirm = null;
  combat.comboDodge = combat.nextComboDodge || 0;
  combat.nextComboDodge = 0;

  const watchAp = combat.turn === 1 && hasGear(state, 'watch_broken') ? 1 : 0;
  const hasBlitz = Boolean(findEquippedEngraving(state, 'blitz_tempo'));
  const hasAkashic = Boolean(findEquippedEngraving(state, 'mut_akashic_accel'));
  const inherentAccelAp = (hasAkashic && combat.turn <= 2) || (hasBlitz && combat.turn === 1) ? 1 : 0;
  const accelAp = inherentAccelAp > 0 || (hasAkashic && hadAkashicReserve) ? 1 : 0;
  combat.akashicStartFromReserveOnly = Boolean(
    hasAkashic && hadAkashicReserve && inherentAccelAp === 0
  );
  const cryoAp = hadCryoReserve ? 1 : 0;

  const greedAp = combat.turn === 1 ? benefit(data,findEquippedEngraving(state,'ff_greed_tempo'),'firstTurnBonusAp') : 0;
  const B = Math.min(2, watchAp + accelAp + cryoAp + greedAp);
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
    combat.blitzExtraDmgMult = Math.min(curse(state,data,'blitz_tempo','maxIncomingPct'),
      curse(state,data,'blitz_tempo','turn4PlusIncomingPctPerTurn')*(combat.turn-3))/100;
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

  if (combat.tactics) beginTacticalTurn(combat, state, getEffectiveStats(state, data).maxMp);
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
  const intent = scaleTacticalIntent(combat, getEnemyIntent(combat));
  const e = combat.enemy;

  let outgoingDmg = intent.dmg || 0;
  let pierceShield = Boolean(intent.pierceShield);
  let cantDodge = false;
  const extraTags = [];
  const warnings = [];

  if (intent.type === 'poison_detonate') {
    outgoingDmg += combat.playerPoison * (intent.perPoisonDmg || intent.bonusPerPoison || 6);
  } else if (intent.type === 'venoma_bloom') {
    outgoingDmg = combat.venomaMistLevel >= 3 ? intent.bloomDmg || 78 : intent.dmg || 36;
  } else if (intent.type === 'proto_beam' || intent.type === 'omega_beam') {
    outgoingDmg = e.calcGauge >= 100 ? intent.overclockDmg || 68 : intent.dmg || 34;
  } else if (intent.type === 'gravity_strike') {
    if (combat.turn % 2 === 1) pierceShield = true;
    else cantDodge = true;
  } else if (intent.type === 'axiom_judgment') {
    if (getAxiomPhase(e) === 2) pierceShield = true;
  } else if (!combat.chaser && intent.type === 'copy_counter') {
    outgoingDmg += (combat.lastSkillBaseAp || 1) * 10;
  } else if (!combat.chaser && intent.type === 'sever_calc') {
    if (combat.calcGauge >= 50) outgoingDmg += Math.round(combat.calcGauge * 0.5);
  }

  if (combat.chaser) {
    outgoingDmg = chaserIncoming(state, combat, intent, outgoingDmg);
    if (combat.chaser.counter.stripEnemyMitigation && combat.skillsCastThisTurn === 2) warnings.push('3번째 시전 시 반격 24');
    if (combat.chaser.counter.convertCalcToShield && combat.calcGauge >= 60 && !combat.chaser.held) extraTags.push('연산 −25');
  }
  outgoingDmg = scaleTelegraph(combat, outgoingDmg);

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
  if (combat.enemyWeakened && outgoingDmg > 0) outgoingDmg = Math.round(outgoingDmg * (1 - (combat.weakenPct || 30)/100));
  if (outgoingDmg > 0 && combat.contracts?.includes('fury')) outgoingDmg = Math.round(outgoingDmg * 115 / 100);

  if (outgoingDmg > 0 && combat.quench) {
    outgoingDmg = Math.round(outgoingDmg * (1 - combat.quench));
    extraTags.push('급랭 −' + 100 * combat.quench + '%');
  }
  const dodge = st.dodgeChance + (combat.comboDodge || 0);
  if (combat.wave?.id === CORE && combat.wave.aux && combat.wave.countdown === 1) {
    cantDodge = true;
    extraTags.push('코어 폭발');
  }
  const effectiveDodge = cantDodge ? 0
    : Math.min(0.85, dodge * (combat.gravityFieldActive && combat.turn % 2 === 0 ? 2 : 1));

  const halfPierce = pierceShield && combat.heldAction === 'deflect';
  let mitigatedDmg = 0;
  let shieldAbsorbed = 0;
  let hpDamage = 0;
  const hits = waveAttacks(combat, outgoingDmg, extraTags);
  outgoingDmg = hits.reduce((sum, hit) => sum + hit, 0);
  for (const raw of hits) {
    const shield = combat.shield - shieldAbsorbed;
    const { finalDmg } = computePlayerDamageAmount(state, st, { ...combat, shield }, data, raw, 'external_attack', {
      hasRobeScales: hasGear(state, 'robe_scales'),
    });
    mitigatedDmg += finalDmg;
    const blockable = halfPierce ? Math.floor(finalDmg * 0.5) : pierceShield ? 0 : finalDmg;
    shieldAbsorbed += Math.min(shield, blockable);
    hpDamage = Math.max(0, mitigatedDmg - shieldAbsorbed);
  }
  if (combat.wave?.opener) hpDamage = Math.min(hpDamage, Math.max(0, state.hp - 1));

  if (pierceShield && outgoingDmg > 0) extraTags.push(halfPierce ? '보호막 50% 관통' : '보호막 관통!');
  if (cantDodge && outgoingDmg > 0) extraTags.push('회피 불가!');
  if (intent.poison) extraTags.push(`독 +${intent.poison}`);
  if (intent.burn) extraTags.push(`화상 +${intent.burn}`);
  if (intent.silencePlayer) extraTags.push('침묵!');
  if (intent.tempCurse) extraTags.push('임시 저주');
  if (intent.mpDrain) extraTags.push(`MP -${intent.mpDrain}`);
  if (intent.freezeSlot && combat.heldAction !== 'thaw' && !st.cryoImmune) extraTags.push('스킬 동결');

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
    hits,
    rawDmg: outgoingDmg,
    mitigatedDmg,
    shieldAbsorbed,
    hpDamage,
    pierceShield,
    halfPierce,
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

function summarizeSkillPreviewEvents(ctx, elig, castRes, before) {
  const events = ctx.previewRecorder.events;
  const hits = events
    .filter((ev) => ev.type === 'enemy_hit')
    .map((ev, index) => ({
      index,
      source: ev.source,
      kind: ev.kind,
      critRate: ev.critRate,
      isCrit: ev.isCrit,
      forced: ev.forced,
      hpDamage: ev.hpDamage,
      absorbed: ev.absorbed,
      reflected: ev.reflected,
      reason: ev.reason,
    }));

  const mainDamage = hits
    .filter((h) => h.source === 'main')
    .reduce((sum, h) => sum + h.hpDamage, 0);
  const extraDamage = hits
    .filter((h) => h.source !== 'main')
    .reduce((sum, h) => sum + h.hpDamage, 0);
  const totalDamage = mainDamage + extraDamage;
  const shieldAbsorbed = hits.reduce((sum, h) => sum + h.absorbed, 0);
  const reflected = hits.reduce((sum, h) => sum + h.reflected, 0);

  let shieldGain = 0;
  let calcGain = 0;
  let mpRestore = 0;
  let hpRestored = 0;
  let poisonAdded = 0;
  let burnAdded = 0;
  let enemyCalcDrained = 0;
  let selfDamage = 0;
  const notes = [];
  const seenNotes = new Set();
  const pushNote = (text) => {
    if (text && !seenNotes.has(text)) {
      seenNotes.add(text);
      notes.push(text);
    }
  };

  if (elig.skill.comboActive) pushNote(`연계 · ${elig.skill.combo.desc}`);
  for (const ev of events) {
    if (ev.type === 'defense') {
      shieldGain += ev.shieldGain || 0;
      for (const n of ev.notes || []) pushNote(n);
    } else if (ev.type === 'utility') {
      for (const n of ev.notes || []) pushNote(n);
    } else if (ev.type === 'other_event' && ev.shieldGain) {
      shieldGain += ev.shieldGain;
    } else if (ev.type === 'charm_revive') {
      shieldGain += ev.shieldGain || 0;
      pushNote(`부적 생존 (HP 1 · 보호막 +${ev.shieldGain || 0})`);
    } else if (ev.type === 'calc_gain' && ev.appliedGain > 0) {
      calcGain += ev.appliedGain;
    } else if (ev.type === 'mp_restore') {
      mpRestore += ev.amount || 0;
    } else if (ev.type === 'player_heal') {
      hpRestored += ev.amount || 0;
    } else if (ev.type === 'enemy_poison_added') {
      poisonAdded += ev.stacks || 0;
    } else if (ev.type === 'enemy_burn_added') {
      burnAdded += ev.stacks || 0;
    } else if (ev.type === 'enemy_calc_drained') {
      enemyCalcDrained += ev.amount || 0;
    } else if (ev.type === 'player_damage' && (ev.sourceType !== 'reflect' || ev.effectId === 'chaser_counter')) {
      selfDamage += ev.hpLoss || 0;
      if (ev.hpLoss > 0) {
        pushNote(`${ev.label || '반격'} 내 HP −${ev.hpLoss}`);
      } else if (ev.blocked > 0) {
        pushNote(`${ev.label || '반격'} 보호막 ${ev.blocked} 흡수`);
      }
    } else if (ev.type === 'note') {
      pushNote(ev.text);
    }
  }

  return {
    ok: true,
    reason: null,
    cost: elig.cost,
    kind: elig.skill.kind,
    isOverclock: castRes.isOverclock,
    hits,
    mainDamage,
    extraDamage,
    totalDamage,
    shieldAbsorbed,
    reflected,
    shieldGain,
    shieldAfter: ctx.combat.shield,
    calcBefore: before.calcGauge,
    calcGain,
    calcAfter: ctx.combat.calcGauge,
    mpRestore,
    mpDelta: ctx.state.mp - before.mp,
    mpAfter: ctx.state.mp,
    hpRestored,
    poisonAdded,
    enemyPoisonAfter: ctx.combat.enemy.poison || 0,
    enemyChillAfter: ctx.combat.enemy.chill || 0,
    burnAdded,
    enemyBurnAfter: ctx.combat.enemy.burn || 0,
    enemyCalcDrained,
    selfDamage,
    playerHpAfter: ctx.state.hp,
    enemyHpAfter: ctx.combat.enemy.hp,
    enemyShieldAfter: ctx.combat.enemy.shield,
    notes,
  };
}

function runSkillPreviewPass(state, combat, elig, data, before, { critMainHits }) {
  const conditional = [];
  const seenCond = new Set();
  const pushCond = (text) => {
    if (text && !seenCond.has(text)) {
      seenCond.add(text);
      conditional.push(text);
    }
  };

  const ctx = createPreviewContext(state, combat, data, {
    decide: (key, chance, meta) => {
      if (key === 'player_crit') {
        if (meta?.isFollowUp || meta?.source !== 'main') {
          if (chance > 0) pushCond(`추가타 치명 ${Math.round(chance * 100)}%`);
          return false;
        }
        return Boolean(critMainHits);
      }
      if (key === 'enemy_evasion') {
        pushCond(`${combat.chaser ? '추격자' : '사냥개'} 회피 ${Math.round(chance * 100)}%`);
        return false;
      }
      if (key === 'frost_shackle') {
        pushCond(`서리의 족쇄 약화 ${Math.round(chance * 100)}%`);
        return false;
      }
      if (key === 'book_bug_notes') {
        pushCond(`결함의 주석서 2회 발동 ${Math.round(chance * 100)}%`);
        return false;
      }
      if (key === 'enemy_crit') {
        pushCond(`${meta?.label || '적 반격'} 치명 ${Math.round(chance * 100)}%`);
        return false;
      }
      return false;
    },
    onDiceRoll: () => {
      pushCond('주사위 ×0.75~1.40 미만 (기준 ×1.00 · 1.20+ AP +1)');
    },
    getDiceFactor: () => 1.0,
  });

  const preCastAxiomPhase = getAxiomPhase(ctx.combat.enemy);
  const st = getEffectiveStats(ctx.state, data);
  const castRes = resolvePlayerSkillCast(ctx, elig.skill, elig.cost, st, preCastAxiomPhase);
  const summary = summarizeSkillPreviewEvents(ctx, elig, castRes, before);
  const tactic = castRes.tactic;
  if (tactic) {
    if (tactic.responds) summary.notes.push('대응 성공');
    if (tactic.points) summary.notes.push(`자세 +${tactic.points}${tactic.breaks ? ' · 붕괴' : ''}`);
    if (tactic.fatigue < 1) summary.notes.push(`반복 피로 · 위력 ${Math.round(tactic.fatigue * 100)}%`);
  }
  return { ...summary, conditional, tactic, combo: castRes.combo || null };
}

export function previewPlayerSkillEffect(state, combat, skill, data) {
  const skillId = typeof skill === 'string' ? skill : skill?.id;
  const before = {
    calcGauge: combat?.calcGauge ?? 0,
    shield: combat?.shield ?? 0,
    mp: state?.mp ?? 0,
    hp: state?.hp ?? 0,
    enemyHp: combat?.enemy?.hp ?? 0,
    enemyShield: combat?.enemy?.shield ?? 0,
    enemyPoison: combat?.enemy?.poison ?? 0,
    enemyChill: combat?.enemy?.chill ?? 0,
    enemyBurn: combat?.enemy?.burn ?? 0,
  };

  const elig = getSkillCastEligibility(state, combat, skillId, data);
  if (!elig.ok) {
    return {
      ok: false,
      reason: elig.reason,
      cost: elig.cost,
      lackAp: elig.lackAp,
      lackMp: elig.lackMp,
      kind: elig.skill?.kind || null,
      isOverclock: false,
      hits: [],
      mainDamage: 0,
      extraDamage: 0,
      totalDamage: 0,
      shieldAbsorbed: 0,
      reflected: 0,
      shieldGain: 0,
      shieldAfter: before.shield,
      calcBefore: before.calcGauge,
      calcGain: 0,
      calcAfter: before.calcGauge,
      mpRestore: 0,
      mpDelta: 0,
      mpAfter: before.mp,
      hpRestored: 0,
      poisonAdded: 0,
      enemyPoisonAfter: before.enemyPoison,
      enemyChillAfter: before.enemyChill,
      combo: null,
      burnAdded: 0,
      enemyBurnAfter: before.enemyBurn,
      enemyCalcDrained: 0,
      selfDamage: 0,
      playerHpAfter: before.hp,
      enemyHpAfter: before.enemyHp,
      enemyShieldAfter: before.enemyShield,
      notes: [],
      conditional: [],
      critCase: null,
    };
  }

  const base = runSkillPreviewPass(state, combat, elig, data, before, { critMainHits: false });
  const critEligibleMain = base.hits.filter((h) => h.source === 'main' && !h.forced && h.critRate > 0);
  let critCase = null;

  if (critEligibleMain.length > 0) {
    const critPass = runSkillPreviewPass(state, combat, elig, data, before, { critMainHits: true });
    critCase = {
      label: critEligibleMain.length > 1 ? '전타 치명 시' : '치명 시',
      critRate: critEligibleMain[0].critRate,
      hitCritRates: critEligibleMain.map((h) => h.critRate),
      hits: critPass.hits,
      mainDamage: critPass.mainDamage,
      extraDamage: critPass.extraDamage,
      totalDamage: critPass.totalDamage,
      shieldAbsorbed: critPass.shieldAbsorbed,
      burnAdded: critPass.burnAdded,
      poisonAdded: critPass.poisonAdded,
      hpRestored: critPass.hpRestored,
      mpDelta: critPass.mpDelta,
      notes: critPass.notes,
      conditional: critPass.conditional,
    };
    const seen = new Set(base.conditional);
    for (const c of critPass.conditional) {
      if (!seen.has(c)) {
        const prefixed = `치명 시 ${c}`;
        if (!seen.has(prefixed)) {
          seen.add(prefixed);
          base.conditional.push(prefixed);
        }
      }
    }
  }

  return {
    ...base,
    critCase,
  };
}

function buildEndTurnBranchResult(ctx, pre, initialCharmReviveUsed, probability, pathLabels) {
  const events = ctx.previewRecorder.events;
  const playerParts = [];
  const enemyParts = [];
  const otherEvents = [];
  const nextEffects = [];
  const seenNext = new Set();

  for (const ev of events) {
    if (ev.type === 'player_damage') {
      if (ev.sourceType === 'self_curse' || ev.sourceType === 'dot') {
        const part = {
          id: ev.effectId,
          sourceType: ev.sourceType,
          label: ev.label || ev.effectId,
          stacks: ev.stacks,
          raw: ev.raw,
          amount: ev.amount,
          hpLoss: ev.hpLoss,
        };
        if (ev.mistAdded > 0) {
          part.baseStacks = ev.baseStacks;
          part.mistAdded = ev.mistAdded;
        }
        playerParts.push(part);
      } else {
        const critText = ev.enemyCritted ? '(치명)' : '';
        const text =
          ev.hpLoss > 0
            ? `${ev.label || '반격'}${critText} HP −${ev.hpLoss}${ev.blocked > 0 ? ` (보호막 ${ev.blocked} 흡수)` : ''}`
            : `${ev.label || '반격'}${critText} (보호막 ${ev.blocked} 흡수)`;
        otherEvents.push({
          id: ev.effectId,
          kind: 'counter',
          label: ev.label || '반격',
          sourceType: ev.sourceType,
          raw: ev.raw,
          amount: ev.amount,
          hpLoss: ev.hpLoss,
          blocked: ev.blocked,
          enemyCritted: ev.enemyCritted,
          text,
        });
      }
    } else if (ev.type === 'enemy_dot') {
      enemyParts.push({
        id: ev.id,
        sourceType: 'dot',
        label: ev.label,
        stacks: ev.stacks,
        raw: ev.raw,
        amount: ev.amount,
        hpLoss: ev.hpLoss,
      });
    } else if (ev.type === 'charm_revive') {
      otherEvents.push({
        id: 'charm_phase',
        kind: 'revive',
        label: '응급 위상 부적',
        shieldGain: ev.shieldGain,
        text: `응급 위상 부적 발동 (HP 1 · 보호막 +${ev.shieldGain})`,
      });
    } else if (ev.type === 'enemy_hit') {
      otherEvents.push({
        id: ev.source,
        kind: 'enemy_counter',
        label: ev.label,
        hpDamage: ev.hpDamage,
        text: `${ev.label} 적 HP −${ev.hpDamage}`,
      });
    } else if (ev.type === 'other_event') {
      otherEvents.push({ ...ev });
    } else if (ev.type === 'next_effect' && ev.text && !seenNext.has(ev.text)) {
      seenNext.add(ev.text);
      nextEffects.push(ev.text);
    }
  }

  const playerTotal = playerParts.reduce((sum, p) => sum + p.amount, 0);
  const playerHpLoss = playerParts.reduce((sum, p) => sum + p.hpLoss, 0);
  const enemyTotal = enemyParts.reduce((sum, p) => sum + p.amount, 0);
  const enemyHpLoss = enemyParts.reduce((sum, p) => sum + p.hpLoss, 0);

  const wouldReachZero = events.some(
    (ev) => ev.type === 'player_damage' && ev.hpBefore > 0 && ev.hpAfter <= 0
  );
  const reviveUsed = !initialCharmReviveUsed && Boolean(ctx.combat.charmReviveUsed);
  const preEnemyOutcome = pre.outcome;
  const isLethal = preEnemyOutcome === 'defeat';
  const willKillEnemy =
    preEnemyOutcome === 'victory' && events.some((ev) => ev.type === 'enemy_dot' && ev.killed);
  const lethalReason = isLethal
    ? pre.stoppedAt === 'scale_knight_counter'
      ? '천칭 반격'
      : pre.stoppedAt === 'onTurnEnd'
        ? '자해 저주'
        : '지속 피해'
    : null;
  const incomingAfterDots = preEnemyOutcome
    ? null
    : computeEnemyIntentSnapshot(ctx.state, ctx.data, ctx.combat);

  return {
    label: pathLabels.length > 0 ? pathLabels.join(' · ') : '기준',
    probability,
    player: {
      total: playerTotal,
      hpLoss: playerHpLoss,
      hpAfter: ctx.state.hp,
      parts: playerParts,
    },
    enemy: {
      total: enemyTotal,
      hpLoss: enemyHpLoss,
      hpAfter: ctx.combat.enemy.hp,
      parts: enemyParts,
    },
    isLethal,
    willKillEnemy,
    wouldReachZero,
    reviveUsed,
    preEnemyOutcome,
    lethalReason,
    otherEvents,
    nextEffects,
    incomingAfterDots,
  };
}

// Holding ends the turn without a cast or a refund. Hooks and AP-exhaustion
// counters always see the original AP. At most one action resolves per turn.
export function fieldAction(combat) {
  if (!combat || combat.resolved || combat.enemy.hp <= 0 || !(combat.ap >= 1)) return null;
  const intent = scaleTacticalIntent(combat, getEnemyIntent(combat));
  if (combat.chaser) return chaserHold(combat);
  const wave = combat.wave && waveHold(combat);
  if (wave) return wave;
  const core = getCoreCycleStage(combat);
  if (combat.toxicFieldActive || core === 1)
    return { id: 'vent', name: '환기', effect: '이번 독안개 중첩 차단 · 이미 걸린 독은 유지' };
  if ((combat.reactorFieldActive && combat.turn % 3 === 0) || core === 2)
    return { id: 'ground', name: '접지', effect: `과전류 피해 차단 · MP ${core === 2 ? 8 : 10} 증발은 유지` };
  if (combat.cryoFieldActive && intent.freezeSlot)
    return { id: 'thaw', name: '해동', effect: '다음 턴 스킬 동결 방지 · 냉기 회복은 유지' };
  if (combat.gravityFieldActive && (intent.pierceShield || (intent.type === 'gravity_strike' && combat.turn % 2)))
    return { id: 'deflect', name: '교란', effect: '보호막 관통률 100% → 50%' };
  if (combat.furnaceFieldActive)
    return { id: 'exhaust', name: '배기', effect: '다음 필드 화상 차단 · 과열 −1 · 기존 화상은 유지' };
  if (combat.silenceFieldActive && intent.type === 'sever_calc' && combat.calcGauge >= 20)
    return { id: 'convert', name: '전환', effect: '연산 20을 보호막 20으로 전환 · 연산 50 이상이면 절단' };
  return { id: 'focus', name: '집중 보호', effect: '피격 시 집중 끊김 1회 방지 · HP 피해는 유지' };
}

function applyFieldAction(ctx, action) {
  const { combat, addLog } = ctx;
  combat.heldAction = action.id;
  activateIronVow(ctx);
  if (action.id === 'focus') combat.guardFocus = true;
  if (action.id === 'exhaust') combat.enemy.infernoStacks = Math.max(0, combat.enemy.infernoStacks - 1);
  if (action.id === 'convert') {
    combat.calcGauge -= 20;
    combat.shield += 20;
  }
  addLog(combat, '보류 · ' + action.name + ' · ' + action.effect, 'c-cyan');
}

export function previewEndTurnDots(state, combat, data, {hold = false} = {}) {
  if (
    !combat ||
    combat.resolved ||
    !state ||
    state.hp <= 0 ||
    !combat.enemy ||
    combat.enemy.hp <= 0
  ) {
    return {
      player: { total: 0, hpLoss: 0, hpAfter: Math.max(0, state?.hp ?? 0), parts: [] },
      enemy: { total: 0, hpLoss: 0, hpAfter: Math.max(0, combat?.enemy?.hp ?? 0), parts: [] },
      isLethal: false,
      willKillEnemy: false,
      mayBeLethal: false,
      mayKillEnemy: false,
      wouldReachZero: false,
      reviveUsed: false,
      preEnemyOutcome: combat?.resolved ? combat.outcome : null,
      lethalReason: null,
      otherEvents: [],
      nextEffects: [],
      conditional: [],
      branches: [],
      incomingAfterDots: null,
    };
  }

  const MAX_BRANCH_DEPTH = 6;
  const initialCharmReviveUsed = Boolean(combat.charmReviveUsed);
  const rawBranches = [];
  const condSet = new Set();

  function explore(forcedDecisions, probability, pathLabels) {
    let cursor = 0;
    let splitDecision = null;

    const ctx = createPreviewContext(state, combat, data, {
      decide: (key, chance, meta) => {
        if (chance <= 0) return false;
        if (chance >= 1) return true;
        condSet.add(`${meta?.label || key} ${Math.round(chance * 100)}%`);
        if (cursor < forcedDecisions.length) {
          const val = forcedDecisions[cursor];
          cursor += 1;
          return val;
        }
        if (forcedDecisions.length >= MAX_BRANCH_DEPTH) {
          return false;
        }
        if (!splitDecision) {
          splitDecision = { index: cursor, key, chance, label: meta?.label || key };
        }
        cursor += 1;
        return false;
      },
    });

    const pre = resolveEndTurnBeforeEnemy(ctx, hold);
    const branchResult = buildEndTurnBranchResult(
      ctx,
      pre,
      initialCharmReviveUsed,
      probability,
      pathLabels
    );

    if (splitDecision) {
      const idx = splitDecision.index;
      const prefix = [...forcedDecisions];
      while (prefix.length < idx) prefix.push(false);

      if (cursor > idx + 1) {
        explore([...prefix, false], probability * (1 - splitDecision.chance), [
          ...pathLabels,
          `${splitDecision.label} 비발동`,
        ]);
      } else {
        branchResult.probability = probability * (1 - splitDecision.chance);
        branchResult.label = [...pathLabels, `${splitDecision.label} 비발동`].join(' · ');
        rawBranches.push(branchResult);
      }
      explore([...prefix, true], probability * splitDecision.chance, [
        ...pathLabels,
        `${splitDecision.label} 발동`,
      ]);
      return;
    }

    rawBranches.push(branchResult);
  }

  explore([], 1, []);

  // Merge branches with identical outcomes while preserving baseline order
  const merged = [];
  const mergedBySig = new Map();
  for (const br of rawBranches) {
    const sig = JSON.stringify({
      pt: br.player.total,
      pl: br.player.hpLoss,
      pa: br.player.hpAfter,
      et: br.enemy.total,
      el: br.enemy.hpLoss,
      ea: br.enemy.hpAfter,
      o: br.preEnemyOutcome,
      il: br.isLethal,
      wk: br.willKillEnemy,
      lr: br.lethalReason,
      rz: br.wouldReachZero,
      rv: br.reviveUsed,
      ne: br.nextEffects,
      oe: br.otherEvents.map((e) => e.text),
    });
    const existing = mergedBySig.get(sig);
    if (existing) {
      existing.probability += br.probability;
      if (!existing._labels.includes(br.label)) {
        existing._labels.push(br.label);
        existing.label = existing._labels.join(' / ');
      }
    } else {
      const copy = { ...br, _labels: [br.label] };
      mergedBySig.set(sig, copy);
      merged.push(copy);
    }
  }

  const primary = merged[0];
  const isLethal = merged.every((b) => b.isLethal);
  const willKillEnemy = merged.every((b) => b.willKillEnemy);
  const mayBeLethal = !isLethal && merged.some((b) => b.isLethal);
  const mayKillEnemy = !willKillEnemy && merged.some((b) => b.willKillEnemy);
  const wouldReachZero = merged.every((b) => b.wouldReachZero);
  const reviveUsed = merged.every((b) => b.reviveUsed);
  const preEnemyOutcome = merged.every((b) => b.preEnemyOutcome === primary.preEnemyOutcome)
    ? primary.preEnemyOutcome
    : null;

  return {
    player: primary.player,
    enemy: primary.enemy,
    isLethal,
    willKillEnemy,
    mayBeLethal,
    mayKillEnemy,
    wouldReachZero,
    reviveUsed,
    preEnemyOutcome,
    lethalReason: primary.lethalReason,
    otherEvents: primary.otherEvents,
    nextEffects: primary.nextEffects,
    conditional: [...condSet],
    branches: merged.map((b) => ({
      label: b.label,
      probability: b.probability,
      playerTotal: b.player.total,
      playerHpLoss: b.player.hpLoss,
      playerHpAfter: b.player.hpAfter,
      enemyTotal: b.enemy.total,
      enemyHpLoss: b.enemy.hpLoss,
      enemyHpAfter: b.enemy.hpAfter,
      preEnemyOutcome: b.preEnemyOutcome,
      isLethal: b.isLethal,
      willKillEnemy: b.willKillEnemy,
      lethalReason: b.lethalReason,
      wouldReachZero: b.wouldReachZero,
      reviveUsed: b.reviveUsed,
    })),
    incomingAfterDots: primary.incomingAfterDots,
  };
}

export function recordCodexEncounter(state, mobId, killed = false) {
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
  pursuit = false,
  eliteRoom = false,
  practice = false,
  onWin = null,
  onGem = null,
  rng = Math.random,
}) {
  const mob = (pursuit && data.chasersById?.[mobId]) || data.floors?.[floorId]?.monstersById?.[mobId] || data.monstersById?.[mobId];
  if (!mob) throw new Error(`몬스터를 찾을 수 없습니다: ${mobId}`);

  const hunter = pursuit && pursuer(state);
  if (hunter && (!hunter.ready || floorId !== hunter.floorId || mobId !== hunter.mobId)) {
    throw new Error('현재 지도에 대기 중인 추격자가 없습니다.');
  }
  if (!practice) recordCodexEncounter(state, mob.id, false);

  const maxDepth = data.statsConfig.combatConstants.maxTriggerDepth ?? MAX_TRIGGER_DEPTH;
  const toxicFieldActive = Boolean(inToxicMist || (floorId === 'B2F' && mob.passive === 'venoma_mist'));
  const floor = state.floorStates?.B2F;
  const pos = floor?.playerPos;
  const denseMist = toxicFieldActive && floorId === 'B2F' && state.currentFloor === 'B2F' &&
    state.inDungeon && mob.passive !== 'venoma_mist' && pos &&
    floor.flags?.ventilation?.dense?.includes(`${pos.x},${pos.y}`);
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

  const hospitality=townEffects(state,'inn');
  const blessingMenu=innMenu(state);
  let blessingShield=0, blessingCalc=0, welcomeFocus=false;
  const applied=[];
  for(const key of ['runBlessing','extraBlessing']) {
    const active=state[key];
    if (!active || active.remaining<=0) continue;
    const b=blessingMenu[active.id];
    if (b) {
      blessingShield+=b.shield || 0;
      blessingCalc+=b.calc || 0;
      if (b.focusProtect) welcomeFocus=true;
      applied.push(b.name);
    }
    if (--active.remaining<=0) state[key]=null;
  }
  if (state.inDungeon && state.postRestShield) {
    state.postRestShield=false;
    blessingShield+=hospitality.postRestFirstCombatShield || 0;
    applied.push('숙박 보호막');
  }
  if (state.inDungeon && !state.bossWelcomeUsed && hospitality.bossEntryFocusProtectOncePerRun &&
      ['수문장','최종 보스'].includes(mob.tier)) {
    state.bossWelcomeUsed=true;
    const max=getEffectiveStats(state,data).maxHp;
    const amount=Math.min(max-state.hp,Math.round(max*hospitality.bossEntryHealMaxHpPctOncePerRun/100));
    state.hp+=Math.max(0,amount);
    welcomeFocus=true;
    applied.push('수문장 지원 HP +'+Math.max(0,amount)+' · 집중 보호');
  }
  const appliedBlessingName=applied.join(' · ') || null;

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
  const contracts = state.inDungeon && state.currentFloor === floorId ? [...(state.activeContracts || [])] : [];
  if (contracts.includes('fortified')) scaledHp = Math.round(scaledHp * 125 / 100);

  if (hunter && !mob.holdCounter) scaledHp = Math.round(scaledHp * 1.25);
  const combat = {
    chaser: mob.holdCounter ? createChaser(mob) : null,
    pursuit: !!hunter,
    eliteRoom,
    contracts,
    practice,
    mobId,
    floorId,
    dropDepth,
    tactics: createTactics(state, data, mob, floorId),
    toxicFieldActive,
    mistPoisonPerTurn: denseMist ? 3 : 2,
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
      name: hunter ? '추격자 · ' + hunter.name : mob.name,
      tier: mob.tier,
      hp: scaledHp,
      maxHp: scaledHp,
      def: mob.def,
      shield: state.carryEnemyShield || 0,
      reflect: false,
      poison: 0,
      burn: 0,
      chill: 0,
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
    bloodChantUses: 0,
    bloodChantTurn: 0,
    blockChantRefund: false,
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
    lastComboId: null,
    quench: 0,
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

  registerCombatHooks(bus, {
    addPlayerChill, applyPlayerDamage,
    dealEnemyDamage,
    grantBonusAp,
    chooseCombatBranch,
    recordPreviewEffect,
  });

  addCombatLog(combat, `⚔️ ${combat.enemy.name}과(와) 조우했다!`, 'c-gold');
  if (mob.passiveDesc) addCombatLog(combat, `📌 적 특성: ${mob.passiveDesc}`, 'c-amber');
  const mastery = getCodexMasteryBonus(state, data, mob.id);
  if (mastery > 0) {
    addCombatLog(combat, `📖 [도감 숙련 보너스] 이 적에게 주는 피해 +${Math.round(mastery * 100)}%!`, 'c-gold');
  }
  if (combat.enemy.shield) addCombatLog(combat, `사건 후유증 · 적 보호막 +${combat.enemy.shield}`, 'c-amber');
  if (toxicFieldActive) addCombatLog(combat, `☠️ [B2F 독안개 심부] 매 턴 독 +${combat.mistPoisonPerTurn}중첩!`, 'c-purple');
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
  const wave = !hunter && (combat.practice || state.inDungeon && state.expedition && state.currentFloor === floorId) && waveFor(data, mob);
  if (wave) startWave(ctx, wave);
  beginPlayerTurn(ctx, true);
  // Martyr Circuit may be lethal before the first action. Charm revives
  // already resolved in onTakeDamage, so only settle actual defeats.
  if (state.hp <= 0) {
    checkCombatEnd(ctx);
    return ctx;
  }
  if (welcomeFocus) combat.guardFocus=true;
  addCombatLog(combat, `적 예고: ${getEnemyIntent(combat).label}`, 'c-red');

  if (combat.chaser) emitGem('panic', mob.gemDialogue.appear);
  else if (mob.id === 'gemchan_doppel' || mob.passive === 'doppel_mirror_gem') {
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

function emitGemDialogue(ctx, mood, key, opts) {
  if (ctx.isPreview) return;
  ctx.emitGem(mood, pickDialogue(ctx.data, key, opts));
}

function chooseCombatBranch(ctx, key, chance, meta = null) {
  if (!ctx.isPreview) {
    return ctx.rng() < chance;
  }
  if (typeof ctx.previewChoices?.decide === 'function') {
    return Boolean(ctx.previewChoices.decide(key, chance, meta, ctx));
  }
  return false;
}

function getCastDiceFactor(ctx) {
  if (!ctx.isPreview) {
    return 0.75 + ctx.rng() * 0.65;
  }
  if (typeof ctx.previewChoices?.onDiceRoll === 'function') {
    ctx.previewChoices.onDiceRoll(ctx);
  }
  if (typeof ctx.previewChoices?.getDiceFactor === 'function') {
    return ctx.previewChoices.getDiceFactor(ctx);
  }
  return 1.0;
}

function recordPreviewEffect(ctx, event) {
  if (ctx?.isPreview && ctx.previewRecorder) {
    ctx.previewRecorder.events.push(event);
  }
}

function createPreviewContext(state, combat, data, choices = {}) {
  const maxDepth = data.statsConfig.combatConstants.maxTriggerDepth ?? MAX_TRIGGER_DEPTH;
  const clonedState = {
    lv: state.lv,
    exp: state.exp,
    hp: state.hp,
    mp: state.mp,
    gold: state.gold,
    shards: state.shards,
    catalysts: state.catalysts,
    potions: state.potions,
    antidotes: state.antidotes,
    manaPotions: state.manaPotions,
    etherAmpoules: state.etherAmpoules,
    unstableManaDrinks: state.unstableManaDrinks,
    chantElixirs: state.chantElixirs,
    currentFloor: state.currentFloor,
    exDepth: state.exDepth,
    winStreak: state.winStreak,
    carryCalcGauge: state.carryCalcGauge,
    carryShield: state.carryShield,
    equipped: { ...(state.equipped || {}) },
    inventoryGear: (state.inventoryGear || []).map((g) => ({
      ...g,
      engravings: Array.isArray(g.engravings) ? g.engravings.map((e) => ({ ...e })) : [],
    })),
    equippedSkills: Array.isArray(state.equippedSkills) ? [...state.equippedSkills] : [],
    unlockedSkills: Array.isArray(state.unlockedSkills) ? [...state.unlockedSkills] : [],
    skillBooks: Array.isArray(state.skillBooks) ? [...state.skillBooks] : [],
    codex: state.codex,
  };

  const clonedCombat = {
    ...combat,
    // Config objects are immutable. Only the damage totals are nested mutable state.
    wave: combat.wave ? { ...combat.wave } : null,
    chaser: combat.chaser ? { ...combat.chaser, totals: { ...combat.chaser.totals } } : null,
    tactics: combat.tactics ? { ...combat.tactics, ready: [...combat.tactics.ready] } : null,
    onWin: null,
    log: [],
    lastPlayerHit: combat.lastPlayerHit ? { ...combat.lastPlayerHit } : null,
    b9fAxiom: combat.b9fAxiom ? { ...combat.b9fAxiom } : null,
    enemy: combat.enemy
      ? {
          ...combat.enemy,
          pattern: Array.isArray(combat.enemy.pattern)
            ? combat.enemy.pattern.map((p) => ({ ...p }))
            : [],
        }
      : null,
  };

  const bus = new EventBus({ maxTriggerDepth: maxDepth, onLoopGuard: null });
  const previewRecorder = { events: [] };
  const ctx = {
    state: clonedState,
    data,
    combat: clonedCombat,
    bus,
    rng: () => {
      throw new Error('Preview context must never call rng() directly');
    },
    addLog: () => {},
    emitGem: () => {},
    isPreview: true,
    previewChoices: choices || {},
    previewRecorder,
  };

  registerCombatHooks(bus, {
    addPlayerChill, applyPlayerDamage,
    dealEnemyDamage,
    grantBonusAp,
    chooseCombatBranch,
    recordPreviewEffect,
  });

  return ctx;
}

function computeCalcGain(state, combat, data, baseAmount) {
  const maxGauge = data.statsConfig.combatConstants.calcOverclockAt;
  const beforeGauge = combat.calcGauge;
  let gain = baseAmount;
  if (hasGear(state, 'staff_crystal')) gain = Math.round(gain * 1.25);
  const loss = curse(state,data,'phys_convert','calcGainPenaltyPct') + curse(state,data,'ff_blood_phys_breach','calcGainPenaltyPct');
  if (loss) gain = Math.max(1, Math.round(gain * (1 - loss/100)));
  if (combat.disruptedTurns > 0) gain = Math.max(1, Math.floor(gain * 0.5));
  const afterGauge = Math.min(maxGauge, beforeGauge + gain);
  const appliedGain = Math.max(0, afterGauge - beforeGauge);
  return { rawGain: gain, appliedGain, beforeGauge, afterGauge };
}

function gainCalcGauge(ctx, baseAmount) {
  const { state, combat, data } = ctx;
  const plan = computeCalcGain(state, combat, data, baseAmount);
  combat.calcGauge = plan.afterGauge;
  recordPreviewEffect(ctx, {
    type: 'calc_gain',
    source: 'skill',
    rawGain: plan.rawGain,
    appliedGain: plan.appliedGain,
  });
  return plan.rawGain;
}

function addPlayerChill(ctx, stacks) {
  const { state, data, combat, addLog } = ctx;
  if (stacks <= 0) return;
  const st = getEffectiveStats(state, data);
  if (st.cryoImmune) {
    addLog(combat, '🧥 [냉동 서고의 외투] 냉기 완전 면역!', 'c-cyan');
    return;
  }
  if (st.silenceImmune && chooseCombatBranch(ctx, 'chill_resist', 0.5, { label: '상태이상 저항' })) {
    addLog(combat, '🧥 [무음의 결계 망토] 상태이상 저항 성공!', 'c-cyan');
    return;
  }
  combat.playerChill += stacks;
  addLog(combat, `❄️ 냉기 +${stacks}중첩 (현재 ${combat.playerChill}/3)`, 'c-cyan');
  if (combat.playerChill >= 3) {
    combat.playerChill = 0;
    combat.apPenaltyNextTurn = Math.min(1, (combat.apPenaltyNextTurn || 0) + 1);
    recordPreviewEffect(ctx, {
      type: 'next_effect',
      id: 'cryo_freeze',
      text: '동결 발동 (다음 턴 AP -1)',
    });
    addLog(combat, '🧊 [동결 발동!!] 냉기 3중첩 도달 — 다음 턴 AP -1!', 'c-red');
  } else {
    recordPreviewEffect(ctx, {
      type: 'next_effect',
      id: 'cryo_chill',
      text: `냉기 +${stacks} (현재 ${combat.playerChill}/3)`,
    });
  }
}

function computePlayerDamageAmount(state, st, combat, data, rawAmount, sourceType, opts = {}) {
  const cc = data.statsConfig.combatConstants;
  let finalDmg = Math.max(1, Math.round(rawAmount));
  let enemyCritted = false;
  let scalesCapped = false;

  if (sourceType === 'external_attack') {
    let rawWithCrit = rawAmount;
    if (opts.enemyCritted) {
      rawWithCrit = rawAmount * cc.critMultiplier;
      enemyCritted = true;
    }
    let effectiveMult = st.dmgTakenMult + (combat.blitzExtraDmgMult || 0);
    if (combat.playerTempCurse) effectiveMult += 0.2;
    if (combat.b9fAxiom?.id === 'transparent_guard' && combat.shield <= 0) effectiveMult += 0.15;
    finalDmg = calcMitigatedDamage(rawWithCrit, st.def, effectiveMult, cc.minEffectiveDef) + forbiddenFocusDamage(state,data,combat);

    // Golden Scales Robe: caps single external_attack damage at 35% maxHp!
    if (opts.hasRobeScales) {
      const cap = Math.max(1, Math.round(st.maxHp * 0.35));
      if (finalDmg > cap) {
        finalDmg = cap;
        scalesCapped = true;
      }
    }
  } else if (sourceType === 'dot') {
    if (st.plagueFixedDot && combat.playerPoison > 0) {
      finalDmg = 1;
    } else if (st.dotResistPct > 0) {
      finalDmg = Math.max(1, Math.round(finalDmg * (1 - st.dotResistPct / 100)));
    }
  }

  return { finalDmg, enemyCritted, scalesCapped };
}

export function applyPlayerDamage(ctx, rawAmount, sourceType, triggerDepth = 0, opts = {}) {
  if (!VALID_SOURCE_SET.has(sourceType)) {
    throw new Error(`유효하지 않은 피해 태그(sourceType): ${sourceType}`);
  }
  const { state, data, combat, bus, addLog } = ctx;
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
  const rolledEnemyCrit =
    sourceType === 'external_attack' &&
    st.enemyCritChanceBonus > 0 &&
    chooseCombatBranch(ctx, 'enemy_crit', st.enemyCritChanceBonus, {
      effectId: opts.effectId || null,
      label: opts.label || '적 반격',
    });
  const dmgCalc = computePlayerDamageAmount(state, st, combat, data, rawAmount, sourceType, {
    enemyCritted: rolledEnemyCrit,
    hasRobeScales: hasGear(state, 'robe_scales'),
  });
  const finalDmg = dmgCalc.finalDmg;
  const enemyCritted = dmgCalc.enemyCritted;
  if (dmgCalc.scalesCapped) {
    addLog(combat, `⚖️ [황금 천칭의 법의] 단일 피격 최대 HP 35% 상한(${finalDmg}) 적용!`, 'c-gold');
  }

  let blocked = 0;
  let hpLoss = 0;
  let playerShieldBroken = false;
  const shieldBypassed = Boolean(opts.pierceShield && !opts.halfPierce);

  if (sourceType === 'external_attack' && combat.shield > 0 && !shieldBypassed) {
    blocked = Math.min(combat.shield, opts.halfPierce ? Math.floor(finalDmg * 0.5) : finalDmg);
    combat.shield -= blocked;
    hpLoss = finalDmg - blocked;
    if (blocked > 0) addLog(combat, `🛡️ 보호막이 외부 피해 ${blocked} 흡수!`, 'c-cyan');
    if (blocked > 0 && hpLoss === 0) {
      emitGemDialogue(ctx, 'smug', 'shield_block');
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

  if (opts.nonLethal) hpLoss = Math.min(hpLoss, Math.max(0, state.hp - 1));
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
    const hpBefore = state.hp;
    const actualHpLoss = Math.min(Math.max(0, hpBefore), hpLoss);
    const hpAfter = Math.max(0, hpBefore - hpLoss);
    state.hp = hpAfter;
    recordPreviewEffect(ctx, {
      type: 'player_damage',
      effectId: opts.effectId || sourceType,
      label: opts.label || null,
      sourceType,
      raw: rawAmount,
      amount: hpLoss,
      hpLoss: actualHpLoss,
      blocked,
      stacks: opts.stacks ?? null,
      baseStacks: opts.baseStacks ?? null,
      mistAdded: opts.mistAdded ?? 0,
      enemyCritted,
      hpBefore,
      hpAfter,
    });

    const tagLabel =
      sourceType === 'self_curse'
        ? '자해 저주'
        : sourceType === 'dot'
          ? '지속 피해'
          : sourceType === 'reflect'
            ? opts.label || '마법 반사'
            : enemyCritted
              ? '치명 피격!'
              : '피격';
    addLog(combat, `💥 [${tagLabel}] HP -${hpLoss}`, 'c-red');
    if (sourceType === 'self_curse') {
      emitGemDialogue(ctx, 'smug', 'self_curse_trigger');
    }

    // DESIGN.md ABSOLUTE RULE: ONLY external_attack breaking through shield into HP disrupts concentration!
    if (sourceType === 'external_attack') {
      combat.externalHpDamageTaken += hpLoss;
      if (combat.guardFocus) {
        combat.guardFocus = false;
        addLog(combat, '✨ 집중 보호 발동! 연산 게이지 감소와 집중 끊김을 막았다!', 'c-cyan');
      } else {
        const hasRestraint = hasGear(state, 'restraint_runaway');
        const fullLoss = curse(state,data,'ff_execution_glass','focusBreakCalcLoss') || cc.concentrationBreakPenalty;
        const penalty = hasRestraint ? Math.round(fullLoss * 0.5) : fullLoss;
        const gaugeLost = Math.min(combat.calcGauge, penalty);
        combat.calcGauge = Math.max(0, combat.calcGauge - penalty);
        if (hasRestraint && !combat.restraintGuardUsed) {
          combat.restraintGuardUsed = true;
          addLog(combat, `⛓️ [폭주 마력 구속구] 연산 게이지 감소량 절반(-${gaugeLost}) · 집중 끊김 1회 무효!`, 'c-cyan');
        } else {
          combat.disruptedTurns = 1;
          combat.disruptedUntilTurn = combat.turn + 1;
          concentrationBroken = true;
          emitGemDialogue(ctx, 'panic', 'focus_break', {
            fallback: '으윽! 맞아서 집중이 끊겼잖아!! 반칙이야 반칙!!',
          });
          addLog(combat, `⚡ 집중 끊김! 연산 게이지 -${gaugeLost} · 1턴 동안 연산 획득량 절반`, 'c-red');
        }
      }
    }

    if (state.hp > 0 && state.hp <= st.maxHp * 0.25 && !concentrationBroken) {
      emitGemDialogue(ctx, 'panic', 'low_hp');
    }
  } else if (sourceType === 'external_attack' && blocked > 0) {
    recordPreviewEffect(ctx, {
      type: 'player_damage',
      effectId: opts.effectId || sourceType,
      label: opts.label || null,
      sourceType,
      raw: rawAmount,
      amount: 0,
      hpLoss: 0,
      blocked,
      stacks: opts.stacks ?? null,
      baseStacks: opts.baseStacks ?? null,
      mistAdded: opts.mistAdded ?? 0,
      enemyCritted,
      hpBefore: state.hp,
      hpAfter: state.hp,
    });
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

function classifyEnemyHit(state, combat, opts, rawAmount) {
  const physConv = convertsMagic(state);
  const isSpell = opts.kind === 'magic';
  const isPureSpell = isSpell && !physConv;
  const isPhys = opts.kind === 'physical' || Boolean(isSpell && physConv);
  const intent = getEnemyIntent(combat);
  const isTelegraphed = TELEGRAPH_INTENTS.has(intent.type);
  const reflectHit = Boolean(isPureSpell && combat.enemy.reflect && !combat.wave?.aux);
  const reflected = reflectHit ? Math.max(1, Math.round(rawAmount * 0.65)) : 0;
  const evadeEligible = Boolean(
    (combat.enemy.passive === 'even_turn_evasion' || combat.chaser?.counter.enemyDodgeReducePct) &&
      combat.turn % 2 === 0 &&
      !opts.cannotMiss &&
      !opts.forceCrit &&
      !opts.ignoreDef
  );
  const fixed1Mode =
    combat.enemy.passive === 'gold_slime_fixed1'
      ? 'gold_slime'
      : combat.enemy.iceShell > 0 && !opts.ignoreDef
        ? 'ice_shell'
        : null;

  return {
    physConv,
    isPureSpell,
    isSpell,
    isPhys,
    intent,
    isTelegraphed,
    reflectHit,
    reflected,
    evadeEligible,
    fixed1Mode,
  };
}

function computeHitMultiplier(ctx, st, opts, hit) {
  const { state, data, combat } = ctx;
  const cc = data.statsConfig.combatConstants;
  let mult = 1.0;
  let consumeNextMagicBonus = false;
  let consumeNextCritBonus = false;
  let diceRoll = null;
  let shouldSetDiceRoll = false;
  let shouldTriggerDiceAp = false;
  const postDiceLogs = [];

  if (hit.isSpell && combat.calcGauge >= cc.calcThresholdHigh) mult += cc.calcHighSpellBonus;
  if (hit.isSpell && !opts.isFollowUp && combat.nextMagicBonus > 0) {
    mult += combat.nextMagicBonus;
    consumeNextMagicBonus = true;
  }
  if (opts.overclock) {
    mult *= st.overclockMultiplier;
  }
  const engraved = modifyEngravedHit(ctx,st,opts,hit,mult);
  mult = engraved.mult;
  const forceCritByWeakness = engraved.forced;

  if (hasGear(state, 'glasses_researcher') && hit.isTelegraphed) mult += 0.15;

  // Gambler's Twin Dice (75% ~ 140% roll; AP +1 checked ONLY on first hit of cast, 1/turn)
  if (hasGear(state, 'dice_gambler') && !opts.isFollowUp) {
    if (opts.isFirstHit !== false) {
      const roll = getCastDiceFactor(ctx);
      diceRoll = roll;
      shouldSetDiceRoll = true;
      mult *= roll;
      if (roll >= 1.2 && !combat.gamblerApUsedThisTurn) {
        shouldTriggerDiceAp = true;
      }
    } else if (combat.currentCastDiceRoll != null) {
      mult *= combat.currentCastDiceRoll;
    }
  }

  // B8F Silence Pulse (even turns pure magic -50%), Grand Inquisitor (-40%), B10F Core Cycle 3 (-40%)
  if (hit.isPureSpell && !opts.isFollowUp) {
    if (combat.silenceFieldActive && combat.turn % 2 === 0) {
      mult *= 0.5;
      postDiceLogs.push({ msg: '🔕 [B8F 무음 파동] 짝수 턴 순수 마법 피해 -50%!', cls: 'c-cyan' });
    }
    if (combat.coreFieldActive && getCoreCycleStage(combat) === 3) {
      mult *= 0.6;
      postDiceLogs.push({ msg: '🧬 [B10F 코어 순환: 무음] 순수 마법 피해 -40%!', cls: 'c-cyan' });
    }
    if (combat.enemy.passive === 'inquisitor_anti_magic') {
      mult *= 0.6;
    }
  }

  // B9F Gold Automaton: odd turn pure magic -85% <-> even turn physical -85%
  if (combat.enemy.passive === 'immunity_switch' && !opts.ignoreDef) {
    if (combat.turn % 2 === 1 && hit.isPureSpell) {
      mult *= 0.15;
      postDiceLogs.push({
        msg: '⚙️ [황금 자동인형: 홀수 턴 마법 면역] 순수 마법 피해 -85%!',
        cls: 'c-amber',
      });
    } else if (combat.turn % 2 === 0 && hit.isPhys) {
      mult *= 0.15;
      postDiceLogs.push({
        msg: '⚙️ [황금 자동인형: 짝수 턴 물리 면역] 물리 피해 -85%!',
        cls: 'c-amber',
      });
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
  if (!opts.isFollowUp && combat.nextCritBonus && !opts.keepNextCritBonus) {
    consumeNextCritBonus = true;
  }
  const physGearCrit = hit.isPhys && hasGear(state, 'dagger_mana') ? 0.15 : 0;
  const critRate = Math.min(0.95, st.critChance + physGearCrit + nextBonus + (opts.comboCrit || 0));
  const forcedCrit = Boolean(opts.forceCrit || forceCritByWeakness);
  const isCrit =
    forcedCrit ||
    chooseCombatBranch(ctx, 'player_crit', critRate, {
      isFollowUp: Boolean(opts.isFollowUp),
      source: opts.source || (opts.isFollowUp ? 'followup' : 'main'),
      label: opts.label || '공격',
    });

  if (isCrit) {
    let critMult = st.critMultiplier;
    if (combat.b9fAxiom?.id === 'crit_focus') critMult += 0.3;
    if (getAxiomPhase(combat.enemy) === 3) critMult += 0.4;
    mult *= critMult;
  } else {
    if (combat.b9fAxiom?.id === 'crit_focus') mult *= 0.8;
    if (getAxiomPhase(combat.enemy) === 3) {
      mult *= 0.5;
      postDiceLogs.push({ msg: '⚖️ [액시엄 3P 치명 공리] 비치명타 피해 -50%!', cls: 'c-amber' });
    }
  }

  return {
    mult,
    critRate,
    isCrit,
    forcedCrit,
    consumeNextMagicBonus,
    consumeNextCritBonus,
    diceRoll,
    shouldSetDiceRoll,
    shouldTriggerDiceAp,
    postDiceLogs,
  };
}

function computeEnemyHitDamage(state, combat, data, rawAmount, opts, hit) {
  const cc = data.statsConfig.combatConstants;
  let enemyEffDef = opts.ignoreDef ? 0 : chaserDefense(combat);
  if (opts.comboPierce) enemyEffDef = Math.round(enemyEffDef * (1 - opts.comboPierce));
  if (hit.physConv) {
    enemyEffDef = Math.round(enemyEffDef * (1 - benefit(data,hit.physConv,'armorPenPct')/100));
  }
  if (combat.turn === 1 && hasGear(state, 'grimoire_blank')) {
    enemyEffDef = Math.round(enemyEffDef * 0.75);
  }
  if (hit.isCrit && hasGear(state, 'tome_overload')) {
    enemyEffDef = Math.round(enemyEffDef * 0.85);
  }

  return opts.ignoreDef
    ? Math.max(1, Math.round(rawAmount))
    : calcMitigatedDamage(rawAmount * hit.mult, enemyEffDef, 1.0, cc.minEffectiveDef);
}

function computeBarrierSplit(state, data, enemy, opts, hit) {
  let dmg = hit.dmg;
  let absorbed = 0;
  let nextShield = enemy.shield;
  let nextReflect = enemy.reflect;
  let breakEvent = null;
  const logs = [];

  if (enemy.shield > 0 || enemy.reflect) {
    if (opts.barrierMult) dmg = Math.round(dmg * opts.barrierMult);
    if (hasGear(state, 'hammer_rebel')) dmg = Math.round(dmg * 2.0);
    const bm = Math.max(...['breaker_wedge','mut_flash_break','ff_blood_phys_breach']
      .map(id => benefit(data,findEquippedEngraving(state,id),'barrierDmgMult')));
    if (bm) {
      dmg = Math.round(dmg * bm);
      logs.push({ msg: `🔨 [결계 파쇄] 보호막·결계에 ${bm}배 증폭!`, cls: 'c-gold' });
    }

    if (enemy.shield > 0) {
      absorbed = Math.min(enemy.shield, dmg);
      nextShield -= absorbed;
      dmg -= absorbed;
      if (absorbed > 0 && nextShield > 0) {
        logs.push({ msg: `🛡️ 적 보호막 -${absorbed} (잔여 ${nextShield})`, cls: 'c-cyan' });
      }
      if (nextShield === 0) {
        nextReflect = false;
        logs.push({ msg: '💥 적의 결계·보호막을 산산조각 냈다!', cls: 'c-gold' });
        breakEvent = { target: 'enemy', absorbed, isFollowUp: !!opts.isFollowUp };
      }
    } else if (enemy.reflect && hit.isPhys) {
      nextReflect = false;
      logs.push({ msg: '⚔️ 물리 타격으로 반사 결계를 깨부쉈다!', cls: 'c-gold' });
      breakEvent = {
        target: 'enemy',
        absorbed: 0,
        reflectOnly: true,
        isFollowUp: !!opts.isFollowUp,
      };
    }
  }

  return { dmg, absorbed, nextShield, nextReflect, breakEvent, logs };
}

function resolveEnemyHit(ctx, rawAmount, opts = {}, triggerDepth = 0) {
  const { state, data, combat, bus, addLog, emitGem } = ctx;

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
  const cls = classifyEnemyHit(state, combat, opts, rawAmount);
  const hitSource = opts.source || (opts.isFollowUp ? 'followup' : 'main');
  const hitKind = cls.isPhys ? 'physical' : opts.kind;

  // Magic reflection (bypassed when phys_convert converts magic to physical!)
  if (cls.reflectHit) {
    const reflected = cls.reflected;
    addLog(combat, '🪞 거울 반사 발동! 마법이 젬쨩에게 튕겨 돌아왔다!', 'c-red');
    emitGemDialogue(ctx, 'panic', 'reflect_hit', {
      fallback: '어, 엇?! 내 마법이 왜 나한테 돌아와?! 물리 스킬이나 물리 변환 술식으로 깨야지!!',
    });
    recordPreviewEffect(ctx, {
      type: 'enemy_hit',
      source: hitSource,
      kind: hitKind,
      critRate: 0,
      isCrit: false,
      forced: false,
      hpDamage: 0,
      absorbed: 0,
      reflected,
      reason: 'reflected',
      label: opts.label || '공격',
    });
    applyPlayerDamage(ctx, reflected, 'reflect', triggerDepth + 1, {
      effectId: 'reflect',
      label: '마법 반사',
    });
    return { dealt: 0, isCrit: false, reflected, guardBlocked: false };
  }

  const dodge = combat.chaser?.counter.enemyDodgeReducePct
    ? (combat.enemy.pattern[1].evasion - (combat.chaser.debuffTurn === combat.turn ? combat.chaser.counter.enemyDodgeReducePct / 100 : 0))
    : 0.6;
  if (
    cls.evadeEligible &&
    chooseCombatBranch(ctx, 'enemy_evasion', dodge, { label: '적 회피 ' + Math.round(dodge * 100) + '%' })
  ) {
    addLog(combat, `💨 [차원 도약 사냥개] 짝수 턴 공간 도약 회피! (${opts.label || '공격'} 빗나감)`, 'c-amber');
    recordPreviewEffect(ctx, {
      type: 'enemy_hit',
      source: hitSource,
      kind: hitKind,
      critRate: 0,
      isCrit: false,
      forced: false,
      hpDamage: 0,
      absorbed: 0,
      reflected: 0,
      reason: 'evaded',
      label: opts.label || '공격',
    });
    return { dealt: 0, isCrit: false, reflected: 0, evaded: true, guardBlocked: false };
  }

  // Gold Slime (all damage fixed to 1) & B4F Ice Golem 3-hit Shell
  if (cls.fixed1Mode === 'gold_slime') {
    const hpDealt = damageTarget(ctx, 1);
    addLog(combat, `✨ [황금 슬라임] 피해 1 고정! (남은 HP ${combat.enemy.hp})`, 'c-gold');
    recordPreviewEffect(ctx, {
      type: 'enemy_hit',
      source: hitSource,
      kind: hitKind,
      critRate: 0,
      isCrit: false,
      forced: false,
      hpDamage: hpDealt,
      absorbed: 0,
      reflected: 0,
      reason: 'gold_slime_fixed1',
      label: opts.label || '공격',
    });
    bus.emit('onHit', { ctx, rawAmount, dealt: 1, isCrit: false, kind: opts.kind, label: opts.label, isFollowUp: !!opts.isFollowUp, appliedPoison: 0, isTelegraphed: cls.isTelegraphed }, triggerDepth + 1);
    return { dealt: 1, isCrit: false, reflected: 0, guardBlocked: false };
  }

  if (cls.fixed1Mode === 'ice_shell') {
    combat.enemy.iceShell -= 1;
    const hpDealt = damageTarget(ctx, 1);
    addLog(combat, `🧊 [빙결 갑각] ${opts.label || '공격'} 피해 1 고정! (잔여 갑각 ${combat.enemy.iceShell}회)`, 'c-cyan');
    if (combat.enemy.iceShell === 0) addLog(combat, '💥 얼음 결정 골렘의 빙결 갑각이 산산조각 났다!!', 'c-gold');
    recordPreviewEffect(ctx, {
      type: 'enemy_hit',
      source: hitSource,
      kind: hitKind,
      critRate: 0,
      isCrit: false,
      forced: false,
      hpDamage: hpDealt,
      absorbed: 0,
      reflected: 0,
      reason: 'ice_shell_fixed1',
      label: opts.label || '공격',
    });
    bus.emit('onHit', { ctx, rawAmount, dealt: 1, isCrit: false, kind: opts.kind, label: opts.label, isFollowUp: !!opts.isFollowUp, appliedPoison: 0, isTelegraphed: cls.isTelegraphed }, triggerDepth + 1);
    return { dealt: 1, isCrit: false, reflected: 0, guardBlocked: false };
  }

  const hitCalc = computeHitMultiplier(ctx, st, opts, cls);
  if (hitCalc.consumeNextMagicBonus) combat.nextMagicBonus = 0;
  if (hitCalc.shouldSetDiceRoll) combat.currentCastDiceRoll = hitCalc.diceRoll;
  if (hitCalc.shouldTriggerDiceAp) {
    const gained = grantBonusAp(
      ctx,
      'dice_gambler',
      `🎲 [도박사의 쌍두 주사위] 대박(${Math.round(hitCalc.diceRoll * 100)}%)!! AP +1!`
    );
    if (gained > 0) {
      combat.gamblerApUsedThisTurn = true;
      recordPreviewEffect(ctx, { type: 'note', text: '주사위 대박 AP +1' });
    }
  }
  for (const logItem of hitCalc.postDiceLogs) {
    addLog(combat, logItem.msg, logItem.cls);
  }
  if (hitCalc.consumeNextCritBonus) combat.nextCritBonus = 0;

  const isCrit = hitCalc.isCrit;
  const rawMitigated = computeEnemyHitDamage(state, combat, data, rawAmount, opts, {
    physConv: cls.physConv,
    mult: hitCalc.mult * wavePower(combat, hitKind, opts.hits) * chaserPower(combat, opts, hitKind),
    isCrit,
  });

  // Enemy shield / reflect breaker multipliers
  const barrier = combat.wave?.aux ? {
    dmg:rawMitigated, absorbed:0, nextShield:combat.enemy.shield, nextReflect:combat.enemy.reflect, logs:[],
  } : computeBarrierSplit(state, data, combat.enemy, opts, {
    dmg: rawMitigated,
    isPhys: cls.isPhys,
  });
  combat.enemy.shield = barrier.nextShield;
  combat.enemy.reflect = barrier.nextReflect;
  for (const logItem of barrier.logs) {
    addLog(combat, logItem.msg, logItem.cls);
  }
  if (barrier.breakEvent) {
    bus.emit('onShieldBreak', { ctx, ...barrier.breakEvent }, triggerDepth + 1);
  }

  let dmg = barrier.dmg;
  let hpDealt = 0;
  const hpBeforeMain = combat.enemy.hp;
  if (dmg > 0 && combat.enemy.hp > 0) {
    const front = combat.wave?.aux;
    hpDealt = damageTarget(ctx, dmg);
    if (combat.chaser && Object.hasOwn(combat.chaser.totals, hitKind)) combat.chaser.totals[hitKind] += hpDealt;
    combat.lastHitWasOverclock = Boolean(opts.overclock);
    addLog(combat, `${isCrit ? '💥치명! ' : ''}${opts.label || '공격'} → ${front ? '전위' : '적'} HP -${hpDealt}`, isCrit ? 'c-gold' : '');
    if (isCrit && !opts.overclock) {
      emitGemDialogue(ctx, 'smug', 'crit_hit');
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

  recordPreviewEffect(ctx, {
    type: 'enemy_hit',
    source: hitSource,
    kind: hitKind,
    critRate: hitCalc.critRate,
    isCrit,
    forced: hitCalc.forcedCrit,
    hpDamage: hpDealt,
    absorbed: barrier.absorbed,
    reflected: 0,
    reason:
      hpBeforeMain <= 0
        ? 'enemy_dead_before_hit'
        : dmg === 0 && barrier.absorbed > 0
          ? 'absorbed'
          : 'hit',
    label: opts.label || '공격',
  });

  if (opts.applyEnemyPoison && combat.enemy.hp > 0) {
    combat.enemy.poison = (combat.enemy.poison || 0) + opts.applyEnemyPoison;
    recordPreviewEffect(ctx, {
      type: 'enemy_poison_added',
      source: 'skill',
      stacks: opts.applyEnemyPoison,
    });
    addLog(combat, `☠️ 적에게 독 +${opts.applyEnemyPoison}중첩 (총 ${combat.enemy.poison})`, 'c-green');
  }

  if (opts.applyEnemyBurn && combat.enemy.hp > 0) {
    const burnAdd = opts.overclock ? opts.applyEnemyBurn * 2 : opts.applyEnemyBurn;
    combat.enemy.burn = (combat.enemy.burn || 0) + burnAdd;
    recordPreviewEffect(ctx, {
      type: 'enemy_burn_added',
      source: 'skill',
      stacks: burnAdd,
    });
    addLog(combat, `🔥 적에게 화상 +${burnAdd}중첩 (총 ${combat.enemy.burn})`, 'c-amber');
  }

  if (opts.drainEnemyCalc) interruptWave(ctx);
  if (opts.drainEnemyCalc && combat.enemy.calcGauge > 0 && !combat.disruptAppliedThisTurn) {
    const drained = Math.min(combat.enemy.calcGauge, opts.drainEnemyCalc);
    if (drained > 0) {
      combat.disruptAppliedThisTurn = true;
      combat.enemy.calcGauge = Math.max(0, combat.enemy.calcGauge - drained);
      recordPreviewEffect(ctx, {
        type: 'enemy_calc_drained',
        source: 'skill',
        amount: drained,
      });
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
      kind: hitKind,
      label: opts.label,
      isFollowUp: !!opts.isFollowUp,
      appliedPoison: opts.applyEnemyPoison || 0,
      isTelegraphed: cls.isTelegraphed,
    },
    triggerDepth + 1
  );

  if (isCrit) {
    bus.emit(
      'onCrit',
      {
        ctx,
        dealt: hpDealt,
        kind: hitKind,
        label: opts.label,
        critRefundAp: opts.critRefundAp || 0,
        isFollowUp: !!opts.isFollowUp,
      },
      triggerDepth + 1
    );
  }

  return { dealt: hpDealt, isCrit, reflected: 0, guardBlocked: false };
}

export function dealEnemyDamage(ctx, rawAmount, opts = {}, triggerDepth = 0) {
  return resolveEnemyHit(ctx, rawAmount, opts, triggerDepth);
}

function getSkillCastEligibility(state, combat, skillId, data) {
  if (!combat || combat.resolved || state.hp <= 0) {
    return { ok: false, reason: 'inactive', skill: null, cost: null, lackAp: false, lackMp: false };
  }
  const skill = resolveSkill(state, data?.skillsById?.[skillId], combat, data);
  if (!skill) {
    return {
      ok: false,
      reason: 'unknown_skill',
      skill: null,
      cost: null,
      lackAp: false,
      lackMp: false,
    };
  }
  if (!state.equippedSkills.includes(skillId)) {
    return {
      ok: false,
      reason: 'not_equipped',
      skill,
      cost: null,
      lackAp: false,
      lackMp: false,
    };
  }
  const cost = getEffectiveSkillCost(state, combat, skill, data);
  if (combat.frozenSkillId === skillId) {
    return { ok: false, reason: 'frozen', skill, cost, lackAp: false, lackMp: false };
  }
  const hasPhysConvert = Boolean(convertsMagic(state));
  if (combat.playerSilenced && skill.kind === 'magic' && !hasPhysConvert) {
    return { ok: false, reason: 'silenced', skill, cost, lackAp: false, lackMp: false };
  }
  if (cost.chant?.reason) {
    return { ok: false, reason: cost.chant.reason, skill, cost, lackAp: false, lackMp: false };
  }
  const lackAp = combat.ap < cost.ap;
  const lackMp = state.mp < cost.mp;
  if (lackAp || lackMp) {
    return { ok: false, reason: 'cost', skill, cost, lackAp, lackMp };
  }
  return { ok: true, reason: null, skill, cost, lackAp: false, lackMp: false };
}

function planCastGauge(state, combat, skill, data) {
  const ocThreshold = data.statsConfig.combatConstants.calcOverclockAt;
  const preCastGauge = combat.calcGauge;
  const isOverclock = Boolean(skill.canOverclock && preCastGauge >= ocThreshold);
  const calcPlan =
    !isOverclock && skill.calcGain
      ? computeCalcGain(state, combat, data, skill.calcGain)
      : null;
  return { ocThreshold, preCastGauge, isOverclock, calcPlan };
}

function computeShieldGain(state, combat, skill, st, data) {
  let val = gainFromShields(state,data,Math.round(getSkillBasePower(skill, st)));
  if (combat.b9fAxiom?.id === 'transparent_guard') val = Math.round(val * 1.25);

  let gravityHalved = false;
  // B5F Gravity Observatory: odd turns halve shield generation!
  if (combat.gravityFieldActive && combat.turn % 2 === 1) {
    val = Math.max(1, Math.round(val * 0.5));
    gravityHalved = true;
  }
  return { amount: val, gravityHalved };
}

function resolveSupportEffects(ctx, skill, st, combo) {
  const { state, combat, addLog } = ctx;

  if (skill.kind === 'defense') {
    const sh = computeShieldGain(state, combat, skill, st, ctx.data);
    const val = Math.round(sh.amount * (combo?.shield || 1));
    if (sh.gravityHalved) {
      addLog(combat, '🪐 [B5F 중력 반전] 홀수 턴 보호막 생성량 -50%!', 'c-amber');
    }

    combat.shield += val;
    if (skill.guardFocus) combat.guardFocus = true;
    const notes = [];
    const previewNotes = [];
    if (skill.guardFocus) previewNotes.push('집중 보호');
    let cleansedPoison = 0;
    let cleansedChill = 0;
    let reservedAp = 0;
    if (skill.cleansePoison && combat.playerPoison > 0) {
      const r = Math.min(combat.playerPoison, skill.cleansePoison);
      combat.playerPoison -= r;
      cleansedPoison = r;
      notes.push(`독 -${r}`);
      previewNotes.push(`독 -${r}`);
    }
    if (skill.cleanseChill && combat.playerChill > 0) {
      const r = Math.min(combat.playerChill, skill.cleanseChill);
      combat.playerChill -= r;
      cleansedChill = r;
      notes.push(`냉기 -${r}`);
      previewNotes.push(`냉기 -${r}`);
    }
    if (skill.nextTurnBonusAp) {
      const prevRes = combat.reservedBonusAp || 0;
      if (prevRes < 1) {
        combat.reservedBonusAp = 1;
        reservedAp = 1;
        notes.push('다음 턴 AP +1');
        previewNotes.push('다음 턴 AP +1');
      }
    }
    recordPreviewEffect(ctx, {
      type: 'defense',
      shieldGain: val,
      guardFocus: Boolean(skill.guardFocus),
      cleansedPoison,
      cleansedChill,
      reservedAp,
      notes: previewNotes,
    });
    const extra = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    addLog(combat, `🛡️ [${skill.name}] 보호막 +${val}${extra}${skill.guardFocus ? ' · 집중 보호' : ''}!`, 'c-cyan');
    emitGemDialogue(ctx, 'smug', 'shield_block', {
      fallback: '예고까지 다 보이는데 맞아 줄 리가 없잖아~?',
    });
    return;
  }

  if (skill.kind === 'utility') {
    const previewNotes = [];
    if (skill.nextCritBonus) {
      combat.nextCritBonus = (combat.nextCritBonus || 0) + skill.nextCritBonus;
      previewNotes.push(`다음 치명 +${Math.round(skill.nextCritBonus * 100)}%`);
    }
    if (skill.nextMagicBonus) {
      combat.nextMagicBonus = (combat.nextMagicBonus || 0) + skill.nextMagicBonus;
      previewNotes.push(`다음 마법 +${Math.round(skill.nextMagicBonus * 100)}%`);
    }
    recordPreviewEffect(ctx, {
      type: 'utility',
      nextCritBonus: skill.nextCritBonus || 0,
      nextMagicBonus: skill.nextMagicBonus || 0,
      notes: previewNotes,
    });
    addLog(combat, `⚡ [${skill.name}] 발동! 연산 게이지 ${combat.calcGauge}/100!`, 'c-cyan');
    emitGemDialogue(ctx, 'smug', 'skill_cast', {
      fallback: '흐응~ 다음 한 방은 계산 완벽히 끝났거든♡',
    });
  }
}

function computeSkillRaw(st, combat, skill, cast) {
  let raw = getSkillBasePower(skill, st);
  if (skill.calcScaleBonus) {
    const gaugeForScale = cast.isOverclock ? cast.ocThreshold : cast.preCastGauge;
    raw *= 1 + (gaugeForScale / 100) * skill.calcScaleBonus;
  }
  if (cast.isOverclock && skill.overclockBonusCalcSplash) {
    raw *= 1 + skill.overclockBonusCalcSplash;
  }
  if (skill.shieldDamageRatio && combat.shield > 0) {
    raw += combat.shield * skill.shieldDamageRatio;
  }
  let detonateStacks = 0;
  if (skill.detonateEnemyPoisonRatio && combat.enemy.poison > 0) {
    detonateStacks = combat.enemy.poison;
    raw += st.atk * skill.detonateEnemyPoisonRatio * detonateStacks;
  }
  return { raw, detonateStacks };
}

function buildSkillHitOptions(skill, cast, h, hits, combo) {
  return {
    hits, element: skillElement(skill),
    cannotMiss: combo?.cannotMiss,
    comboCrit: combo?.crit,
    comboPierce: combo?.pierce,
    source: 'main',
    kind: skill.kind,
    baseAp: skill.ap,
    overclock: cast.isOverclock,
    critRefundAp: h === 0 ? skill.critRefundAp || 0 : 0,
    barrierMult: skill.barrierMult || 0,
    applyEnemyPoison: h === 0 ? skill.applyEnemyPoison || 0 : 0,
    applyEnemyBurn: h === 0 ? skill.applyEnemyBurn || 0 : 0,
    drainEnemyCalc: h === 0 ? skill.drainEnemyCalc || 0 : 0,
    keepNextCritBonus: h < hits - 1,
    isFirstHit: h === 0,
    label: cast.isOverclock
      ? `⚡오버클럭 ${skill.name}`
      : hits > 1
        ? `${skill.name} (${h + 1}/${hits})`
        : skill.name,
  };
}

function finishElementCombo(ctx, skill, combo) {
  const { combat, addLog } = ctx;
  const enemy = combat.enemy;
  if (skillElement(skill) === 'ice' && enemy.hp > 0) {
    enemy.chill += 1;
    recordPreviewEffect(ctx, { type: 'note', text: '적 냉기 +1' });
    addLog(combat, '적 냉기 +1 · 총 ' + enemy.chill, 'c-cyan');
  }
  if (!combo) return;
  combat.lastComboId = combo.id;
  const label = (combo.bridge ? '영창 연결 · ' : '연계 · ') + combo.name
    + (combo.amplification ? ' ×' + combo.amplification : '') + (combo.half ? ' (반복 효과 절반)' : '');
  recordPreviewEffect(ctx, { type: 'note', text: label + ' · ' + combo.desc });
  addLog(combat, label, 'c-purple');
  if (combo.consumeChill) enemy.chill = 0;
  if (combo.quench) combat.quench = combo.quench;
  if (combo.nextDodge) combat.nextComboDodge = combo.nextDodge;
  if (combo.calc) gainCalcGauge(ctx, combo.calc);
  if (combo.poison && enemy.hp > 0) {
    enemy.poison += combo.poison;
    recordPreviewEffect(ctx, { type: 'enemy_poison_added', source: 'element', stacks: combo.poison });
  }
  if (combo.consumePoison) enemy.poison = Math.max(0, enemy.poison - combo.consumePoison);
  // Extra damage is a single direct HP loss. No recursion into cast, crit or AP hooks.
  if (combo.extra && enemy.hp > 0) {
    const tick = { hpLoss:damageTarget(ctx, combo.extra) };
    addLog(combat, combo.name + ' · 적 HP −' + tick.hpLoss, 'c-purple');
    recordPreviewEffect(ctx, {
      type: 'enemy_hit', source: 'element', kind: 'combo', hpDamage: tick.hpLoss,
      critRate: 0, isCrit: false, forced: false, absorbed: 0, reflected: 0, reason: 'hit',
    });
  }
}

function resolvePlayerSkillCast(ctx, skill, cost, st, preCastAxiomPhase) {
  const { state, data, combat, bus, addLog } = ctx;

  const chant = cost.chant ? data.stage9Pack.bloodChant : null;
  const amp = chant?.amplification;
  let combo = planElementCombo(combat, data, skill, st, amp);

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
  let preCastGauge = combat.calcGauge;
  let earlyEnded = false;
  let mpRestore = 0;
  let tactic = null;

  try {
    const cast = planCastGauge(state, combat, skill, data);
    if (chant) {
      combat.bloodChantActive = false;
      combat.bloodChantConfirm = null;
      combat.bloodChantTurn = combat.turn;
      combat.bloodChantUses++;
      combat.blockChantRefund = amp.blocksApRefundOnCast;
    }
    isOverclock = cast.isOverclock;
    preCastGauge = cast.preCastGauge;

    if (isOverclock) {
      combat.calcGauge = 0;
      emitGemDialogue(ctx, 'overclock', 'overclock', {
        fallback: `연산 100% 오버클럭!! 이 천재의 [${skill.name}] 맛 좀 봐라♡`,
      });
    } else if (cast.calcPlan) {
      gainCalcGauge(ctx, skill.calcGain);
    }

    if (chant) {
      // The gauge snapshot (including overclock) precedes payment. Self-damage
      // hooks and the fixed gain can charge the *next* cast, never this one.
      applyPlayerDamage(ctx, cost.chant.hp, chant.cost.damageSourceType, 0, {
        effectId: chant.id, label: chant.name,
      });
      const before = combat.calcGauge;
      combat.calcGauge = Math.min(cast.ocThreshold, before + amp.extraCalcGain);
      const gain = combat.calcGauge - before;
      recordPreviewEffect(ctx, { type: 'calc_gain', source: chant.id, rawGain: amp.extraCalcGain, appliedGain: gain });
      const detail = `혈액 영창 · MP 0 · 집중 유지 · 연산 +${gain} · AP 환급 불가`;
      recordPreviewEffect(ctx, { type: 'note', text: detail });
      addLog(combat, detail, 'c-amber');
    }
    bus.emit('onSkillCast', { ctx, skill, isOverclock, mpSpent: cost.mp, apPaid: cost.ap }, 0);
    if (state.hp <= 0 || combat.enemy.hp <= 0 || combat.resolved) {
      earlyEnded = true;
      return { isOverclock, preCastGauge, earlyEnded, mpRestore };
    }

    if (combat.chaser?.counter.stripEnemyMitigation && combat.skillsCastThisTurn === 3) {
      addLog(combat, '압류 반격 · 고정 피해 24', 'c-red');
      applyPlayerDamage(ctx, 24, 'reflect', 1, { effectId:'chaser_counter', label:'압류 반격' });
      if (state.hp <= 0) return { isOverclock, preCastGauge, earlyEnded:true, mpRestore };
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
      applyPlayerDamage(ctx, 18, 'external_attack', 1, {
        effectId: 'axiom_1p_counter',
        label: '액시엄 1P 심판 반격',
      });
      if (state.hp <= 0 || combat.enemy.hp <= 0 || combat.resolved) {
        earlyEnded = true;
        return { isOverclock, preCastGauge, earlyEnded, mpRestore };
      }
    }

    const plan = planTacticalCast(combat, skill);
    if (plan) {
      const bonus = postureBonus(state,data,TELEGRAPH_INTENTS.has(getEnemyIntent(combat).type));
      plan.points = Math.round(plan.points * (combo?.posture ?? 1) * (amp?.poiseDamageMultiplier ?? 1) * bonus);
    }
    if (combat.chaser) combat.chaser.lastPower = 0;
    const waveBefore = combat.wave?.damage;
    const beforeStage = combat.wave?.stage;
    const hpBefore = combat.enemy.hp;
    const shieldBefore = combat.enemy.shield;
    if (skill.kind === 'defense' || skill.kind === 'utility') {
      resolveSupportEffects(ctx, skill, st, combo);
    } else {
      if (!isOverclock) {
        emitGemDialogue(ctx, 'smug', 'skill_cast');
      }
      const { raw, detonateStacks } = computeSkillRaw(st, combat, skill, cast);
      const chantPower = amp && isOverclock
        ? Math.min(amp.damageMultiplier, amp.overclockCombinedCapMultiplier / st.overclockMultiplier)
        : amp?.damageMultiplier ?? 1;
      const hitPower = raw * (plan?.power ?? 1) * (combo?.power ?? 1) * chantPower;
      if (detonateStacks > 0) {
        addLog(combat, `💥 [맹독 기폭] 적 독 ${detonateStacks}중첩 연쇄 폭발!`, 'c-gold');
      }
      if (skill.mpRestore) {
        const beforeMp = state.mp;
        state.mp = Math.min(st.maxMp, beforeMp + skill.mpRestore);
        mpRestore = Math.max(0, state.mp - beforeMp);
        recordPreviewEffect(ctx, {
          type: 'mp_restore',
          source: 'skill',
          amount: mpRestore,
          raw: skill.mpRestore,
        });
        addLog(combat, `💧 [${skill.name}] 마력 회수 MP +${skill.mpRestore}!`, 'c-cyan');
      }

      const hits = skill.hits || 1;
      if (combat.chaser) {
        combat.chaser.strikes++;
        combat.chaser.lastPower = hitPower * hits;
      }
      for (let h = 0; h < hits; h += 1) {
        if (state.hp <= 0 || combat.enemy.hp <= 0 || combat.resolved) break;
        dealEnemyDamage(ctx, hitPower, buildSkillHitOptions(skill, cast, h, hits, combo), 0);
      }
    }
    const landed = combat.wave?.damage !== waveBefore || combat.enemy.hp < hpBefore || combat.enemy.shield < shieldBefore;
    if (landed || skill.kind === 'defense') finishElementCombo(ctx, skill, combo);
    else combo = null;
    // Entry posture belongs to the reinforcement. The finishing blow has
    // already transferred its excess damage and cannot apply twice.
    const changedWave = combat.wave?.opener && beforeStage !== combat.wave.stage;
    if (changedWave && plan) plan.points = 0;
    tactic = finishTacticalCast(ctx, skill, plan, landed);
  } finally {
    combat.blockChantRefund = false;
    combat.currentCastId = 0;
    combat.currentCastPaidAp = 0;
    combat.currentCastDiceRoll = null;
  }

  return { isOverclock, preCastGauge, earlyEnded, mpRestore, tactic, combo };
}

export function useCombatSkill(ctx, skillId) {
  const { state, data, combat, addLog, emitGem } = ctx;
  if (!combat || combat.resolved || state.hp <= 0) return { ok: false, reason: 'inactive' };

  const st = getEffectiveStats(state, data);

  if (!data.skillsById[skillId]) combat.bloodChantConfirm = null;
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

    let healMult = recoveryRate(state,data);
    if (combat.furnaceFieldActive) healMult *= 0.6;
    healMult *= healingMultiplier(state, combat);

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

  const elig = getSkillCastEligibility(state, combat, skillId, data);
  const chant = elig.cost?.chant;
  combat.bloodChantConfirm = null;
  if (!elig.ok) {
    if (elig.reason.startsWith('chant_')) return chantBlocked(ctx, elig.reason);
    if (elig.reason === 'frozen') {
      emitGem('annoyed', `어라?! [${elig.skill.name}] 슬롯이 얼어붙어 있잖아! 이번 턴은 다른 스킬 써!`);
    } else if (elig.reason === 'silenced') {
      emitGem('annoyed', '침묵 걸려서 순수 마법을 못 써! 물리 스킬이나 [물리 변환 술식]이 필요해!');
    } else if (elig.reason === 'cost' && !elig.lackAp && elig.lackMp) {
      emitGemDialogue(ctx, 'panic', 'mp_empty');
    }
    return { ok: false, reason: elig.reason };
  }

  if (chant?.needsConfirmation && !chant.confirmed) {
    combat.bloodChantConfirm = chant.key;
    emitGem('panic', `[${elig.skill.name}] HP ${state.hp} → ${chant.remaining} · ${data.stage9Pack.bloodChant.gemDialogues.toggleOnCritical}`);
    return { ok: false, reason: 'chant_confirm', skillId };
  }

  const preCastAxiomPhase = getAxiomPhase(combat.enemy);
  const castRes = resolvePlayerSkillCast(ctx, elig.skill, elig.cost, st, preCastAxiomPhase);
  if (!castRes.earlyEnded && !ctx.isPreview) {
    if (elig.skill.comboActive) addLog(combat, `[${elig.skill.name}] 연계 · ${elig.skill.combo.desc}`, 'c-cyan');
    const level = gainSkillMastery(state, elig.skill, combat);
    if (level) {
      const notice = level === elig.skill.mastery.branchLevel ? ' · 도서관에서 분기 선택 가능' : '';
      addLog(combat, `[${elig.skill.name}] 숙련 Lv.${level}${notice}`, 'c-gold');
    }
  }

  checkCombatEnd(ctx);
  if (!castRes.earlyEnded && !combat.resolved && state.hp > 0) {
    if (chant) emitGem('overclock', data.stage9Pack.bloodChant.gemDialogues.castSuccess);
    else if (state.mp < 4) emitGemDialogue(ctx, 'annoyed', 'mp_empty');
  }
  return { ok: true, skillId, isOverclock: castRes.isOverclock, combo: castRes.combo ?? null, bloodChant: !!chant };
}

function resolveEndTurnFieldsAndPlayerDots(ctx, endingAp, action) {
  const { state, combat, addLog } = ctx;

  if (combat.disruptedTurns > 0 && combat.turn >= (combat.disruptedUntilTurn || 0)) {
    combat.disruptedTurns = 0;
    combat.disruptedUntilTurn = 0;
  }
  combat.frozenSkillId = null;
  combat.playerSilenced = false;

  // Field Gimmicks at Turn End
  const coreCycle = combat.chaser?.held ? 0 : getCoreCycleStage(combat);
  let mistAdded = 0;
  if (action) applyFieldAction(ctx, action);
  if ((combat.toxicFieldActive || coreCycle === 1) && state.hp > 0 && action?.id !== 'vent') {
    mistAdded = coreCycle === 1 ? 2 : combat.mistPoisonPerTurn ?? 2;
    combat.playerPoison += mistAdded;
    addLog(
      combat,
      coreCycle === 1
        ? '🧬 [B10F 코어 순환: 독안개] 본인 독 +2중첩!'
        : `☠️ [독안개 심부] 짙은 포자가 스며들었다! 본인 독 +${mistAdded}중첩`,
      'c-purple'
    );
  }
  if (((combat.reactorFieldActive && combat.turn % 3 === 0) || coreCycle === 2) && state.hp > 0) {
    const drainAmt = combat.chaser?.held ? 0 : coreCycle === 2 ? 8 : 10;
    const beforeMp = state.mp;
    state.mp = Math.max(0, state.mp - drainAmt);
    const mpLost = beforeMp - state.mp;
    recordPreviewEffect(ctx, {
      type: 'other_event',
      id: coreCycle === 2 ? 'core_mp_drain' : 'reactor_mp_drain',
      kind: 'mp_drain',
      label: coreCycle === 2 ? '코어 마력 증발' : '기관실 마력 증발',
      mpLoss: mpLost,
      text: `${coreCycle === 2 ? '코어 마력 증발' : '기관실 마력 증발'} MP −${mpLost}`,
    });
    addLog(
      combat,
      coreCycle === 2
        ? `🧬 [B10F 코어 순환: 마력 증발] MP -${mpLost}${action?.id === 'ground' ? '' : ' + 과전류!'}`
        : `⚡ [B3F 기관실 폭주] 3턴 마력 증발! MP -${mpLost}${action?.id === 'ground' ? '' : ' + 과전류!'}`,
      'c-amber'
    );
    if (action?.id !== 'ground') applyPlayerDamage(ctx, drainAmt, 'dot', 0, {
      effectId: coreCycle === 2 ? 'core_overvolt' : 'reactor_overvolt',
      label: coreCycle === 2 ? '코어 과전류' : '과전류',
    });
  }
  if (combat.cryoFieldActive && state.hp > 0) {
    if (endingAp === 0) {
      combat.cryoEmptyTurns = (combat.cryoEmptyTurns || 0) + 1;
      if (combat.cryoEmptyTurns >= 2) {
        combat.cryoEmptyTurns = 0;
        addPlayerChill(ctx, 1);
      } else {
        addLog(combat, '❄️ [B4F 영창 보존고] AP 0 경고 (1/2) — 다음 턴도 0 종료 시 냉기 +1!', 'c-cyan');
        recordPreviewEffect(ctx, {
          type: 'next_effect',
          id: 'cryo_warn',
          text: '영창 보존고 AP 0 경고 (1/2) — 다음 턴도 0 종료 시 냉기 +1',
        });
      }
    } else {
      combat.cryoEmptyTurns = 0;
      if (combat.playerChill > 0) {
        combat.playerChill = Math.max(0, combat.playerChill - 1);
        recordPreviewEffect(ctx, {
          type: 'next_effect',
          id: 'cryo_thaw',
          text: '잔여 AP 유지로 냉기 -1 해동',
        });
        addLog(combat, `🔥 잔여 AP(${endingAp}) 유지로 냉기 -1 해동!`, 'c-cyan');
      }
    }
  }
  if (combat.chaser?.counter.blockFieldBurnThisTurn) {
    const burn = (combat.playerBurn + combat.enemy.burn) * 2;
    if (burn > 0) applyPlayerDamage(ctx, burn, 'dot', 0, { effectId:'chaser_burn', label:'잔열' });
  }
  // Player Poison & Burn DoTs ('dot' tag — NEVER breaks concentration!)
  if (combat.playerPoison > 0 && state.hp > 0) {
    const stacks = combat.playerPoison;
    const baseStacks = Math.max(0, stacks - mistAdded);
    addLog(combat, `☠️ 플레이어 독 중첩(${stacks}) 발동!`, 'c-purple');
    applyPlayerDamage(ctx, stacks * 3, 'dot', 0, {
      effectId: 'player_poison',
      label: '독',
      stacks,
      baseStacks,
      mistAdded,
    });
    combat.playerPoison = Math.max(0, combat.playerPoison - 1);
  }
  if (combat.playerBurn > 0 && state.hp > 0) {
    const stacks = combat.playerBurn;
    addLog(combat, `🔥 플레이어 화상(${stacks}) 발동!`, 'c-amber');
    applyPlayerDamage(ctx, stacks * 4, 'dot', 0, {
      effectId: 'player_burn',
      label: '화상',
      stacks,
    });
    combat.playerBurn = Math.max(0, combat.playerBurn - 1);
  }
  if (combat.furnaceFieldActive && state.hp > 0 && action?.id !== 'exhaust') {
    combat.playerBurn += 1;
    recordPreviewEffect(ctx, {
      type: 'next_effect',
      id: 'furnace_burn',
      text: '다음 턴 화상 +1',
    });
    addLog(combat, '🔥 [B7F 소각 열기] 화상 +1중첩 누적! (다음 턴 지속 피해)', 'c-amber');
  }
}

function resolveEnemyDots(ctx) {
  const rates = enemyDotRates(ctx);
  const { combat, addLog } = ctx;
  // Enemy Poison & Burn DoTs
  if (combat.enemy.poison > 0 && combat.enemy.hp > 0) {
    const stacks = combat.enemy.poison;
    const ePoisonDmg = Math.round(stacks * 4 * rates.poison * wavePower(combat, 'dot'));
    const tick = { amount:ePoisonDmg, hpLoss:damageTarget(ctx,ePoisonDmg), hpAfter:combat.enemy.hp };
    addLog(combat, `☠️ 적 독 지속 피해! 적 HP -${ePoisonDmg}`, 'c-green');
    combat.enemy.poison = Math.max(0, combat.enemy.poison - 1);
    const killed = combat.enemy.hp <= 0;
    if (killed) combat.killedByDot = true;
    recordPreviewEffect(ctx, {
      type: 'enemy_dot',
      id: 'enemy_poison',
      label: '독',
      sourceType: 'dot',
      stacks,
      raw: ePoisonDmg,
      amount: tick.amount,
      hpLoss: tick.hpLoss,
      hpAfter: tick.hpAfter,
      killed,
    });
  }
  if (combat.enemy.burn > 0 && combat.enemy.hp > 0) {
    const stacks = combat.enemy.burn;
    const eBurnDmg = Math.round(stacks * 5 * rates.burn * wavePower(combat, 'dot'));
    const tick = { amount:eBurnDmg, hpLoss:damageTarget(ctx,eBurnDmg), hpAfter:combat.enemy.hp };
    addLog(combat, `🔥 적 화상 지속 피해! 적 HP -${eBurnDmg}`, 'c-amber');
    combat.enemy.burn = Math.max(0, combat.enemy.burn - 1);
    const killed = combat.enemy.hp <= 0;
    if (killed) combat.killedByDot = true;
    recordPreviewEffect(ctx, {
      type: 'enemy_dot',
      id: 'enemy_burn',
      label: '화상',
      sourceType: 'dot',
      stacks,
      raw: eBurnDmg,
      amount: tick.amount,
      hpLoss: tick.hpLoss,
      hpAfter: tick.hpAfter,
      killed,
    });
  }
}

function resolveEndTurnBeforeEnemy(ctx, hold) {
  const action = hold ? fieldAction(ctx.combat) : null;
  const { state, combat, bus, addLog } = ctx;
  // Snapshot ending AP before turn-end hooks modify or bank AP
  const endingAp = combat.ap;
  if (combat.chaser) holdOffChaser(combat, action);
  if (combat.wave) {
    prepareWave(ctx, action);
    waveBreak(ctx);
  }
  if (combat.tactics) resolveTacticalBreak(ctx, getEffectiveStats(state, ctx.data).maxMp);

  // 1. Player turn-end hooks
  bus.emit('onTurnEnd', { ctx, turn: combat.turn, endingAp }, 0);
  const out1 = getCombatOutcomeBeforeRewards(state, combat);
  if (out1) return { outcome: out1, stoppedAt: 'onTurnEnd' };

  // B9F Scale Knight: 2 consecutive turns ending at AP 0 trigger balance counter (16)!
  if (combat.enemy.passive === 'ap_exhaust_counter' && combat.enemy.hp > 0 && state.hp > 0) {
    if (endingAp === 0) {
      combat.knightEmptyTurns = (combat.knightEmptyTurns || 0) + 1;
      if (combat.knightEmptyTurns >= 2) {
        combat.knightEmptyTurns = 0;
        addLog(combat, '⚖️ [심판의 천칭 기사] 연속 2턴 AP 0 소진 감지 — 천칭 반격(16)!', 'c-red');
        applyPlayerDamage(ctx, 16, 'external_attack', 1, {
          effectId: 'scale_knight_counter',
          label: '천칭 반격',
        });
        const out2 = getCombatOutcomeBeforeRewards(state, combat);
        if (out2) return { outcome: out2, stoppedAt: 'scale_knight_counter' };
      } else {
        addLog(combat, '⚖️ [심판의 천칭 기사] AP 0 경고 (1/2) — 다음 턴도 0 종료 시 천칭 반격(16)!', 'c-amber');
        recordPreviewEffect(ctx, {
          type: 'next_effect',
          id: 'scale_knight_warn',
          text: '천칭 기사 AP 0 경고 (1/2) — 다음 턴도 0 종료 시 반격 16',
        });
      }
    } else {
      combat.knightEmptyTurns = 0;
    }
  }

  resolveEndTurnFieldsAndPlayerDots(ctx, endingAp, action);
  resolveEnemyDots(ctx);
  // A poisonous tick can finish a core or the final member of a swarm.
  if (combat.wave && combat.tactics.posture >= combat.tactics.threshold && !combat.tactics.exposed) {
    waveBreak(ctx);
    resolveTacticalBreak(ctx, getEffectiveStats(state, ctx.data).maxMp);
  }

  const out3 = getCombatOutcomeBeforeRewards(state, combat);
  if (out3) return { outcome: out3, stoppedAt: 'dots' };
  return { outcome: null, stoppedAt: null };
}

export function endPlayerTurn(ctx, {hold = false} = {}) {
  const { state, data, combat, bus, rng, addLog, emitGem } = ctx;
  if (!combat || combat.resolved) return { ended: true };

  const pre = resolveEndTurnBeforeEnemy(ctx, hold);
  if (pre.outcome) {
    checkCombatEnd(ctx);
    return { ended: true, outcome: combat.outcome };
  }

  // 2. Enemy Turn — uses shared computeEnemyIntentSnapshot so actual dmg matches preview 100%!
  const st = getEffectiveStats(state, data);
  const snap = computeEnemyIntentSnapshot(state, data, combat);
  const intent = snap.intent;
  if (combat.chaser) afterChaserIntent(ctx, intent);
  if (snap.hasAttack) combat.quench = 0;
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
        ? (snap.halfPierce ? '🪐 중력 반전 · 교란으로 관통률 50%!' : '🪐 [그라비온: 홀수 턴 중력 반전] 보호막 무효화 강습!')
        : '🪐 [그라비온: 짝수 턴 중력 고정] 회피 불가 필중 강습!',
      'c-red'
    );
  } else if (intent.type === 'axiom_judgment' && snap.pierceShield) {
    addLog(combat, '⚖️ [액시엄 2P 공리] 보호막 관통 심판 강습!', 'c-red');
  } else if (!combat.chaser && intent.type === 'sever_calc' && combat.calcGauge >= 50) {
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
    combat.weakenPct = 0;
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
      const dmgRes = { hpLoss:0, blocked:0 };
      const fullFocus = combat.wave?.id === SWARM && combat.guardFocus;
      for (const raw of snap.hits) {
        if (fullFocus) combat.guardFocus = true;
        const part = applyPlayerDamage(ctx, raw, 'external_attack', 0, {
          pierceShield, halfPierce:snap.halfPierce, nonLethal:combat.wave?.opener,
        });
        dmgRes.hpLoss += part.hpLoss;
        dmgRes.blocked += part.blocked;
        if (state.hp <= 0 || combat.enemy.hp <= 0) break;
      }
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

  if (intent.freezeSlot && combat.heldAction !== 'thaw' && combat.enemy.hp > 0 && state.equippedSkills.length > 0) {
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
  if (combat.wave) finishWaveTurn(ctx);

  if (checkCombatEnd(ctx)) return { ended: true, outcome: combat.outcome };

  // 3. Advance to Next Player Turn (unified start-of-turn handler)
  if (combat.tactics?.exposed) combat.tactics.posture = 0;
  combat.enemy.turnIdx += 1;
  combat.turn += 1;
  combat.shield = Math.floor(combat.shield * 0.3);
  beginPlayerTurn(ctx, false);

  return { ended: false };
}

export function fleeCombat(ctx) {
  const { state, data, combat, emitGem } = ctx;
  if (!combat || combat.resolved) return { fled: false, reason: 'inactive' };
  if (combat.practice) {
    combat.resolved = true;
    combat.outcome = 'fled';
    emitGem('smug', '모의전 종료! 원래 장비와 소지품 그대로 도서관에 돌아왔어.');
    return { fled: true };
  }
  if (hasActiveCursePenalty(state, data, 'taboo_greed') || curse(state,data,'ff_greed_tempo','fleeBlocked')) {
    emitGem('annoyed', '[금기의 탐욕] 저주 때문에 도주 불가거든?! 끝까지 싸워!');
    return { fled: false, reason: 'taboo_greed' };
  }
  combat.resolved = true;
  combat.outcome = 'fled';
  if (combat.chaser) {
    state.expedition.noise = data.stage9Pack.chasers.noiseRules.fleeReducesNoiseTo;
    state.expedition.pursuitActive = false;
    state.expedition.pursuerEscaped = true;
  } else makeNoise(state);
  returnPlayerToFloorSpawn(state, combat.floorId);
  emitGem(
    'panic',
    pickDialogue(data, 'flee', {
      fallback: '후, 후퇴! 이건 도망이 아니라 전략적 워프 복귀라고 해 둬!',
    })
  );
  return { fled: true };
}

export function getCombatOutcomeBeforeRewards(state, combat) {
  if (!combat) return null;
  if (combat.resolved) return combat.outcome || 'resolved';
  if (combat.enemy.hp <= 0) return 'victory';
  if (state.hp <= 0) return 'defeat';
  return null;
}

export function checkCombatEnd(ctx) {
  const { state, data, combat, bus, rng, emitGem } = ctx;
  const preOutcome = getCombatOutcomeBeforeRewards(state, combat);
  if (!combat || combat.resolved) return true;
  if (!preOutcome) return false;
  if (combat.practice) {
    combat.resolved = true;
    combat.outcome = preOutcome;
    const won = preOutcome === 'victory';
    emitGem(won ? 'happy' : 'smug', `모의전 ${won ? '승리' : '패배'} · ${combat.turn}턴 · 전리품과 도감 기록은 남지 않아.`);
    return true;
  }
  if (combat.pursuit) {
    const active = pursuer(state);
    if (!active.ready || active.mobId !== combat.mobId) {
      combat.resolved = true;
      combat.outcome = 'escaped';
      return true;
    }
  }
  settleLibraryMastery(ctx);
  // Event debt survives fleeing and is settled only by a decisive outcome.
  if (state.carryEnemyShield) state.carryEnemyShield = 0;
  const dropMobId = data.monstersById[combat.enemy.id]?.baseId || combat.enemy.id;

  const st = getEffectiveStats(state, data);
  const cc = data.statsConfig.combatConstants;

  if (preOutcome === 'victory') {
    combat.resolved = true;
    combat.outcome = 'victory';
    state.winStreak = (state.winStreak || 0) + 1;
    recordCodexEncounter(state, combat.enemy.id, true);

    const goldMult = goldFromEngravings(state,data,st.activeCurses);
    const contractCount = combat.contracts?.length ?? 0;
    const regularContracts = (combat.contracts || []).filter(c => c !== 'fatigue').length;
    const rewardPct = 100 + 15 * regularContracts + 18 * (contractCount - regularContracts);
    const pendingHunter = combat.pursuit && pursuer(state);
    const hunter = pendingHunter?.ready ? pendingHunter : null;
    if (hunter) state.expedition.pursuerDefeated = true;
    if (combat.chaser) {
      state.expedition.noise = data.stage9Pack.chasers.noiseRules.resetNoiseOnDefeatTo;
      state.expedition.pursuitActive = state.expedition.pursuerEscaped = false;
    }
    const gGain = combat.chaser ? Math.round(combat.enemy.gold * goldMult * rewardPct / 100) : Math.round(combat.enemy.gold * goldMult * 0.4 * rewardPct / 100) + (hunter?.gold || 0);
    const sGain = combat.chaser ? Math.round(combat.enemy.shards * rewardPct / 100) : Math.round(combat.enemy.shards * 0.4 * rewardPct / 100) + (hunter?.shards || 0);

    state.gold += gGain;
    state.shards += sGain;
    state.stones = (state.stones || 0) + 1;
    if (contractCount) addCombatLog(combat, `계약 ${contractCount}개 승리 보상 · 골드 +${gGain}, 파편 +${sGain}`, 'c-gold');
    state.exp += combat.enemy.exp;
    state.mp = Math.min(st.maxMp, state.mp + cc.mpPostCombatRegen);

    // The guardian of the elite room can have a normal or ambush base template.
    const materialKey = combat.pursuit ? null : rollFloorMaterial(
      state, combat.floorId, combat.eliteRoom ? '정예' : combat.enemy.tier, rng
    );

    let droppedRelicLabel = null;
    let droppedRelicRarity = null;
    const previousBookCount = state.skillBooks?.length || 0;
    let chaserLoot;
    if (hunter) {
      droppedRelicLabel = hunter.name + '의 추격 전리품';
      const relic = grantUnidentifiedRelic(state, {
        kind: 'gear', source: 'elite', floorId: combat.floorId, label: droppedRelicLabel,
        mobId: dropMobId, dropDepth: combat.dropDepth,
      }, combat.chaser ? () => 0 : rng, data);
      if (combat.chaser) chaserLoot = grantChaserRewards(ctx, hunter, relic);
      droppedRelicRarity = relic.rolledRarity;
    } else if (!combat.enemy.noRelicDrop) {
      const dropSource = TIER_TO_DROP_SOURCE[combat.enemy.tier] || null;
      if (!dropSource) {
        console.warn(
          `[combat] Unregistered enemy tier for relic drop: ${combat.enemy.id} (${combat.enemy.tier})`
        );
      } else {
        const relicEyeMult = getRelicEyeMultiplier(state,data);
        const kind = rollPrimaryRelicDrop(dropSource, { rng, relicEyeMult, contractCount: regularContracts });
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
            mobId: dropMobId,
          };
          if (combat.dropDepth !== null && combat.dropDepth !== undefined) {
            relicMeta.dropDepth = combat.dropDepth;
          }
          const granted = grantUnidentifiedRelic(state, relicMeta, rng);
          droppedRelicRarity = granted?.rolledRarity || '일반';
        }
      }
    }

    const droppedSkillBook = chaserLoot ? chaserLoot.book : tryDropSkillBook(state, data, {
      floorId: combat.floorId,
      mobId: dropMobId,
      tier: combat.enemy.tier,
      source: 'combat',
      rng,
    });
    const droppedBooks = (state.skillBooks || []).slice(previousBookCount).map(id => data.skillsById[id]);
    for (const skill of droppedBooks) {
      addCombatLog(combat, `📘 [스킬북 획득!] [${skill.name}] 스킬북을 손에 넣었다!`, 'c-gold');
    }

    bus.emit(
      'onKill',
      { ctx, enemy: combat.enemy, goldGained: gGain, shardsGained: sGain, killedByDot: combat.killedByDot, droppedRelic: Boolean(droppedRelicLabel) },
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
      newSkills = getVisibleDecodeSkills(state, data).skills
        .filter((sk) => (sk.reqLv || 1) > prevLv)
        .map((sk) => sk.name);
    }

    if (typeof combat.onWin === 'function') {
      combat.onWin({
        goldGained: gGain,
        shardsGained: sGain,
        expGained: combat.enemy.exp,
        materialGained: materialKey,
        stonesGained: 1,
        leveledUp,
        fromLv: prevLv,
        toLv: state.lv,
        levelUpStats,
        newSkills,
        droppedRelicLabel,
        droppedRelicRarity,
        droppedSkillBook, chaserExtras:chaserLoot?.notes,
      });
    }

    const relicNote = droppedRelicLabel
      ? ` + [${droppedRelicLabel}${droppedRelicRarity ? ` · ${droppedRelicRarity}` : ''}] 득템!`
      : '';
    const bookNote = droppedBooks.map(sk => ` + [📘 스킬북: ${sk.name}]!`).join('');
    const finalStats = getEffectiveStats(state, data);
    if (combat.chaser) {
      emitGem('happy', hunter.gemDialogue.defeat);
    } else if (leveledUp) {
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

  if (preOutcome === 'defeat') {
    combat.resolved = true;
    combat.outcome = 'defeat';
    state.winStreak = 0;
    state.hp = Math.round(st.maxHp * 0.5);
    state.mp = st.maxMp;
    const lossNotice = settleDefeat(state);
    returnToTown(state, 'hub');
    emitGem('panic', lossNotice);
    return true;
  }

  return false;
}
