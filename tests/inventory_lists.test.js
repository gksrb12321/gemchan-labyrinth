import { townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createGear } from '../src/engine/gear.js';
import { normalizeInventoryLists } from '../src/engine/inventory.js';
import { decodeSaveCode, encodeSaveCode, migrateSaveState, normalizeThroughV9 } from '../src/engine/save.js';
import { createLegacyState } from '../src/engine/state.js';
import { applyListControls, setListControl } from '../src/ui/listControls.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';

const data = await loadGameData();
const fresh = () => createTownParty(data, { seedB1F: 17 });
const gear = (uid, id, patch) => Object.assign(createGear(uid, id, patch), patch);
const render = (s) => {
  const box = {};
  renderInventoryView(box, s, data);
  return box.innerHTML;
};
// Gear, engravings and relics open a card (data-inspect-key). Supplies and books are plain rows with an id
const keys = (html) => [...html.matchAll(/data-inspect-key="([^"]+)"|id="item-(item|book)-([^"]+)"/g)]
  .map(([, key, kind, id]) => key ?? `${kind}:${id}`);

test('Worn copies are excluded by UID before counting, filtering or comparing spares', () => {
  const s = fresh();
  s.inventoryGear.push(
    gear('left', 'ring_silver_atk', { locked: true }), gear('right', 'ring_silver_atk'),
    gear('copy', 'ring_silver_atk', { locked: true, level: 3, quality: 118, affixId: 'sharp', enhance: 28 }),
    gear('oak', 'staff_oak')
  );
  Object.assign(s.equipped, { acc1: 'left', acc2: 'right' });
  s.selectedEquippedSlot = 'acc2';
  s.selectedInvItem = 'gear:copy';
  const before = structuredClone(s);
  const html = render(s);
  assert.deepEqual(s, before);
  // What the other member wears stays in the list, marked with the name, because it can be traded
  const [theirWeapon, theirArmor] = [s.party[1].equipped.weapon, s.party[1].equipped.armor].map((uid) => `gear:${uid}`);
  assert.deepEqual(keys(html), [theirWeapon, 'gear:oak', theirArmor, 'gear:copy']);
  assert.equal((html.match(/지피쨩 착용/g) || []).length, 2);
  assert.equal((html.match(/class="slot-tile r-/g) || []).length, 4);
  assert.match(html, /보유품 <span>4</);
  assert.match(html, /전체 <span class="mono">4</);
  assert.match(html, /장신구 <span class="mono">1</);
  assert.match(html, /class="slot-tile [^"]*is-target"[^>]*data-eq-slot="acc2"/);
  assert.match(html, /aria-label="[^"]*\+28 Lv\.3 · 요구 Lv\.1 · 품질 118 · 접두 날카로운 I/);
  s.gearSlotFilter = 'weapon';
  assert.deepEqual(keys(render(s)), [theirWeapon, 'gear:oak']);
  assert.doesNotMatch(render(s), /data-gear-uid="copy"/);
  s.inventoryLists.gear = { filter: 'locked' };
  const hidden = render(s);
  assert.deepEqual(keys(hidden), []);
  assert.match(hidden, /조건에 맞는 항목이 없어/);
  assert.match(hidden, /전체 <span class="mono">1</);
  assert.match(hidden, /무기 <span class="mono">0</);
});

test('Gear sorting is stable across slot types, handles +10 and beyond, and leaves the source intact', () => {
  const items = [
    gear('one', 'ring_silver_atk', { quality: 86, level: 2, enhance: 10, fractured: true }),
    gear('two', 'staff_zero_point', { quality: 85, level: 4, enhance: 15, affixId: 'lucid' }),
    gear('three', 'robe_academy', { quality: 86, level: 3, locked: true }),
  ];
  const before = structuredClone(items);
  const ids = (sort, filter) => applyListControls(items, 'gear', { sort, filter }, data).map((item) => item.uid);
  assert.deepEqual(ids('default'), ['two', 'three', 'one']);
  assert.deepEqual(ids('recent'), ['three', 'two', 'one']);
  assert.deepEqual(ids('rarity'), ['two', 'one', 'three']);
  assert.deepEqual(ids('quality'), ['one', 'three', 'two']);
  assert.deepEqual(ids('level'), ['two', 'three', 'one']);
  assert.deepEqual(ids('enhance'), ['two', 'one', 'three']);
  for (const [filter, expected] of [
    ['locked', ['three']], ['unlocked', ['two', 'one']], ['fractured', ['one']],
    ['enhanced', ['two', 'one']], ['affix', ['two']], ['신화', ['two']],
  ]) assert.deepEqual(ids('enhance', filter), expected, filter);
  assert.deepEqual(items, before);
});

test('Each bag tab has independent settings, typed filters, and a reset to its own default order', () => {
  const s = fresh();
  s.inventoryTab = 'relics';
  s.unidentifiedRelics = [
    { uid: 'r1', floorId: 'B2F', kind: 'gear', rolledRarity: '신화' },
    { uid: 'r2', floorId: 'EX', kind: 'engraving', rolledRarity: '고급' },
    { uid: 'r3', floorId: 'B10F', kind: 'gear', rolledRarity: '희귀' },
  ];
  s.selectedInvItem = 'relic:r1';
  assert.equal(setListControl(s, 'sort', 'floor'), true);
  assert.equal(s.selectedInvItem, 'relic:r1');
  assert.deepEqual(keys(render(s)), ['relic:r2', 'relic:r3', 'relic:r1']);
  setListControl(s, 'filter', 'gear');
  assert.equal(s.selectedInvItem, null);
  assert.deepEqual(keys(render(s)), ['relic:r3', 'relic:r1']);
  setListControl(s, 'sort', 'rarity');
  assert.deepEqual(keys(render(s)), ['relic:r1', 'relic:r3']);

  s.inventoryTab = 'engravings';
  s.engravingsBag = ['overload', 'c_atk_2', 'mut_perpetual'].map((id) => ({ uid: id, id, state: 'active' }));
  for (const [filter, id] of [['active', 'overload'], ['common', 'c_atk_2'], ['mutated', 'mut_perpetual']]) {
    setListControl(s, 'filter', filter);
    assert.deepEqual(keys(render(s)), [`eng:${id}`]);
  }

  Object.assign(s, { inventoryTab: 'consumables', skillBooks: ['flare_nova'], catalysts: 3 });
  s.materials.spore_core = 5;
  setListControl(s, 'filter', 'material');
  setListControl(s, 'sort', 'count');
  assert.deepEqual(keys(render(s)), ['item:spore_core', 'item:catalyst']);
  setListControl(s, 'filter', 'book');
  assert.deepEqual(keys(render(s)), ['book:flare_nova']);
  s.inventoryTab = 'relics';
  assert.deepEqual(keys(render(s)), ['relic:r1', 'relic:r3']);
  setListControl(s, 'sort', 'default');
  setListControl(s, 'filter', 'all');
  assert.equal(s.inventoryLists.relics, undefined);
  assert.deepEqual(keys(render(s)), ['relic:r1', 'relic:r2', 'relic:r3']);
});

test('A v8 equipped grid selection migrates to the worn slot and v9 accepts only known list settings', () => {
  const legacy = createLegacyState(data.legacy,{});
  Object.assign(legacy, { saveVersion: 8, selectedInvItem: 'gear:g1', selectedEquippedSlot: 'acc1' });
  delete legacy.inventoryLists;
  const s = normalizeThroughV9(legacy, data);
  assert.deepEqual(s.inventoryLists, {});
  assert.equal(s.selectedInvItem, null);
  assert.equal(s.selectedEquippedSlot, 'weapon');
  assert.match(render(s), /data-action="unequip-gear" data-eq-slot="weapon"/);
  assert.deepEqual(keys(render(s)), []);
  assert.equal(legacy.selectedInvItem, 'gear:g1');

  s.inventoryLists = { gear: { sort: 'quality', filter: 'book' }, relics: { sort: 'name', filter: '신화' },
    unknown: { sort: 'recent' }, engravings: null };
  s.inventoryTab = 'constructor';
  s.selectedEquippedSlot = 'constructor';
  const migrated=migrateSaveState(s,data);
  assert.equal(migrated.party[0].equipped.weapon,'g1');
  const restored = townState(decodeSaveCode(encodeSaveCode(migrated), data),data);
  assert.deepEqual(restored.inventoryLists, { gear: { sort: 'quality' }, relics: { filter: '신화' } });
  assert.equal(restored.inventoryTab, 'gear');
  assert.equal(restored.selectedEquippedSlot, null);
  const before = structuredClone(restored);
  assert.equal(setListControl(restored, 'sort', 'floor'), false);
  assert.equal(setListControl(restored, '__proto__', 'all'), false);
  assert.deepEqual(restored, before);
  assert.deepEqual(normalizeInventoryLists(null), {});
});
