import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { createCombatSession } from '../src/engine/combat.js';
import { loadGameData } from '../src/engine/dataLoader.js';
import { move, nextNodes, startRun } from '../src/engine/nodeRun.js';
import { createLegacyState, CURRENT_SAVE_VERSION } from '../src/engine/state.js';
import { renderBattleView } from '../src/ui/renderBattle.js';
import { ICON_NAMES, icon, mountIcons } from '../src/ui/icons.js';
import { renderCodexView } from '../src/ui/renderCodex.js';
import { renderCombatView } from '../src/ui/renderCombat.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderStatsView } from '../src/ui/renderStats.js';
import { renderSystemView } from '../src/ui/renderSystem.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { createTownParty, takeStep } from './partyFixture.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const data = await loadGameData();

test('Every icon is a decorative line drawing that inherits the text colour', () => {
  for (const name of ICON_NAMES) {
    const svg = icon(name);
    assert.match(svg, new RegExp(`^<svg class="ui-ico ico-${name}" viewBox="0 0 24 24" `), name);
    for (const attr of ['fill="none"', 'stroke="currentColor"', 'stroke-width="1.75"', 'aria-hidden="true"']) {
      assert.ok(svg.includes(attr), `${name} ${attr}`);
    }
  }
  assert.equal(icon('no_such_icon'), '');
});

test('Every icon name used by the screens and index.html exists', async () => {
  // An unknown name renders nothing, so a typo would only show as a missing picture
  const files = (await readdir(new URL('../src/ui/', import.meta.url))).filter((f) => f !== 'icons.js');
  const used = new Set();
  for (const file of files) {
    const source = (await read(`src/ui/${file}`)).replace(/=== '\w+'/g, '');
    for (const [, args] of source.matchAll(/\bicon\(([^)]*)\)/g)) {
      for (const [, name] of args.matchAll(/'(\w+)'/g)) used.add(name);
    }
  }
  // Combat status chips: add(class, icon, short text, full text)
  for (const [, name] of (await read('src/ui/renderCombat.js')).matchAll(/\badd\([^;]*?,\s*'(\w+)',\s*['`]/g)) used.add(name);
  for (const [, name] of (await read('index.html')).matchAll(/data-icon="(\w+)"/g)) used.add(name);
  // Node kinds and city facilities keep their icon name in a table next to the label
  for (const [, name] of (await read('src/ui/renderRun.js')).matchAll(/: \['[^']+', '(\w+)', '/g)) used.add(name);
  for (const [, name] of (await read('src/ui/renderTown.js')).matchAll(/name: \['(\w+)', '/g)) used.add(name);
  assert.ok(used.size > 65, `${used.size} names found`);
  assert.deepEqual([...used].filter((name) => !ICON_NAMES.includes(name)), []);
});

test('mountIcons fills the placeholders of index.html', () => {
  const el = { dataset: { icon: 'bag' }, innerHTML: '' };
  mountIcons({ querySelectorAll: (selector) => (selector === '[data-icon]:empty' ? [el] : []) });
  assert.equal(el.innerHTML, icon('bag'));
});

test('Icon markup never ends up in a tooltip or an accessible name', () => {
  const fresh = (patch) => {
    const s = createTownParty(data);
    s.inventoryGear.push({ uid: 'a', id: 'staff_crystal', extraSlots: 0, enhance: 1, fractured: true, locked: true, engravings: [] });
    return Object.assign(s, { potions: 1, catalysts: 1, b1fCleared: true }, patch);
  };
  const box = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const screens = [];
  const add = (render, ...args) => {
    render(box, ...args);
    screens.push(box.innerHTML);
  };
  for (const inventoryTab of ['gear', 'engravings', 'relics', 'consumables']) {
    add(renderInventoryView, fresh({ inventoryTab, selectedInvItem: 'gear:a' }), data);
  }
  for (const townFacility of ['hub', 'shop', 'library', 'appraiser', 'workshop']) {
    add(renderTownView, fresh({ townFacility, appraiserSubView: 'dismantle' }), data);
  }
  for (const workshopSubView of ['enhance', 'engrave', 'mutate', 'expand', 'craft', 'core']) {
    add(renderTownView, fresh({ townFacility: 'workshop', workshopSubView }), data);
  }
  for (const statsTab of ['numbers', 'loadout']) add(renderStatsView, fresh({ statsTab }), data);
  for (const codexTab of ['floors', 'monsters', 'recipes']) add(renderCodexView, fresh({ codexTab }), data);
  add(renderSystemView, fresh(), { getStatus: () => ({ storageAvailable: true, saveVersion: CURRENT_SAVE_VERSION }), encode: () => '' });
  for (const sortieFloorId of [null, 'B1F', 'B2F']) add(renderDungeonView, fresh({ view: 'dungeon', sortieFloorId }), data);
  const run = fresh();
  assert.ok(startRun(run, data, 'B1F', { seed: 3 }).ok);
  add(renderDungeonView, run, data);
  move(run, data, nextNodes(run)[0].id, run.revision);
  add(renderDungeonView, run, data);
  const fight = fresh();
  assert.ok(startRun(fight, data, 'B1F', { seed: 3 }).ok);
  takeStep(fight, data, { fight: true });
  add(renderBattleView, fight, data, {});
  const legacy = Object.assign(createLegacyState(data.legacy), { potions: 1 });
  const ctx = createCombatSession({ state: legacy, data: data.legacy, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  Object.assign(ctx.combat, { shield: 5, playerPoison: 2, calcGauge: 100 });
  Object.assign(ctx.combat.enemy, { shield: 5, burn: 2, reflect: true });
  add(renderCombatView, ctx);

  // Plain text tabs such as the engraving list have no icon of their own
  assert.ok(screens.filter((html) => html.includes('<svg class="ui-ico ')).length > screens.length / 2);
  for (const html of screens) {
    assert.doesNotMatch(html, /(?:title|aria-label)="[^"]*<svg/);
  }
});

test('Every screen draws its marks as line icons: no emoji and no pictures', async () => {
  const s = createTownParty(data);
  Object.assign(s, { b1fCleared: true, endingCleared: true });
  assert.ok(startRun(s, data, 'B1F', { seed: 3, contracts: ['fortified', 'famine'] }).ok);
  s.runBlessing = { id: 'meal', remaining: 2 };
  const box = { innerHTML: '' };
  renderDungeonView(box, s, data, { wholeMap: true });
  const map = box.innerHTML;
  for (const [kind, name] of Object.entries({ battle: 'sword', elite: 'warn', event: 'help', spring: 'heart', treasure: 'gift', boss: 'victory' })) {
    assert.ok(map.match(new RegExp(`class="map-node [^"]*kind-${kind}"[\\s\\S]*?</button>`))[0].includes(icon(name)), kind);
  }
  assert.match(map, /계약 철벽/);
  assert.match(map, /계약 기근/);
  assert.match(map, /2전투/);
  takeStep(s, data, { fight: true });
  renderBattleView(box, s, data, {});
  const town = { innerHTML: '' };
  renderTownView(town, createTownParty(data), data);
  for (const html of [map, box.innerHTML, town.innerHTML]) {
    assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
    assert.doesNotMatch(html, /<img|<image|url\(/);
  }
  for (const sheet of await readdir(new URL('../styles/', import.meta.url))) {
    assert.doesNotMatch(await read(`styles/${sheet}`), /url\(|\brotate\(/, sheet);
  }
});
