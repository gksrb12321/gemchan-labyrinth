/**
 * Town Library engine: unlock skill tomes (with reqLv & skillBook checks)
 * and equip/swap combat skill loadout (4 slots).
 */

import { grantSkillBook, hasSkillBook } from './state.js';

export const SKILL_BOOK_DROP_RULES = Object.freeze({
  triple_dart: {
    minFloorIdx: 2, // B3F+
    guaranteedMobs: ['ice_golem', 'boss_glacia'],
    guaranteedPurpleFloors: ['B4F'],
    eliteChance: 0.25,
    bossChance: 0.5,
  },
  flare_nova: {
    minFloorIdx: 5, // B6F+
    guaranteedMobs: ['boss_inferno'],
    guaranteedPurpleFloors: ['B7F'],
    eliteChance: 0.25,
    bossChance: 0.5,
  },
});

export function tryDropSkillBook(
  state,
  data,
  { floorId, mobId = null, tier = null, source = 'combat', rng = Math.random } = {}
) {
  const floorOrder = data?.floorOrder || [];
  const floorIdx = floorOrder.indexOf(floorId);
  const candidates = (data?.skills || []).filter(
    (sk) =>
      sk.requiresSkillBook &&
      !(state.unlockedSkills || []).includes(sk.id) &&
      !hasSkillBook(state, sk.id)
  );
  if (candidates.length === 0) return null;

  for (const sk of candidates) {
    const rule = SKILL_BOOK_DROP_RULES[sk.id];
    if (!rule) continue;

    if (source === 'purple') {
      if (rule.guaranteedPurpleFloors.includes(floorId)) {
        const res = grantSkillBook(state, sk.id);
        if (res.added) return sk;
      }
      continue;
    }

    if (source === 'combat') {
      if (mobId && rule.guaranteedMobs.includes(mobId)) {
        const res = grantSkillBook(state, sk.id);
        if (res.added) return sk;
        continue;
      }
      if (floorIdx !== -1 && floorIdx >= rule.minFloorIdx) {
        if (tier === '정예' && rng() < rule.eliteChance) {
          const res = grantSkillBook(state, sk.id);
          if (res.added) return sk;
        } else if (['수문장', '최종 보스'].includes(tier) && rng() < rule.bossChance) {
          const res = grantSkillBook(state, sk.id);
          if (res.added) return sk;
        }
      }
    }
  }
  return null;
}

export function getSkillLearnEligibility(state, data, skillId) {
  const skill = data?.skillsById?.[skillId] || null;
  if (!skill) {
    return {
      skill: null,
      unlocked: false,
      reqLv: 1,
      lvOk: false,
      requiresSkillBook: false,
      hasBook: false,
      cost: 0,
      shardsOk: false,
      canLearn: false,
      blockReason: 'unknown_skill',
    };
  }

  const unlocked = (state.unlockedSkills || []).includes(skillId);
  const reqLv = skill.reqLv || 1;
  const lvOk = (state.lv || 1) >= reqLv;
  const requiresSkillBook = Boolean(skill.requiresSkillBook);
  const hasBook = hasSkillBook(state, skillId);
  const cost = skill.learnCostShards || 0;
  const shardsOk = (state.shards || 0) >= cost;

  let blockReason = null;
  if (unlocked) blockReason = 'already_unlocked';
  else if (!lvOk) blockReason = 'level_too_low';
  else if (requiresSkillBook && !hasBook) blockReason = 'missing_skill_book';
  else if (!shardsOk) blockReason = 'insufficient_shards';

  return {
    skill,
    unlocked,
    reqLv,
    lvOk,
    requiresSkillBook,
    hasBook,
    cost,
    shardsOk,
    canLearn: blockReason === null,
    blockReason,
  };
}

export function learnSkill(state, data, skillId) {
  if (state?.inDungeon) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 도서관을 이용할 수 없어! 도시로 귀환한 뒤에 이용해 줘~' },
    };
  }
  const elig = getSkillLearnEligibility(state, data, skillId);
  const { skill } = elig;
  if (elig.blockReason === 'unknown_skill') return { ok: false, reason: 'unknown_skill' };
  if (elig.blockReason === 'already_unlocked') return { ok: false, reason: 'already_unlocked' };

  if (elig.blockReason === 'level_too_low') {
    return {
      ok: false,
      reason: 'level_too_low',
      reqLv: elig.reqLv,
      gem: {
        mood: 'annoyed',
        text: `[${skill.name}] 술식은 Lv.${elig.reqLv}부터 해독할 수 있거든? 레벨 좀 더 올리고 와~`,
      },
    };
  }

  if (elig.blockReason === 'missing_skill_book') {
    return {
      ok: false,
      reason: 'missing_skill_book',
      gem: {
        mood: 'annoyed',
        text: `[${skill.name}]은(는) 희귀 스킬북이 있어야 해독할 수 있어! 던전 정예·보스나 보라 상자를 노려 봐~`,
      },
    };
  }

  if (elig.blockReason === 'insufficient_shards') {
    return {
      ok: false,
      reason: 'insufficient_shards',
      gem: {
        mood: 'annoyed',
        text: `[${skill.name}] 서적을 해독하려면 마력 파편 ${elig.cost}개가 필요하거든?`,
      },
    };
  }

  state.shards -= elig.cost;
  let consumedBook = false;
  if (elig.requiresSkillBook && Array.isArray(state.skillBooks)) {
    const bIdx = state.skillBooks.indexOf(skillId);
    if (bIdx !== -1) {
      state.skillBooks.splice(bIdx, 1);
      consumedBook = true;
    }
  }
  state.unlockedSkills.push(skillId);
  return {
    ok: true,
    skillId,
    consumedBook,
    gem: {
      mood: 'happy',
      text: `후훗, [${skill.name}] 술식 해석 완료♡ 바로 전투 슬롯에 꽂아 써 봐!`,
    },
  };
}

export function equipSkillToSlot(state, data, slotIndex, skillId) {
  if (state?.inDungeon) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 전투 술식 슬롯을 바꿀 수 없어! 도시로 귀환한 뒤에 이용해 줘~' },
    };
  }
  const maxSlots = data.maxEquippedSkills || 4;
  if (slotIndex < 0 || slotIndex >= maxSlots) {
    return { ok: false, reason: 'invalid_slot' };
  }
  if (!data.skillsById[skillId]) {
    return { ok: false, reason: 'unknown_skill' };
  }
  if (!state.unlockedSkills.includes(skillId)) {
    return { ok: false, reason: 'not_unlocked' };
  }

  const existingIdx = state.equippedSkills.indexOf(skillId);
  if (existingIdx === slotIndex) {
    return { ok: true, swapped: false };
  }

  if (existingIdx !== -1) {
    // Swap positions seamlessly so no duplicate skills exist
    const temp = state.equippedSkills[slotIndex];
    state.equippedSkills[slotIndex] = skillId;
    state.equippedSkills[existingIdx] = temp;
  } else {
    state.equippedSkills[slotIndex] = skillId;
  }

  const sk = data.skillsById[skillId];
  return {
    ok: true,
    swapped: existingIdx !== -1,
    gem: {
      mood: 'smug',
      text: `${slotIndex + 1}번 술식 슬롯에 [${sk.name}] 세팅 완료~ 조합 괜찮게 나오는데?`,
    },
  };
}

export function getLibrarySnapshot(state, data) {
  const unlockedSet = new Set(state.unlockedSkills);
  const equippedSet = new Set(state.equippedSkills);
  const locked = data.skills.filter((s) => !unlockedSet.has(s.id));
  const skillBooks = (state.skillBooks || [])
    .map((id) => data.skillsById[id])
    .filter(Boolean);

  return {
    maxSlots: data.maxEquippedSkills || 4,
    equipped: state.equippedSkills.map((id, idx) => ({
      slotIndex: idx,
      skill: data.skillsById[id],
    })),
    reserve: data.skills.filter((s) => unlockedSet.has(s.id) && !equippedSet.has(s.id)),
    locked,
    skillBooks,
    lockedDetails: locked.map((s) => getSkillLearnEligibility(state, data, s.id)),
  };
}
