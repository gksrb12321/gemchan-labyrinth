import { townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { skillCombo, skillElement, ELEMENT_COMBOS } from '../src/engine/elements.js';
import {
  createCombatSession, endPlayerTurn, previewEnemyIncomingDamage,
  previewPlayerSkillEffect, useCombatSkill,
} from '../src/engine/combat.js';
import { renderCombatView } from '../src/ui/renderCombat.js';

const data = await loadGameData();
const initial = createTownParty(data);
const ice = 'sk_sleet_shard', fire = 'sk_cinder_wick', poison = 'venom_needle';
const bolt = 'bolt', blade = 'blade', shield = 'shield', aim = 'focus_pulse';
const cases = [
  [ice, blade, '파쇄'], [ice, bolt, '초전도'], [fire, bolt, '유폭'], [fire, ice, '급랭'],
  [poison, fire, '독연 폭발'], [poison, blade, '상처 벌리기'], [blade, poison, '깊은 상처'],
  [bolt, blade, '감전 베기'], [shield, blade, '막고 찌르기'], [shield, bolt, '공명탄'],
  [aim, bolt, '조준 사격'], [blade, shield, '물러서며 막기'],
];

function fight(first, second, mobId = 'mirror_warden') {
  const state = townState(structuredClone(initial),data);
  state.equippedSkills = [first, second];
  const ctx = createCombatSession({ state, data, mobId, rng: () => 0.99 });
  assert.equal(ctx.combat.ap, 2);
  return ctx;
}

test('All 60 Gemchan skills participate in the same five attack elements or two support roles', () => {
  const skills = Object.values(data.skillsById).filter(sk=>sk.owner==='gemchan');
  assert.equal(skills.length, 60);
  assert.equal(ELEMENT_COMBOS.length, 12);
  assert.deepEqual(new Set(skills.map(skillElement)),
    new Set(['fire','ice','poison','arcane','physical','utility','defense']));
  for (const skill of skills) {
    if (skill.kind === 'defense' || skill.kind === 'utility') assert.equal(skillElement(skill), skill.kind);
    assert.ok(skills.some(s => skillCombo(s, skill) || skillCombo(skill, s)), skill.id);
    if (skill.kind === 'magic') assert.equal(skillCombo(data.skillsById[aim], skill).name, '조준 사격');
  }
  assert.equal(skillElement(data.skillsById.sk_ground_wire), 'arcane');
});

test('All twelve combinations have real effects and pure matching previews', () => {
  for (const [first, second, name] of cases) {
    const ctx = fight(first, second);
    const { state, combat } = ctx;
    const st = getEffectiveStats(state, data);
    const normal = previewPlayerSkillEffect(state, combat, second, data);
    assert.ok(useCombatSkill(ctx, first).ok, name);
    const before = JSON.stringify([state, combat]);
    const p = previewPlayerSkillEffect(state, combat, second, data);
    const box = { innerHTML: '', querySelectorAll: () => [] };
    renderCombatView(box, ctx);
    assert.ok(box.innerHTML.includes(name), name);
    assert.match(box.innerHTML, /is-combo/);
    assert.match(box.innerHTML, /data-action="glossary"/);
    assert.equal(JSON.stringify([state, combat]), before);
    const stacks = combat.enemy.poison;
    const burn = combat.enemy.burn;
    const calc = combat.calcGauge;
    const guard = combat.shield;
    const stance = combat.tactics.posture;
    const damage = previewEnemyIncomingDamage(state, data, combat).rawDmg;
    const actual = useCombatSkill(ctx, second);
    assert.equal(p.combo.name, name);
    assert.deepEqual(actual.combo, p.combo);
    assert.equal(combat.enemy.hp, p.enemyHpAfter, name);
    assert.equal(combat.enemy.chill, p.enemyChillAfter);
    assert.equal(combat.enemy.poison, p.enemyPoisonAfter);
    assert.equal(combat.shield, p.shieldAfter);
    assert.equal(combat.calcGauge, p.calcAfter);
    assert.equal(combat.ap, 0);
    switch (name) {
      case '파쇄':
        assert.equal(combat.enemy.chill, 0);
        assert.equal(p.combo.pierce, 0.30);
        assert.ok(p.mainDamage > normal.mainDamage);
        break;
      case '초전도': assert.equal(combat.tactics.posture - stance, 2 * (5 + 27)); break;
      case '유폭': assert.equal(p.combo.power, 1 + burn * 0.06); break;
      case '급랭':
        assert.equal(combat.enemy.chill, 1);
        assert.equal(combat.tactics.posture - stance, Math.round(5 * 1.3));
        assert.equal(previewEnemyIncomingDamage(state, data, combat).rawDmg, Math.round(damage * 0.75));
        endPlayerTurn(ctx);
        assert.equal(combat.quench, 0);
        break;
      case '독연 폭발':
        assert.equal(p.extraDamage, Math.round(st.atk * stacks * 0.12));
        assert.equal(combat.enemy.poison, Math.floor(stacks / 2));
        break;
      case '상처 벌리기':
        assert.equal(p.extraDamage, 4 * stacks);
        assert.equal(combat.enemy.poison, stacks);
        break;
      case '깊은 상처': assert.equal(p.poisonAdded, normal.poisonAdded + 2); break;
      case '감전 베기': assert.equal(p.critCase.critRate, normal.critCase.critRate + 0.25); break;
      case '막고 찌르기': assert.equal(p.extraDamage, Math.round(guard * 0.35)); break;
      case '공명탄': assert.equal(p.calcAfter, calc + normal.calcGain + 25); break;
      case '조준 사격':
        assert.equal(p.combo.cannotMiss, true);
        assert.equal(p.critCase.critRate, normal.critCase.critRate + data.skillsById[aim].nextCritBonus + 0.20);
        break;
      case '물러서며 막기':
        assert.equal(p.shieldGain, Math.round(normal.shieldGain * 1.25));
        assert.equal(combat.comboDodge, 0);
        endPlayerTurn(ctx);
        assert.equal(previewEnemyIncomingDamage(state, data, combat).effectiveDodge, st.dodgeChance + 0.05);
        break;
    }
  }
});

test('Combos cross turns, repeated activation is halved, and an evasion or reflection never pays out', () => {
  const ctx = fight(fire, bolt);
  assert.ok(useCombatSkill(ctx, fire).ok);
  endPlayerTurn(ctx);
  const first = useCombatSkill(ctx, bolt);
  assert.equal(first.combo.name, '유폭');
  assert.equal(first.combo.half, false);
  assert.ok(useCombatSkill(ctx, fire).ok);
  const second = previewPlayerSkillEffect(ctx.state, {...ctx.combat, ap: 1}, bolt, data);
  assert.equal(second.combo.half, true);
  assert.equal(second.combo.power, 1 + ctx.combat.enemy.burn * 0.03);
  const guard = fight(shield, bolt);
  useCombatSkill(guard, shield);
  guard.combat.enemy.reflect = true;
  assert.equal(useCombatSkill(guard, bolt).combo, null);
  assert.equal(guard.combat.lastComboId, null);
  const hound = fight(aim, bolt, 'rift_hound');
  hound.combat.turn = 2;
  assert.ok(previewPlayerSkillEffect(hound.state, hound.combat, bolt, data).conditional.some(s => s.includes('회피')));
  useCombatSkill(hound, aim);
  assert.ok(!previewPlayerSkillEffect(hound.state, hound.combat, bolt, data).conditional.some(s => s.includes('회피')));
});
