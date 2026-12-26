/**
 * Mastery levels and combo modifiers share the same catalog fields as base
 * skills. Only XP and a branch ID are durable. Resolve every cast against the
 * current level, never against the previous cast's modified result.
 */
import { RARITY_ORDER } from './appraiser.js';

export function getSkillMastery(state, skill) {
  const spec = skill?.mastery;
  if (!spec) return null;
  const saved = state.skillMastery?.[skill.id];
  const maxXp = spec.levels.at(-1).xp;
  const xp = Number.isSafeInteger(saved?.xp) ? Math.max(0, Math.min(maxXp, saved.xp)) : 0;
  const index = spec.levels.findLastIndex((entry) => entry.xp <= xp);
  const current = spec.levels[index];
  const canChoose = current.level >= spec.branchLevel;
  const branch = canChoose && spec.branches.find((b) => b.id === saved?.branch);
  return { xp, current, next: spec.levels[index + 1] || null, canChoose, branch: branch || null };
}

export function normalizeSkillMastery(state, data) {
  const clean = {};
  for (const id of state.unlockedSkills || []) {
    const progress = getSkillMastery(state, data?.skillsById?.[id]);
    if (progress?.xp) clean[id] = { xp: progress.xp, branch: progress.branch?.id || null };
  }
  state.skillMastery = clean;
}

export function selectSkillBranch(state, data, skillId, branchId) {
  if (state.inDungeon) return { ok: false, reason: 'in_dungeon' };
  const skill = data.skillsById[skillId];
  if (!skill?.mastery || !state.unlockedSkills?.includes(skillId)) return { ok: false, reason: 'not_unlocked' };
  const progress = getSkillMastery(state, skill);
  if (!progress.canChoose) return { ok: false, reason: 'mastery_too_low' };
  const branch = skill.mastery.branches.find((b) => b.id === branchId);
  if (!branch) return { ok: false, reason: 'invalid_branch' };
  state.skillMastery[skillId] = { xp: progress.xp, branch: branch.id };
  return { ok: true, gem: { mood: 'happy', text: `[${skill.name}]에 [${branch.name}] 적용! 도서관에서 언제든 바꿀 수 있어.` } };
}

// The cumulative price matches the six grade tables at Lv.2, 5 and 10.
// Credit XP already earned in this level before charging for the remainder.
export function getSkillTrainingQuote(state, skill) {
  if (state.inDungeon || !skill?.mastery || !state.unlockedSkills?.includes(skill.id)) return null;
  const { xp, current, next, branch } = getSkillMastery(state, skill);
  const grade = RARITY_ORDER.indexOf(skill.rarity);
  if (!next || grade < 0) return null;
  const total = (level) => Math.round(25 * 2 ** grade * (1.4 ** (level - 1) - 1));
  const price = total(next.level) - total(current.level);
  const cost = Math.ceil(price * (next.xp - xp) / (next.xp - current.xp));
  return {
    cost, xp, nextXp: next.xp, nextLevel: next.level, branch: branch?.id || null,
    canPay: Number.isSafeInteger(state.shards) && state.shards >= cost,
  };
}

export function trainSkill(state, data, skillId, expectedXp) {
  const skill = data.skillsById[skillId];
  const quote = getSkillTrainingQuote(state, skill);
  if (!quote || quote.xp !== expectedXp) return { ok: false, reason: 'unavailable' };
  if (!quote.canPay) return { ok: false, reason: 'insufficient_shards' };
  state.shards -= quote.cost;
  state.skillMastery ??= {};
  state.skillMastery[skill.id] = { xp: quote.nextXp, branch: quote.branch };
  const tip = quote.nextLevel === skill.mastery.branchLevel ? ' 이제 분기를 골라 봐!' : '';
  return { ok: true, gem: { mood: 'happy', text: `[${skill.name}] 숙련 Lv.${quote.nextLevel} 달성!${tip}` } };
}

// Called after a successful cast, once even for multi-hit skills.
export function gainSkillMastery(state, skill) {
  if (!skill?.mastery || !state.unlockedSkills?.includes(skill.id)) return null;
  const { xp, next, branch } = getSkillMastery(state, skill);
  if (!next) return null;
  const updated = Math.min(xp + skill.mastery.xpPerCast, skill.mastery.levels.at(-1).xp);
  state.skillMastery ??= {};
  state.skillMastery[skill.id] = { xp: updated, branch: branch?.id || null };
  return updated >= next.xp ? next.level : null;
}

export function resolveSkill(state, skill, combat = null, data = null) {
  if (!skill?.mastery) return skill;
  if (skill.masteryLevel != null && !data) return skill;
  const base = data?.skillsById?.[skill.id] || skill;
  const { current, branch } = getSkillMastery(state, base);
  const previous = data?.skillsById?.[combat?.lastSkillId];
  const comboActive = Boolean(base.combo && previous?.comboTags?.includes(base.combo.requiresTag));
  const resolved = { ...base, masteryLevel: current.level, masteryBranch: branch?.id || null, comboActive };
  // Each row describes the entire bonus at that level, not increments.
  for (const modifier of [current.bonus, current.branches?.[branch?.id], comboActive && base.combo.bonus]) {
    if (!modifier) continue;
    for (const [field, value] of Object.entries(modifier)) {
      resolved[field] = Number((resolved[field] + value).toFixed(6));
    }
  }
  return resolved;
}
