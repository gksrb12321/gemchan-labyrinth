import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { getEffectiveStats, getEnhanceBonus } from '../src/engine/stats.js';
import { clearFracture, enhanceGear, getEnhanceQuote } from '../src/engine/workshop.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/save.js';
import { renderWorkshopView } from '../src/ui/renderWorkshop.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';

const data = await loadGameData();
function stocked(level) {
  const s = createInitialState(data, {});
  Object.assign(s, { gold: 2000, shards: 1000, catalysts: 10, stabilizers: 1, suppressants: 1 });
  s.materials.debug_fragment = s.materials.eternal_shard = 3;
  Object.assign(s.inventoryGear[0], { enhance: level, level: 7, quality: 81, affixId: 'swift', locked: true });
  return s;
}

test('The +11 quote and actual charge agree, including proficiency discount and both materials', () => {
  const s = stocked(10);
  s.proficiencies.alchemy = 300;
  const initial = getEffectiveStats(s, data);
  const before = structuredClone(s);
  const quote = getEnhanceQuote(s, data, 'g1');
  assert.deepEqual(s, before);
  assert.ok(quote.canEnhance);
  assert.deepEqual([quote.currentLevel, quote.targetLevel], [10, 11]);
  assert.deepEqual(quote.cost, {
    gold: 383, shards: 180, catalysts: 2, materials: ['debug_fragment', 'eternal_shard'], stabilizer: 0,
  });
  assert.deepEqual(quote.rates, { success: 30, downgrade: 40, protected: 0, fracture: 30 });
  assert.deepEqual([quote.currentBonus.atk, quote.nextBonus.atk], [13, 14]);
  let calls = 0;
  const result = enhanceGear(s, data, 'g1', { expectedLevel: 10 }, () => (++calls, 0.2999));
  assert.deepEqual([calls, result.outcome, result.toLevel], [1, 'success', 11]);
  assert.deepEqual(result.cost, quote.cost);
  assert.deepEqual([s.gold, s.shards, s.catalysts, s.materials.debug_fragment, s.materials.eternal_shard],
    [1617, 820, 8, 2, 2]);
  assert.deepEqual(s.inventoryGear[0], { ...before.inventoryGear[0], enhance: 11 });
  assert.equal(getEffectiveStats(s, data).atk, initial.atk + 1);
  const loaded = decodeSaveCode(encodeSaveCode(s), data);
  assert.equal(getEnhanceQuote(loaded, data, 'g1').targetLevel, 12);
  assert.equal(enhanceGear(loaded, data, 'g1', {}, () => 0).toLevel, 12);
});

test('Beyond +10 each slot still scales and the +5/+10 bonuses apply only once', () => {
  for (const n of [11, 20, 99, 1000]) {
    assert.deepEqual(getEnhanceBonus('weapon', n), { atk: n + 3, calc: 3, agi: 0, def: 0, maxHp: 0, maxMp: 0 });
    assert.deepEqual(getEnhanceBonus('armor', { enhance: n }), { atk: 0, calc: 0, agi: 0, def: 7, maxHp: 3 * n, maxMp: 0 });
    assert.deepEqual(getEnhanceBonus('acc', n), { atk: 0, calc: 2, agi: 3, def: 0, maxHp: 0, maxMp: n });
  }
  const s = stocked(99);
  const before = getEffectiveStats(s, data);
  s.inventoryGear[1].enhance = 11;
  s.hp = 5;
  assert.equal(enhanceGear(s, data, 'g2', {}, () => 0).toLevel, 12);
  assert.equal(getEffectiveStats(s, data).maxHp, before.maxHp + 36);
  assert.equal(s.hp, 5);
  assert.equal(enhanceGear(s, data, 'g1', {}, () => 0).toLevel, 100);
  assert.equal(decodeSaveCode(encodeSaveCode(s), data).inventoryGear[0].enhance, 100);
});

test('High enhancement rolls still downgrade, protect or fracture at the exact boundaries', () => {
  for (const [roll, useStabilizer, outcome, level] of [
    [0.3, false, 'downgrade', 24], [0.6999, true, 'protected', 25], [0.7, true, 'fracture', 25],
  ]) {
    const s = stocked(25);
    const def = getEffectiveStats(s, data).def;
    const opts = { expectedLevel: 25, useStabilizer };
    const q = getEnhanceQuote(s, data, 'g1', opts);
    assert.equal(q.rates.protected, useStabilizer ? 40 : 0);
    const res = enhanceGear(s, data, 'g1', opts, () => roll);
    assert.deepEqual([res.outcome, res.toLevel, s.stabilizers], [outcome, level, useStabilizer ? 0 : 1]);
    assert.equal(s.gold, 1550);
    assert.equal(s.proficiencies.alchemy, 5);
    if (outcome === 'fracture') {
      assert.equal(getEffectiveStats(s, data).def, def - 3);
      const blocked = getEnhanceQuote(s, data, 'g1');
      assert.deepEqual([blocked.reason, blocked.targetLevel], ['fractured', 26]);
      assert.ok(clearFracture(s, data, 'g1').ok);
      assert.equal(getEffectiveStats(s, data).def, def);
      assert.equal(getEnhanceQuote(s, data, 'g1').canEnhance, true);
    }
  }
});

test('Stale, unaffordable and unrepresentable attempts do not cost resources or roll', () => {
  for (const [reason, change] of [
    ['level_mismatch', s => { s.inventoryGear[0].enhance = 11; }],
    ['insufficient_materials', s => { s.materials.eternal_shard = 0; }],
    ['no_stabilizer', s => { s.stabilizers = 0; }],
    ['insufficient_gold', s => { s.gold = 449; }],
    ['invalid_level', s => { s.inventoryGear[0].enhance = Number.MAX_SAFE_INTEGER; }],
  ]) {
    const s = stocked(12);
    change(s);
    const original = structuredClone(s);
    const options = { expectedLevel: reason === 'invalid_level' ? undefined : 12, useStabilizer: true };
    const res = enhanceGear(s, data, 'g1', options, () => assert.fail('Unexpected RNG call'));
    assert.equal(res.reason, reason);
    assert.deepEqual(s, original);
  }
});

test('The workshop, shop and bag show repeatable +10 materials and no old cap', () => {
  const s = stocked(12);
  const box = {};
  s.workshopSubView = 'enhance';
  renderWorkshopView(box, s, data);
  assert.match(box.innerHTML, /\+12 → \+13/);
  assert.match(box.innerHTML, /data-expected-level="12"[^>]*>조율 \+13/);
  assert.match(box.innerHTML, /Lv\.7 · 품질 81 · 날렵한/);
  assert.doesNotMatch(box.innerHTML, /최고 단계/);
  s.inventoryTab = 'consumables';
  for (const key of ['debug_fragment', 'eternal_shard']) {
    s.selectedInvItem = 'item:' + key;
    renderInventoryView(box, s, data);
    assert.match(box.innerHTML, /\+10 이상 강화/);
  }
  s.selectedInvItem = 'item:stabilizer';
  renderInventoryView(box, s, data);
  for (const text of [box.innerHTML, data.shopById.shop_stabilizer.desc]) assert.match(text, /\+7 이상/);
});
