import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState } from '../src/engine/state.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { bloodChantQuote } from '../src/engine/bloodChant.js';
import {
  createCombatSession, checkCombatEnd, endPlayerTurn, getEffectiveSkillCost, grantBonusAp,
  previewPlayerSkillEffect, toggleBloodChant, useCombatSkill,
} from '../src/engine/combat.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { getSkillTrainingQuote, trainSkill } from '../src/engine/skillMastery.js';
import { codexWeakness, getCodexMasteryBonus } from '../src/engine/codex.js';
import { renderCombatView } from '../src/ui/renderCombat.js';
import { renderCodexView } from '../src/ui/renderCodex.js';

const data = await loadGameData();
const initial = createLegacyState(data);
const fresh = () => structuredClone(initial);
const fight = (state = fresh(), rng = () => 0.99) =>
  createCombatSession({ state, data, mobId:'goblin_raider', rng });
const preview = (ctx, id) => previewPlayerSkillEffect(ctx.state, ctx.combat, id, data);
function render(ctx) {
  const box = { innerHTML:'', querySelectorAll:()=>[] };
  renderCombatView(box, ctx);
  return box.innerHTML;
}

test('혈액 영창 · self_curse, focus, shield, base-MP override, AP cap, damage, stance and bridge', () => {
  const ctx = fight();
  const { state, combat, bus } = ctx;
  state.mp = 0;
  combat.shield = 25;
  combat.guardFocus = true;
  let self = 0;
  bus.on('onSelfDamage', ({ amount, sourceType }) => {
    self++;
    assert.equal(amount, 13);
    assert.equal(sourceType, 'self_curse');
    assert.equal(grantBonusAp(ctx, 'test'), 0);
  });
  assert.equal(preview(ctx, 'bolt').reason, 'cost');
  assert.equal(toggleBloodChant(ctx).active, true);
  const before = JSON.stringify([state,combat]);
  const p = preview(ctx, 'bolt');
  assert.deepEqual(preview(ctx,'bolt'),p);
  assert.match(render(ctx),/data-action="toggle-blood-chant"\s+aria-pressed="true"/);
  assert.equal(JSON.stringify([state,combat]),before);
  assert.equal(self,0);
  assert.ok(p.ok);
  assert.equal(p.cost.ap, 1);
  assert.equal(p.cost.mp, 0);
  assert.equal(p.selfDamage, 13);
  assert.equal(p.calcAfter, 35);
  assert.equal(p.tactic.points, Math.round((5 + 27) * 1.3));
  assert.equal(p.combo.name, '조준 사격');
  assert.ok(p.combo.bridge && p.combo.cannotMiss);
  assert.ok(Math.abs(p.combo.crit - 0.3) < 1e-8);
  assert.equal(p.mainDamage, 28);
  const result = useCombatSkill(ctx,'bolt');
  assert.ok(result.ok && result.bloodChant);
  assert.equal(self, 1);
  assert.equal(state.hp, p.playerHpAfter);
  assert.equal(state.mp, p.mpAfter);
  assert.equal(combat.enemy.hp, p.enemyHpAfter);
  assert.equal(combat.calcGauge, p.calcAfter);
  assert.equal(combat.shield, 25);
  assert.equal(combat.tactics.posture, p.tactic.points);
  assert.equal(combat.guardFocus, true);
  assert.equal(combat.disruptedTurns, 0);
  assert.equal(combat.externalHpDamageTaken, 0);
  assert.equal(combat.ap, 1);
  assert.equal(combat.bloodChantActive, false);
  assert.equal(combat.bloodChantUses, 1);
  assert.equal(toggleBloodChant(ctx).reason, 'chant_spent');
  endPlayerTurn(ctx);
  assert.equal(toggleBloodChant(ctx).reason, 'chant_spent');
  assert.ok(toggleBloodChant(fight(state)).ok);
});

test('혈액 영창 · 15% boundary confirms the same skill only, cancellation and turn end expire reservations', () => {
  const ctx = fight();
  const { state, combat } = ctx;
  state.hp = 25;
  assert.ok(toggleBloodChant(ctx).active);
  const p = preview(ctx,'bolt');
  assert.equal(p.playerHpAfter,12);
  assert.ok(p.cost.chant.needsConfirmation);
  assert.equal(useCombatSkill(ctx,'bolt').reason,'chant_confirm');
  assert.equal(useCombatSkill(ctx,'blade').reason,'chant_confirm');
  assert.equal(useCombatSkill(ctx,'bolt').reason,'chant_confirm');
  assert.equal(state.hp,25);
  assert.equal(state.mp,55);
  assert.equal(combat.castSeq,0);
  assert.equal(combat.ap,2);
  assert.equal(combat.bloodChantUses,0);
  assert.match(render(ctx), /다시 눌러 확정/);
  assert.equal(toggleBloodChant(ctx).active,false);
  assert.equal(toggleBloodChant(ctx).active,true);
  assert.equal(useCombatSkill(ctx,'bolt').reason,'chant_confirm');
  assert.ok(useCombatSkill(ctx,'bolt').ok);
  assert.equal(state.hp,12);
  const safe = fight();
  safe.state.hp = 26;
  toggleBloodChant(safe);
  assert.ok(useCombatSkill(safe,'bolt').ok);
  const hold = fight();
  toggleBloodChant(hold);
  endPlayerTurn(hold,{hold:true});
  assert.equal(hold.combat.bloodChantActive,false);
  assert.equal(hold.combat.bloodChantUses,0);
  assert.equal(hold.combat.bloodChantConfirm,null);
  assert.equal(toggleBloodChant(hold).active,true);
});

test('혈액 영창 · rejects lethal cost and illegal or disabled casts without payment', () => {
  const ctx = fight();
  const { state, combat } = ctx;
  state.hp = 13;
  assert.equal(toggleBloodChant(ctx).reason,'chant_hp');
  state.hp = 14;
  assert.ok(toggleBloodChant(ctx).ok);
  combat.frozenSkillId = 'blade';
  combat.playerSilenced = true;
  state.equippedSkills = ['blade','bolt','shield','sk_ground_wire'];
  for (const [id, reason] of [['bolt','silenced'],['blade','frozen'],['shield','chant_skill']]) {
    assert.equal(preview(ctx,id).reason,reason);
    assert.equal(useCombatSkill(ctx,id).reason,reason);
  }
  combat.playerSilenced = false;
  assert.equal(useCombatSkill(ctx,'sk_ground_wire').reason,'chant_skill');
  combat.ap = 0;
  assert.equal(useCombatSkill(ctx,'bolt').reason,'cost');
  combat.ap = 2;
  assert.equal(state.hp,14);
  assert.equal(combat.bloodChantUses,0);
  assert.equal(useCombatSkill(ctx,'bolt').reason,'chant_confirm');
  assert.ok(useCombatSkill(ctx,'bolt').ok);
  assert.equal(state.hp,1);
});

test('혈액 영창 · preserves existing combo repeats, forbids crit refunds, caps joint overclock', () => {
  const ctx = fight(fresh(), () => 0);
  const { combat } = ctx;
  combat.lastComboId = 'arcane_physical';
  combat.lastSkillId = 'bolt';
  toggleBloodChant(ctx);
  const p = preview(ctx,'blade');
  assert.equal(p.combo.bridge,false);
  assert.equal(p.combo.half,true);
  assert.equal(p.combo.crit,0.25 * 1.5 * 0.5);
  const hp = combat.enemy.hp;
  assert.ok(useCombatSkill(ctx,'blade').ok);
  assert.equal(hp - combat.enemy.hp,p.critCase.totalDamage);
  assert.equal(combat.ap,1);
  assert.equal(combat.bonusApGranted,0);
  const s = fresh();
  s.inventoryGear.find(g=>g.uid===s.equipped.weapon).id='staff_zero_point';
  const st = getEffectiveStats(s,data);
  const oc = fight(s);
  oc.combat.calcGauge = 100;
  Object.assign(oc.combat.enemy,{def:0, hp:1000, maxHp:1000});
  toggleBloodChant(oc);
  const over = preview(oc,'bolt');
  assert.ok(over.isOverclock);
  assert.equal(over.mainDamage,Math.round(st.atk * 2.25));
  assert.equal(over.calcAfter,15);
  useCombatSkill(oc,'bolt');
  assert.equal(oc.combat.calcGauge,15);
  assert.equal(oc.combat.enemy.hp,over.enemyHpAfter);
});

test('혈액 영창 · all 56 spells use original MP eligibility and share exact execution previews', () => {
  for (const sk of Object.values(data.skillsById)) {
    const ctx = fight();
    const {state,combat}=ctx;
    state.equippedSkills=['bolt',sk.id];
    Object.assign(combat.enemy,{hp:5000,maxHp:5000});
    assert.ok(toggleBloodChant(ctx).ok);
    const cost = getEffectiveSkillCost(state,combat,sk,data);
    const p = preview(ctx,sk.id);
    const eligible = ['physical','magic'].includes(sk.kind) && sk.mp >= 1;
    assert.equal(p.ok,eligible,sk.id);
    if (!eligible) continue;
    assert.equal(cost.mp,0);
    assert.equal(cost.ap,sk.ap);
    assert.ok(p.combo, sk.id);
    const result = useCombatSkill(ctx,sk.id);
    assert.ok(result.ok,sk.id);
    assert.equal(state.hp,p.playerHpAfter,sk.id);
    assert.equal(state.mp,p.mpAfter,sk.id);
    assert.equal(combat.enemy.hp,p.enemyHpAfter,sk.id);
    assert.equal(combat.tactics.posture,p.tactic.posture,sk.id);
    assert.equal(combat.calcGauge,p.calcAfter,sk.id);
    assert.equal(combat.bloodChantUses,1,sk.id);
  }
});

test('도서관 · HP percentage, minimum charge, training discount and fractional XP between battles', () => {
  const state = fresh();
  state.shards = 150;
  const sk = data.skillsById.bolt;
  assert.equal(getSkillTrainingQuote(state,sk).cost,10);
  state.townUpgrades.library = 1;
  assert.equal(getSkillTrainingQuote(state,sk).cost,9);
  state.townUpgrades.library = 4;
  assert.equal(getSkillTrainingQuote(state,sk).cost,8);
  const q = bloodChantQuote(state, fight(state).combat, data);
  assert.equal(q.hp,12);
  assert.equal(q.pct,15);
  assert.ok(trainSkill(state,data,sk.id,0).ok);
  assert.equal(state.shards,142);
  for (const [level, pct, count] of [[1,15,7],[5,30,4]]) {
    const campaign = fresh();
    campaign.townUpgrades.library = level;
    campaign.inDungeon = true;
    for (let i = 1; i <= count; i++) {
      const ctx = fight(campaign);
      campaign.mp = 50;
      assert.ok(useCombatSkill(ctx,'bolt').ok);
      assert.equal(campaign.skillMastery.bolt.xp, i + Math.floor((i-1)*pct/100));
      ctx.combat.enemy.hp = 0;
      checkCombatEnd(ctx);
      checkCombatEnd(ctx);
      assert.equal(campaign.skillMastery.bolt.xp, i + Math.floor(i*pct/100));
      assert.equal(campaign.skillMastery.bolt.credit || 0,i*pct%100);
    }
    const saved = decodeSaveCode(encodeSaveCode(campaign), data);
    assert.deepEqual(saved.skillMastery.bolt, campaign.skillMastery.bolt);
  }
});

test('도서관 · weakness reveal advances exactly one kill and never unlocks damage tiers', () => {
  const s = fresh();
  const mob = data.monstersById.goblin_raider;
  s.codexTab = 'monsters';
  s.codex.seenMobs[mob.id] = {encounters:2,kills:2};
  const box = {innerHTML:'',querySelectorAll:()=>[]};
  assert.equal(codexWeakness(s,mob).answers.length,0);
  renderCodexView(box,s,data);
  assert.match(box.innerHTML,/약점 공개까지 1회 처치/);
  s.townUpgrades.library = 4;
  assert.deepEqual(codexWeakness(s,mob).answers,['magic','burst','defense']);
  renderCodexView(box,s,data);
  assert.match(box.innerHTML,/기본 예고 순서 1 AP 마법 → 2 AP 마법 → 방어/);
  assert.equal(getCodexMasteryBonus(s,data,mob.id),0);
  assert.equal(codexWeakness(s,data.monstersById.mirror_warden).required,1);
});
