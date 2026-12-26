/**
 * Monster Codex Kill-Count Milestone Rewards & Mastery Damage Bonus Engine (Stage 6-1).
 * - Mastery damage bonus (+10% / +20%) is derived purely from kill count (highest tier only, never sums to 30%).
 * - Claimable milestones grant 40% gold/shards (+1 catalyst and 1 pre-rolled codex gear relic on high-tier 3rd milestone).
 */

import { townEffects } from './town.js';
import { responseForMove } from './tactics.js';
import { grantUnidentifiedRelic } from './appraiser.js';

// The second milestone normally reveals the base response sequence. Library
// research can reveal it earlier without advancing reward or damage tiers.
export function codexWeakness(state, mob) {
  const reduction = townEffects(state, 'library').codexWeaknessRevealKillsReduce || 0;
  const required = Math.max(1, getMobMilestones(mob)[1].killsReq - reduction);
  const kills = state.codex?.seenMobs?.[mob.id]?.kills || 0;
  const answers = kills >= required ? mob.pattern.map(move => responseForMove(move)) : [];
  return { required, kills, answers };
}

export function getMobMilestones(mob) {
  if (!mob) return [];
  const isHighTier = ['정예', '특수 난입', '수문장', '최종 보스'].includes(mob.tier);
  const floorId = mob.codexFloor && mob.codexFloor !== '특수 난입' ? mob.codexFloor : 'B4F';

  if (isHighTier) {
    const scale = mob.tier === '최종 보스' ? 2.0 : mob.tier === '수문장' ? 1.5 : 1.0;
    const g0 = Math.round(32 * scale);
    const s0 = Math.round(14 * scale);
    const g1 = 32;
    const s1 = 16;
    return [
      {
        tierIdx: 0,
        killsReq: 1,
        label: '1회 토벌',
        rewardText: `${g0}G + ◆${s0}`,
        masteryBonus: 0,
        apply: (state) => {
          state.gold += g0;
          state.shards += s0;
        },
      },
      {
        tierIdx: 1,
        killsReq: 2,
        label: '2회 숙달',
        rewardText: `${g1}G + ◆${s1} + 해당 적 피해 +10%`,
        masteryBonus: 0.1,
        apply: (state) => {
          state.gold += g1;
          state.shards += s1;
        },
      },
      {
        tierIdx: 2,
        killsReq: 3,
        label: '3회 해부',
        rewardText: '❖ 촉매 +1 + 미감정 일반·고급 장비 + 피해 +20%',
        masteryBonus: 0.2,
        apply: (state, rng = Math.random) => {
          state.catalysts += 1;
          grantUnidentifiedRelic(
            state,
            {
              kind: 'gear',
              source: 'codex',
              floorId,
              label: `[도감] ${mob.name} 미감정 일반·고급 장비`,
            },
            rng
          );
        },
      },
    ];
  }

  const normalRewards = [
    { gold: 14, shards: 6, killsReq: 1, label: '1회 처치', masteryBonus: 0 },
    { gold: 16, shards: 8, killsReq: 3, label: '3회 숙달', masteryBonus: 0.1 },
    { gold: 24, shards: 12, killsReq: 5, label: '5회 마스터', masteryBonus: 0.2 },
  ];

  return normalRewards.map((cfg, tierIdx) => ({
    tierIdx,
    killsReq: cfg.killsReq,
    label: cfg.label,
    rewardText:
      cfg.masteryBonus > 0
        ? `${cfg.gold}G + ◆${cfg.shards} + 해당 적 피해 +${Math.round(cfg.masteryBonus * 100)}%`
        : `${cfg.gold}G + ◆${cfg.shards}`,
    masteryBonus: cfg.masteryBonus,
    apply: (state) => {
      state.gold += cfg.gold;
      state.shards += cfg.shards;
    },
  }));
}

/**
 * Passive mastery damage bonus vs a specific monster based on Codex kills!
 */
export function getCodexMasteryBonus(state, data, mobId) {
  const mob = data?.monstersById?.[mobId];
  const kills = state?.codex?.seenMobs?.[mobId]?.kills || 0;
  if (!mob || kills <= 0) return 0;
  const milestones = getMobMilestones(mob);
  let best = 0;
  for (const m of milestones) {
    if (kills >= m.killsReq && m.masteryBonus > best) {
      best = m.masteryBonus;
    }
  }
  return best;
}

export function isCodexMilestoneClaimed(state, mobId, tierIdx) {
  return Boolean(state?.codex?.claimedRewards?.[`${mobId}:${tierIdx}`]);
}

export function getClaimableCodexRewards(state, data) {
  const seen = state?.codex?.seenMobs || {};
  const list = [];
  for (const mob of data?.allMonsters || []) {
    const kills = seen[mob.id]?.kills || 0;
    if (kills <= 0) continue;
    for (const ms of getMobMilestones(mob)) {
      if (kills >= ms.killsReq && !isCodexMilestoneClaimed(state, mob.id, ms.tierIdx)) {
        list.push({ mob, milestone: ms });
      }
    }
  }
  return list;
}

export function claimCodexReward(state, data, mobId, tierIdx, rng = Math.random) {
  if (state?.inDungeon) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 도감 보상을 받을 수 없어! 도시로 귀환한 뒤에 수령해 줘~' },
    };
  }
  const mob = data?.monstersById?.[mobId];
  if (!mob) return { ok: false, reason: 'unknown_mob' };
  const milestones = getMobMilestones(mob);
  const ms = milestones[tierIdx];
  if (!ms) return { ok: false, reason: 'unknown_tier' };

  const kills = state?.codex?.seenMobs?.[mobId]?.kills || 0;
  if (kills < ms.killsReq) return { ok: false, reason: 'not_enough_kills' };

  if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [], claimedRewards: {} };
  if (!state.codex.claimedRewards) state.codex.claimedRewards = {};
  const key = `${mobId}:${tierIdx}`;
  if (state.codex.claimedRewards[key]) return { ok: false, reason: 'already_claimed' };

  const preGold = state.gold || 0;
  const preShards = state.shards || 0;
  const preCatalysts = state.catalysts || 0;
  const preRelicLen = (state.unidentifiedRelics || []).length;

  ms.apply(state, rng);
  state.codex.claimedRewards[key] = true;
  const newRelics = (state.unidentifiedRelics || []).slice(preRelicLen);
  const rewards = {
    gold: Math.max(0, (state.gold || 0) - preGold),
    shards: Math.max(0, (state.shards || 0) - preShards),
    catalysts: Math.max(0, (state.catalysts || 0) - preCatalysts),
    relics: newRelics.map((r) => r.label),
    relicRarities: newRelics.map((r) => r.rolledRarity),
  };
  return {
    ok: true,
    mobName: mob.name,
    rewardText: ms.rewardText,
    rewards,
    gem: {
      mood: 'happy',
      text: `도감 토벌 보상 수령!! [${mob.name} · ${ms.label}] → ${ms.rewardText} 챙겼어♡`,
    },
  };
}

export function claimAllCodexRewards(state, data, rng = Math.random) {
  if (state?.inDungeon) {
    return {
      ok: false,
      count: 0,
      reason: 'in_dungeon',
      rewards: { gold: 0, shards: 0, catalysts: 0, relics: [], relicRarities: [] },
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 도감 보상을 받을 수 없어! 도시로 귀환한 뒤에 수령해 줘~' },
    };
  }
  const claimable = getClaimableCodexRewards(state, data);
  if (claimable.length === 0) {
    return {
      ok: false,
      count: 0,
      rewards: { gold: 0, shards: 0, catalysts: 0, relics: [], relicRarities: [] },
      gem: { mood: 'smug', text: '받을 도감 보상이 아직 없어~ 몬스터 더 해부하고 와!' },
    };
  }
  let count = 0;
  const totals = { gold: 0, shards: 0, catalysts: 0, relics: [], relicRarities: [] };
  for (const { mob, milestone } of claimable) {
    const res = claimCodexReward(state, data, mob.id, milestone.tierIdx, rng);
    if (res.ok) {
      count += 1;
      totals.gold += res.rewards.gold;
      totals.shards += res.rewards.shards;
      totals.catalysts += res.rewards.catalysts;
      totals.relics.push(...res.rewards.relics);
      totals.relicRarities.push(...res.rewards.relicRarities);
    }
  }
  return {
    ok: true,
    count,
    rewards: totals,
    gem: {
      mood: 'overclock',
      text: `도감 마일스톤 보상 ${count}건 싹 다 일괄 수령 완료!! 파밍 효율 미쳤지♡`,
    },
  };
}

// A floor's ten survey tasks accumulate across expeditions, never across floors.
export const SURVEY_TASKS = Object.freeze([
  ['entered','입구 외 첫 방'], ['half','한 판 50%'], ['deep','한 판 80%'],
  ['lever','레버 작동'], ['spring','샘 발견'], ['events','서로 다른 사건 2개 해결'],
  ['finds','일반 칸 발견 3종'], ['elite','정예방 승리'], ['chest','본 상자 열기'], ['boss','수문장 격파'],
]);
export function floorTasks(survey) {
  return SURVEY_TASKS.map(([id,label]) => ({id,label,complete:survey?.tasks?.[id] === true}));
}
