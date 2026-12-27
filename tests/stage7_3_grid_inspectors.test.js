import { persistPanels, townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createSaveManager } from '../src/engine/save.js';
import { getEffectiveStats, getStatInspectionData } from '../src/engine/stats.js';
import { icon } from '../src/ui/icons.js';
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
const countOf = (html, re) => (html.match(re) || []).length;
const cellOf = (html, key) =>
  html.match(new RegExp(`<button[^>]*data-item-key="${key}"[\\s\\S]*?</button>`))?.[0];
const addGear = (s, uid, id, extra = {}) => {
  s.inventoryGear.push({ uid, id, extraSlots: 0, enhance: 0, fractured: false, engravings: [], ...extra });
};

test('Every bag tab is a 4-column grid whose cells carry the right marks and colours', () => {
  const s = fresh();
  addGear(s, 'm1', 'staff_zero_point', { enhance: 7 });
  const gear = render(renderInventoryView, s);
  assert.match(gear, /class="inv-grid"/);
  assert.doesNotMatch(gear, /item-row|inspect-card/);
  assert.equal(countOf(gear, /data-item-key="gear:/g), 1);
  assert.equal(countOf(gear, /class="inv-cell[ "]/g) % 4, 0); // Empty cells complete the row
  assert.equal(countOf(gear, /class="paperdoll-slot filled/g), 2);
  assert.doesNotMatch(gear, /data-item-key="gear:g[12]"|cell-mark">E</);
  const mythic = cellOf(gear, 'gear:m1');
  assert.match(mythic, /rarity-mythic/);
  assert.match(mythic, /cell-badge">\+7</);
  assert.match(mythic, /cell-mark">Lv\.1</);
  assert.match(mythic, /socket-dots/);

  s.inventoryTab = 'engravings';
  s.engravingsBag = [
    ['a', 'mut_perpetual', 'active', '★'],
    ['b', 'glass_cannon', 'overcome', icon('overcome')],
    ['c', 'iron_price', 'purified', icon('mana')],
    ['d', 'wraith_step', 'active', icon('engrave')],
    ['e', 'c_atk_2', 'active', icon('sparkle')],
  ].map(([uid, id, state, icon]) => ({ uid, id, state, progress: 0, icon }));
  const engravings = render(renderInventoryView, s);
  for (const { uid, icon } of s.engravingsBag) {
    assert.ok(cellOf(engravings, `eng:${uid}`).includes(icon), uid);
  }

  s.inventoryTab = 'relics';
  const rarities = ['일반', '고급', '희귀', '영웅', '전설', '신화'];
  s.unidentifiedRelics = rarities.map((rolledRarity, i) => ({
    uid: `r${i}`, kind: 'gear', source: 'normal', floorId: 'B3F', label: '유물', rolledRarity,
  }));
  const relics = render(renderInventoryView, s);
  rarities.forEach((rarity, i) => {
    const cell = cellOf(relics, `relic:r${i}`);
    assert.ok(cell.includes(getRarityBadgeClass(rarity)), rarity);
    assert.match(cell, /cell-badge">B3F</);
  });
});

test('Consumable grid hides zero stock and shows counts and skill books in the same grid', () => {
  const s = fresh();
  Object.assign(s, { inventoryTab: 'consumables', potions: 4, antidotes: 0, skillBooks: ['flare_nova'] });
  s.materials.spore_core = 2;
  const html = render(renderInventoryView, s);
  assert.equal(countOf(html, /data-item-key=/g), 3);
  assert.match(cellOf(html, 'item:potion'), /cell-count">×4</);
  assert.match(cellOf(html, 'item:spore_core'), /cell-count">×2</);
  assert.match(cellOf(html, 'book:flare_nova'), /ico-skillbook/);
  assert.equal(cellOf(html, 'item:antidote'), undefined);

  s.selectedInvItem = 'item:antidote'; // Used up: a stale selection opens nothing
  assert.doesNotMatch(render(renderInventoryView, s), /inspect-card/);
});

test('One panel opens at a time and compares unequipped gear with the slot it would replace', () => {
  const s = fresh();
  addGear(s, 'ring', 'ring_silver_atk');
  addGear(s, 'pin', 'pin_brass');
  s.equipped.acc1 = 'ring';
  s.selectedEquippedSlot = 'acc1';
  s.selectedInvItem = 'gear:pin';
  const before = structuredClone(s);
  const html = render(renderInventoryView, s);
  assert.deepEqual(s, before);
  assert.equal(countOf(html, /class="inspect-card/g), 1);
  assert.equal(countOf(html, /aria-expanded="true"/g), 1);
  const now = getEffectiveStats(s, data);
  const next = getEffectiveStats({ ...s, equipped: { ...s.equipped, acc1: 'pin' } }, data);
  assert.ok(html.includes(`출력 ▼${now.atk - next.atk}<`));
  assert.ok(html.includes(`연산 ▲${next.calc - now.calc}<`));
  assert.match(html, /data-action="equip-gear"\s+data-gear-uid="pin">장신구 1에 장착/);

  s.selectedInvItem = null; // The equipped ring opens from its slot only.
  assert.match(render(renderInventoryView, s), /data-action="unequip-gear" data-eq-slot="acc1"/);
});

test('Stats screen drops the clutter badges and colours equipped gear by rarity', () => {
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
  assert.match(loadout, /class="badge gear-badge rarity-mythic"/);
  assert.match(loadout, /class="rarity-name rarity-mythic">영점의 연산봉</);
  assert.match(loadout, /gear-badge rarity-common/);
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

/** Just enough DOM to boot src/main.js and read what it renders. */
function installFakeDom(savedState) {
  const makeNode = () => {
    const listeners = {};
    return {
      children: [], style: { setProperty() {} }, dataset: {}, listeners, textContent: '', innerHTML: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      setAttribute() {}, focus() {}, remove() {},
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { this.children.push(node); return node; },
      closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    };
  };
  const nodes = new Map();
  const doc = makeNode();
  doc.body = makeNode();
  doc.createElement = makeNode;
  doc.getElementById = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  const store = new Map();
  const define = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, value });
  define('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  });
  persistPanels(savedState);
  assert.ok(createSaveManager({ data }).save(savedState).ok);
  define('document', doc);
  define('fetch', async () => ({ ok: false }));
  const main = doc.getElementById('main-view');
  const text = (node) => (typeof node === 'string' ? node : node.textContent + node.children.map(text).join(' '));
  return {
    main,
    popups: () => doc.body.children.map(text),
    load: () => townState(createSaveManager({ data }).load().state,data,true),
    /** Clicks the first rendered element that carries all these attributes. */
    click(...attrs) {
      const tag = (main.innerHTML.match(/<(?:button|tr)\b[^>]*>/g) || []).find((t) => attrs.every((a) => t.includes(a)));
      assert.ok(tag, `not on screen: ${attrs.join(' ')}`);
      assert.doesNotMatch(tag, /\sdisabled/);
      const dataset = {};
      for (const [, name, value] of tag.matchAll(/data-([\w-]+)="([^"]*)"/g)) {
        dataset[name.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
      }
      const target = { dataset, getAttribute: (n) => tag.match(new RegExp(`${n}="([^"]*)"`))?.[1] ?? null };
      main.listeners.click({ target: { closest: (sel) => (sel === '[data-action]' ? target : null) } });
    },
  };
}

test('main.js wires cells, stat rows, derived cards and the skill book with its popup', async (t) => {
  const previous = ['window', 'document', 'fetch', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const s = fresh();
  Object.assign(s, { view: 'inventory', tab: 'inventory', inventoryTab: 'consumables', skillBooks: ['flare_nova'] });
  // Each fake document needs its own boot, even when Node shares the ESM cache.
  const app = installFakeDom(s);
  await import('../src/main.js?inventory');
  for (let i = 0; i < 200 && !app.main.innerHTML; i += 1) await new Promise((r) => setTimeout(r, 10));

  // Same cell: open, close, open again
  const book = 'data-item-key="book:flare_nova"';
  app.click(book);
  assert.match(app.main.innerHTML, /use-skill-book/);
  app.click(book);
  assert.equal(app.load().selectedInvItem, null);
  assert.doesNotMatch(app.main.innerHTML, /use-skill-book/);
  app.click(book);
  app.click('data-action="use-skill-book"');
  assert.deepEqual(app.load().skillBooks, []);
  assert.ok(app.load().unlockedSkills.includes('flare_nova'));
  assert.doesNotMatch(app.main.innerHTML, /flare_nova|inspect-card/);
  assert.equal(app.popups().length, 1);
  assert.match(app.popups()[0], /새 술식 습득!/);
  assert.ok(app.popups()[0].includes(data.skillsById.flare_nova.name));

  // A worn item moves from its slot to the spare grid and back without being duplicated.
  app.click('data-inv-tab="gear"');
  assert.equal(cellOf(app.main.innerHTML, 'gear:g1'), undefined);
  app.click('data-action="inspect-equipped"', 'data-eq-slot="weapon"');
  app.click('data-action="unequip-gear"');
  assert.equal(app.load().equipped.weapon, null);
  app.click('data-item-key="gear:g1"');
  app.click('data-action="equip-gear"');
  assert.equal(app.load().equipped.weapon, 'g1');
  assert.equal(app.load().selectedEquippedSlot, 'weapon');
  assert.equal(app.load().selectedInvItem, null);
  assert.equal(cellOf(app.main.innerHTML, 'gear:g1'), undefined);
  app.click('data-action="close-inspect"');
  assert.doesNotMatch(app.main.innerHTML, /inspect-card/);
  app.click('data-action="list-control"', 'data-field="sort"', 'data-value="quality"');
  app.click('data-action="list-control"', 'data-field="filter"', 'data-value="locked"');
  assert.deepEqual(app.load().inventoryLists.gear, { sort: 'quality', filter: 'locked' });
  assert.match(app.main.innerHTML, /보유품 정렬 높은 품질순/);

  // Stat → derived → stat, then the same row closes
  globalThis.window = { scrollTo() {} }; // Only after boot: the data loader uses it to tell browsers from Node
  document.getElementById('bottom-nav').listeners.click({ target: { closest: () => ({ dataset: { view: 'stats' } }) } });
  app.click('data-stat="calc"');
  assert.equal(app.load().selectedStatKey, 'calc');
  app.click('trace-jump', 'data-derived="crit"');
  assert.deepEqual([app.load().selectedStatKey, app.load().selectedDerivedKey], [null, 'crit']);
  app.click('trace-jump', 'data-stat="calc"');
  assert.deepEqual([app.load().selectedStatKey, app.load().selectedDerivedKey], ['calc', null]);
  app.click('<tr', 'data-stat="calc"');
  assert.equal(app.load().selectedStatKey, null);
});

test('Grid and one-screen styles exist and keep the combat cockpit intact', async () => {
  const css = await readFile(new URL('../styles/components.css', import.meta.url), 'utf8');
  assert.match(css, /\.inv-grid \{[^}]*repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.inv-cell \{[^}]*aspect-ratio: 1;/);
  assert.match(css, /#app:has\(\.one-screen\)/);
  assert.match(css, /\.cockpit \{/);
});
