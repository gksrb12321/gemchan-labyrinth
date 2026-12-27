import { bootApp, buttonOf, countOf, rowOf } from './fakeDom.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { getEffectiveStats, getStatInspectionData } from '../src/engine/stats.js';
import { getRarityBadgeClass } from '../src/ui/gearSlots.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderStatsView } from '../src/ui/renderStats.js';

const data = await loadGameData();
const fresh = () => createTownParty(data, { seedB1F: 17 });
function render(view, state) {
  const box = {};
  view(box, state, data);
  return box.innerHTML;
}
const addGear = (s, uid, id, extra = {}) => {
  s.inventoryGear.push({ uid, id, extraSlots: 0, enhance: 0, fractured: false, engravings: [], ...extra });
};

test('Every bag tab is a list of rows that carry the frame, tag and marks of their grade', () => {
  const s = fresh();
  addGear(s, 'm1', 'staff_zero_point', { enhance: 7 });
  const gear = render(renderInventoryView, s);
  assert.doesNotMatch(gear, /inspect-card|<img|background-image/);
  assert.equal(countOf(gear, /data-inspect-key="gear:/g), 3); // The spare staff and what the other member wears
  assert.equal(countOf(gear, /지피쨩 착용/g), 2);
  assert.equal(countOf(gear, /class="slot-tile r-/g), 2); // The worn weapon and robe
  assert.equal(countOf(gear, /class="slot-tile is-empty/g), 3);
  assert.doesNotMatch(gear, /data-inspect-key="gear:g[12]"/);
  const mythic = rowOf(gear, 'gear:m1');
  assert.match(mythic, /^<div class="item-row r-mythic /);
  assert.match(mythic, /<span class="r-tag mythic">신화<\/span>/);
  assert.match(mythic, />\+7</);
  assert.match(mythic, /Lv\.1/);
  assert.match(mythic, /socket-dots/);
  assert.match(mythic, /class="delta-line"><span class="delta-up">출력 ▲\d+</); // The change is on the row, before any tap
  assert.ok(buttonOf(mythic, 'data-action="equip-gear"', 'data-gear-uid="m1"'));

  s.inventoryTab = 'engravings';
  const samples = [
    ['a', 'mut_perpetual', 'active', 'legend', '변이 완성'],
    ['b', 'glass_cannon', 'overcome', 'rare', '극복'],
    ['c', 'iron_price', 'purified', 'rare', '정화'],
    ['d', 'wraith_step', 'active', 'rare', '저주 0/'],
    ['e', 'c_atk_2', 'active', 'uncommon', '기초'],
  ];
  s.engravingsBag = samples.map(([uid, id, state]) => ({ uid, id, state, progress: 0 }));
  const engravings = render(renderInventoryView, s);
  for (const [uid, id, , key, status] of samples) {
    const row = rowOf(engravings, `eng:${uid}`);
    assert.ok(row.includes(`r-${key} `) && row.includes(`r-tag ${key}`), id);
    assert.ok(row.includes(status), id);
  }

  s.inventoryTab = 'relics';
  const rarities = ['일반', '고급', '희귀', '영웅', '전설', '신화'];
  s.unidentifiedRelics = rarities.map((rolledRarity, i) => ({
    uid: `r${i}`, kind: 'gear', source: 'normal', floorId: 'B3F', label: '유물', rolledRarity,
  }));
  const relics = render(renderInventoryView, s);
  rarities.forEach((rarity, i) => {
    const row = rowOf(relics, `relic:r${i}`);
    assert.ok(row.includes(getRarityBadgeClass(rarity)), rarity);
    assert.match(row, /B3F 출토/);
  });
});

test('The supply list hides zero stock and shows counts, grades and skill books in the same rows', () => {
  const s = fresh();
  Object.assign(s, { inventoryTab: 'consumables', potions: 4, antidotes: 0, skillBooks: ['flare_nova'] });
  s.materials.spore_core = 2;
  const html = render(renderInventoryView, s);
  assert.equal(countOf(html, /<div class="item-row r-\w+ /g), 3); // Every row has a grade
  assert.match(rowOf(html, 'item-item-potion'), />×4</);
  assert.match(rowOf(html, 'item-item-spore_core'), />×2</);
  assert.ok(rowOf(html, 'item-book-flare_nova').includes(`r-tag ${{ 희귀: 'rare', 영웅: 'epic', 전설: 'legend' }[data.skillsById.flare_nova.rarity]}`));
  assert.equal(rowOf(html, 'item-item-antidote'), undefined);

  s.selectedInvItem = 'item:antidote'; // A selection from an old save opens nothing
  assert.doesNotMatch(render(renderInventoryView, s), /inspect-card/);
});

test('One card opens at a time and compares unequipped gear with the slot it would replace', () => {
  const s = fresh();
  addGear(s, 'ring', 'ring_silver_atk');
  addGear(s, 'pin', 'pin_brass');
  s.equipped.acc1 = 'ring';
  s.selectedEquippedSlot = 'acc1';
  s.selectedInvItem = 'gear:pin';
  const before = structuredClone(s);
  const html = render(renderInventoryView, s);
  assert.deepEqual(s, before);
  assert.equal(countOf(html, /class="card inspect-card/g), 1);
  assert.equal(countOf(html, /aria-expanded="true"/g), 1);
  const now = getEffectiveStats(s, data);
  const next = getEffectiveStats({ ...s, equipped: { ...s.equipped, acc1: 'pin' } }, data);
  assert.ok(html.includes(`출력 ▼${now.atk - next.atk}<`));
  assert.ok(html.includes(`연산 ▲${next.calc - now.calc}<`));
  assert.match(html, /slot-tile r-\w+ is-target"[^>]*data-eq-slot="acc1"/); // The strip shows where it would go
  assert.ok(buttonOf(html, 'data-action="equip-gear"', 'data-gear-uid="pin"'));

  s.selectedInvItem = null; // The equipped ring opens from its slot only.
  assert.match(render(renderInventoryView, s), /data-action="unequip-gear" data-eq-slot="acc1"/);
});

test('Stats screen drops the clutter badges and frames equipped gear by rarity', () => {
  const s = fresh();
  Object.assign(s, { winStreak: 7, b1fCleared: true, exMaxDepth: 3, endingCleared: true });
  addGear(s, 'm1', 'staff_zero_point', { enhance: 3, engravings: [{ uid: 'c1', id: 'wraith_step', state: 'active', progress: 0 }] });
  s.equipped.weapon = 'm1';
  for (const tab of ['numbers', 'loadout']) {
    s.statsTab = tab;
    const html = render(renderStatsView, s);
    assert.doesNotMatch(html, /활성 저주|연승|B1F|B10F|EX 심도/);
    assert.match(html, /엔딩 클리어/);
    assert.match(html, /Lv\.1/);
    assert.match(html, /fill-exp/);
  }
  const loadout = render(renderStatsView, s);
  const weapon = rowOf(loadout, '영점의 연산봉');
  assert.match(weapon, /^<div class="item-row r-mythic /);
  assert.match(weapon, /r-tag mythic">신화</);
  assert.match(weapon, />\+3</);
  assert.match(loadout, /<div class="item-row r-common /);
});

test('Stat rows show their impacts, derived cards show their sources, and the two link to each other', () => {
  const s = fresh();
  const { byStat, byDerived } = getStatInspectionData(s, data);
  assert.doesNotMatch(render(renderStatsView, s), /trace-card/);

  for (const [key, info] of Object.entries(byStat)) {
    s.selectedStatKey = key;
    s.selectedDerivedKey = null;
    const html = render(renderStatsView, s);
    assert.equal(countOf(html, /class="trace-card"/g), 1, key);
    assert.match(html, new RegExp(`data-stat="${key}">\\s*<td><button[^>]*aria-expanded="true"`));
    for (const impact of info.impacts) {
      assert.ok(html.includes(impact.text), impact.text);
      if (impact.group) assert.ok(html.includes(`class="trace-jump" data-action="inspect-derived" data-derived="${impact.group}"`));
    }
  }
  for (const [group, metrics] of Object.entries(byDerived)) {
    s.selectedStatKey = null;
    s.selectedDerivedKey = group;
    const html = render(renderStatsView, s);
    assert.equal(countOf(html, /class="trace-card"/g), 1, group);
    for (const metric of Object.values(metrics)) {
      assert.ok(html.includes(metric.formula), metric.formula);
      for (const src of metric.sources.filter((row) => row.kind === 'stat')) {
        assert.ok(html.includes(`class="trace-jump" data-action="inspect-stat" data-stat="${src.id}"`));
      }
    }
  }
  s.selectedDerivedKey = 'toString'; // Not a real group
  assert.doesNotMatch(render(renderStatsView, s), /trace-card/);
});

test('main.js wires supply rows, gear rows, stat rows, derived cards and the skill book with its popup', async (t) => {
  const s = fresh();
  Object.assign(s, { view: 'inventory', tab: 'inventory', inventoryTab: 'consumables', skillBooks: ['flare_nova'] });
  const app = await bootApp(t, data, s);

  app.click('data-action="use-skill-book"');
  assert.deepEqual(app.load().skillBooks, []);
  assert.ok(app.load().unlockedSkills.includes('flare_nova'));
  assert.doesNotMatch(app.html, /flare_nova|inspect-card/);
  assert.equal(app.popups().length, 1);
  assert.match(app.popups()[0], /새 술식 습득!/);
  assert.ok(app.popups()[0].includes(data.skillsById.flare_nova.name));

  // A worn item moves from its slot to the spare list and back without being duplicated.
  const spare = 'data-inspect-key="gear:g1"';
  app.click('data-inv-tab="gear"');
  assert.equal(buttonOf(app.html, spare), undefined);
  app.click('data-action="inspect-equipped"', 'data-eq-slot="weapon"');
  app.click('data-action="unequip-gear"');
  assert.equal(app.load().equipped.weapon, null);
  // Same row: open, close, open again
  app.click(spare);
  assert.match(app.html, /inspect-card/);
  app.click(spare);
  assert.equal(app.load().selectedInvItem, null);
  assert.doesNotMatch(app.html, /inspect-card/);
  app.click(spare);
  app.click('data-action="equip-gear"');
  assert.equal(app.load().equipped.weapon, 'g1');
  assert.equal(app.load().selectedEquippedSlot, 'weapon');
  assert.equal(app.load().selectedInvItem, null);
  assert.equal(buttonOf(app.html, spare), undefined);
  app.click('data-action="close-inspect"');
  assert.doesNotMatch(app.html, /inspect-card/);
  app.click('data-action="list-control"', 'data-field="sort"', 'data-value="quality"');
  app.click('data-action="list-control"', 'data-field="filter"', 'data-value="locked"');
  assert.deepEqual(app.load().inventoryLists.gear, { sort: 'quality', filter: 'locked' });
  assert.match(app.html, /보유품 정렬 높은 품질순/);

  // Stat → derived → stat, then the same row closes
  app.nav('stats');
  app.click('data-stat="calc"');
  assert.equal(app.load().selectedStatKey, 'calc');
  app.click('trace-jump', 'data-derived="crit"');
  assert.deepEqual([app.load().selectedStatKey, app.load().selectedDerivedKey], [null, 'crit']);
  app.click('trace-jump', 'data-stat="calc"');
  assert.deepEqual([app.load().selectedStatKey, app.load().selectedDerivedKey], ['calc', null]);
  app.click('<tr', 'data-stat="calc"');
  assert.equal(app.load().selectedStatKey, null);
});

test('Row, slot strip and inspector styles exist and hold a phone width', async () => {
  const [css, screens] = await Promise.all(['components', 'screens'].map((name) =>
    readFile(new URL(`../styles/${name}.css`, import.meta.url), 'utf8')));
  assert.match(css, /\.slot-strip \{[^}]*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.item-info \{[^}]*min-width: 0/);
  assert.match(css, /\.item-row \{/);
  assert.match(screens, /\.inspect-actions \{/);
  assert.match(css, /\.delta-up \{[^}]*var\(--emerald\)/);
  assert.match(css, /\.delta-down \{[^}]*var\(--crimson\)/);
});
