/**
 * Core character stats, damage mitigation math (DESIGN.md exact),
 * and full stat breakdown for the Detailed Stats screen (Stage 1~4 full 36 gears & 32 engravings).
 */

import {
  getAllEquippedGear,
  getAllEquippedEngravings,
  getActiveCurseCount,
  findEquippedEngraving,
  hasGear,
  isCursePenaltyActive,
} from './state.js';

export function getEnhanceBonus(slot, gearOrLevel) {
  const raw = typeof gearOrLevel === 'object' ? gearOrLevel?.enhance : gearOrLevel;
  const L = Math.max(0, Math.min(10, Math.trunc(Number(raw) || 0)));
  const bonus = { maxHp: 0, maxMp: 0, atk: 0, calc: 0, agi: 0, def: 0 };
  if (L <= 0) return bonus;

  if (slot === 'weapon') {
    bonus.atk = L + (L >= 10 ? 3 : 0);
    bonus.calc = L >= 5 ? 3 : 0;
  } else if (slot === 'armor') {
    bonus.maxHp = 3 * L;
    bonus.def = (L >= 5 ? 3 : 0) + (L >= 10 ? 4 : 0);
  } else if (slot === 'acc') {
    bonus.maxMp = L;
    bonus.calc = L >= 5 ? 2 : 0;
    bonus.agi = L >= 10 ? 3 : 0;
  }
  return bonus;
}

export function calcMitigatedDamage(rawDamage, def, damageTakenMult = 1.0, minEffectiveDef = -40) {
  const effectiveDef = Math.max(minEffectiveDef, def);
  const mitigation = 100 / (100 + effectiveDef * 2);
  return Math.max(1, Math.round(rawDamage * mitigation * damageTakenMult));
}

export function getDetailedStatsBreakdown(state, data) {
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

  for (const gear of getAllEquippedGear(state)) {
    const db = data.gearsById[gear.id];
    if (!db) continue;
    const s = db.stats || {};
    gearBonus.maxHp += s.maxHp || 0;
    gearBonus.maxMp += s.maxMp || 0;
    gearBonus.atk += s.atk || 0;
    gearBonus.calc += s.calc || 0;
    gearBonus.agi += s.agi || 0;
    gearBonus.def += s.def || 0;

    const enh = getEnhanceBonus(db.slot, gear);
    gearBonus.maxHp += enh.maxHp;
    gearBonus.maxMp += enh.maxMp;
    gearBonus.atk += enh.atk;
    gearBonus.calc += enh.calc;
    gearBonus.agi += enh.agi;
    gearBonus.def += enh.def;
    if (gear.fractured) {
      gearBonus.def -= 3;
    }

    if (db.passiveId === 'staff_abyss_curse_atk') {
      gearBonus.atk += activeCurses * 6;
    }
    if (db.passiveId === 'locket_overcome_allstats' && overcomeCount > 0) {
      const bonus = overcomeCount * 3;
      gearBonus.atk += bonus;
      gearBonus.calc += bonus;
      gearBonus.agi += bonus;
      gearBonus.def += bonus;
    }
  }

  for (const eng of allEquippedEngs) {
    const mult = eng.state === 'purified' ? 0.5 : 1.0;
    const penaltyActive = isCursePenaltyActive(state, data, eng);

    if (eng.id === 'c_atk_1') engBonus.atkFlat += 2;
    if (eng.id === 'c_atk_2') engBonus.atkFlat += 4;
    if (eng.id === 'c_calc_1') engBonus.calcFlat += 3;
    if (eng.id === 'c_calc_2') engBonus.calcFlat += 6;
    if (eng.id === 'c_agi_1') engBonus.agiFlat += 3;
    if (eng.id === 'c_def_1') {
      engBonus.defFlat += 2;
      engBonus.maxHpFlat += 5;
    }
    if (eng.id === 'c_hp_1') engBonus.maxHpFlat += 12;
    if (eng.id === 'c_mp_1') engBonus.maxMpFlat += 8;
    if (eng.id === 'c_crit_1') engBonus.critChanceBonus += 0.04;
    if (eng.id === 'c_dodge_1') engBonus.dodgeBonus += 0.04;

    if (eng.id === 'breaker_wedge' && penaltyActive) engBonus.dmgTakenMult += 0.2;
    if (eng.id === 'glass_cannon' && penaltyActive) engBonus.dmgTakenMult += 0.25;
    if (eng.id === 'counter_barrier' && penaltyActive) engBonus.defFlat -= 6;
    if (eng.id === 'frost_shackle' && penaltyActive) engBonus.agiFlat -= 6;
    if (eng.id === 'relic_eye' && penaltyActive) engBonus.maxMpFlat -= 15;
    if (eng.id === 'iron_price' && penaltyActive) engBonus.atkPct *= 0.85;
    if (eng.id === 'taboo_greed' && penaltyActive) engBonus.enemyCritChanceBonus += 0.15;
    if (eng.id === 'unstable_amp') engBonus.critDamageBonus += 0.6 * mult;
    if (eng.id === 'wraith_step') {
      engBonus.dodgeBonus += 0.25 * mult;
      if (penaltyActive) engBonus.maxHpPct *= 0.8;
    }
    if (eng.id === 'mut_abyss_phantom') {
      engBonus.dodgeBonus += 0.28;
      engBonus.maxHpPct *= 0.92;
    }
  }

  const rawMaxHp = base.maxHp + growth.maxHp + gearBonus.maxHp + engBonus.maxHpFlat;
  const maxHp = Math.max(10, Math.round(rawMaxHp * engBonus.maxHpPct));
  const maxMp = Math.max(15, base.maxMp + growth.maxMp + gearBonus.maxMp + engBonus.maxMpFlat);
  const ap = base.ap;
  const rawAtk = base.atk + growth.atk + gearBonus.atk + engBonus.atkFlat;
  const atk = Math.max(1, Math.round(rawAtk * engBonus.atkPct));
  const calc = base.calc + growth.calc + gearBonus.calc + engBonus.calcFlat;
  const agi = Math.max(0, base.agi + growth.agi + gearBonus.agi + engBonus.agiFlat);
  const def = base.def + growth.def + gearBonus.def + engBonus.defFlat;

  const lowHpCritBonus = hasGear(state, 'ring_pain') && state.hp <= maxHp * 0.5 ? 0.25 : 0;
  const critChance = Math.min(
    0.95,
    cc.baseCritChance + calc * cc.critPerCalc + lowHpCritBonus + engBonus.critChanceBonus
  );
  const dodgeChance = Math.min(0.75, agi * cc.dodgePerAgi + engBonus.dodgeBonus);
  const critMultiplier = cc.critMultiplier + engBonus.critDamageBonus;
  const overclockMultiplier = hasGear(state, 'staff_zero_point')
    ? 2.2
    : hasGear(state, 'staff_astra')
      ? 2.0
      : cc.overclockMultiplier;

  const effectiveDef = Math.max(cc.minEffectiveDef, def);
  const defIncomingRatio = 100 / (100 + effectiveDef * 2);
  const effectiveIncomingRatio = defIncomingRatio * engBonus.dmgTakenMult;
  const dotResistPct = hasGear(state, 'cape_alchemist') ? 50 : 0;
  const cryoImmune = hasGear(state, 'coat_cryo');
  const silenceImmune = hasGear(state, 'cloak_silence');
  const plagueFixedDot = Boolean(findEquippedEngraving(state, 'mut_plague_alchemist'));

  return {
    base,
    growth,
    gearBonus,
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

export function getEffectiveStats(state, data) {
  return getDetailedStatsBreakdown(state, data).final;
}

export function clampVitals(state, data) {
  const st = getEffectiveStats(state, data);
  state.hp = Math.max(0, Math.min(st.maxHp, state.hp));
  state.mp = Math.max(0, Math.min(st.maxMp, state.mp));
  return st;
}
