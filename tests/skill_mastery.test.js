import { townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { encodeSaveCode, decodeSaveCode, migrateSaveState } from '../src/engine/save.js';
import { getStatInspectionData } from '../src/engine/stats.js';
import { takeBook } from '../src/engine/books.js';
import { learnSkill, equipSkillToSlot, useSkillBook } from '../src/engine/library.js';
import { createCombatSession, endPlayerTurn, getEffectiveSkillCost, previewPlayerSkillEffect, useCombatSkill } from '../src/engine/combat.js';
import { getSkillMastery, getSkillTrainingQuote, resolveSkill, selectSkillBranch, trainSkill } from '../src/engine/skillMastery.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { filterSkills, setSkillFilter } from '../src/ui/skillFilters.js';

const data = await loadGameData();
const all = data.skills.filter((skill) => skill.combo);
const fire = 'sk_cinder_wick';
const spore = 'sk_moss_spore';
const ice = 'sk_sleet_shard';
const fresh = () => Object.assign(createTownParty(data), { lv: 16, shards: 5000 });
const setup = (...ids) => {
  const state = fresh();
  ids.forEach((id, i) => {
    takeBook(state, data.skillsById[id]);
    assert.ok(useSkillBook(state, data, id).ok);
    assert.ok(equipSkillToSlot(state, data, i, id).ok);
  });
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
  Object.assign(ctx.combat.enemy, { hp: 9999, maxHp: 9999 });
  return ctx;
};

test('Each expansion skill has a reachable partner and additive, interchangeable branches at all levels', () => {
  assert.equal(all.length, 40);
  for (const skill of all) {
    const state = fresh();
    state.lv = skill.reqLv - 1;
    assert.equal(learnSkill(state, data, skill.id).reason, skill.requiresSkillBook ? 'use_skill_book' : 'level_too_low');
    state.lv += 1;
    const shards = state.shards;
    if (skill.requiresSkillBook) {
      assert.equal(learnSkill(state, data, skill.id).reason, 'use_skill_book');
      takeBook(state, skill);
      assert.ok(useSkillBook(state, data, skill.id).ok);
    } else assert.ok(learnSkill(state, data, skill.id).ok);
    assert.equal(state.shards, shards - skill.learnCostShards);
    const partner = all.find((other) => other.id !== skill.id &&
      other.comboTags.includes(skill.combo.requiresTag) && other.reqLv <= state.lv);
    assert.ok(partner, skill.name);
    const { mastery } = skill;
    assert.equal(mastery.levels.length, 10);
    assert.equal(mastery.modifierMode, 'add_to_base');
    assert.equal(mastery.branches.length, 2);
    for (const step of mastery.levels) {
      state.skillMastery = { [skill.id]: { xp: step.xp, branch: null } };
      for (const branch of mastery.branches) {
        const chosen = selectSkillBranch(state, data, skill.id, branch.id);
        assert.equal(chosen.ok, step.level >= mastery.branchLevel);
        const active = { lastSkillId: partner.id };
        const resolved = resolveSkill(state, skill, active, data);
        assert.equal(resolved.masteryLevel, step.level);
        assert.ok(resolved.comboActive);
        assert.deepEqual(resolveSkill(state, resolved, active, data), resolved);
        const path = step.branches?.[branch.id] || {};
        const bonus = skill.combo.bonus;
        for (const key of Object.keys({ ...step.bonus, ...path, ...bonus })) {
          const expected = skill[key] + (step.bonus[key] || 0) + (path[key] || 0) + (bonus[key] || 0);
          assert.ok(Number.isFinite(resolved[key]) && Math.abs(expected - resolved[key]) < 1e-8, `${skill.id} ${key}`);
        }
        assert.ok(resolved.mp >= 0);
      }
    }
  }
});

test('Every new skill at max mastery resolves its combo and matches a live cast in the preview', () => {
  assert.equal(all.length, 40);
  for (const skill of all) {
    const ctx = setup(skill.id);
    const { state, combat } = ctx;
    state.skillMastery = { [skill.id]: { xp: skill.mastery.levels.at(-1).xp, branch: 'B' } };
    const partner = all.find((other) => other.id !== skill.id && other.comboTags.includes(skill.combo.requiresTag));
    combat.lastSkillId = partner.id;
    Object.assign(combat, { playerPoison: 3, playerChill: 3, shield: 15, calcGauge: 30 });
    Object.assign(combat.enemy, { poison: 3, shield: 5, calcGauge: 60 });
    const initial = JSON.stringify({ state, combat });
    const prediction = previewPlayerSkillEffect(state, combat, skill, data);
    assert.equal(JSON.stringify({ state, combat }), initial);
    assert.ok(prediction.ok, skill.name);
    assert.ok(prediction.notes.some((note) => note.includes(skill.combo.desc)), skill.name);
    assert.ok(useCombatSkill(ctx, skill.id).ok, skill.name);
    for (const [value, predicted] of [
      [state.mp, prediction.mpAfter], [combat.calcGauge, prediction.calcAfter],
      [combat.enemy.hp, prediction.enemyHpAfter], [combat.shield, prediction.shieldAfter],
      [combat.enemy.shield, prediction.enemyShieldAfter], [combat.enemy.poison, prediction.enemyPoisonAfter],
      [combat.enemy.burn, prediction.enemyBurnAfter],
    ]) assert.equal(value, predicted, skill.name);
    assert.equal(state.skillMastery[skill.id].xp, skill.mastery.levels.at(-1).xp);
  }
});

test('Multi-hit casts grant one XP each. Free previews, failed casts and items leave the previous spell intact', () => {
  const ctx = setup(ice, spore, fire);
  ctx.state.inDungeon = true;
  const { state, combat } = ctx;
  assert.ok(useCombatSkill(ctx, ice).ok);
  assert.equal(state.skillMastery[ice].xp, 1);
  assert.ok(useCombatSkill(ctx, spore).ok);
  assert.equal(combat.lastSkillId, spore);
  assert.ok(!useCombatSkill(ctx, fire).ok);
  assert.equal(state.skillMastery[fire], undefined);
  endPlayerTurn(ctx);
  assert.ok(useCombatSkill(ctx, 'potion').ok);
  assert.equal(combat.lastSkillId, spore);
  const active = resolveSkill(state, data.skillsById[fire], combat, data);
  assert.ok(active.comboActive);
  assert.equal(active.atkRatio, 0.89);
  previewPlayerSkillEffect(state, combat, fire, data);
  assert.equal(state.skillMastery[fire], undefined);
  assert.ok(useCombatSkill(ctx, fire).ok);
  assert.equal(state.skillMastery[fire].xp, 1);
  assert.equal(resolveSkill(state, data.skillsById[fire], combat, data).comboActive, false);
  assert.equal(data.skillsById[fire].atkRatio, 0.81);
});

test('Branch choice affects the next cast, MP availability, library and stats, and survives save migration', () => {
  const { state, combat } = setup(fire);
  state.skillMastery = { [fire]: { xp: 54 } };
  state.inDungeon = true;
  assert.equal(selectSkillBranch(state, data, fire, 'A').reason, 'in_dungeon');
  state.inDungeon = false;
  assert.equal(selectSkillBranch(state, data, fire, 'Z').reason, 'invalid_branch');
  assert.equal(selectSkillBranch(state, data, ice, 'A').reason, 'not_unlocked');
  assert.ok(selectSkillBranch(state, data, fire, 'A').ok);
  assert.equal(resolveSkill(state, data.skillsById[fire]).atkRatio, 0.93);
  assert.ok(selectSkillBranch(state, data, fire, 'B').ok);
  const saved = townState(decodeSaveCode(encodeSaveCode(state), data),data);
  assert.deepEqual(saved.skillMastery, { [fire]: { xp: 54, branch: 'B' } });
  const skill = data.skillsById[fire];
  assert.equal(getSkillMastery(saved, skill).current.level, 10);
  assert.equal(resolveSkill(saved, skill).atkRatio, 0.85);
  assert.equal(getEffectiveSkillCost(saved, combat, skill, data).mp, 4);
  saved.mp = 4;
  assert.ok(previewPlayerSkillEffect(saved, combat, fire, data).ok);
  const impacts = getStatInspectionData(saved, data).byStat.maxMp.impacts;
  assert.ok(impacts.some((item) => item.skillId === fire && item.text.includes('MP 4')));
  Object.assign(saved, { townFacility: 'library', selectedLibrarySkillId: fire, librarySkillDetail: true });
  const box = {};
  renderTownView(box, saved, data);
  assert.match(box.innerHTML, /숙련 Lv.10/);
  assert.match(box.innerHTML, /data-action="skill-branch"/);
  assert.match(box.innerHTML, /✓ 회수선/);
  assert.match(box.innerHTML, /이끼 포자 → 도화선/);
  const broken = { ...state, ...state.party[0], saveVersion:9, rulesRevision:'R1', skillMastery: { [ice]: { xp: 99 }, fake: {}, [fire]: { xp: 888, branch: 'Z' } } };
  assert.deepEqual(migrateSaveState(broken, data).party[0].skillMastery, { [fire]: { xp: 54, branch: null } });
});

test('Shard training prorates remaining XP and matches all six grade budgets without double charging', () => {
  const budgets = {
    일반: [10, 71, 492], 고급: [20, 142, 983], 희귀: [40, 284, 1966],
    영웅: [80, 568, 3932], 전설: [160, 1137, 7864], 신화: [320, 2273, 15729],
  };
  for (const [rarity, costs] of Object.entries(budgets)) {
    const skill = all.find((sk) => sk.rarity === rarity);
    const state = fresh();
    assert.equal(getSkillTrainingQuote(state, skill), null);
    state.unlockedSkills.push(skill.id);
    state.shards = 20000;
    for (let level = 2; level <= 10; level++) {
      const { xp, nextLevel } = getSkillTrainingQuote(state, skill);
      assert.equal(nextLevel, level);
      assert.ok(trainSkill(state, data, skill.id, xp).ok);
      assert.ok(!trainSkill(state, data, skill.id, xp).ok);
      if ([2, 5, 10].includes(level)) assert.equal(20000 - state.shards, costs[[2, 5, 10].indexOf(level)]);
      if (level === 5) assert.ok(selectSkillBranch(state, data, skill.id, 'B').ok);
    }
    assert.equal(getSkillTrainingQuote(state, skill), null);
    assert.equal(state.skillMastery[skill.id].branch, 'B');
  }
  const { state } = setup(fire);
  state.shards = 4;
  state.skillMastery[fire] = { xp: 1, branch: null };
  assert.equal(getSkillTrainingQuote(state, data.skillsById[fire]).cost, 5);
  assert.equal(trainSkill(state, data, fire, 1).reason, 'insufficient_shards');
  state.inDungeon = true;
  assert.equal(trainSkill(state, data, fire, 1).reason, 'unavailable');
  assert.equal(state.shards, 4);
  assert.equal(state.skillMastery[fire].xp, 1);
});

test('Skill filters combine tags, elements, rarity and slots, with independent per-tab sort settings', () => {
  const { state } = setup(fire);
  state.librarySubView = 'decode';
  const decode = () => filterSkills(state, 'decode', all, data);
  for (const [field, value] of Object.entries({ elementName: '화염', ap: '2', rarity: '신화', tag: '폭발' })) {
    assert.ok(setSkillFilter(state, field, value));
  }
  assert.deepEqual(decode().skills.map((sk) => sk.id), ['sk_solar_crucible']);
  assert.equal(setSkillFilter(state, 'role', 'bogus'), false);
  assert.equal(setSkillFilter(state, 'invented', 'tag'), false);
  state.librarySubView = 'loadout';
  const owned = () => filterSkills(state, 'loadout', all, data);
  assert.ok(setSkillFilter(state, 'role', '연계 가능'));
  assert.ok(owned().skills.some((sk) => sk.id === spore));
  assert.ok(owned().skills.some((sk) => sk.id === 'sk_paper_ward'));
  // 화염 → 비전 and 화염 → 냉기 also match the elemental combo filter.
  assert.ok(owned().skills.some((sk) => sk.id === ice));
  assert.ok(setSkillFilter(state, 'role', '미장착'));
  assert.ok(setSkillFilter(state, 'sort', 'MP순'));
  const { skills } = owned();
  assert.equal(skills.length, 39);
  assert.equal(skills[0].mp, 0);
  assert.deepEqual(decode().skills.map((sk) => sk.id), ['sk_solar_crucible']);
  assert.equal(all[0].id, fire);
});
