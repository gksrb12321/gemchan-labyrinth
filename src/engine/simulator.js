/**
 * Automated 1,000-fight Combat Balance & Trigger Stress Simulator (Stage 5, B1F~B10F + EX).
 * Validates turn-count targets across B1F~B10F + EX and verifies EventBus MAX_TRIGGER_DEPTH = 5
 * under extreme multi-trigger build combinations with zero NaN/crash anomalies.
 */

import { createLegacyState as createInitialState, findEquippedEngraving, hasGear } from './state.js';
import { getEffectiveStats } from './stats.js';
import { createGear } from './gear.js';
import { createSeededRng } from './mapGenerator.js';
import {
  createCombatSession,
  endPlayerTurn,
  getAxiomPhase,
  getEffectiveSkillCost,
  getEnemyIntent,
  previewEnemyIncomingDamage,
  useCombatSkill,
} from './combat.js';

const BUILD_PRESETS = {
  B1F: {
    lv: 1,
    gears: ['dagger_mana', 'coat_phase', 'watch_broken'],
    engravings: [
      { id: 'breaker_wedge', state: 'active' },
      { id: 'blade_flash', state: 'active' },
    ],
    skills: ['bolt', 'shield', 'blade', 'burst'],
  },
  B2F: {
    lv: 3,
    gears: ['wand_venom', 'cape_alchemist', 'flask_alchemist', 'glasses_researcher'],
    engravings: [
      { id: 'mut_plague_alchemist', state: 'overcome' },
      { id: 'status_converter', state: 'active' },
      { id: 'breaker_wedge', state: 'overcome' },
    ],
    skills: ['venom_needle', 'purge_veil', 'shatter_lance', 'blight_burst'],
  },
  B3F: {
    lv: 5,
    gears: ['staff_astra', 'vestment_blood', 'capacitor_overvolt', 'spring_perpetual'],
    engravings: [
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'mut_infinite_core', state: 'overcome' },
      { id: 'mana_compress', state: 'active' },
    ],
    skills: ['spark_tap', 'shield', 'disrupt_ray', 'burst'],
  },
  B4F: {
    lv: 7,
    gears: ['rapier_flash', 'coat_cryo', 'watch_broken', 'charm_phase'],
    engravings: [
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'flame_engrave', state: 'active' },
      { id: 'mut_akashic_accel', state: 'overcome' },
    ],
    skills: ['triple_dart', 'cryo_reserve', 'blade', 'flare_nova'],
  },
  B5F: {
    lv: 9,
    gears: ['staff_hourglass', 'cloak_shadow', 'charm_phase', 'ribbon_gemchan'],
    engravings: [
      { id: 'mut_abyss_phantom', state: 'overcome' },
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'frost_shackle', state: 'overcome' },
    ],
    skills: ['triple_dart', 'shield', 'disrupt_ray', 'flare_nova'],
  },
  B6F: {
    lv: 11,
    gears: ['book_bug_notes', 'vestment_blood', 'necklace_taboo', 'ring_abyss_seal'],
    engravings: [
      { id: 'overload', state: 'active' },
      { id: 'glass_cannon', state: 'active' },
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'unstable_amp', state: 'overcome' },
    ],
    skills: ['triple_dart', 'shield', 'flare_nova', 'burst'],
  },
  B7F: {
    lv: 13,
    gears: ['grimoire_blank', 'robe_scales', 'ribbon_gemchan', 'locket_purifier'],
    engravings: [
      { id: 'mut_zero_point', state: 'overcome' },
      { id: 'mut_akashic_accel', state: 'overcome' },
      { id: 'mut_infinite_core', state: 'overcome' },
      { id: 'unstable_amp', state: 'overcome' },
    ],
    skills: ['triple_dart', 'mana_overdrive', 'flare_nova', 'burst'],
  },
  B8F: {
    lv: 15,
    gears: ['grimoire_blank', 'cloak_silence', 'locket_purifier', 'ribbon_gemchan'],
    engravings: [
      { id: 'phys_convert', state: 'overcome' },
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'mut_akashic_accel', state: 'overcome' },
      { id: 'mut_perpetual', state: 'overcome' },
    ],
    skills: ['shatter_lance', 'triple_dart', 'blade', 'burst'],
  },
  B9F: {
    lv: 17,
    gears: ['grimoire_blank', 'robe_scales', 'ribbon_gemchan', 'locket_purifier'],
    engravings: [
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'mut_akashic_accel', state: 'overcome' },
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'unstable_amp', state: 'overcome' },
    ],
    skills: ['shatter_lance', 'triple_dart', 'shield', 'burst'],
  },
  B10F: {
    lv: 20,
    gears: ['grimoire_blank', 'robe_scales', 'ribbon_gemchan', 'locket_purifier'],
    engravings: [
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'mut_akashic_accel', state: 'overcome' },
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'mut_infinite_core', state: 'overcome' },
      { id: 'unstable_amp', state: 'overcome' },
    ],
    skills: ['triple_dart', 'disrupt_ray', 'shield', 'burst'],
  },
  EX: {
    lv: 22,
    gears: ['grimoire_blank', 'robe_scales', 'ribbon_gemchan', 'ring_abyss_seal'],
    engravings: [
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'mut_akashic_accel', state: 'overcome' },
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'mut_infinite_core', state: 'overcome' },
      { id: 'blade_flash', state: 'overcome' },
    ],
    skills: ['shatter_lance', 'triple_dart', 'shield', 'burst'],
  },
  STRESS_CHAIN: {
    lv: 20,
    gears: ['book_bug_notes', 'plate_mirror', 'capacitor_overvolt', 'ribbon_gemchan'],
    engravings: [
      { id: 'mut_perpetual', state: 'overcome' },
      { id: 'mut_flash_break', state: 'overcome' },
      { id: 'mut_reflect_citadel', state: 'overcome' },
      { id: 'mut_zero_point', state: 'overcome' },
      { id: 'blade_flash', state: 'overcome' },
      { id: 'flame_engrave', state: 'active' },
    ],
    skills: ['triple_dart', 'shield', 'disrupt_ray', 'flare_nova'],
  },
  COMMON_B1F_MOB: {
    lv: 1,
    extraSlots: 0,
    gears: ['staff_oak', 'coat_padded', 'ring_glass', 'band_cloth'],
    engravings: [],
    skills: ['bolt', 'shield', 'blade', 'burst'],
  },
  UNCOMMON_B1F_BOSS: {
    lv: 2,
    extraSlots: 0,
    gears: ['staff_silver', 'robe_mage', 'ring_silver_atk', 'brooch_iron'],
    engravings: [
      { id: 'c_atk_2', state: 'active' },
      { id: 'c_hp_1', state: 'active' },
      { id: 'c_crit_1', state: 'active' },
      { id: 'c_shield_1', state: 'active' },
    ],
    skills: ['bolt', 'shield', 'blade', 'burst'],
  },
  UNCOMMON_B3F_ELITE: {
    lv: 5,
    extraSlots: 0,
    gears: ['rod_quartz', 'coat_reinforced', 'pendant_mana', 'boots_feather'],
    engravings: [
      { id: 'c_atk_2', state: 'active' },
      { id: 'c_calc_2', state: 'active' },
      { id: 'c_dodge_1', state: 'active' },
      { id: 'c_gold_1', state: 'active' },
    ],
    skills: ['bolt', 'shield', 'blade', 'burst'],
  },
};

function buildStateFromPreset(data, presetKey) {
  const preset = BUILD_PRESETS[presetKey] || BUILD_PRESETS.B1F;
  const state = createInitialState(data, {});
  state.lv = preset.lv;
  state.potions = 3;
  state.antidotes = 2;
  state.inventoryGear = [];
  state.equipped = { weapon: null, armor: null, acc1: null, acc2: null };

  let seq = 100;
  const extraSlots = preset.extraSlots ?? 4;
  for (const gearId of preset.gears) {
    const db = data.gearsById[gearId];
    if (!db) continue;
    const uid = `sg${seq++}`;
    const item = { ...createGear(uid, gearId), extraSlots };
    state.inventoryGear.push(item);
    if (db.slot === 'acc') {
      if (!state.equipped.acc1) state.equipped.acc1 = uid;
      else if (!state.equipped.acc2) state.equipped.acc2 = uid;
    } else {
      state.equipped[db.slot] = uid;
    }
  }

  // Distribute engravings across equipped gear (respect natural slots when extraSlots === 0)
  const equippedItems = state.inventoryGear;
  preset.engravings.forEach((e, idx) => {
    const host = equippedItems[idx % equippedItems.length];
    if (host) {
      host.engravings.push({ uid: `se${seq++}`, id: e.id, state: e.state, progress: 0 });
    }
  });

  state.unlockedSkills = [...new Set([...state.unlockedSkills, ...preset.skills])];
  state.equippedSkills = [...preset.skills];

  const st = getEffectiveStats(state, data);
  state.hp = st.maxHp;
  state.mp = st.maxMp;
  return state;
}

function chooseBotSkill(ctx) {
  const { state, data, combat } = ctx;
  const st = getEffectiveStats(state, data);
  const intent = getEnemyIntent(combat);
  const dmgPrev = previewEnemyIncomingDamage(state, data, combat);
  const hasPhysConvert = Boolean(findEquippedEngraving(state, 'phys_convert'));

  const canCast = (id) => {
    if (!state.equippedSkills.includes(id)) return false;
    if (combat.frozenSkillId === id) return false;
    const sk = data.skillsById[id];
    if (!sk) return false;
    if (combat.playerSilenced && sk.kind === 'magic' && !hasPhysConvert) return false;
    const cost = getEffectiveSkillCost(state, combat, sk, data);
    return combat.ap >= cost.ap && state.mp >= cost.mp;
  };

  // Emergency heal/cleanse
  const itemAp = hasGear(state, 'flask_alchemist') && !combat.freePotionUsedThisTurn ? 0 : 1;
  if (state.hp <= st.maxHp * 0.42 && state.potions > 0 && combat.ap >= itemAp) return 'potion';
  if (combat.playerPoison >= 4 && !st.plagueFixedDot && state.antidotes > 0 && combat.ap >= itemAp) {
    return 'antidote';
  }

  // B9F Axiom Phase 1: respect 2-skill decree unless player has comfortable HP
  if (getAxiomPhase(combat.enemy) === 1 && (combat.skillsCastThisTurn || 0) >= 2 && state.hp < st.maxHp * 0.65) {
    return null;
  }

  // B4F AP conservation if not cryo-immune and consecutive AP=0 warning is active
  if (combat.cryoFieldActive && !st.cryoImmune && (combat.cryoEmptyTurns || 0) >= 1 && combat.ap === 1) {
    if (canCast('cryo_reserve')) return 'cryo_reserve';
    return null;
  }

  // Defensive response against heavy telegraphs when unshielded & not shield-pierced!
  const dangerIntent = [
    'heavy',
    'self_destruct',
    'venoma_bloom',
    'proto_beam',
    'omega_beam',
    'omega_mirror',
    'axiom_judgment',
    'poison_detonate',
    'inferno_overheat',
  ].includes(intent.type);
  const skipShield = dmgPrev.pierceShield || (combat.gravityFieldActive && combat.turn % 2 === 1);
  if (dangerIntent && !skipShield && !combat.guardFocus && combat.shield < 24) {
    for (const defId of ['purge_veil', 'cryo_reserve', 'shield']) {
      if (canCast(defId)) return defId;
    }
  }

  // B9F Gold Automaton odd/even phys/magic immunity switch!
  if (combat.enemy.passive === 'immunity_switch') {
    const preferPhys = combat.turn % 2 === 1;
    const pool = preferPhys
      ? ['shatter_lance', 'triple_dart', 'blade', 'burst']
      : ['burst', 'flare_nova', 'disrupt_ray', 'bolt', 'triple_dart'];
    for (const id of pool) {
      if (canCast(id)) return id;
    }
  }

  // Break Ice Golem 3-hit shell, Mirage clones, or Reflect barriers
  if (combat.enemy.iceShell > 0 || combat.enemy.mirageClones > 0) {
    for (const pId of ['triple_dart', 'blade', 'shatter_lance']) {
      if (canCast(pId)) return pId;
    }
  }
  if (combat.enemy.reflect || (combat.enemy.shield > 0 && combat.enemy.passive === 'venoma_mist')) {
    for (const pId of ['shatter_lance', 'triple_dart', 'blade']) {
      if (canCast(pId)) return pId;
    }
  }

  // Disrupt Prototype-03 or Omega Bug calc gauge
  if (
    (combat.enemy.passive === 'boss_overclock_mirror' || combat.enemy.passive === 'omega_3phase') &&
    combat.enemy.calcGauge >= 50
  ) {
    if (canCast('disrupt_ray')) return 'disrupt_ray';
  }

  // Low MP recovery via spark_tap
  if (state.mp < 16 && canCast('spark_tap')) return 'spark_tap';

  // Overclock finisher!
  if (combat.calcGauge >= 100) {
    for (const finId of ['burst', 'flare_nova', 'blight_burst', 'phase_drain', 'bolt']) {
      if (canCast(finId)) return finId;
    }
  }

  // Priority offensive rotation
  const priority = [
    'shatter_lance',
    'flare_nova',
    'blight_burst',
    'burst',
    'disrupt_ray',
    'triple_dart',
    'venom_needle',
    'blade',
    'bolt',
    'spark_tap',
    'mana_overdrive',
    'focus_pulse',
  ];
  for (const id of priority) {
    if (canCast(id)) return id;
  }
  return null;
}

export function simulateSingleFight({ data, floorId, mobId, presetKey, seed, maxTurns = 30 }) {
  const rng = createSeededRng(seed);
  const state = buildStateFromPreset(data, presetKey);
  const ctx = createCombatSession({
    state,
    data,
    mobId,
    floorId,
    inToxicMist: floorId === 'B2F',
    rng,
  });

  let anomalies = 0;
  let guardSteps = 0;
  let apZeroStarts = 0;
  let totalPlayerTurns = 0;
  let mpStarvedTurns = 0;

  while (!ctx.combat.resolved && ctx.combat.turn <= maxTurns && guardSteps < 200) {
    guardSteps += 1;
    totalPlayerTurns += 1;
    if (ctx.combat.ap <= 0) apZeroStarts += 1;

    let castSafety = 0;
    while (!ctx.combat.resolved && castSafety < 12) {
      castSafety += 1;
      const skillId = chooseBotSkill(ctx);
      if (!skillId) break;
      const res = useCombatSkill(ctx, skillId);
      if (!res.ok) break;
    }

    if (!ctx.combat.resolved && ctx.combat.ap >= 1) {
      const hasPhysConvert = Boolean(findEquippedEngraving(state, 'phys_convert'));
      let anyAffordableByAp = false;
      let anyCastableByMp = false;
      for (const sId of state.equippedSkills) {
        if (ctx.combat.frozenSkillId === sId) continue;
        const sk = data.skillsById[sId];
        if (!sk) continue;
        if (ctx.combat.playerSilenced && sk.kind === 'magic' && !hasPhysConvert) continue;
        const cost = getEffectiveSkillCost(state, ctx.combat, sk, data);
        if (ctx.combat.ap >= cost.ap) {
          anyAffordableByAp = true;
          if (state.mp >= cost.mp) anyCastableByMp = true;
        }
      }
      if (anyAffordableByAp && !anyCastableByMp) mpStarvedTurns += 1;
    }

    if (!ctx.combat.resolved) {
      endPlayerTurn(ctx);
    }

    if (
      Number.isNaN(state.hp) ||
      Number.isNaN(state.mp) ||
      Number.isNaN(ctx.combat.enemy.hp) ||
      Number.isNaN(ctx.combat.calcGauge)
    ) {
      anomalies += 1;
      break;
    }
  }

  const maxObservedDepth = ctx.bus.emitHistory.reduce(
    (mx, item) => Math.max(mx, item.triggerDepth || 0),
    0
  );

  return {
    outcome: ctx.combat.outcome || 'timeout',
    turns: ctx.combat.turn,
    eventsEmitted: ctx.bus.emitHistory.length,
    loopGuardHits: ctx.bus.loopGuardHits,
    maxObservedDepth,
    anomalies,
    apZeroStarts,
    totalPlayerTurns,
    mpStarvedTurns,
  };
}

function calcMedian(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1))
    : sorted[mid];
}

export const DEFAULT_SIM_SCENARIOS = [
  { label: 'B1F 거울 결계 파수꾼', floorId: 'B1F', mobId: 'mirror_warden', presetKey: 'B1F', tier: '보스' },
  { label: 'B2F 온실의 여왕 베노마', floorId: 'B2F', mobId: 'boss_venoma', presetKey: 'B2F', tier: '보스' },
  { label: 'B3F 프로토타입-03', floorId: 'B3F', mobId: 'boss_proto03', presetKey: 'B3F', tier: '보스' },
  { label: 'B4F 영구동토 글라시아', floorId: 'B4F', mobId: 'boss_glacia', presetKey: 'B4F', tier: '보스' },
  { label: 'B5F 중력 사령관 그라비온', floorId: 'B5F', mobId: 'boss_gravion', presetKey: 'B5F', tier: '보스' },
  { label: 'B6F 기억의 마녀 미라주', floorId: 'B6F', mobId: 'boss_mirage', presetKey: 'B6F', tier: '보스' },
  { label: 'B7F 소각로 인페르노 코어', floorId: 'B7F', mobId: 'boss_inferno', presetKey: 'B7F', tier: '보스' },
  { label: 'B8F 무음의 대심문관', floorId: 'B8F', mobId: 'boss_inquisitor', presetKey: 'B8F', tier: '보스' },
  { label: 'B9F 황금 자동인형(정예)', floorId: 'B9F', mobId: 'gold_automaton', presetKey: 'B9F', tier: '정예' },
  { label: 'B9F 집행자 액시엄', floorId: 'B9F', mobId: 'boss_axiom', presetKey: 'B9F', tier: '보스' },
  { label: 'B10F 최종보스 오메가버그', floorId: 'B10F', mobId: 'boss_omega_bug', presetKey: 'B10F', tier: '최종' },
  { label: 'EX 영원회랑 파수 기둥', floorId: 'EX', mobId: 'ex_eternal_warden', presetKey: 'EX', tier: 'EX' },
  { label: '스트레스(전설+6변이 폭주)', floorId: 'B10F', mobId: 'boss_omega_bug', presetKey: 'STRESS_CHAIN', tier: '스트레스' },
  { label: '일반 세팅 B1F 고블린', floorId: 'B1F', mobId: 'goblin_raider', presetKey: 'COMMON_B1F_MOB', tier: '일반' },
  { label: '고급 세팅 B1F 파수꾼', floorId: 'B1F', mobId: 'mirror_warden', presetKey: 'UNCOMMON_B1F_BOSS', tier: '고급' },
  { label: '고급 세팅 B3F 감독관', floorId: 'B3F', mobId: 'reactor_overseer', presetKey: 'UNCOMMON_B3F_ELITE', tier: '고급' },
];

export function runBalanceSimulation(data, options) {
  const steps = balanceSimulationSteps(data, options);
  let step;
  do { step = steps.next(); } while (!step.done);
  return step.value;
}

// The UI can repaint, accept a cancellation or navigate between individual fights.
export function* balanceSimulationSteps(data, { totalFights = 1000, baseSeed = 7777 } = {}) {
  const nScenarios = DEFAULT_SIM_SCENARIOS.length;
  const basePerScenario = Math.max(1, Math.floor(totalFights / nScenarios));
  const remainder = totalFights >= nScenarios ? totalFights % nScenarios : 0;
  const summary = [];
  let grandTotalFights = 0;
  let grandTotalEvents = 0;
  let grandLoopGuards = 0;
  let grandAnomalies = 0;
  let grandApZeroStarts = 0;
  let grandTotalTurns = 0;
  let grandMpStarvedTurns = 0;
  let peakDepth = 0;

  for (let sIdx = 0; sIdx < nScenarios; sIdx += 1) {
    const sc = DEFAULT_SIM_SCENARIOS[sIdx];
    const fightsForScenario = basePerScenario + (sIdx < remainder ? 1 : 0);
    let wins = 0;
    let totalTurns = 0;
    let minTurns = Infinity;
    let maxTurns = 0;
    let scEvents = 0;
    let scGuards = 0;
    let scAnomalies = 0;
    let scApZeroStarts = 0;
    let scPlayerTurns = 0;
    let scMpStarvedTurns = 0;
    const winTurnsList = [];

    for (let i = 0; i < fightsForScenario; i += 1) {
      const res = simulateSingleFight({
        data,
        floorId: sc.floorId,
        mobId: sc.mobId,
        presetKey: sc.presetKey,
        seed: baseSeed + sIdx * 10000 + i * 17,
      });
      grandTotalFights += 1;
      yield grandTotalFights;
      if (res.outcome === 'victory') {
        wins += 1;
        winTurnsList.push(res.turns);
      }
      totalTurns += res.turns;
      minTurns = Math.min(minTurns, res.turns);
      maxTurns = Math.max(maxTurns, res.turns);
      scEvents += res.eventsEmitted;
      scGuards += res.loopGuardHits;
      scAnomalies += res.anomalies;
      scApZeroStarts += res.apZeroStarts;
      scPlayerTurns += res.totalPlayerTurns;
      scMpStarvedTurns += res.mpStarvedTurns;
      peakDepth = Math.max(peakDepth, res.maxObservedDepth);
    }

    grandTotalEvents += scEvents;
    grandLoopGuards += scGuards;
    grandAnomalies += scAnomalies;
    grandApZeroStarts += scApZeroStarts;
    grandTotalTurns += scPlayerTurns;
    grandMpStarvedTurns += scMpStarvedTurns;

    summary.push({
      label: sc.label,
      tier: sc.tier,
      fights: fightsForScenario,
      wins,
      winRatePct: Math.round((wins / fightsForScenario) * 100),
      avgTurns: Number((totalTurns / fightsForScenario).toFixed(2)),
      medianWinTurns: calcMedian(winTurnsList),
      minTurns,
      maxTurns,
      mpStarvedTurnPct:
        scPlayerTurns > 0 ? Number(((scMpStarvedTurns / scPlayerTurns) * 100).toFixed(1)) : 0,
      apZeroStartCount: scApZeroStarts,
      events: scEvents,
      loopGuardHits: scGuards,
      anomalies: scAnomalies,
    });
  }

  return {
    totalFights: grandTotalFights,
    totalEvents: grandTotalEvents,
    loopGuardHits: grandLoopGuards,
    peakTriggerDepth: peakDepth,
    anomalies: grandAnomalies,
    apZeroStarts: grandApZeroStarts,
    mpStarvedTurnPct:
      grandTotalTurns > 0 ? Number(((grandMpStarvedTurns / grandTotalTurns) * 100).toFixed(1)) : 0,
    scenarios: summary,
  };
}
