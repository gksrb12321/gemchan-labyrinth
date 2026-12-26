/**
 * Town Library engine: decode ordinary skills, read inventory books
 * and equip/swap combat skill loadout (4 slots).
 */

import { hasSkillBook } from './state.js';
import { huntBook, takeBook } from './books.js';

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
  const candidates = (data?.skills || []).filter(sk => sk.requiresSkillBook &&
    Object.hasOwn(SKILL_BOOK_DROP_RULES, sk.id) && !state.unlockedSkills.includes(sk.id) &&
    !hasSkillBook(state, sk.id));
  const guaranteed = candidates.find(sk => {
    const rule = SKILL_BOOK_DROP_RULES[sk.id];
    return source === 'purple' ? rule.guaranteedPurpleFloors.includes(floorId)
      : source === 'combat' && rule.guaranteedMobs.includes(mobId);
  });
  // Count a tracked win even when a guaranteed book takes this encounter's reward.
  const tracked = huntBook(state, data, { floorId, tier, source, rng, guaranteed });
  if (tracked !== null) return tracked || null;
  if (guaranteed) return takeBook(state, guaranteed);
  if (source !== 'combat') return null;
  const floorIdx = data.floorOrder.indexOf(floorId);
  for (const sk of candidates) {
    const rule = SKILL_BOOK_DROP_RULES[sk.id];
    if (floorIdx < rule.minFloorIdx) continue;
    const chance = tier === '정예' ? rule.eliteChance
      : ['수문장', '최종 보스'].includes(tier) ? rule.bossChance : 0;
    if (chance && rng() < chance) return takeBook(state, sk);
  }
  return null;
}

export function useSkillBook(state, data, skillId) {
  if (state?.inDungeon) return { ok: false, reason: 'in_dungeon' };
  const skill = data?.skillsById?.[skillId];
  if (!skill || skill.id !== skillId) return { ok: false, reason: 'unknown_skill' };
  if (!Array.isArray(state?.unlockedSkills)) return { ok: false, reason: 'invalid_state' };
  if (state.unlockedSkills.includes(skillId)) return { ok: false, reason: 'already_unlocked' };
  if (!skill.requiresSkillBook && !hasSkillBook(state, skillId)) return { ok: false, reason: 'not_skill_book' };
  const index = Array.isArray(state.skillBooks) ? state.skillBooks.indexOf(skillId) : -1;
  if (index < 0) return { ok: false, reason: 'missing_skill_book' };

  state.skillBooks.splice(index, 1);
  state.unlockedSkills.push(skillId);
  return {
    ok: true,
    skillId,
    consumedBook: true,
    gem: { mood: 'happy', text: `[${skill.name}] 습득 완료! 도서관에서 전투 슬롯에 넣어 봐♡` },
  };
}

export function getVisibleDecodeSkills(state, data) {
  const unlocked = new Set(state.unlockedSkills);
  const skills = [];
  let nextUnlockLv = null;
  for (const skill of data.skills) {
    if (skill.requiresSkillBook || hasSkillBook(state, skill.id) || unlocked.has(skill.id)) continue;
    const level = skill.reqLv || 1;
    if (level <= (state.lv || 1)) skills.push(skill);
    else if (nextUnlockLv === null || level < nextUnlockLv) nextUnlockLv = level;
  }
  return { skills, nextUnlockLv };
}

export function getSkillLearnEligibility(state, data, skillId) {
  const skill = data?.skillsById?.[skillId] || null;
  if (!skill || skill.id !== skillId) {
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
  else if (requiresSkillBook || hasBook) blockReason = 'use_skill_book';
  else if (!lvOk) blockReason = 'level_too_low';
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
  if (['unknown_skill', 'already_unlocked', 'use_skill_book'].includes(elig.blockReason)) {
    return { ok: false, reason: elig.blockReason };
  }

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

  if (state.trackedBook === skillId) state.trackedBook = null;
  if (state.bookWins) delete state.bookWins[skillId];
  state.shards -= elig.cost;
  state.unlockedSkills.push(skillId);
  return {
    ok: true,
    skillId,
    consumedBook: false,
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
  const { skills: locked, nextUnlockLv } = getVisibleDecodeSkills(state, data);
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
    visibleDecode: locked,
    nextUnlockLv,
    skillBooks,
    lockedDetails: locked.map((s) => getSkillLearnEligibility(state, data, s.id)),
  };
}
