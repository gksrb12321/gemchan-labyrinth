import { townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createCombatSession, useCombatSkill } from '../src/engine/combat.js';
import {
  describeSkillStatScaling, getDetailedStatsBreakdown, getStatInspectionData,
} from '../src/engine/stats.js';
import {
  equipSkillToSlot, getLibrarySnapshot, getSkillLearnEligibility,
  getVisibleDecodeSkills, learnSkill, useSkillBook,
} from '../src/engine/library.js';
import { icon } from '../src/ui/icons.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderTownView } from '../src/ui/renderTown.js';

const data = await loadGameData();
const fresh = () => createTownParty(data, { seedB1F: 17 });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const stats = { ...getDetailedStatsBreakdown(fresh(), data).final, atk: 26, def: 10 };
const scale = (id, values = stats) => describeSkillStatScaling(data.skillsById[id], values, data);

function equip(s, slot, id, extra = {}) {
  const item = { uid: slot, id, engravings: [], ...extra };
  s.inventoryGear.push(item);
  s.equipped[slot] = item.uid;
  return item;
}

function engrave(item, id, state = 'active') {
  const uid = `${item.uid}-${item.engravings.length}`;
  item.engravings.push({ id, uid, state, progress: 0 });
  return uid;
}

test('All 68 Gemchan skills expose per-hit, combined shield or utility values and conditions', () => {
  const cases = {
    bolt: ['출력 ×1.0', 26, '오버클럭 ×1.6'],
    shield: ['출력 ×0.9 + 내구 ×1.5', 38, '집중 보호'],
    blade: ['출력 ×1.05', 27, '치명 시 AP +1'],
    burst: ['출력 ×2.1 + 연산 게이지 비례', 55, '54.6 × (1 + G/100 × 0.5)', '추가 ×1.25', 'G=100'],
    focus_pulse: ['게이지 +35 · 다음 치명 +25%p', null, '다음 공격 치명타율 +25%p'],
    spark_tap: ['출력 ×0.65', 17, 'MP +10'],
    shatter_lance: ['출력 ×0.95', 25, '보호막 또는 반사 결계 존재 시 ×2.0'],
    purge_veil: ['출력 ×0.65 + 내구 ×1.2', 29, '독 최대 2 정화', '집중 보호'],
    venom_needle: ['출력 ×0.7', 18, '적 독 +3'],
    triple_dart: ['출력 ×0.42 ×3', 11, '10.92 → 11씩 3타', '표시 합 33'],
    cryo_reserve: ['출력 ×0.6 + 내구 ×1.1', 27, '냉기 최대 2 해제', 'AP +1 예약, 중복 불가', '집중 보호'],
    blight_burst: ['출력 ×1.3 + 독당 출력 ×0.45', 34, '33.8 + 11.7 × 적 독 중첩', '독 유지'],
    mana_overdrive: ['게이지 +45 · 다음 마법 +25%', null, '다음 마법 위력 +25%', '치명 변화 없음'],
    phase_drain: ['출력 ×0.85 + 보호막 ×0.45', 22, '22.1 + 현재 보호막 × 0.45', 'MP +7'],
    disrupt_ray: ['출력 ×0.9', 23, '턴당 첫 유효 적중 시 적 게이지 −30'],
    flare_nova: ['출력 ×1.75', 46, '적 화상 +4'],
    chain_mark: ['출력 ×0.62 ×2', 16, '16.12 → 16씩 2타', '표시 합 32'],
    haste_formula: ['출력 ×0.7 + 내구 ×1.0', 28, '재사용 대기 1라운드'],
    charged_veil: ['출력 ×0.95 + 내구 ×1.35', 38, '재사용 대기 2라운드'],
    singularity: ['출력 ×2.15 + 연산 게이지 비례', 56, '55.9 × (1 + G/100 × 0.3)'],
    frost_tag: ['출력 ×0.85', 22, '재사용 대기 2라운드'],
    lifeline: ['출력 ×0.55 + 내구 ×1.05', 25, '재사용 대기 2라운드'],
    slipstream: ['출력 ×1.05', 27, '재사용 대기 1라운드'],
    cinder_twin: ['출력 ×0.6 ×2', 16, '표시 합 32', '적 화상 +2'],
    mirror_surge: ['출력 ×1.95', 51, '재사용 대기 1라운드'],
    relay_ward: ['출력 ×0.75 + 내구 ×1.15', 31, '재사용 대기 1라운드'],
    rift_return: ['출력 ×1.1', 29, '재사용 대기 2라운드'],
    red_comet: ['출력 ×2.3', 60, '재사용 대기 2라운드'],
  };
  for (const skill of data.skills.filter(sk=>sk.owner==='gemchan')) {
    const result = scale(skill.id);
    const [label, base, ...expected] = cases[skill.id] || [];
    if (skill.combo) {
      assert.ok(result.shortLabel, skill.id);
      assert.ok(result.detailLines.some((line) => line.includes(skill.combo.desc)));
    } else {
      assert.equal(result.shortLabel, label);
      assert.equal(result.base, base);
    }
    const effect = skill.kind === 'defense' ? 'shield' : skill.kind === 'utility' ? 'utility' : 'damage';
    assert.equal(result.effect, effect);
    assert.equal(result.hits, effect === 'damage' ? skill.hits || 1 : 0);
    const text = result.detailLines.join(' ');
    for (const part of expected) assert.ok(text.includes(part), text);
    assert.equal(text.split(`기본 연산 게이지 +${skill.calcGain}`).length, 2);
    if (skill.canOverclock) assert.match(text, /100 이상 오버클럭 ×1.6.*게이지 획득 생략/);
    if (effect === 'utility') {
      assert.equal(result.raw, null);
      assert.deepEqual(result.terms, []);
    } else {
      for (const term of result.terms) near(term.amount, stats[term.stat] * term.coefficient);
      near(result.raw, result.terms.reduce((total, t) => total + t.amount, 0));
    }
  }
  near(scale('triple_dart').raw, 10.92);
  assert.equal(scale('shield', { atk: 22, def: 12 }).base, 38);
  assert.equal(scale('shield', { atk: 22, def: -41 }).base, -42);
  assert.equal(scale('shield', { atk: 1, def: 1 }).base, 2); // 0.9 + 1.5, rounded once
});

test('Dynamic terms use the unrounded attack and match live onHit values before mitigation', () => {
  assert.deepEqual(scale('burst', { ...stats, calc: 999 }), scale('burst'));
  const s = fresh();
  // 18 + round(4 × (quality / 100 + .70)) + 10 steps + 2 × 2 milestones.
  // Include ATK 39 so rounding burst's 81.9 before gauge scaling fails the test.
  for (const [quality, atk, id, gauge, expected] of [
    [120, 40, 'burst', 50, 105], [120, 40, 'burst', 100, 157.5], [120, 40, 'burst', 120, 157.5],
    [120, 40, 'blight_burst', 0, 106], [120, 40, 'phase_drain', 0, 43], [120, 40, 'triple_dart', 0, 16.8],
    [100, 39, 'burst', 50, 102.375], [100, 39, 'burst', 100, 153.5625], [100, 39, 'burst', 120, 153.5625],
    [100, 39, 'blight_burst', 0, 103.35], [100, 39, 'phase_drain', 0, 42.15], [100, 39, 'triple_dart', 0, 16.38],
  ]) {
    Object.assign(s.inventoryGear[0], { quality, enhance: 10 });
    assert.equal(getDetailedStatsBreakdown(s, data).final.atk, atk);
    const state = townState(structuredClone(s),data);
    state.equippedSkills = [id];
    const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: () => 0.99 });
    Object.assign(ctx.combat, { calcGauge: gauge, shield: 20 });
    Object.assign(ctx.combat.enemy, { hp: 1000, maxHp: 1000, poison: 3 });
    const raw = [];
    ctx.bus.on('onHit', (hit) => raw.push(hit.rawAmount));
    assert.equal(useCombatSkill(ctx, id).ok, true);
    assert.equal(raw.length, scale(id).hits);
    for (const amount of raw) near(amount, expected);
  }
});

test('Scaling reads fields, rejects invalid numeric inputs and never parses descriptions', () => {
  const sk = { ...data.skillsById.bolt, desc: '출력 ×999', atkRatio: 1.2, hits: 2 };
  const result = describeSkillStatScaling(sk, { ...stats, overclockMultiplier: 2.2 }, data);
  assert.equal(result.shortLabel, '출력 ×1.2 ×2');
  assert.match(result.detailLines.join(' '), /×2.2/);
  for (const patch of [{ kind: 'invalid' }, { id: 'invalid' }, { atkRatio: NaN }, { calcGain: Infinity }]) {
    assert.equal(describeSkillStatScaling({ ...sk, ...patch }, stats, data), null);
  }
  assert.equal(scale('bolt', { ...stats, atk: NaN }), null);
  assert.equal(scale('shield', { ...stats, def: Infinity }), null);
  assert.equal(scale('burst', { ...stats, overclockMultiplier: NaN }), null);
});

test('Starter inspection links stats to equipped skills and derived metrics in slot order', () => {
  const { byStat: s, byDerived: m } = getStatInspectionData(fresh(), data);
  assert.deepEqual(Object.keys(s), ['maxHp', 'maxMp', 'ap', 'atk', 'calc', 'agi', 'def']);
  assert.deepEqual(Object.values(s).map((row) => row.value), [80, 55, 2, 22, 20, 12, 12]);
  assert.deepEqual(s.atk.impacts.map((i) => i.scaling.base), [22, 38, 23, 46]);
  assert.match(s.def.impacts.at(-1).text, /19.8 \+ 18 → 보호막 38/);
  assert.match(s.ap.impacts.at(-1).text, /AP 2.*1회/);
  assert.equal(s.calc.impacts.length, 1);
  assert.equal(s.calc.impacts[0].metric, 'critChance');
  near(m.crit.critChance.value, 0.15);
  near(m.overclock_dodge.dodgeChance.value, 0.06);
  near(m.incoming_ratio.defIncomingRatio.value, 100 / 124);
  assert.match(m.incoming_ratio.defIncomingRatio.formula, /80.6%.*감쇄 19.4%/);
});

test('HP boundary, separate engraving UIDs, purified multipliers and probability caps', () => {
  const s = fresh();
  const ring = equip(s, 'acc1', 'ring_pain');
  const first = engrave(ring, 'c_crit_1');
  engrave(ring, 'unstable_amp', 'purified');
  engrave(ring, 'wraith_step', 'purified');
  s.hp = 40;
  const { byDerived: m, byStat } = getStatInspectionData(s, data);
  // CALC 20 + 6 (ring) + 3 (rare), crit 5% + 14.5% + 25% + 4%.
  near(m.crit.critChance.value, 0.485);
  assert.equal(byStat.calc.impacts[0].text, '29 × 0.5% = +14.5%p');
  const rows = m.crit.critChance.sources;
  assert.deepEqual(rows.map((r) => r.kind), ['base', 'stat', 'passive', 'engraving', 'limit']);
  near(rows[1].value, 0.145);
  assert.equal(rows[1].parts.find((r) => r.uid === ring.uid && r.kind === 'gear').value, 6);
  assert.equal(rows[1].parts.find((r) => r.uid === ring.uid && r.kind === 'rarity').value, 3);
  assert.equal(rows[2].active, true);
  assert.equal(rows[3].uid, first);
  near(m.crit.critMultiplier.value, 1.8);
  near(m.overclock_dodge.dodgeChance.sources[1].value, 0.125);
  s.hp = 41;
  const crit = getStatInspectionData(s, data).byDerived.crit.critChance;
  near(crit.value, 0.235);
  assert.equal(crit.sources[2].active, false);
  assert.match(crit.sources[2].note, /40 이하 미충족/);
  const second = engrave(ring, 'c_crit_1');
  s.lv = 200;
  const high = getStatInspectionData(s, data).byDerived;
  assert.deepEqual(high.crit.critChance.sources.filter((r) => r.kind === 'engraving').map((r) => r.uid), [first, second]);
  for (const [metric, cap] of [[high.crit.critChance, 0.95], [high.overclock_dodge.dodgeChance, 0.45]]) {
    assert.equal(metric.value, cap);
    assert.equal(metric.sources.at(-1).op, 'min');
    assert.equal(metric.sources.at(-1).value, cap);
  }
});

test('DEF floor, incoming multiplier, seal order and the agility floor are traced independently', () => {
  const s = fresh();
  const custom = structuredClone(data);
  custom.heroes.gemchan.baseStatsLv1.def = -45; // starter robe adds 4
  const weapon = s.inventoryGear[0];
  engrave(weapon, 'breaker_wedge');
  engrave(weapon, 'glass_cannon');
  const { incoming_ratio: m } = getStatInspectionData(s, custom).byDerived;
  near(m.defIncomingRatio.value, 5);
  near(m.effectiveIncomingRatio.value, 7.25);
  assert.match(m.defIncomingRatio.formula, /증폭 400.0%/);
  assert.equal(m.defIncomingRatio.sources.at(-1).value, -40);
  assert.deepEqual(m.effectiveIncomingRatio.sources.map((r) => r.id), ['defIncomingRatio', 'dmgTakenMult']);
  equip(s, 'acc1', 'ring_abyss_seal');
  for (let i = 0; i < 3; i++) engrave(weapon, 'frost_shackle');
  const sealed = getStatInspectionData(s, custom);
  near(sealed.byDerived.incoming_ratio.effectiveIncomingRatio.value, 6.25);
  const penalties = sealed.byDerived.incoming_ratio.dmgTakenMult.sources;
  assert.equal(penalties[1].active, false);
  assert.match(penalties[1].note, /봉인/);
  assert.equal(penalties[2].active, true);
  assert.equal(sealed.byStat.agi.value, 0);
  assert.equal(sealed.byDerived.overclock_dodge.dodgeChance.sources[0].parts.at(-1).op, 'max');
});

test('Inspection preserves all 7 stats and 11 metrics across gear, enhancements, fractures and passives', () => {
  const s = fresh();
  const locket = equip(s, 'acc1', 'locket_purifier', { enhance: 10 });
  engrave(locket, 'mut_plague_alchemist', 'overcome');
  engrave(locket, 'counter_barrier', 'overcome');
  engrave(locket, 'unstable_amp', 'purified');
  equip(s, 'acc2', 'ring_abyss_seal');
  engrave(locket, 'glass_cannon');
  for (const [weapon, multiplier] of [['staff_astra', 2], ['staff_zero_point', 2.2]]) {
    Object.assign(s.inventoryGear[0], { id: weapon, enhance: 5 });
    for (const armor of ['cape_alchemist', 'coat_cryo', 'cloak_silence']) {
      Object.assign(s.inventoryGear[1], { id: armor, fractured: true, enhance: 10 });
      const bd = getDetailedStatsBreakdown(s, data);
      const { byStat, byDerived } = getStatInspectionData(s, data);
      for (const [key, stat] of Object.entries(byStat)) assert.equal(stat.value, bd.final[key]);
      const metrics = Object.values(byDerived).flatMap(Object.entries);
      assert.equal(metrics.length, 11);
      for (const [key, metric] of metrics) {
        assert.equal(metric.value, bd.derived[key] ?? bd.final[key]);
        assert.ok(metric.formula && metric.sources.length);
      }
      const { resist, overclock_dodge, incoming_ratio } = byDerived;
      assert.equal(resist.plagueFixedDot.value, true);
      assert.equal(resist.dotResistPct.value, armor === 'cape_alchemist' ? 50 : 0);
      assert.equal(resist.cryoImmune.value, armor === 'coat_cryo');
      assert.equal(resist.silenceImmune.value, armor === 'cloak_silence');
      assert.equal(overclock_dodge.overclockMultiplier.value, multiplier);
      const parts = incoming_ratio.defIncomingRatio.sources[0].parts;
      assert.equal(parts.find((row) => row.kind === 'fracture').value, -3);
      // +10 adds round(base DEF × 1.7) − base DEF + 10. Grade points stay flat.
      const [base, grade, enhanced] = {
        cape_alchemist: [10, 5, 17], coat_cryo: [9, 5, 16], cloak_silence: [12, 7, 18],
      }[armor];
      const armorPart = kind => parts.find(row => row.uid === s.inventoryGear[1].uid && row.kind === kind).value;
      assert.equal(armorPart('gear'), base);
      assert.equal(armorPart('rarity'), grade);
      assert.equal(armorPart('enhance'), enhanced);
      assert.equal(parts.find((row) => row.kind === 'passive').value, 6);
    }
  }
});

test('All queries are pure, skip missing slots and retain the original four-slot indices', () => {
  const s = fresh();
  const custom = structuredClone(data);
  custom.skillsById.spark_tap.ap = 0;
  s.equippedSkills = [null, 'focus_pulse', 'unknown', 'spark_tap', 'burst'];
  const before = structuredClone({ s, custom, stats });
  const random = Math.random;
  let calls = 0;
  try {
    Math.random = () => { calls++; return 0; };
    const { byStat } = getStatInspectionData(s, custom);
    assert.deepEqual(byStat.atk.impacts.map((i) => i.slotIndex), [1, 3]);
    assert.match(byStat.atk.impacts[0].text, /출력 비례 없음/);
    assert.match(byStat.ap.impacts.at(-1).text, /무료/);
    assert.match(byStat.maxMp.impacts.at(-1).text, /MP \+10/);
    describeSkillStatScaling(custom.skillsById.burst, stats, custom);
    getVisibleDecodeSkills(s, custom);
    getLibrarySnapshot(s, custom);
  } finally {
    Math.random = random;
  }
  assert.equal(calls, 0);
  assert.deepEqual({ s, custom, stats }, before);
});

test('Each inventory book unlocks immediately at Lv.1 with no shards or automatic equipment changes', () => {
  for (const id of ['triple_dart', 'flare_nova']) {
    const s = fresh();
    s.shards = 0;
    const other = id === 'triple_dart' ? 'flare_nova' : 'triple_dart';
    s.skillBooks = [id, other, id];
    const before = structuredClone(s);
    const result = useSkillBook(s, data, id);
    assert.equal(result.ok, true);
    assert.equal(result.skillId, id);
    assert.equal(result.consumedBook, true);
    assert.equal(result.gem.mood, 'happy');
    before.party[0].unlockedSkills.push(id);
    assert.deepEqual(s, { ...before, revision:before.revision+1, skillBooks: [other, id] });
    assert.ok(getLibrarySnapshot(s, data).reserve.some((sk) => sk.id === id));
    assert.equal(useSkillBook(s, data, id).reason, 'already_unlocked');
    assert.deepEqual(s.skillBooks, [other, id]);
    assert.equal(equipSkillToSlot(s, data, 2, id).ok, true);
    assert.equal(s.equippedSkills[2], id);
  }
});

test('Book failures follow guard precedence and never modify state', () => {
  for (const [patch, id, reason] of [
    [{ inDungeon: true }, 'unknown', 'in_dungeon'],
    [{ unlockedSkills: null }, 'unknown', 'unknown_skill'],
    [{ unlockedSkills: {} }, 'bolt', 'invalid_state'],
    [{}, 'bolt', 'already_unlocked'],
    [{}, 'spark_tap', 'missing_skill_book'],
    [{}, 'sk_cinder_wick', 'not_skill_book'],
    [{}, 'triple_dart', 'missing_skill_book'],
    [{ skillBooks: undefined }, 'flare_nova', 'missing_skill_book'],
    [{ skillBooks: 'triple_dart' }, 'triple_dart', 'missing_skill_book'],
  ]) {
    const s = Object.assign(fresh(), patch);
    const before = structuredClone(s);
    assert.deepEqual(useSkillBook(s, data, id), { ok: false, reason });
    assert.deepEqual(s, before);
  }
});

test('Library never charges for books and retains ordinary level, shard and duplicate guards', () => {
  const s = fresh();
  s.skillBooks = ['triple_dart', 'flare_nova'];
  for (const lv of [1, 10]) {
    s.lv = lv;
    s.shards = lv === 1 ? 0 : 100;
    const before = structuredClone(s);
    for (const id of s.skillBooks) {
      const eligibility = getSkillLearnEligibility(s, data, id);
      assert.equal(eligibility.canLearn, false);
      assert.equal(eligibility.blockReason, 'use_skill_book');
      assert.deepEqual(learnSkill(s, data, id), { ok: false, reason: 'use_skill_book' });
    }
    assert.deepEqual(s, before);
  }
  s.inDungeon = true;
  assert.equal(learnSkill(s, data, 'flare_nova').reason, 'in_dungeon');
  s.inDungeon = false;
  useSkillBook(s, data, 'flare_nova');
  assert.equal(learnSkill(s, data, 'flare_nova').reason, 'already_unlocked');
  s.lv = 1;
  assert.equal(learnSkill(s, data, 'sk_cinder_wick').reason, 'level_too_low');
  s.lv = 2;
  s.shards = 13;
  assert.equal(learnSkill(s, data, 'sk_cinder_wick').reason, 'insufficient_shards');
  s.shards = 14;
  const result = learnSkill(s, data, 'sk_cinder_wick');
  assert.equal(result.ok, true);
  assert.equal(result.consumedBook, false);
  assert.equal(s.shards, 0);
  assert.deepEqual(s.skillBooks, ['triple_dart']);
});

test('Decode list remains limited to the same four common lessons from level two onward', () => {
  const s = fresh();
  s.shards = 0;
  s.skillBooks = ['flare_nova'];
  assert.equal(s.unlockedSkills.length, 5);
  for (const [lv, count, next] of [
    [1, 0, 2], [2, 4, null], [3, 4, null], [4, 4, null], [5, 4, null], [6, 4, null],
    [7, 4, null], [8, 4, null], [10, 4, null], [13, 4, null], [16, 4, null],
  ]) {
    s.lv = lv;
    const { skills, nextUnlockLv } = getVisibleDecodeSkills(s, data);
    assert.equal(skills.length, count);
    assert.equal(nextUnlockLv, next);
    assert.deepEqual(skills, data.skills.filter((sk) => !sk.unlockedByDefault && !sk.requiresSkillBook && sk.reqLv <= lv));
    const snap = getLibrarySnapshot(s, data);
    assert.deepEqual(snap.locked, skills);
    assert.deepEqual(snap.visibleDecode, skills);
    assert.equal(snap.nextUnlockLv, next);
    assert.deepEqual(snap.lockedDetails.map((row) => row.skill), skills);
    assert.ok(snap.lockedDetails.every((row) => !row.canLearn && row.blockReason === 'insufficient_shards'));
  }
  s.unlockedSkills = data.skills.filter((sk) => !sk.requiresSkillBook).map((sk) => sk.id);
  assert.deepEqual(getVisibleDecodeSkills(s, data), { skills: [], nextUnlockLv: null });
});

test('Decode tab hides books and future names, inventory enables reading only in town', () => {
  const s = fresh();
  Object.assign(s, {
    townFacility: 'library', librarySubView: 'decode', inventoryTab: 'consumables',
    skillBooks: ['flare_nova'], shards: 0,
  });
  const box = {};
  renderTownView(box, s, data);
  assert.ok(box.innerHTML.includes(`${icon('lock')} Lv.2 달성 시`));
  assert.match(box.innerHTML, /data-action="read-books"/);
  assert.ok(box.innerHTML.includes(`${icon('skillbook')} 가방 → 소모·재료 · 스킬북 1권 무료 습득`));
  assert.doesNotMatch(box.innerHTML, /learn-skill|스파크 탭|플레어 노바|해독 완료/);
  s.lv = 2;
  s.selectedLibrarySkillId = 'sk_cinder_wick';
  renderTownView(box, s, data);
  assert.match(box.innerHTML, /data-skill-id="sk_cinder_wick" disabled/);
  assert.doesNotMatch(box.innerHTML, /파쇄의 창|플레어 노바/);
  s.unlockedSkills = data.skills.filter((sk) => !sk.requiresSkillBook).map((sk) => sk.id);
  renderTownView(box, s, data);
  assert.match(box.innerHTML, /남은 스킬은 스킬북/);
  assert.doesNotMatch(box.innerHTML, /ico-lock|플레어 노바/);
  s.selectedInvItem = 'book:flare_nova';
  renderInventoryView(box, s, data);
  assert.match(box.innerHTML, /data-action="use-skill-book" data-skill-id="flare_nova"\s*>/);
  s.inDungeon = true;
  renderInventoryView(box, s, data);
  assert.match(box.innerHTML, /data-skill-id="flare_nova" disabled/);
});

test('Level-up notification names only newly visible ordinary skills, even with a book in the bag', () => {
  const s = fresh();
  Object.assign(s, { lv: 1, exp: 49, skillBooks: ['triple_dart'] });
  let win;
  const ctx = createCombatSession({
    state: s, data, mobId: 'goblin_raider', rng: () => 0.99, onWin: (info) => { win = info; },
  });
  ctx.combat.enemy.hp = 1;
  useCombatSkill(ctx, 'bolt');
  assert.equal(s.lv, 2);
  assert.deepEqual(win.newSkills, ['도화선', '싸락눈', '이끼 포자', '종이 결계']);
  assert.deepEqual(s.skillBooks, ['triple_dart']);
});
