/** Tactical expeditions: bind the balance pack to the same monster records used by combat and codex. */
import { createSeededRng } from './mapGenerator.js';

const BOSS_TIERS = ['수문장', '최종 보스'];
export const RESPONSE_NAMES = Object.freeze({ magic: '1 AP 마법', physical: '물리', defense: '방어', burst: '2 AP 마법' });
export function responseForMove(move, reflect = false) {
  const answer = move.answer ?? (move.dmg >= 35 ? 'defense' : move.shield ? 'physical' : 'magic');
  return reflect && ['magic', 'burst'].includes(answer) ? 'physical' : answer;
}

const ANSWERS = ['defense', 'physical', 'magic', 'burst'];

function validateMonster(mob, rules, conditions) {
  const validMove = (move) => move?.label && Number.isFinite(move.dmg) && ANSWERS.includes(move.answer);
  if (!rules.posture[mob.tier] || !mob.pattern?.length || !mob.pattern.every(validMove) ||
      !mob.reactions?.every((r) => conditions[r.when] && r.cooldown >= 1 && validMove(r.intent))) {
    throw new Error('전술 패턴 오류 · ' + mob.id);
  }
}

export function integrateTactics(data, pack, patch, rules) {
  data.tacticalRules = rules;
  data.tacticalConditions = pack.conditions;
  data.tacticalVariants = {};
  for (const [id, extra] of Object.entries(patch.additions)) {
    const mob = data.monstersById[id];
    if (!mob || extra.answers.length !== mob.pattern.length) throw new Error('예고 불일치 · ' + id);
    mob.pattern = mob.pattern.map((move, index) => ({ ...move, answer: extra.answers[index] }));
    mob.reactions = extra.reactions.map((r) => {
      const { copyPatternIndex, ...intent } = r.intent;
      return { ...r, intent: { ...mob.pattern[copyPatternIndex], ...intent } };
    });
    validateMonster(mob, rules, pack.conditions);
  }
  for (const m of pack.monsters) {
    const floor = data.floors[m.floorId];
    const base = floor?.monstersById[m.baseId];
    if (!base || base.tier !== m.tier || data.monstersById[m.id]) throw new Error('변종 연결 오류 · ' + m.id);
    const mob = { ...m, codexFloor: m.floorId };
    validateMonster(mob, rules, pack.conditions);
    floor.monsters.push(mob);
    floor.monstersById[m.id] = mob;
    data.allMonsters.push(mob);
    data.monstersById[m.id] = mob;
    (data.tacticalVariants[m.baseId] ??= []).push(mob);
  }
}

// No shared RNG gets consumed on entering, declining or revisiting the same room.
export function roomMonster(state, data, layout, x, y, baseId) {
  const variants = data.tacticalVariants?.[baseId];
  if (!variants?.length || variants[0].floorId !== layout.floorId) return baseId;
  const rng = createSeededRng(layout.seed ^ Math.imul(1 + x + y * layout.width, 0x45d9f3b));
  const index = Math.floor(rng() * (1 + variants.length));
  return index === 0 ? baseId : variants[index - 1].id;
}

export function createTactics(state, data, mob, floorId) {
  const rules = data.tacticalRules;
  const boss = BOSS_TIERS.includes(mob.tier);
  return {
    rules,
    reactions: mob.reactions ?? [],
    ready: [],
    cursor: 0,
    posture: 0,
    threshold: mob.poise ?? rules.posture[mob.tier] ?? rules.posture.일반,
    counterPower: boss ? rules.counterPower[data.floorOrder.indexOf(floorId)] ?? 1 : 1,
    lastId: null, lastKind: null, repeats: 0, defended: 0, unguarded: 0,
    guarded: false, answered: false, exposed: false,
  };
}

// Only this function selects a telegraph. Reaction turns pause the pattern cursor.
export function beginTacticalTurn(combat, state, maxMp) {
  const { tactics: t, enemy, turn } = combat;
  if (!t) return;
  if (turn > 1) {
    t.defended = t.guarded ? t.defended + 1 : 0;
    t.unguarded = t.guarded ? 0 : t.unguarded + 1;
  }
  const conditions = {
    repeat: t.repeats >= 2 && !!t.lastKind,
    unguarded: t.unguarded >= 2,
    turtling: t.defended >= 2,
    low_hp: enemy.hp <= enemy.maxHp * 0.4,
    high_calc: combat.calcGauge >= 70,
    magic_last: t.lastKind === 'magic',
    physical_last: t.lastKind === 'physical',
    low_mp: state.mp <= maxMp * 0.25,
    after_break: t.exposed,
    poisoned: combat.playerPoison > 0,
  };
  const index = t.reactions.findIndex((r, i) => conditions[r.when] && turn >= (t.ready[i] ?? 1));
  if (index >= 0) {
    const r = t.reactions[index];
    t.reason = r.when;
    t.ready[index] = turn + r.cooldown + 1;
    t.move = r.intent;
  } else {
    t.reason = null;
    enemy.turnIdx = t.cursor++;
    if (combat.chaser?.counter.pierceRatioReducePct) {
      enemy.turnIdx = turn % 2 === 0 ? 1 : (turn % 4 === 1 ? 0 : 2);
    }
    t.move = enemy.pattern[enemy.turnIdx % enemy.pattern.length];
  }
  // Ambushes and EX use the original pattern without a hand-authored answer.
  t.answer = responseForMove(t.move, enemy.reflect);
  t.lastKind = null;
  t.guarded = false;
  t.answered = false;
}

// A base skill's role also accepts learned skills of that type. Multi-AP spells
// keep their own response channel even after an AP discount. Support is neutral.
export function planTacticalCast(combat, skill) {
  const t = combat.tactics;
  if (!t || skill.kind === 'utility') return null;
  const guard = skill.kind === 'defense';
  const repeats = t.lastId === skill.id ? t.repeats + 1 : 1;
  const scale = t.rules.repeatPower;
  const fatigue = !guard && combat.contracts.includes('fatigue')
    ? scale[Math.min(repeats, scale.length) - 1] : 1;
  const role = skill.kind === 'magic' && skill.ap >= 2 ? 'burst' : skill.kind;
  const responds = !t.answered && role === t.answer;
  const breakPower = combat.chaser?.counter.deferCoreCycleThisTurn ? 1.35 : t.rules.breakPower;
  const power = guard ? 1 : fatigue * (t.exposed ? breakPower : 1)
    * (t.answered || responds ? t.counterPower : 1);
  const points = (guard ? 0 : skill.ap * t.rules.perAttackAP) + (responds ? t.rules.correctBonus : 0);
  return { guard, repeats, fatigue, responds, power, points };
}

export function finishTacticalCast(ctx, skill, plan, landed) {
  const { combat, addLog } = ctx;
  const t = combat.tactics;
  if (t && (!plan || plan.guard)) {
    t.lastId = null;
    t.lastKind = null;
    t.repeats = 0;
  }
  if (!plan) return;
  if (plan.guard) {
    t.guarded = true;
  } else {
    t.lastId = skill.id;
    t.lastKind = skill.kind;
    t.repeats = plan.repeats;
    if (plan.fatigue < 1) addLog(combat, '반복 피로 · 위력 ' + Math.round(100 * plan.fatigue) + '%', 'c-amber');
    if (!landed) return;
  }
  if (plan.responds) {
    t.answered = true;
    addLog(combat, '대응 성공 · 예고 피해 ' + Math.round(100 * t.rules.counterDamageTaken) + '%', 'c-cyan');
  }
  const previous = t.posture;
  t.posture = Math.min(t.threshold, t.posture + plan.points);
  if (previous < t.threshold && t.posture === t.threshold) {
    addLog(combat, '자세 붕괴 · 턴 종료 시 예고 취소!', 'c-gold');
  }
  return { ...plan, points: t.posture - previous, posture: t.posture, breaks: t.posture === t.threshold };
}

// Do not mutate a shared monster record. Field effects and forced attacks still
// resolve in the original turn pipeline, even when the regular intent is lost.
export function scaleTacticalIntent(combat, intent) {
  const t = combat.tactics;
  if (!t) return intent;
  if (t.posture >= t.threshold) return { type: 'stagger', dmg: 0, label: '자세 붕괴 · 예고 취소' };
  return intent;
}

// Scale after all variable damage (poison, stored charge, sever, copied AP)
// has been assembled. Keep independent forced attacks and field ticks intact.
export function scaleTelegraph(combat, damage) {
  const t = combat.tactics;
  return t?.answered && damage > 0
    ? Math.max(1, Math.round(damage * t.rules.counterDamageTaken)) : damage;
}

export function resolveTacticalBreak(ctx, maxMp) {
  const { combat, state, addLog } = ctx;
  const t = combat.tactics;
  if (!t) return;
  t.exposed = t.posture >= t.threshold;
  if (!t.exposed) return;
  // Keep the full gauge until the enemy's intent is computed.
  const mpGain = Math.min(t.rules.breakMP, maxMp - state.mp);
  state.mp += mpGain;
  addLog(combat, '자세 붕괴 · MP +' + mpGain + ' · 다음 턴 위력 ×' + (combat.chaser?.counter.deferCoreCycleThisTurn ? 1.35 : t.rules.breakPower), 'c-gold');
}
