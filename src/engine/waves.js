/** A wave owns one enemy slot. The reserve and front object have HP only,
 * so all hits, including poison and equipment procs, share one target path. */
import { getEffectiveStats } from './stats.js';

export const SUMMON = 'wg_vanguard_shield_summon';
export const NEXT = 'wg_sequential_reinforcement';
export const SWARM = 'wg_swarm_stack_collective';
export const TWIN = 'wg_twin_tag_relay';
export const CORE = 'wg_boss_phase_add_interrupt';

export function waveFor(data, mob) {
  return data.stage9Pack?.waveGimmicks?.gimmicks.find(w => w.recommendedTargets.includes(mob?.baseId || mob?.id));
}

const ratioHP = (max, ratio) => Math.max(1, Math.round(max * ratio));
const note = (ctx, key) => {
  const { combat:c } = ctx;
  const line = c.wave.config.gemDialogue[key];
  if (line) {
    ctx.addLog(c, line, 'c-cyan');
    ctx.emitGem?.('overclock', line);
  }
};

export function startWave(ctx, config) {
  const c = ctx.combat;
  const e = c.enemy;
  const m = config.mechanics;
  const w = c.wave = {
    id:config.id, config, baseHp:e.maxHp, stage:0, damage:0, aux:0, auxMax:0,
    heavy:Math.max(...e.pattern.map(p => p.dmg || 0)), baseAttack:e.pattern.find(p => p.type === 'attack')?.dmg || e.pattern.find(p => p.dmg)?.dmg,
  };
  if (w.id === NEXT) e.hp = e.maxHp = ratioHP(w.baseHp, m.waveHpRatios[0]);
  if (w.id === SWARM) w.units = m.initialUnits;
  if (w.id === TWIN) {
    e.hp = e.maxHp = Math.ceil(w.baseHp / 2);
    w.reserve = w.baseHp - e.maxHp;
    w.reserveMax = w.reserve;
    w.swapIn = m.swapEveryTurns;
    w.revives = 0;
  }
  ctx.addLog(c, config.name + ' · ' + waveStatus(c).detail, 'c-amber');
  if (w.id === SWARM) note(ctx, 'start');
}

function addPosture(c, value) {
  const t = c.tactics;
  t.posture = Math.min(t.threshold, t.posture + value);
}

function swapTwins(ctx) {
  const { combat:c } = ctx;
  const { enemy:e, wave:w } = c;
  if (!w.reserve) return;
  [e.hp, w.reserve] = [w.reserve, e.hp];
  [e.maxHp, w.reserveMax] = [w.reserveMax, e.maxHp];
  w.stage ^= 1;
  w.swapIn = w.config.mechanics.swapEveryTurns;
  w.swapped = c.turn;
  note(ctx, 'swap');
}

export function interruptWave(ctx) {
  const w = ctx.combat.wave;
  if (!w?.reviveAt) return;
  w.reviveAt = 0;
  ctx.addLog(ctx.combat, '부활 영창 차단!', 'c-gold');
}

function reinforce(ctx, overkill) {
  const { combat:c, state, data } = ctx;
  const { wave:w, enemy:e, tactics:t } = c;
  const m = w.config.mechanics;
  e.hp = e.maxHp = ratioHP(w.baseHp, m.waveHpRatios[++w.stage]);
  e.shield = e.poison = e.burn = e.chill = 0;
  e.reflect = false;
  e.iceShell = data.monstersById[e.id]?.shellHits || 0;
  e.turnIdx = 0;
  t.cursor = 1;
  t.reason = null;
  t.move = e.pattern[0];
  t.answer = t.move.answer || 'defense';
  t.posture = Math.min(Math.floor(t.threshold * m.maxOverkillPoisePct / 100), Math.floor(overkill * m.overkillToNextWavePoiseRatio));
  w.opener = true;
  state.mp = Math.min(getEffectiveStats(state, data).maxMp, state.mp + m.interWavePlayerMpRestore);
  if (w.prepared) {
    c.shield = Math.max(c.shield, w.reserveShield);
    c.guardFocus = true;
    w.prepared = false;
  }
  note(ctx, 'waveSwap');
}

/** Returns effective HP damage, including damage to a blocking object.
 * Threshold phases cannot be skipped by one overkill or by a DoT. */
export function damageTarget(ctx, raw) {
  const { combat:c } = ctx;
  const { enemy:e, wave:w } = c;
  const amount = Math.max(0, Math.round(raw));
  if (!w) {
    const loss = Math.min(e.hp, amount);
    e.hp -= loss;
    return loss;
  }
  const m = w.config.mechanics;
  if (w.aux > 0) {
    let loss = Math.min(w.aux, amount);
    w.aux -= loss;
    if (!w.aux) {
      if (w.id === CORE) {
        const hit = Math.min(e.hp, Math.round(e.maxHp * m.onCoreDestroyed.bossTrueDmgMaxHpPct / 100));
        e.hp -= hit;
        loss += hit;
        w.countdown = 0;
        addPosture(c, c.tactics.threshold);
      } else {
        const d = m.onSummonDestroyed;
        addPosture(c, d.bossPoiseDamage);
        c.calcGauge = Math.min(100, c.calcGauge + d.playerCalcGain);
        w.cancelHeavy = true;
      }
      note(ctx, 'destroyed');
    }
    w.damage += loss;
    return loss;
  }
  const before = e.hp;
  e.hp = Math.max(0, before - amount);
  const threshold = w.id === SUMMON ? m.hpThresholdsPct[w.stage] : w.id === CORE && w.stage < m.maxActivationsPerCombat ? m.hpThresholdPct : null;
  if (threshold && e.hp <= Math.floor(e.maxHp * threshold / 100)) {
    e.hp = Math.min(before, Math.max(1, Math.floor(e.maxHp * threshold / 100)));
    w.stage++;
    w.aux = w.auxMax = ratioHP(e.maxHp, m.summonMaxHpRatioOfBoss || m.coreHpRatioOfBoss);
    if (w.id === CORE) {
      w.countdown = m.countdownTurns;
      w.extensions = 0;
      note(ctx, 'spawn');
    } else note(ctx, 'summon');
  }
  const loss = before - e.hp;
  w.damage += loss;
  if (w.id === SWARM) {
    while (w.units && e.hp * 100 <= e.maxHp * m.unitDropHpThresholdsPct[m.initialUnits - w.units]) {
      w.units--;
      addPosture(c, m.onUnitEliminated.enemyPoiseDamage);
      if (w.units) note(ctx, 'unitDown');
    }
  } else if (!e.hp && w.id === NEXT) {
    if (w.stage + 1 < m.totalWaves) reinforce(ctx, amount - loss);
    else note(ctx, 'allCleared');
  } else if (!e.hp && w.id === TWIN && w.reserve) {
    swapTwins(ctx);
    if (w.revives < m.reviveRule.maxRevivesPerCombat && e.hp * 100 > e.maxHp * m.reviveRule.triggerWhenOtherAboveHpPct) {
      w.reviveAt = c.turn + m.reviveRule.telegraphedReviveTurns;
      note(ctx, 'reviveTelegraph');
    }
  }
  return loss;
}

export function wavePower(c, kind, hits = 1) {
  const w = c.wave;
  if (!w) return 1;
  const m = w.config.mechanics;
  if (w.id === TWIN) return 1 - (m.twins[w.stage].resistance[kind] || 0);
  if (w.id === SWARM) return 1 + (kind === 'dot' ? m.dotBonusDmgPct : hits > 1 ? m.multiHitBonusDmgPct : 0) / 100;
  return 1;
}

export function waveHold(c) {
  const w = c.wave;
  const h = w.config.mechanics.holdInteraction;
  const name = h.label.replace('보류 · ', '');
  switch (w.id) {
    case SUMMON: return w.aux ? { id:'summon', name, effect:'소환체 최대 HP 15% 피해 · 추가 공격 −60%' } : null;
    case NEXT: return !w.stage ? { id:'reinforce', name, effect:'현재 보호막 50% 보존 · 증원 진입 시 집중 보호' } : null;
    case SWARM: return w.units > 1 ? { id:'scatter', name, effect:'군집 공격 −1타 · 최소 1타' } : null;
    case TWIN: return { id:'relay', name: w.reserve ? name : '교대 방해', effect:(w.reserve ? '즉시 전열 교대' : '교대 방해') + ' · 자세 +15' };
    case CORE: return w.aux && w.extensions < h.maxExtensionsPerCore ? { id:'cool', name, effect:'기폭까지 +1턴 · 코어당 1회' } : null;
  }
}

export function prepareWave(ctx, action) {
  const { combat:c } = ctx;
  const w = c.wave;
  const h = w.config.mechanics.holdInteraction;
  if (action?.id === 'summon') damageTarget(ctx, ratioHP(w.auxMax, h.summonHpDamageRatio));
  if (action?.id === 'cool') {
    w.countdown += h.extendCountdownTurns;
    w.extensions++;
  }
  if (action?.id === 'reinforce') {
    w.prepared = true;
    w.reserveShield = Math.floor(c.shield * h.carryShieldPct / 100);
  }
  if (action?.id === 'relay') {
    addPosture(c, h.enemyPoiseDmg);
    swapTwins(ctx);
  }
}

export function waveBreak(ctx) {
  const { combat:c } = ctx;
  if (c.wave.id !== TWIN || c.tactics.posture < c.tactics.threshold) return;
  interruptWave(ctx);
  if (c.wave.swapped !== c.turn) swapTwins(ctx);
}

export function waveIntent(c, move) {
  const w = c.wave;
  if (!w) return move;
  if (w.cancelHeavy && move.type === 'heavy') return { type:'cancel', label:'전위 파괴 · 강타 취소', dmg:0 };
  if (w.id === TWIN && w.stage === 1) {
    // The caster moves a quarter of the front attack into a barrier.
    const shield = Math.round(move.dmg * 0.25);
    return { ...move, dmg:move.dmg - shield, shield:(move.shield || 0) + shield, label:'술식 장벽 +' + ((move.shield || 0) + shield) + ' · ' + (move.dmg - shield) };
  }
  return move;
}

function summonAttack(c) {
  const w = c.wave, m = w.config.mechanics;
  const factor = c.heldAction === 'summon' ? 1 - m.holdInteraction.reduceSummonAttackPct / 100 : 1;
  return ratioHP(ratioHP(w.baseAttack, m.summonBonusAttackRatioOfBossBase), factor);
}

function detonation(w) {
  return ratioHP(w.heavy, w.config.mechanics.onCountdownExpire.detonationDmgRatioOfBossHeavy);
}

/** The original attack budget is divided across three units. Removing a
 * unit removes its packet instead of redistributing it to the survivors. */
export function waveAttacks(c, raw, tags) {
  const w = c.wave;
  const hits = raw ? [raw] : [];
  if (!w) return hits;
  const m = w.config.mechanics;
  if (w.id === SWARM && raw) {
    const active = c.heldAction === 'scatter' ? Math.max(m.holdInteraction.minHits, w.units - m.holdInteraction.reduceSwarmHitsBy) : w.units;
    const hit = Math.max(1, Math.round(raw / m.initialUnits));
    tags.push(hit + '×' + active + '타');
    return Array(active).fill(hit);
  }
  if (w.id === SUMMON && w.aux) hits.push(summonAttack(c));
  if (w.id === CORE && w.aux && w.countdown === 1) hits.push(detonation(w));
  return hits;
}

export function finishWaveTurn(ctx) {
  const { combat:c } = ctx;
  const { wave:w, enemy:e } = c;
  const m = w.config.mechanics;
  if (w.id === SUMMON && w.cancelHeavy && c.tactics.move.type === 'heavy') w.cancelHeavy = false;
  if (w.id === NEXT) w.opener = false;
  if (w.id === CORE && w.aux && --w.countdown <= 0) {
    w.aux = 0;
    const shield = ratioHP(e.maxHp, m.onCountdownExpire.restoreBossShieldRatioOfMaxHp);
    e.shield += shield;
    ctx.addLog(c, '코어 폭발 · 적 보호막 +' + shield, 'c-red');
  }
  if (w.id !== TWIN) return;
  if (w.reviveAt && w.reviveAt <= c.turn) {
    w.reviveAt = 0;
    w.revives++;
    w.reserve = ratioHP(w.reserveMax, m.reviveRule.reviveHpPct / 100);
    ctx.addLog(c, '후열 부활 · HP ' + w.reserve, 'c-red');
  }
  if (w.reserve && w.swapped !== c.turn && --w.swapIn <= 0) swapTwins(ctx);
}

export function waveStatus(c) {
  const w = c.wave;
  if (!w) return {};
  const { mechanics:m, uiBinding:ui } = w.config;
  const bar = (value, max) => ({ label:ui.secondaryBarLabel, value, max });
  switch (w.id) {
    case SUMMON: return {
      chip:w.aux ? '전위 ×1' : w.cancelHeavy ? '강타 무효 1회' : w.stage < 2 ? '소환 ' + m.hpThresholdsPct[w.stage] + '%' : '전위 격파',
      bar:w.aux ? bar(w.aux, w.auxMax) : null,
      banner:w.aux ? '소환체 +' + summonAttack(c) : '',
      detail:'HP 70%·35%에 소환체를 먼저 공격한다. 파괴하면 자세 +25, 연산 +15, 강타 1회 취소.',
    };
    case NEXT: return {
      badge:'웨이브 ' + (w.stage + 1) + '/' + m.totalWaves, chip:w.prepared ? '증원 대비' : '증원 대기 ' + (m.totalWaves - 1 - w.stage),
      banner:w.opener ? '증원 진입 · 생존 보장' : '',
      detail:'증원 진입 시 MP +8, 초과 피해의 절반만큼 자세 피해(최대 40%). 증원의 첫 공격은 HP 1을 남긴다.',
    };
    case SWARM: return {
      badge:'군집 ×' + w.units, chip:'개체 ×' + w.units, bar:bar(w.units, m.initialUnits),
      detail:'HP 67%·34%에 공격 1타 감소, 자세 +12. 다단 피해 +20%, 지속 피해 +25%. 집중 보호는 다단 공격 전체에 적용.',
    };
    case TWIN: return {
      badge:'전열 ' + m.twins[w.stage].tag, chip:'후열 ' + m.twins[1 - w.stage].tag + ' ' + Math.ceil(w.reserve * 100 / w.reserveMax) + '%',
      bar:bar(w.reserve, w.reserveMax), banner:w.reviveAt ? '부활 영창 · 자세 붕괴로 차단' : w.reserve ? w.swapIn + '턴 후 교대' : '',
      detail:'전열은 같은 유형 피해를 25% 감쇠한다. 2턴마다 또는 자세 붕괴 시 교대한다. 남은 전열의 HP가 25%를 넘으면 후열 1회 부활을 시도한다. 교란·붕괴로 차단 가능.',
    };
    case CORE: return {
      chip:w.aux ? '기폭 D-' + w.countdown : w.stage ? '코어 종료' : '코어 45%',
      bar:w.aux ? bar(w.aux, w.auxMax) : null, banner:w.aux ? 'D-' + w.countdown + ' 폭발 ' + detonation(w) + ' + 보호막' : '',
      detail:'HP 45%에 코어를 먼저 공격한다. 2턴 안에 파괴하면 보스 최대 HP 10% 피해와 자세 붕괴. 실패하면 폭발과 적 보호막 12%.',
    };
  }
}
