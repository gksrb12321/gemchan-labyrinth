/** A reservation belongs to the encounter, never the save. Attempts and previews
 * use the same quote. Only a paid cast consumes the one-use charge. */
import { getEffectiveStats } from './stats.js';
import { townEffects } from './town.js';

export function bloodChantQuote(state, combat, data, skill = null) {
  const rules = data?.stage9Pack?.bloodChant;
  if (!rules?.enabled || !combat || combat.resolved || state.hp <= 0 || combat.enemy.hp <= 0) return null;
  const { cost, limits, uiBinding } = rules;
  const maxHp = getEffectiveStats(state, data).maxHp;
  const reduction = townEffects(state, 'library').bloodChantHpRatioReducePct || 0;
  const pct = Math.max(Math.round(100 * cost.minHpCostRatioFloor),
    Math.round(100 * cost.hpCostMaxHpRatio) - reduction);
  const hp = Math.max(cost.minFlatHpCost, Math.ceil(maxHp * pct / 100));
  const remaining = state.hp - hp;
  const eligible = s => s && limits.eligibleSkillKinds.includes(s.kind) && s.mp >= limits.requireBaseMpAtLeast;
  const hasAttack = skill ? eligible(data.skillsById[skill.id])
    : state.equippedSkills.some(id => eligible(data.skillsById[id]));
  const used = combat.bloodChantUses >= limits.maxUsesPerCombat ||
    (combat.bloodChantTurn === combat.turn && limits.maxUsesPerTurn === 1);
  let reason = null;
  if (used) reason = 'chant_spent';
  else if (!limits.usableDuringHold && combat.heldAction) reason = 'chant_hold';
  else if (!hasAttack) reason = 'chant_skill';
  else if (remaining < cost.minRemainingHpAfterCast) reason = 'chant_hp';
  const critical = remaining <= maxHp * uiBinding.criticalHpRatioAfterCast;
  const danger = remaining <= maxHp * uiBinding.dangerHpRatioAfterCast;
  const needsConfirmation = critical && uiBinding.requireSecondTapBelowCriticalHp;
  // The first tap cannot authorize a different spell, turn, or changed cost.
  const key = skill && [combat.turn, combat.castSeq, combat.ap, state.hp, hp, skill.id].join('|');
  return {
    hp, remaining, pct, danger, critical, used, reason, needsConfirmation,
    confirmed: Boolean(key && combat.bloodChantConfirm === key),
    active: !!combat.bloodChantActive, key,
  };
}

export function chantBlocked(ctx, reason) {
  const lines = ctx.data.stage9Pack.bloodChant.gemDialogues;
  const text = {
    chant_skill: lines.blockedIneligibleSkill, chant_hp: lines.blockedLowHp,
    chant_spent: lines.blockedLimitReached, chant_hold: '보류 중에는 영창할 수 없어!',
  }[reason];
  if (text) ctx.emitGem('panic', text);
  return { ok: false, reason };
}

export function toggleBloodChant(ctx) {
  const { state, combat, data, emitGem } = ctx;
  const q = bloodChantQuote(state, combat, data);
  if (!q) return { ok: false, reason: 'inactive' };
  combat.bloodChantConfirm = null;
  if (q.active) {
    combat.bloodChantActive = false;
    emitGem('smug', '혈액 영창을 취소했어. 이번엔 MP로 시전할게!');
    return { ok: true, active: false };
  }
  if (q.reason) return chantBlocked(ctx, q.reason);
  combat.bloodChantActive = true;
  const lines = data.stage9Pack.bloodChant.gemDialogues;
  const message = q.critical ? '위험! 공격 스킬을 두 번 눌러야 발동해.' :
    q.danger ? lines.toggleOnDanger : lines.toggleOnSafe.replace('16%', q.pct + '%');
  emitGem(q.danger ? 'panic' : 'overclock', '혈액 영창 · HP ' + state.hp + ' → ' + q.remaining + ' · ' + message);
  return { ok: true, active: true };
}
