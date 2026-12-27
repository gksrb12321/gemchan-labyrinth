/**
 * Mastery levels and combo modifiers share the same catalog fields as base
 * skills. Only XP, fractional XP credit and a branch ID are durable. Resolve every cast against the
 * current level, never against the previous cast's modified result.
 */
import { discounted, townEffects } from './town.js';
import { memberView, changed } from './party.js';
import { RARITY_ORDER } from './appraiser.js';

// The original spells keep their Lv.1 values. The same additive table format
// as the extension covers attacks, wards, both buffs, and the zero-MP spell.
export function baseSkillMastery(skill) {
  const vanguard = skill.owner === 'gptchan';
  const thresholds = skill.ap === 2 ? [0,2,4,7,11,15,20,26,33,41] : [0,2,5,9,14,20,27,35,44,54];
  const [field, label, coefficient] = skill.kind === 'defense'
    ? ['shieldDefRatio', '보호막 내구 계수', 0.18]
    : skill.nextCritBonus ? ['nextCritBonus', '다음 치명타율', 0.06]
    : skill.nextMagicBonus ? ['nextMagicBonus', '다음 마법', 0.06]
    : ['atkRatio', '타격 계수', Number((skill.atkRatio * 0.1).toFixed(3))];
  const factor = (fraction) => Number((coefficient * fraction).toFixed(3));
  const levels = thresholds.map((xp, index) => {
    const level = index + 1;
    const bonus = level === 1 ? {} : { [field]: factor(index / 18), calcGain: Math.floor(index / 2) };
    if (vanguard) delete bonus.calcGain;
    const row = { level, xp, bonus };
    if (level >= 5) {
      const rank = level >= 10 ? 3 : level >= 7 ? 2 : 1;
      const economy = skill.mp === 0 ? { mpRestore: rank }
        : rank >= 2 ? { mp: -Math.min(skill.ap, rank - 1) } : {};
      row.branches = { A: { [field]: factor(rank / 3) }, B: vanguard ? { mp: -rank } : { calcGain: rank, ...economy } };
    }
    return row;
  });
  const amount = skill.nextCritBonus ? '6%p' : skill.nextMagicBonus ? '6%' : coefficient;
  return {
    maxLevel: 10, branchLevel: 5, xpPerCast: 1, modifierMode: 'add_to_base', levels,
    branches: [
      { id: 'A', name: '정밀 조율', desc: `${label} +${amount}` },
      { id: 'B', name: '마력 순환', desc: vanguard ? 'MP 소모 −3' : `연산 +3 · ${skill.mp ? 'MP 소모 −' + skill.ap : 'MP 회수 +3'}` },
    ],
  };
}

export function getSkillMastery(state, skill) {
  const spec = skill?.mastery;
  if (!spec) return null;
  const owner = state.party?.find(m => m.id === (skill.owner ?? 'gemchan')) ?? state;
  const saved = owner.skillMastery?.[skill.id];
  const maxXp = spec.levels.at(-1).xp;
  const xp = Number.isSafeInteger(saved?.xp) ? Math.max(0, Math.min(maxXp, saved.xp)) : 0;
  const index = spec.levels.findLastIndex((entry) => entry.xp <= xp);
  const current = spec.levels[index];
  const credit = xp < maxXp && Number.isInteger(saved?.credit) && saved.credit > 0 && saved.credit < 100
    ? saved.credit : 0;
  const canChoose = current.level >= spec.branchLevel;
  const branch = canChoose && spec.branches.find((b) => b.id === saved?.branch);
  return { xp, credit, current, next: spec.levels[index + 1] || null, canChoose, branch: branch || null };
}

function masteryRecord(xp, branch, credit) {
  // Use integer hundredths so a one-XP spell still benefits from +15%.
  return credit ? { xp, branch, credit } : { xp, branch };
}

export function normalizeSkillMastery(state, data) {
  const clean = {};
  for (const id of state.unlockedSkills || []) {
    const progress = getSkillMastery(state, data?.skillsById?.[id]);
    if (progress?.xp) clean[id] = masteryRecord(progress.xp, progress.branch?.id || null, progress.credit);
  }
  state.skillMastery = clean;
}

export function selectSkillBranch(state, data, skillId, branchId) {
  if (state.party) {
    const result=selectSkillBranch(memberView(state,data.skillsById[skillId]?.owner ?? 'gemchan'),data,skillId,branchId);
    return result.ok ? changed(state,result) : result;
  }
  if (state.inDungeon) return { ok: false, reason: 'in_dungeon' };
  const skill = data.skillsById[skillId];
  if (!skill?.mastery || !state.unlockedSkills?.includes(skillId)) return { ok: false, reason: 'not_unlocked' };
  const progress = getSkillMastery(state, skill);
  if (!progress.canChoose) return { ok: false, reason: 'mastery_too_low' };
  const branch = skill.mastery.branches.find((b) => b.id === branchId);
  if (!branch) return { ok: false, reason: 'invalid_branch' };
  state.skillMastery[skillId] = masteryRecord(progress.xp, branch.id, progress.credit);
  return { ok: true, gem: { mood: 'happy', text: `[${skill.name}]에 [${branch.name}] 적용! 도서관에서 언제든 바꿀 수 있어.` } };
}

// The cumulative price matches the six grade tables at Lv.2, 5 and 10.
// Credit XP already earned in this level before charging for the remainder.
export function getSkillTrainingQuote(state, skill) {
  if (state.party) state=memberView(state,skill?.owner ?? 'gemchan');
  if (state.inDungeon || !skill?.mastery || !state.unlockedSkills?.includes(skill.id)) return null;
  const { xp, credit, current, next, branch } = getSkillMastery(state, skill);
  const grade = RARITY_ORDER.indexOf(skill.rarity);
  if (!next || grade < 0) return null;
  const total = (level) => Math.round(25 * 2 ** grade * (1.4 ** (level - 1) - 1));
  const price = total(next.level) - total(current.level);
  const baseCost = Math.ceil(price * (next.xp - xp) / (next.xp - current.xp));
  const { skillMasteryShardDiscountPct = 0, skillMasteryXpBonusPct = 0 } = townEffects(state, 'library');
  const cost = discounted(baseCost, skillMasteryShardDiscountPct);
  return {
    cost, xp, credit, skillMasteryShardDiscountPct, skillMasteryXpBonusPct, nextXp: next.xp, nextLevel: next.level, branch: branch?.id || null,
    canPay: Number.isSafeInteger(state.shards) && state.shards >= cost,
  };
}

export function trainSkill(state, data, skillId, expectedXp) {
  if (state.party) {
    const result=trainSkill(memberView(state,data.skillsById[skillId]?.owner ?? 'gemchan'),data,skillId,expectedXp);
    return result.ok ? changed(state,result) : result;
  }
  const skill = data.skillsById[skillId];
  const quote = getSkillTrainingQuote(state, skill);
  if (!quote || quote.xp !== expectedXp) return { ok: false, reason: 'unavailable' };
  if (!quote.canPay) return { ok: false, reason: 'insufficient_shards' };
  state.shards -= quote.cost;
  state.skillMastery ??= {};
  state.skillMastery[skill.id] = masteryRecord(quote.nextXp, quote.branch,
    quote.nextLevel === skill.mastery.maxLevel ? 0 : quote.credit);
  const tip = quote.nextLevel === skill.mastery.branchLevel ? ' 이제 분기를 골라 봐!' : '';
  return { ok: true, gem: { mood: 'happy', text: `[${skill.name}] 숙련 Lv.${quote.nextLevel} 달성!${tip}` } };
}

// Called after a successful cast, once even for multi-hit skills.
export function gainSkillMastery(state, skill, combat = null) {
  if (!state.inDungeon || combat?.practice || !skill?.mastery || !state.unlockedSkills?.includes(skill.id)) return null;
  const { xp, credit, next, branch } = getSkillMastery(state, skill);
  if (!next) return null;
  const max = skill.mastery.levels.at(-1).xp;
  const updated = Math.min(xp + skill.mastery.xpPerCast, max);
  const pct = townEffects(state, 'library').skillMasteryXpBonusPct || 0;
  if (combat && pct && updated < max) {
    const pending = combat.masteryBonus ??= {};
    pending[skill.id] = (pending[skill.id] || 0) + pct * (updated - xp);
  }
  state.skillMastery ??= {};
  state.skillMastery[skill.id] = masteryRecord(updated, branch?.id || null, updated < max ? credit : 0);
  return updated >= next.xp ? next.level : null;
}

// A decisive outcome settles the library bonus once. Running away or
// previewing a skill never settles it, and it cannot buff later casts mid-fight.
export function settleLibraryMastery({ state, combat, data, addLog }) {
  if (!combat.masteryBonus || !state.inDungeon || combat.practice) return;
  const pending = combat.masteryBonus;
  combat.masteryBonus = null;
  for (const [id, amount] of Object.entries(pending)) {
    const skill = data.skillsById[id];
    const progress = getSkillMastery(state, skill);
    if (!progress?.next) continue;
    const total = amount + progress.credit;
    const max = skill.mastery.levels.at(-1).xp;
    const xp = Math.min(progress.xp + Math.floor(total / 100), max);
    state.skillMastery[id] = masteryRecord(xp, progress.branch?.id || null, xp < max ? total % 100 : 0);
    const notice = xp >= progress.next.xp ? ' · 숙련 Lv.' + getSkillMastery(state, skill).current.level : '';
    addLog(combat, `도서관 복습 · ${skill.name} +${amount / 100} XP${notice}`, 'c-cyan');
  }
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
