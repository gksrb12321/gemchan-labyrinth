// Attack elements and support roles share one lookup for combat, library and previews.
export const ELEMENT_NAMES = Object.freeze({
  physical: '물리', arcane: '비전', fire: '화염', ice: '냉기', poison: '맹독',
  defense: '방어', utility: '보조',
});

export function skillElement(skill) {
  if (!skill) return null;
  if (['defense', 'utility'].includes(skill.kind)) return skill.kind;
  if (skill.element === 'lightning') return 'arcane';
  if (Object.hasOwn(ELEMENT_NAMES, skill.element)) return skill.element;
  return skill.kind === 'physical' ? 'physical' : 'arcane';
}

export const ELEMENT_COMBOS = Object.freeze([
  ['ice', 'physical', '파쇄', '냉기 전부 소모 · 중첩당 피해 +15% · 방어 30% 무시'],
  ['ice', 'arcane', '초전도', '자세 피해 2배'],
  ['fire', 'arcane', '유폭', '화상 중첩당 피해 +6% (최대 +36%)'],
  ['fire', 'ice', '급랭', '적의 다음 피해 −25% · 자세 피해 +30%'],
  ['poison', 'fire', '독연 폭발', '독 중첩 × 공격력 12% 추가 피해 · 독 절반 소모'],
  ['poison', 'physical', '상처 벌리기', '즉시 독 1턴치 추가 피해'],
  ['physical', 'poison', '깊은 상처', '독 +2'],
  ['arcane', 'physical', '감전 베기', '치명타율 +25%p'],
  ['defense', 'physical', '막고 찌르기', '남은 보호막의 35% 추가 피해'],
  ['defense', 'arcane', '공명탄', '연산 +15 · 보호막이 남아 있으면 +25'],
  ['utility', 'magic', '조준 사격', '치명타율 +20%p · 필중'],
  ['physical', 'defense', '물러서며 막기', '보호막 +25% · 다음 턴 회피 +5%p'],
].map(([from, to, name, desc]) => Object.freeze({ id: from + '_' + to, from, to, name, desc })));

export function skillCombo(previousSkill, currentSkill) {
  const from = skillElement(previousSkill);
  const to = skillElement(currentSkill);
  return ELEMENT_COMBOS.find((r) => r.from === from &&
    (r.to === to || (r.to === 'magic' && currentSkill?.kind === 'magic'))) ?? null;
}

// Snapshot stack counts before the current skill adds new ailments. A combo
// modifies one cast, even if that cast contains multiple hits or crosses turns.
export function planElementCombo(combat, data, skill, st, amp = null) {
  let combo = skillCombo(data.skillsById[combat.lastSkillId], skill);
  const bridge = !combo && !!amp?.forceComboBridge;
  if (bridge) {
    // Prefer the real previous skill. A missing link gets one compatible
    // virtual primer, never extra stacks or a second cast.
    const from = skill.kind === 'magic' ? 'utility' : {
      physical: 'arcane', arcane: 'ice', poison: 'physical', fire: 'poison', ice: 'fire',
    }[skillElement(skill)];
    combo = skillCombo({ kind: from, element: from }, skill);
  }
  if (!combo) return null;
  const half = combat.lastComboId === combo.id && (!amp || amp.preserveRepeatComboHalfPenalty);
  const k = (half ? 0.5 : 1) * (amp?.elementalComboMultiplier ?? 1);
  const { poison, burn, chill } = combat.enemy;
  const plan = { ...combo, half };
  if (amp) {
    plan.bridge = bridge;
    plan.amplification = amp.elementalComboMultiplier;
  }
  switch (combo.id) {
    case 'ice_physical':
      plan.power = 1 + 0.15 * chill * k;
      plan.pierce = 0.30 * k;
      plan.consumeChill = true;
      break;
    case 'ice_arcane': plan.posture = 1 + k; break;
    case 'fire_arcane': plan.power = 1 + Math.min(0.36, 0.06 * burn) * k; break;
    case 'fire_ice':
      plan.quench = 0.25 * k;
      plan.posture = 1 + 0.30 * k;
      break;
    case 'poison_fire':
      plan.extra = Math.round(st.atk * poison * 0.12 * k);
      plan.consumePoison = Math.ceil(poison / 2);
      break;
    case 'poison_physical': plan.extra = 4 * poison * k; break;
    case 'physical_poison': plan.poison = 2 * k; break;
    case 'arcane_physical': plan.crit = 0.25 * k; break;
    case 'defense_physical': plan.extra = Math.round(combat.shield * 0.35 * k); break;
    case 'defense_arcane': plan.calc = Math.round((combat.shield > 0 ? 25 : 15) * k); break;
    case 'utility_magic':
      plan.crit = 0.20 * k;
      plan.cannotMiss = true;
      break;
    case 'physical_defense':
      plan.shield = 1 + 0.25 * k;
      plan.nextDodge = 0.05 * k;
      break;
  }
  return plan;
}
