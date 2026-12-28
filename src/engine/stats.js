/**
 * Core character stats, damage mitigation math (DESIGN.md exact),
 * with optional source tracing for stat and skill inspection.
 */

import {
  getAllEquippedGear,
  getAllEquippedEngravings,
  getActiveCurseCount,
  isCursePenaltyActive,
} from './state.js';
import { bestAffixes, scaledStat, getGearTraitBonuses } from './gear.js';
import { benefit, rankInfo } from './engravingEffects.js';
import { setsForGear } from './partySets.js';
import { resolveSkill } from './skillMastery.js';

export function getEnhanceBonus(db, gear) {
  const bonus = { maxHp: 0, maxMp: 0, atk: 0, calc: 0, agi: 0, def: 0 };
  for (const [k,v] of Object.entries(db.baseStats || db.stats)) {
    bonus[k] = scaledStat(v, gear) - scaledStat(v, gear, 0);
  }
  return bonus;
}

function defenseRatio(effectiveDef) {
  return 100 / (100 + effectiveDef * 2);
}

export function calcMitigatedDamage(rawDamage, def, damageTakenMult = 1.0, minEffectiveDef = -40) {
  const effectiveDef = Math.max(minEffectiveDef, def);
  const mitigation = defenseRatio(effectiveDef);
  return Math.max(1, Math.round(rawDamage * mitigation * damageTakenMult));
}

export const CRIT_CAP = 0.95;
export const DODGE_CAP = 0.75;
const AGI_FLOOR = 0;
const RING_CRIT = 0.25;
const GEAR_STATS = ['maxHp', 'maxMp', 'atk', 'calc', 'agi', 'def'];
const STAT_NAMES = { calc: '연산력', agi: '민첩', def: '내구' };
const SET_STATS = { ...STAT_NAMES, atk: '출력', maxHp: '최대 HP', maxMp: '최대 MP' };

function source(kind, id, label, value, options = {}) {
  return { kind, id, uid: null, label, op: 'add', value, active: true, note: '', parts: [], ...options };
}

function itemSource(kind, item, db, value, options) {
  return source(kind, item.id, db?.name || item.id, value, { uid: item.uid ?? null, ...options });
}

function limit(id, label, value, op) {
  return source('limit', id, label, value, { op });
}

import { memberView, clampParty } from './party.js';
import { speed, dodgeBP } from './turnOrder.js';

export function getDetailedStatsBreakdown(state, data, hero, trace=null) {
  if (state.party && hero) state = memberView(state,hero);
  if (state.party && !state.equipped) throw Error('hero_required');
  const owner = state.memberId || (state.party && 'gemchan');
  if (!owner) return computeBreakdown(state,data,trace);
  const result = computeBreakdown(state, {...data,statsConfig:{...data.statsConfig,...data.heroes[owner]}},trace);
  const st = result.final;
  st.spd = speed(st.agi);
  st.dodgeBP = dodgeBP(st.agi,Math.round(result.engBonus.dodgeBonus*10000));
  st.dodgeChance = st.dodgeBP/10000;
  st.critBP = Math.max(0,Math.round(st.critChance*10000));
  return result;
}

function computeBreakdown(state, data, trace = null) {
  const { baseStatsLv1: base, levelGrowth: grow, combatConstants: cc } = data.statsConfig;
  const lvOffset = Math.max(0, (state.lv || 1) - 1);

  const growth = {
    maxHp: lvOffset * grow.maxHp,
    maxMp: lvOffset * grow.maxMp,
    atk: lvOffset * grow.atk,
    calc: lvOffset * grow.calc,
    agi: lvOffset * grow.agi,
    def: lvOffset * grow.def,
  };

  const gearBonus = { maxHp: 0, maxMp: 0, atk: 0, calc: 0, agi: 0, def: 0 };
  const engBonus = {
    maxHpFlat: 0,
    maxHpPct: 1.0,
    maxMpFlat: 0,
    atkFlat: 0,
    atkPct: 1.0,
    calcFlat: 0,
    agiFlat: 0,
    defFlat: 0,
    dmgTakenMult: 1.0,
    critChanceBonus: 0,
    dodgeBonus: 0,
    enemyCritChanceBonus: 0,
    critDamageBonus: 0,
  };

  const allEquippedEngs = getAllEquippedEngravings(state);
  const activeCurses = getActiveCurseCount(state, data);
  const overcomeCount = allEquippedEngs.filter(
    (e) => e.state === 'overcome' || data.engravingsById[e.id]?.mutated
  ).length;

  // Only the inspector allocates source rows. Child rows are in original stat units.
  if (trace) {
    for (const [key, label] of Object.entries(STAT_NAMES)) {
      trace[key] = [
        source('base', key, `기본 ${label}`, base[key]),
        source('growth', key, `레벨 성장 ${label}`, growth[key]),
      ];
    }
    trace.critChance = [];
    trace.dodgeChance = [];
    trace.critMultiplier = [source('base', 'critMultiplier', '기본 치명타 배율', cc.critMultiplier)];
    trace.dmgTakenMult = [source('base', 'dmgTakenMult', '기본 피격 배율', engBonus.dmgTakenMult)];
  }

  const equipped = getAllEquippedGear(state);
  const winners = bestAffixes(equipped,data);
  for (const gear of equipped) {
    const db = data.gearsById[gear.id];
    if (!db) continue;
    const s = db.baseStats || db.stats || {};
    const enh = getEnhanceBonus(db, gear);
    const traits = getGearTraitBonuses(db.slot, gear, data, winners);
    for (const [kind, bonus] of Object.entries(traits)) {
      for (const [key, value] of Object.entries(bonus)) {
        if (!value) continue;
        gearBonus[key] += value;
        if (trace?.[key]) trace[key].push(itemSource(kind, gear, db, value));
      }
    }
    for (const key of GEAR_STATS) {
      gearBonus[key] += s[key] || 0;
      gearBonus[key] += enh[key];
      if (trace?.[key]) {
        if (s[key]) trace[key].push(itemSource('gear', gear, db, s[key]));
        if (enh[key]) trace[key].push(itemSource('enhance', gear, db, enh[key], { note: `강화 +${gear.enhance}` }));
      }
    }
    if (gear.fractured) {
      const penalty = -3;
      gearBonus.def += penalty;
      trace?.def.push(itemSource('fracture', gear, db, penalty, { note: '균열' }));
    }
    if (db.passiveId === 'staff_abyss_curse_atk') {
      gearBonus.atk += activeCurses * 6;
    }
    if (db.passiveId === 'locket_overcome_allstats' && overcomeCount > 0) {
      const bonus = overcomeCount * 3;
      for (const key of ['atk', 'calc', 'agi', 'def']) {
        gearBonus[key] += bonus;
        trace?.[key]?.push(itemSource('passive', gear, db, bonus, { note: `극복·변이 ${overcomeCount}개 × 3` }));
      }
    }
  }

  // Flat set totals are already included in gearBonus. Apply them once,
  // outside individual level, quality, enhancement and affix multipliers.
  const sets = setsForGear(equipped, data);
  const setBonus = {};
  for (const set of sets) {
    for (const [key, value] of Object.entries(set.bonus)) {
      setBonus[key] = (setBonus[key] ?? 0) + value;
      gearBonus[key] += value;
      trace?.[key]?.push(source('set', set.id, set.name + ' 2부위', value));
    }
  }

  for (const eng of allEquippedEngs) {
    const mult = eng.state === 'purified' ? 0.5 : 1.0;
    const penaltyActive = isCursePenaltyActive(state, data, eng);

    function add(field, value, key, active = true, note = '') {
      if (active) engBonus[field] += value;
      if (!trace) return;
      if (!active) {
        note = eng.state === 'active' ? '인장 반지로 저주 봉인' : '정화·극복으로 페널티 해제';
      }
      trace[key].push(itemSource('engraving', eng, data.engravingsById[eng.id], value, { active, note }));
    }

    const p = rankInfo(data,eng)?.penalty || {};
    const value = key => benefit(data,eng,key);
    if (eng.id.startsWith('c_')) {
      engBonus.atkFlat += value('atk');
      engBonus.maxHpFlat += value('maxHp');
      engBonus.maxMpFlat += value('maxMp');
      if (value('calc')) add('calcFlat',value('calc'),'calc');
      if (value('agi')) add('agiFlat',value('agi'),'agi');
      if (value('def')) add('defFlat',value('def'),'def');
      if (value('critRatePct')) add('critChanceBonus',value('critRatePct')/100,'critChance');
    }
    const incoming = p.incomingDmgPct || p.incomingExternalDmgPct || p.hitOnFailedDodgeDmgPct;
    if (incoming) add('dmgTakenMult',incoming/100,'dmgTakenMult',penaltyActive);
    if (p.defPenalty) add('defFlat',-p.defPenalty,'def',penaltyActive);
    if (p.agiPenalty) add('agiFlat',-p.agiPenalty,'agi',penaltyActive);
    if (penaltyActive) {
      engBonus.maxMpFlat -= p.maxMpPenalty || 0;
      engBonus.atkPct *= 1 - (p.atkPenaltyPct || 0)/100;
      engBonus.maxHpPct *= 1 - (p.maxHpPenaltyPct || 0)/100;
      engBonus.enemyCritChanceBonus += (p.incomingCritPct || 0)/100;
    }
    const crit = value('critDmgPct') || value('critDmgPctAdd');
    if (crit) add('critDamageBonus',crit/100,'critMultiplier',true,trace && `${crit/100/mult} × ${mult}`);
    const dodge = value('dodgeRatePct');
    if (dodge) add('dodgeBonus',dodge/100,'dodgeChance',true,trace && `${dodge/mult}% × ${mult}`);
    if (eng.id === 'mut_abyss_phantom') engBonus.maxHpPct *= 0.92;
  }

  const rawMaxHp = base.maxHp + growth.maxHp + gearBonus.maxHp + engBonus.maxHpFlat;
  const maxHp = Math.max(10, Math.round(rawMaxHp * engBonus.maxHpPct));
  const maxMp = Math.max(15, base.maxMp + growth.maxMp + gearBonus.maxMp + engBonus.maxMpFlat);
  const ap = base.ap;
  const rawAtk = base.atk + growth.atk + gearBonus.atk + engBonus.atkFlat;
  const atk = Math.max(1, Math.round(rawAtk * engBonus.atkPct));
  const calc = base.calc + growth.calc + gearBonus.calc + engBonus.calcFlat;
  const agi = Math.max(AGI_FLOOR, base.agi + growth.agi + gearBonus.agi + engBonus.agiFlat);
  const def = base.def + growth.def + gearBonus.def + engBonus.defFlat;

  const ring = equipped.find((g) => g.id === 'ring_pain');
  const ringThreshold = maxHp * 0.5;
  const lowHpCritBonus = ring && state.hp <= ringThreshold ? RING_CRIT : 0;
  const calcCrit = calc * cc.critPerCalc;
  const agiDodge = agi * cc.dodgePerAgi;
  const critChance = Math.min(CRIT_CAP, cc.baseCritChance + calcCrit + lowHpCritBonus + engBonus.critChanceBonus);
  const dodgeCap=state.saveVersion===10?.45:DODGE_CAP;
  const dodgeChance = Math.min(dodgeCap, agiDodge + engBonus.dodgeBonus);
  const critMultiplier = cc.critMultiplier + engBonus.critDamageBonus;
  const staff = equipped.find((g) => g.id === 'staff_zero_point') || equipped.find((g) => g.id === 'staff_astra');
  const overclockBase = staff ? (staff.id === 'staff_zero_point' ? 2.2 : 2) : cc.overclockMultiplier;
  const overclockMultiplier = overclockBase + allEquippedEngs.reduce((v,e)=>v+benefit(data,e,'overclockMultAdd'),0);

  const effectiveDef = Math.max(cc.minEffectiveDef, def);
  const defIncomingRatio = defenseRatio(effectiveDef);
  const effectiveIncomingRatio = defIncomingRatio * engBonus.dmgTakenMult;
  const cape = equipped.find((g) => g.id === 'cape_alchemist');
  const coat = equipped.find((g) => g.id === 'coat_cryo');
  const cloak = equipped.find((g) => g.id === 'cloak_silence');
  const dotResistPct = cape ? 50 : 0;
  const cryoImmune = Boolean(coat);
  const silenceImmune = Boolean(cloak);
  const plagueFixedDot = allEquippedEngs.some((e) => e.id === 'mut_plague_alchemist');

  if (trace) {
    trace.agi.push(limit('agi', '민첩 하한', AGI_FLOOR, 'max'));
    if (ring) {
      const active = lowHpCritBonus > 0;
      trace.critChance.unshift(itemSource('passive', ring, data.gearsById[ring.id], RING_CRIT, {
        active, note: `HP ${state.hp} / ${maxHp} · HP ${ringThreshold} 이하 ${active ? '충족' : '미충족'}`,
      }));
    }
    trace.critChance.unshift(
      source('base', 'baseCritChance', '기본 치명타율', cc.baseCritChance),
      source('stat', 'calc', STAT_NAMES.calc, calcCrit, { parts: trace.calc, note: `${calc} × ${percent(cc.critPerCalc)}` })
    );
    trace.critChance.push(limit('critChance', '치명타율 상한', CRIT_CAP, 'min'));
    trace.dodgeChance.unshift(source('stat', 'agi', STAT_NAMES.agi, agiDodge, {
      parts: trace.agi, note: `${agi} × ${percent(cc.dodgePerAgi)}`,
    }));
    trace.dodgeChance.push(limit('dodgeChance', '회피율 상한', dodgeCap, 'min'));
    trace.effectiveDef = effectiveDef;
    trace.defIncomingRatio = [
      source('stat', 'def', STAT_NAMES.def, def, { op: 'set', parts: trace.def }),
      limit('minEffectiveDef', '유효 내구 하한', cc.minEffectiveDef, 'max'),
    ];
    trace.effectiveIncomingRatio = [
      source('metric', 'defIncomingRatio', '방어 적용 피격률', defIncomingRatio, { op: 'set' }),
      source('metric', 'dmgTakenMult', '받는 피해 배율', engBonus.dmgTakenMult, { op: 'mul' }),
    ];
    const selected = (gear, key, label, value) => [gear
      ? itemSource('passive', gear, data.gearsById[gear.id], value, { op: 'set' })
      : source('base', key, label, value, { op: 'set' })];
    trace.overclockMultiplier = selected(staff, 'overclockMultiplier', '기본 오버클럭 배율', overclockBase);
    for (const e of allEquippedEngs) {
      const extra = benefit(data,e,'overclockMultAdd');
      if (extra) trace.overclockMultiplier.push(itemSource('engraving',e,data.engravingsById[e.id],extra));
    }
    trace.dotResistPct = selected(cape, 'dotResistPct', '기본 지속 피해 저항', dotResistPct);
    trace.cryoImmune = selected(coat, 'cryoImmune', '기본 냉기 면역', cryoImmune);
    trace.silenceImmune = selected(cloak, 'silenceImmune', '기본 침묵 면역', silenceImmune);
    trace.plagueFixedDot = plagueFixedDot
      ? allEquippedEngs.filter((e) => e.id === 'mut_plague_alchemist')
          .map((e) => itemSource('engraving', e, data.engravingsById[e.id], true, { op: 'set' }))
      : [source('base', 'plagueFixedDot', '기본 고정 피해', false, { op: 'set' })];
  }

  return {
    base,
    growth,
    gearBonus,
    sets,
    setBonus,
    engBonus,
    final: {
      maxHp,
      maxMp,
      ap,
      atk,
      calc,
      agi,
      def,
      critChance,
      critMultiplier,
      overclockMultiplier,
      dodgeChance,
      dmgTakenMult: engBonus.dmgTakenMult,
      enemyCritChanceBonus: engBonus.enemyCritChanceBonus,
      activeCurses,
      overcomeCount,
      dotResistPct,
      cryoImmune,
      silenceImmune,
      plagueFixedDot,
    },
    derived: {
      defIncomingRatio,
      effectiveIncomingRatio,
      nextLevelExp: (state.lv || 1) * 50,
    },
  };
}

export function getEffectiveStats(state, data, hero) {
  return getDetailedStatsBreakdown(state, data, hero).final;
}

export function clampVitals(state, data) {
  if (state.party) {
    clampParty(state,data);
    return getEffectiveStats(state,data,'gemchan');
  }
  const st = getEffectiveStats(state, data);
  state.hp = Math.max(0, Math.min(st.maxHp, state.hp));
  state.mp = Math.max(0, Math.min(st.maxMp, state.mp));
  return st;
}

// Combat uses the unrounded result. Only inspection needs the individual terms.
export function getSkillBasePower(skill, stats, terms = null) {
  const shield = skill.kind === 'defense';
  const atkRatio = shield ? skill.shieldAtkRatio ?? 0.9 : skill.atkRatio ?? 1;
  const atk = stats.atk * atkRatio;
  terms?.push({ stat: 'atk', coefficient: atkRatio, amount: atk });
  if (!shield && !skill.defRatio) return atk;
  const defRatio = shield ? skill.shieldDefRatio ?? 1.5 : skill.defRatio;
  const def = stats.def * defRatio;
  terms?.push({ stat: 'def', coefficient: defRatio, amount: def });
  return atk + def;
}

// Suppress binary floating point noise in text only.
const numberText = (n) => String(Number(n.toPrecision(14)));
const coefficientText = (n) => Number.isInteger(n) ? n.toFixed(1) : numberText(n);
const percent = (ratio) => `${(ratio * 100).toFixed(1)}%`;

export function describeSkillStatScaling(skill, stats, data) {
  const registered = data?.skillsById?.[skill?.id];
  if (!registered || registered.id !== skill?.id || registered.kind !== skill.kind) return null;
  if (!['magic', 'physical', 'defense', 'utility'].includes(skill.kind)) return null;
  // Validate numeric fields against the catalog, including skill-specific effects.
  for (const [key, value] of Object.entries(registered)) {
    if (typeof value === 'number' && !Number.isFinite(skill[key])) return null;
  }
  if (Object.values(skill).some((n) => typeof n === 'number' && !Number.isFinite(n))) return null;

  const gauge = `게이지 +${skill.calcGain}`;
  const detailLines = [];
  if (skill.combo) {
    detailLines.push(`술식 속성 · ${skill.comboTags.join(' · ')}`);
    detailLines.push(`${skill.comboActive ? '연계 발동' : '연계 조건'} · ${skill.combo.desc}`);
  }
  if (skill.kind === 'utility') {
    const crit = skill.nextCritBonus != null;
    const bonus = numberText((crit ? skill.nextCritBonus : skill.nextMagicBonus) * 100);
    const next = crit ? `다음 치명 +${bonus}%p` : `다음 마법 +${bonus}%`;
    detailLines.push(`기본 연산 ${gauge}`, crit
      ? `다음 공격 치명타율 +${bonus}%p`
      : `다음 마법 위력 +${bonus}%, 치명 변화 없음`);
    return { shortLabel: `${gauge} · ${next}`, detailLines, effect: 'utility', terms: [], raw: null, base: null, hits: 0 };
  }

  const shield = skill.kind === 'defense';
  if (!Number.isFinite(stats?.atk) || (shield && !Number.isFinite(stats.def))) return null;
  const terms = [];
  const raw = getSkillBasePower(skill, stats, terms);
  if (!Number.isFinite(raw)) return null;
  const base = Math.round(raw);
  const hits = shield ? 0 : skill.hits || 1;
  const atk = coefficientText(terms[0].coefficient);
  let shortLabel = `출력 ×${atk}`;
  if (terms[1]) {
    const def = coefficientText(terms[1].coefficient);
    shortLabel += ` + 내구 ×${def}`;
    detailLines.push(`출력 ${stats.atk} × ${atk} + 내구 ${stats.def} × ${def} = ${shield?'보호막':'기본 피해'} ${base}`);
  } else {
    detailLines.push(`마력 출력 ${stats.atk} × ${atk} = 기본 ${base}`);
  }

  if (hits > 1) {
    shortLabel += ` ×${hits}`;
    detailLines.push(`${numberText(raw)} → ${base}씩 ${hits}타 · 표시 합 ${base * hits} · 타격별 판정`);
  }
  if (skill.calcScaleBonus) {
    shortLabel += ' + 연산 게이지 비례';
    detailLines.push(`${numberText(raw)} × (1 + G/100 × ${skill.calcScaleBonus}) · G는 시전 직전 연산 게이지`);
  }
  if (skill.overclockBonusCalcSplash) {
    detailLines.push(`오버클럭 시 추가 ×${numberText(1 + skill.overclockBonusCalcSplash)}`);
  }
  if (skill.detonateEnemyPoisonRatio) {
    shortLabel += ` + 독당 출력 ×${skill.detonateEnemyPoisonRatio}`;
    const perStack = stats.atk * skill.detonateEnemyPoisonRatio;
    detailLines.push(`${numberText(raw)} + ${numberText(perStack)} × 적 독 중첩 · 독 유지`);
  }
  if (skill.shieldDamageRatio) {
    shortLabel += ` + 보호막 ×${skill.shieldDamageRatio}`;
    detailLines.push(`${numberText(raw)} + 현재 보호막 × ${skill.shieldDamageRatio}`);
  }
  if (skill.critRefundAp) detailLines.push(`치명 시 AP +${skill.critRefundAp}`);
  if (skill.mpRestore) detailLines.push(`MP +${skill.mpRestore}`);
  if (skill.barrierMult) detailLines.push(skill.owner==='gptchan'
    ? `적 보호막 피해 ×${coefficientText(skill.barrierMult)}`
    : `적 보호막 또는 반사 결계 존재 시 ×${coefficientText(skill.barrierMult)}`);
  if (skill.applyEnemyPoison) detailLines.push(`적 독 +${skill.applyEnemyPoison}`);
  if (skill.applyEnemyBurn) {
    const bonus = skill.canOverclock ? ` · 오버클럭 시 +${skill.applyEnemyBurn * 2}` : '';
    detailLines.push(`적 화상 +${skill.applyEnemyBurn}${bonus}`);
  }
  if (skill.drainEnemyCalc) detailLines.push(`턴당 첫 유효 적중 시 적 게이지 −${skill.drainEnemyCalc}`);
  if (skill.cleansePoison) detailLines.push(`독 최대 ${skill.cleansePoison} 정화`);
  if (skill.cleanseChill) detailLines.push(`냉기 최대 ${skill.cleanseChill} 해제`);
  if (skill.nextTurnBonusAp) detailLines.push(`다음 턴 AP +${skill.nextTurnBonusAp} 예약, 중복 불가`);
  if (skill.guardFocus) detailLines.push('집중 보호 (이번 턴 1회)');
  if (skill.owner!=='gptchan') detailLines.push(`기본 연산 ${gauge}`);
  if (skill.cd) detailLines.push(`재사용 대기 ${skill.cd}라운드`);
  if (skill.canOverclock) {
    const threshold = data.statsConfig?.combatConstants?.calcOverclockAt;
    if (!Number.isFinite(threshold) || !Number.isFinite(stats.overclockMultiplier)) return null;
    const scale = skill.calcScaleBonus ? ` · G=${threshold}` : '';
    detailLines.push(`게이지 ${threshold} 이상 오버클럭 ×${coefficientText(stats.overclockMultiplier)}${scale} · 발동 시 게이지 획득 생략`);
  }
  return { shortLabel, detailLines, effect: shield ? 'shield' : 'damage', terms, raw, base, hits };
}

// Convert recorded terms to text without reapplying their bonuses or rounding their values.
function describeMetrics({ final: f, derived: d }, trace) {
  function metric(key, unit, formula) {
    return { value: d[key] ?? f[key], unit, formula, sources: trace[key] };
  }

  function sum(key, unit) {
    const sources = trace[key];
    const format = unit === 'ratio' ? percent : numberText;
    const terms = sources.filter((row) => row.active && row.kind !== 'limit').map((row) => {
      if (row.kind === 'stat') return `(${row.note})`;
      if (row.kind === 'engraving' && row.note) return `(${row.note})`;
      return format(row.value);
    });
    const cap = sources.at(-1);
    const expression = cap.op === 'min'
      ? `min(${format(cap.value)}, ${terms.join(' + ')})`
      : terms.join(' + ');
    return metric(key, unit, `${expression} = ${format(f[key])}`);
  }

  function selected(key, unit, suffix = '') {
    const row = trace[key][0];
    const value = unit === 'flag' ? (row.value ? '적용' : '미적용') :
      unit === 'percent' ? `${row.value}%` : `×${coefficientText(row.value)}`;
    return metric(key, unit, `${row.label} → ${value}${suffix}`);
  }

  const ratio = d.defIncomingRatio;
  const change = ratio > 1 ? `증폭 ${percent(ratio - 1)}` : `감쇄 ${percent(1 - ratio)}`;
  const defense = `E = max(${trace.defIncomingRatio.at(-1).value}, ${f.def}) = ${trace.effectiveDef}`;
  const reduction = `100 / (100 + 2 × ${trace.effectiveDef}) = ${percent(ratio)} · ${change}`;
  const incoming = `${percent(ratio)} × ${numberText(f.dmgTakenMult)} = ${percent(d.effectiveIncomingRatio)}`;
  const damage = `기본 외부 공격 max(1, round(원 피해 × (100 / (100 + 2 × ${trace.effectiveDef})) × ${numberText(f.dmgTakenMult)}))`;
  return {
    crit: {
      critChance: sum('critChance', 'ratio'),
      critMultiplier: sum('critMultiplier', 'multiplier'),
    },
    overclock_dodge: {
      overclockMultiplier: selected('overclockMultiplier', 'multiplier'),
      dodgeChance: sum('dodgeChance', 'ratio'),
    },
    incoming_ratio: {
      defIncomingRatio: metric('defIncomingRatio', 'ratio', `${defense} · ${reduction}`),
      dmgTakenMult: sum('dmgTakenMult', 'multiplier'),
      effectiveIncomingRatio: metric('effectiveIncomingRatio', 'ratio', `${incoming} · ${damage}`),
    },
    resist: {
      dotResistPct: selected('dotResistPct', 'percent'),
      cryoImmune: selected('cryoImmune', 'flag'),
      silenceImmune: selected('silenceImmune', 'flag'),
      plagueFixedDot: selected('plagueFixedDot', 'flag', f.plagueFixedDot
        ? ' · 독 보유 중 지속 피해 1 고정, 지속 피해 감쇄보다 우선' : ''),
    },
  };
}

function addSkillImpacts(byStat, skill, slotIndex, scaling, ap) {
  function add(key, text) {
    byStat[key].impacts.push({
      kind: 'skill', slotIndex, skillId: skill.id, text: `${skill.name} · ${text}`, scaling,
    });
  }
  const uses = skill.ap === 0 ? '무료' : `기본 AP로 ${Math.floor(ap / skill.ap)}회`;
  add('ap', `AP ${skill.ap} · ${uses}`);
  add('maxMp', `MP ${skill.mp} 소모` + (skill.mpRestore ? ` · MP +${skill.mpRestore} 회복` : ''));
  if (scaling.effect === 'utility') {
    add('atk', '출력 비례 없음');
    return;
  }
  const [output, defense] = scaling.terms;
  if (defense) {
    const total = `${numberText(output.amount)} + ${numberText(defense.amount)} → ${scaling.effect==='shield'?'보호막':'기본 피해'} ${scaling.base}`;
    add('atk', `출력 ×${output.coefficient} · ${total}`);
    add('def', `내구 ×${defense.coefficient} · ${total}`);
  } else {
    const multi = scaling.hits > 1 ? ` × ${scaling.hits}타 (표시 합 ${scaling.base * scaling.hits})` : '';
    add('atk', `출력 ×${output.coefficient} · ${numberText(output.amount)} → 기본 ${scaling.base}${multi}`);
  }
}

export function getStatInspectionData(state, data, hero) {
  if (state.party && hero) state=memberView(state,hero);
  const trace = {};
  const breakdown = getDetailedStatsBreakdown(state, data, undefined, trace);
  const { final: f, derived: d } = breakdown;
  const byDerived = describeMetrics(breakdown, trace);
  const stat = (key, role) => ({ role, value: f[key], impacts: [] });
  const byStat = {
    maxHp: stat('maxHp', '생존 한도'),
    maxMp: stat('maxMp', '마력 한도'),
    ap: stat('ap', '턴 기본 행동력'),
    atk: stat('atk', '기본 피해·보호막'),
    calc: stat('calc', '치명타율'),
    agi: stat('agi', f.spd==null?'회피율':'속도·회피율'),
    def: stat('def', '피격 배율·보호막'),
  };
  const resource = (text) => ({ kind: 'resource', text });
  const derived = (group, metric, text) => ({ kind: 'derived', group, metric, text });
  byStat.maxHp.impacts.push(resource(`HP ${state.hp} / ${f.maxHp}`));
  const ring = trace.critChance.find((row) => row.id === 'ring_pain');
  if (ring) {
    byStat.maxHp.impacts.push(derived('crit', 'critChance', `${ring.label} · ${ring.note} · 치명타율 +${percent(ring.active ? ring.value : 0)}p`));
  }
  byStat.maxMp.impacts.push(resource(`MP ${state.mp} / ${f.maxMp} · 회복 여유 ${Math.max(0, f.maxMp - state.mp)}`));
  byStat.ap.impacts.push(resource(`기본 AP ${f.ap}`));
  function contribution(rows) {
    const row = rows.find((r) => r.kind === 'stat');
    return `${row.note} = +${percent(row.value)}p`;
  }
  byStat.calc.impacts.push(derived('crit', 'critChance', contribution(trace.critChance)));
  if (f.spd!=null) byStat.agi.impacts.push(resource(`민첩 ${f.agi} → 기본 속도 ${f.spd}`));
  byStat.agi.impacts.push(derived('overclock_dodge', 'dodgeChance', contribution(trace.dodgeChance)));
  byStat.def.impacts.push(
    derived('incoming_ratio', 'defIncomingRatio', `유효 DEF ${trace.effectiveDef} · 방어 적용 피격률 ${percent(d.defIncomingRatio)}`),
    derived('incoming_ratio', 'effectiveIncomingRatio', `최종 피격률 ${percent(d.effectiveIncomingRatio)}`)
  );

  for (const set of breakdown.sets) {
    for (const [key, value] of Object.entries(set.bonus)) {
      byStat[key].impacts.push(resource(`${set.name} 2부위 · ${SET_STATS[key]} +${value}`));
    }
  }

  (state.equippedSkills || []).slice(0, 4).forEach((id, slotIndex) => {
    const skill = resolveSkill(state, data.skillsById[id]);
    if (!skill) return;
    const scaling = describeSkillStatScaling(skill, f, data);
    if (scaling) addSkillImpacts(byStat, skill, slotIndex, scaling, f.ap);
  });
  return { byStat, byDerived };
}
