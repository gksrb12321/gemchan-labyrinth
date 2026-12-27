import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState } from '../src/engine/state.js';
import { encodeSaveCode, decodeSaveCode, migrateSaveState } from '../src/engine/legacySave.js';
import { bookInfo, canBuyLesson, FIRST_GUARDIAN_BOOK, getBindingProgress, takeBook, validateBookCatalog } from '../src/engine/books.js';
import { equipSkillToSlot, getVisibleDecodeSkills, learnSkill, tryDropSkillBook, useSkillBook } from '../src/engine/library.js';
import { getSkillMastery, getSkillTrainingQuote, resolveSkill, selectSkillBranch, trainSkill } from '../src/engine/skillMastery.js';
import { createCombatSession, previewPlayerSkillEffect, useCombatSkill } from '../src/engine/combat.js';
import { openBookIndex, renderBookTracking } from '../src/ui/bookTracking.js';
import { renderTownView } from '../src/ui/renderTown.js';

const data = await loadGameData();
const template = createLegacyState(data, { seedB1F: 17 });
const fresh = (patch = {}) => Object.assign(structuredClone(template), patch);
const library = state => {
  const box = {};
  renderTownView(box, { ...state, townFacility: 'library' }, data);
  return box.innerHTML;
};
const books = data.skills.filter(sk => !sk.unlockedByDefault);

test('Four common courses at most and a free book path for every non-starter, including the paid options', () => {
  const s = fresh({ lv: 100, shards: 1000000 });
  const paid = getVisibleDecodeSkills(s, data).skills;
  assert.deepEqual(paid.map(sk => sk.name), ['도화선', '싸락눈', '이끼 포자', '종이 결계']);
  assert.equal(books.length, 51);
  for (const sk of books) {
    assert.ok(bookInfo(sk));
    const paidOption = canBuyLesson(sk);
    assert.equal(paidOption, paid.includes(sk));
    if (paidOption) {
      assert.equal(sk.rarity, '일반');
      assert.ok(learnSkill(s, data, sk.id).ok);
    } else {
      assert.equal(sk.learnCostShards, 0);
      assert.equal(learnSkill(s, data, sk.id).reason, 'use_skill_book');
    }
    const reader = fresh({ shards: 0, gold: 0 });
    assert.equal(takeBook(reader, sk), sk);
    assert.equal(takeBook(reader, sk), null);
    assert.equal(learnSkill(reader, data, sk.id).reason, 'use_skill_book');
    assert.ok(!getVisibleDecodeSkills({ ...reader, lv: 100 }, data).skills.includes(sk));
    assert.ok(useSkillBook(reader, data, sk.id).ok, sk.id);
    assert.deepEqual([reader.lv, reader.gold, reader.shards], [1, 0, 0]);
    assert.deepEqual(reader.skillBooks, []);
    assert.equal(takeBook(reader, sk), null);
    assert.ok(equipSkillToSlot(reader, data, 0, sk.id).ok);
  }
  assert.equal(s.shards, 1000000 - 4 * 14);
  const invalid = structuredClone(data);
  Object.assign(invalid.skillsById.sk_ground_wire, { requiresSkillBook: false, learnCostShards: 1 });
  assert.throws(() => validateBookCatalog(invalid), /4종/);
  Object.assign(invalid.skillsById.sk_ground_wire, { rarity: '희귀' });
  assert.throws(() => validateBookCatalog(invalid), /수강료/);
});

test('First victories against either guardian on every campaign floor give the specified book in a real fight', () => {
  assert.deepEqual(Object.keys(FIRST_GUARDIAN_BOOK), data.floorOrder.slice(0, 10));
  for (const [floorId, skillId] of Object.entries(FIRST_GUARDIAN_BOOK)) {
    const bosses = data.floors[floorId].monsters.filter(mob => ['수문장', '최종 보스'].includes(mob.tier));
    assert.equal(bosses.length, 2, floorId);
    for (const mob of bosses) {
      const state = fresh({ inDungeon: true, currentFloor: floorId });
      const ctx = createCombatSession({ state, data, mobId: mob.id, floorId, rng: () => 0.99 });
      Object.assign(ctx.combat.enemy, { hp: 1, shield: 0, def: 0 });
      assert.ok(useCombatSkill(ctx, 'blade').ok);
      assert.deepEqual(state.skillBooks, [skillId], mob.id);
      assert.equal(bookInfo(data.skillsById[skillId]).guaranteed, floorId);
      state.inDungeon = false;
      assert.ok(useSkillBook(state, data, skillId).ok);
    }
  }
});

test('Every tracked book binds after exactly the specified number of qualifying wins even with the worst luck', () => {
  const ceilings = { 일반: 6, 고급: 6, 희귀: 9, 영웅: 12, 전설: 18, 신화: 24 };
  for (const sk of books) {
    const { floor: floorId } = bookInfo(sk);
    const tier = sk.rarity === '신화' ? '최종 보스' : '일반';
    const state = fresh({ inDungeon: true, currentFloor: floorId, trackedBook: sk.id, b10fCleared: true });
    for (let i = 0; i < ceilings[sk.rarity]; i++) {
      const progress = getBindingProgress(state, sk);
      assert.equal(progress.earned, Math.floor(i / 3));
      assert.equal(progress.partialWins, i % 3);
      assert.equal(progress.remaining, ceilings[sk.rarity] - i);
      const drop = tryDropSkillBook(state, data, { floorId, tier, rng: () => 0.999 });
      assert.equal(drop, progress.remaining === 1 ? sk : null, sk.id);
    }
    assert.deepEqual(state.skillBooks, [sk.id]);
    assert.deepEqual(state.bookWins, {});
    assert.equal(state.trackedBook, null);
  }
});

test('Binding and first clear on the same hit grant both books once without a draw', () => {
  const trackedBook = 'sk_ground_wire';
  const state = fresh({ inDungeon: true, trackedBook, bookWins: { [trackedBook]: 5 } });
  const opts = { floorId: 'B1F', tier: '수문장', rng: () => assert.fail('guaranteed') };
  assert.equal(tryDropSkillBook(state, data, opts).id, 'purge_veil');
  assert.deepEqual(state.skillBooks, ['purge_veil', trackedBook]);
  assert.equal(state.trackedBook, null);
  assert.deepEqual(state.bookWins, {});
  const restored = decodeSaveCode(encodeSaveCode(state), data);
  assert.deepEqual(restored.skillBooks, state.skillBooks);

  const same = fresh({ inDungeon: true, currentFloor: 'B2F', trackedBook: 'spark_tap', bookWins: { spark_tap: 5 } });
  tryDropSkillBook(same, data, { ...opts, floorId: 'B2F' });
  assert.deepEqual(same.skillBooks, ['spark_tap']);
});

test('Normal drop odds use one draw per win, respect floor eligibility, and preserve an unrelated target', () => {
  for (const [tier, chance] of [['일반', 0.08], ['정예', 0.20], ['수문장', 0.35]]) {
    for (const roll of [chance, chance - 0.001]) {
      const state = fresh({ inDungeon: true, b1fCleared: true, trackedBook: 'sk_white_horizon' });
      let draws = 0;
      const drop = tryDropSkillBook(state, data, { floorId: 'B1F', tier, rng: () => { draws++; return roll; } });
      assert.equal(draws, 1);
      assert.equal(drop?.rarity ?? null, roll < chance ? '일반' : null);
      assert.deepEqual(state.bookWins, {});
      assert.equal(state.trackedBook, 'sk_white_horizon');
    }
  }
});

test('All 56 spells earn one XP from one real cast and have active A/B ranks, shard costs and save round trips', () => {
  const state = fresh({ shards: 1000000 });
  assert.equal(data.skills.length, 56);
  for (const sk of data.skills) {
    if (!sk.unlockedByDefault) {
      takeBook(state, sk);
      useSkillBook(state, data, sk.id);
    }
    assert.ok(equipSkillToSlot(state, data, 0, sk.id).ok);
    const castState = structuredClone(state);
    castState.inDungeon = true;
    const ctx = createCombatSession({ state: castState, data, mobId: 'goblin_raider', rng: () => 0.99 });
    Object.assign(ctx.combat.enemy, { hp: 9999, maxHp: 9999 });
    assert.ok(previewPlayerSkillEffect(castState, ctx.combat, sk.id, data).ok);
    assert.equal(castState.skillMastery[sk.id], undefined);
    assert.ok(useCombatSkill(ctx, sk.id).ok, sk.id);
    assert.equal(castState.skillMastery[sk.id].xp, 1);

    for (let level = 1; level <= 10; level++) {
      assert.equal(getSkillMastery(state, sk).current.level, level);
      const views = ['A', 'B'].map(branch => {
        assert.equal(selectSkillBranch(state, data, sk.id, branch).ok, level >= 5);
        const resolved = resolveSkill(state, sk);
        assert.equal(resolved.masteryLevel, level);
        assert.equal(resolved.masteryBranch, level < 5 ? null : branch);
        assert.ok(!Object.values(resolved).some(Number.isNaN));
        assert.ok(resolved.mp >= 0);
        return resolved;
      });
      if (level >= 5) {
        const changed = Object.keys(sk).some(key => typeof sk[key] === 'number' && views[0][key] !== views[1][key]);
        assert.ok(changed, sk.id + ' Lv.' + level);
      }
      const quote = getSkillTrainingQuote(state, sk);
      if (level === 10) assert.equal(quote, null);
      else {
        const before = state.shards;
        assert.ok(trainSkill(state, data, sk.id, quote.xp).ok);
        assert.equal(state.shards, before - quote.cost);
      }
    }
    const html = library({ ...state, selectedLibrarySkillId: sk.id, librarySkillDetail: true });
    assert.match(html, /숙련 Lv.10/);
    assert.match(html, /B · ✓/);
    assert.doesNotMatch(html, /undefined|NaN/);
  }
  const restored = decodeSaveCode(encodeSaveCode(state), data);
  assert.deepEqual(restored.skillMastery, state.skillMastery);
  assert.deepEqual(restored.unlockedSkills, state.unlockedSkills);
  const old = migrateSaveState({ ...state, skillMastery: undefined, saveVersion: 8 }, data);
  assert.deepEqual(old.unlockedSkills, state.unlockedSkills);
  assert.equal(getSkillMastery(old, data.skillsById.bolt).current.level, 1);
});

test('The library lists exact binding progress, guardian sources and the five official combat terms', () => {
  const state = fresh({ trackedBook: 'purge_veil', bookWins: { purge_veil: 4 } });
  assert.deepEqual(Object.keys(data.glossary), ['집중 보호', '집중 끊김', '집중 유지', '자세', '보류']);
  assert.doesNotMatch(JSON.stringify([data.skills, data.floors, data.engravings, data.dialogues, data.gears]),
    /집중\s*방어|집중 붕괴|연산 붕괴|흐트러짐|연산 집중 미파괴|집중 끊김 없음/);
  assert.match(renderBookTracking(state, data), /제본 1\/2 · 1\/3승 · 남은 2승/);
  const decode = library({ ...state, librarySubView: 'decode' });
  assert.match(decode, /data-action="book-index"/);
  assert.match(decode, /data-action="glossary"/);
  let options;
  let selected;
  const modal = { open: (_, __, choices) => { options = choices; } };
  openBookIndex(modal, state, data, id => { selected = id; });
  options.find(it => it.label.startsWith('고급')).onSelect();
  const choice = options.find(it => it.label.startsWith('위상 정화'));
  assert.match(choice.label, /B1F 첫 수문장 확정/);
  choice.onSelect();
  assert.equal(selected, 'purge_veil');
});
