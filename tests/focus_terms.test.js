import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { describeSkillStatScaling, getEffectiveStats } from '../src/engine/stats.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import {
  applyPlayerDamage, createCombatSession, previewPlayerSkillEffect, useCombatSkill,
} from '../src/engine/combat.js';
import { renderCombatView } from '../src/ui/renderCombat.js';

const data = await loadGameData();

function session(state = createInitialState(data)) {
  return createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
}

function render(ctx) {
  const box = { innerHTML: '', querySelectorAll: () => [] };
  renderCombatView(box, ctx, { openPanel: 'battle' });
  return box.innerHTML;
}

test('집중 보호 is consistent across skill descriptions, scaling, previews, casts and status badges', () => {
  for (const skill of data.skills) {
    assert.equal(skill.desc.includes('집중 보호'), Boolean(skill.guardFocus), skill.id);
    if (!skill.guardFocus) continue;
    const state = createInitialState(data);
    state.equippedSkills[1] = skill.id;
    if (!state.unlockedSkills.includes(skill.id)) state.unlockedSkills.push(skill.id);
    const ctx = session(state);
    const { detailLines } = describeSkillStatScaling(skill, getEffectiveStats(state, data), data);
    assert.ok(detailLines.some((s) => s.startsWith('집중 보호')), skill.id);
    const preview = previewPlayerSkillEffect(state, ctx.combat, skill, data);
    assert.ok(preview.notes.includes('집중 보호'), skill.id);
    assert.equal(ctx.combat.guardFocus, false);
    assert.equal(useCombatSkill(ctx, skill.id).ok, true);
    assert.equal(ctx.combat.guardFocus, true);
    assert.ok(ctx.combat.log.some(({ msg }) => msg.includes(skill.name) && msg.includes('집중 보호')));
    assert.match(render(ctx), /title="집중 보호[^"]*"[^>]*>.*?집중 보호<\/span>/);
  }
});

test('집중 보호 prevents one break on direct HP damage, then 집중 끊김 is shown with the actual loss', () => {
  const ctx = session();
  const { combat } = ctx;
  useCombatSkill(ctx, 'shield');
  combat.calcGauge = 50;
  assert.equal(applyPlayerDamage(ctx, 1, 'external_attack').hpLoss, 0);
  assert.equal(combat.guardFocus, true);
  combat.shield = 0;
  for (const type of ['dot', 'self_curse', 'reflect']) {
    applyPlayerDamage(ctx, 1, type);
    assert.equal(combat.guardFocus, true);
  }
  assert.equal(applyPlayerDamage(ctx, 10, 'external_attack').concentrationBroken, false);
  assert.equal(combat.guardFocus, false);
  assert.equal(combat.calcGauge, 50);
  assert.ok(combat.log.some(({ msg }) => msg.includes('집중 보호 발동')));
  assert.equal(applyPlayerDamage(ctx, 10, 'external_attack').concentrationBroken, true);
  assert.equal(combat.calcGauge, 20);
  assert.equal(combat.disruptedTurns, 1);
  assert.ok(combat.log.some(({ msg }) => /집중 끊김.*-30/.test(msg)));
  const html = render(ctx);
  assert.match(html, /title="집중 끊김[^"]*"[^>]*>.*?집중 끊김<\/span>/);
  assert.doesNotMatch(html, /title="집중 보호|집중\s*방어|연산 붕괴|흐트러짐/);
});

test('폭주 마력 구속구 describes one 집중 끊김 cancellation separately from gauge loss', () => {
  const state = createInitialState(data);
  const gear = { id: 'restraint_runaway', uid: 'test-armor', engravings: [] };
  state.inventoryGear.push(gear);
  state.equipped.armor = gear.uid;
  assert.match(data.gearsById[gear.id].passive, /집중 끊김 1회 무효/);
  const ctx = session(state);
  ctx.combat.calcGauge = 50;
  assert.equal(applyPlayerDamage(ctx, 10, 'external_attack').concentrationBroken, false);
  assert.equal(ctx.combat.calcGauge, 35);
  assert.ok(ctx.combat.log.some(({ msg }) => /구속구.*-15.*집중 끊김 1회 무효/.test(msg)));
  assert.equal(applyPlayerDamage(ctx, 10, 'external_attack').concentrationBroken, true);
  assert.equal(ctx.combat.calcGauge, 20);
});

test('The quiz, self-curse and field descriptions agree on what cannot cause 집중 끊김', () => {
  const quiz = resolveDungeonEvent({ eventId: 'evt_whisper_statue', state: createInitialState(data), data });
  assert.match(quiz.body, /집중 끊김/);
  assert.match(quiz.choices[0].label, /자해 저주와 지속 피해.*집중 끊김.*않는다/);
  for (const floor of ['B2F', 'B3F', 'B7F']) {
    assert.match(data.floors[floor].fieldGimmick.desc, /집중 끊김 없음/);
  }
  assert.match(data.monstersById.bug_apostle.passiveDesc, /집중 끊김 없음/);
  assert.match(data.engravingsById.overload.curseDesc, /집중 끊김 없음/);
});
