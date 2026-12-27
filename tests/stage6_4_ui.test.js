import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { equipGear } from '../src/engine/workshop.js';
import { RARITY_META, getRarityBadgeClass } from '../src/ui/gearSlots.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { countOf, rowOf } from './fakeDom.js';

const data = await loadGameData();
function render(view, state, options) {
  const container = {};
  view(container, state, data, options);
  return container.innerHTML;
}

test('Six rarity tiers share one frame class, one tag and one colour token on every relic row', async () => {
  const tokens = await readFile(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles/components.css', import.meta.url), 'utf8');
  const s = createTownParty(data);
  s.inventoryTab = 'relics';
  const tiers = [
    ['일반', 'common', '#71717a'],
    ['고급', 'uncommon', '#34d399'],
    ['희귀', 'rare', '#38bdf8'],
    ['영웅', 'epic', '#c084fc'],
    ['전설', 'legend', '#fbbf24'],
    ['신화', 'mythic', '#fb7185'],
  ];
  assert.deepEqual(Object.keys(RARITY_META), tiers.map(([label]) => label));
  s.unidentifiedRelics = tiers.map(([rolledRarity], i) => ({ uid: 'r' + i, kind: 'gear', source: 'normal', floorId: 'B3F', label: '유물', rolledRarity }));
  const html = render(renderInventoryView, s);
  for (const [i, [label, key, color]] of tiers.entries()) {
    const cls = 'r-' + key;
    assert.deepEqual(RARITY_META[label], { key, cls });
    assert.equal(getRarityBadgeClass(label), cls);
    assert.ok(tokens.includes(`--r-${key}: ${color};`), `${key} token`);
    assert.match(css, new RegExp(`\\.${cls} \\{\\s*border-color: var\\(--r-${key}-bd\\)[^}]*inset 2px 0 0 var\\(--r-${key}\\)`), `${key} frame`);
    assert.match(css, new RegExp(`\\.r-tag\\.${key}\\b`), `${key} tag`);
    const row = rowOf(html, `relic:r${i}`);
    assert.ok(row.startsWith(`<div class="item-row ${cls} `), label);
    assert.ok(row.includes(`<span class="r-tag ${key}">${label}</span>`), label);
  }
});

test('Equipped inspection shows one slot, effective bonuses, engraving and matching shortcuts', () => {
  const s = createTownParty(data);
  const weapon = s.inventoryGear[0];
  weapon.enhance = 3;
  weapon.fractured = true;
  weapon.engravings.push(s.engravingsBag.shift());
  const closed = render(renderInventoryView, s);
  assert.equal(countOf(closed, /data-action="inspect-equipped"/g), 5); // Weapon, armour, two accessories, core
  assert.doesNotMatch(closed, /id="equip-inspect"/);

  s.selectedEquippedSlot = 'weapon';
  const before = structuredClone(s);
  const html = render(renderInventoryView, s);
  assert.deepEqual(s, before);
  assert.match(html, /data-eq-slot="weapon"[^>]+aria-expanded="true"/);
  assert.equal(html.match(/aria-expanded="true"/g).length, 1);
  assert.match(html, /출력 \+5</);
  assert.match(html, /각인 1\/1/);
  const engDesc = data.engravingsById[weapon.engravings[0].id].optDesc;
  assert.ok(!html.includes(engDesc) && !html.includes('기본 +4')); // The summary leaves the details to the other parts

  s.inspectTab = 'stats';
  const sources = render(renderInventoryView, s);
  assert.match(sources, /출력<\/span><strong[^>]*>\+5<\/strong>/);
  assert.match(sources, /기본 \+4 · 강화 \+1/);
  assert.match(sources, /균열 −3/);
  s.inspectTab = 'engravings';
  assert.ok(render(renderInventoryView, s).includes(engDesc));
  s.inspectTab = 'summary';
  assert.match(html, /data-action="unequip-gear" data-eq-slot="weapon"/);
  for (const sub of ['enhance', 'engrave']) {
    assert.ok(html.includes('data-facility="workshop" data-sub="' + sub + '" data-slot="weapon"'));
  }

  s.selectedEquippedSlot = 'acc2';
  const empty = render(renderInventoryView, s);
  assert.match(empty, /장신구 2 비어 있음/);
  assert.doesNotMatch(empty, /data-action="unequip-gear"/);
  s.inventoryGear.push({ uid: 'ring', id: 'ring_pain', engravings: [] });
  equipGear(s, data, 'ring', s.selectedEquippedSlot);
  assert.equal(s.equipped.acc1, null);
  assert.equal(s.equipped.acc2, 'ring');
  assert.match(render(renderInventoryView, s), /data-action="unequip-gear" data-eq-slot="acc2"/);
});

test('Consumables omit zero stock, actions and materials, including fully empty sections', () => {
  const s = createTownParty(data);
  Object.assign(s, {
    inventoryTab: 'consumables', potions: 0, antidotes: 0, manaPotions: 0, etherAmpoules: 0,
    unstableManaDrinks: 0, chantElixirs: 0, stabilizers: 0, suppressants: 0, catalysts: 0,
  });
  const empty = render(renderInventoryView, s);
  assert.doesNotMatch(empty, /id="item-|use-field-|강화 안정제|과부하 억제제|심연의 촉매|×0/);
  assert.match(empty, /가진 소모품이 없어/);
  s.manaPotions = 2;
  s.suppressants = 1;
  s.materials.spore_core = 3;
  const mixed = render(renderInventoryView, s);
  assert.equal(countOf(mixed, /id="item-/g), 3);
  assert.equal(countOf(mixed, /data-action="use-field-mana"[^>]*data-mana-kind="mana_potion"/g), 2); // One button per member
  assert.match(mixed, /과부하 억제제/);
  assert.match(mixed, /B2F 부식 포자핵/);
  assert.doesNotMatch(mixed, /ether_ampoule|use-field-potion|강화 안정제|동력 코일|×0/);
});

test('Town renders only the selected facility tab and protects equipped gear from dismantling', () => {
  const s = createTownParty(data);
  s.lv = 2; // First ordinary decode becomes visible.
  s.inventoryGear.push({ ...s.inventoryGear[0], uid: 'spare' });
  s.selectedLibrarySkillId = 'sk_cinder_wick'; // The decode button is in the card of the picked book
  for (const [facility, sub, first, second] of [
    ['shop', 'tools', /data-shop-id="shop_potion"/, /data-shop-id="shop_stabilizer"/],
    ['library', 'decode', /data-action="select-library-slot"/, /data-action="learn-skill"/],
    ['appraiser', 'dismantle', /감정할 유물이 없어/, /data-action="dismantle-gear"/],
  ]) {
    s.townFacility = facility;
    const initial = render(renderTownView, s);
    assert.match(initial, first);
    assert.doesNotMatch(initial, second);
    s[facility + 'SubView'] = sub;
    const next = render(renderTownView, s);
    assert.doesNotMatch(next, first);
    assert.match(next, second);
    assert.doesNotMatch(next, /data-gear-uid="g[12]"/);
  }
});

test('Every workshop bench is one tap away, shows only its own action and quotes the selected gear level', () => {
  const s = createTownParty(data);
  s.townFacility = 'workshop';
  s.selectedWorkshopEngUid = s.engravingsBag[0].uid;
  assert.match(render(renderTownView, s), /data-sub="enhance"[^>]*>강화</); // Opens on the first bench, no lobby
  const actions = {
    enhance: ['enhance', 'enhance-gear'], engrave: ['engrave', 'socket-eng'], expand: ['engrave', 'expand-slot'],
    mutate: ['mutate', 'synthesize-mut'], core: ['mutate', 'craft-core'],
  };
  for (const [sub, [tab, action]] of Object.entries(actions)) {
    s.workshopSubView = sub;
    const html = render(renderTownView, s);
    for (const key of ['enhance', 'engrave', 'mutate']) {
      assert.match(html, new RegExp(`aria-selected="${key === tab}" data-action="facility-sub" data-sub="${key}"`), `${sub} / ${key}`);
    }
    for (const [, name] of Object.values(actions)) {
      assert.equal(html.includes('data-action="' + name + '"'), action === name, sub + ' / ' + name);
    }
  }
  s.workshopSubView = 'enhance';
  s.inventoryGear[0].enhance = 6;
  s.stabilizers = 1;
  const html = render(renderTownView, s, { stabilizerChoices: { g1: true } });
  assert.match(html, /data-gear-uid="g1" data-expected-level="6" disabled/);
  assert.match(html, /data-action="toggle-stabilizer"[^>]*checked/);
  assert.match(html, /강화 성공 확률<\/span><span[^>]*>75%/);
  assert.match(html, /균열 방지 7\.5%/);
  assert.match(html, /실패 시 단계 유지 · 안정도 \+5%p/);
  assert.match(html, /막을 때만 소모/);
});
