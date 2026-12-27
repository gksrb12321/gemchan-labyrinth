import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { createCombatSession } from '../src/engine/combat.js';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { switchFloor } from '../src/engine/dungeon.js';
import { createLegacyState, LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION } from '../src/engine/state.js';
import { ICON_NAMES, icon, mountIcons } from '../src/ui/icons.js';
import { renderCodexView } from '../src/ui/renderCodex.js';
import { renderCombatView } from '../src/ui/renderCombat.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderStatsView } from '../src/ui/renderStats.js';
import { renderSystemView } from '../src/ui/renderSystem.js';
import { renderTownView } from '../src/ui/renderTown.js';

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

test('Every icon name used by the screens and index.legacy.html exists', async () => {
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
  for (const [, name] of (await read('index.legacy.html')).matchAll(/data-icon="(\w+)"/g)) used.add(name);
  assert.ok(used.size > 65, `${used.size} names found`);
  assert.deepEqual([...used].filter((name) => !ICON_NAMES.includes(name)), []);
});

test('mountIcons fills the placeholders of index.legacy.html', () => {
  const el = { dataset: { icon: 'bag' }, innerHTML: '' };
  mountIcons({ querySelectorAll: (selector) => (selector === '[data-icon]:empty' ? [el] : []) });
  assert.equal(el.innerHTML, icon('bag'));
});

test('Icon markup never ends up in a tooltip or an accessible name', () => {
  const fresh = (patch) => {
    const s = createLegacyState(data);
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
  for (const workshopSubView of ['enhance', 'engrave', 'mutate', 'expand', 'craft']) {
    add(renderTownView, fresh({ townFacility: 'workshop', workshopSubView }), data);
  }
  for (const statsTab of ['numbers', 'loadout']) add(renderStatsView, fresh({ statsTab }), data);
  for (const codexTab of ['floors', 'monsters', 'recipes']) add(renderCodexView, fresh({ codexTab }), data);
  add(renderSystemView, fresh(), { getStatus: () => ({ storageAvailable: true, saveVersion: CURRENT_SAVE_VERSION }), encode: () => '' });
  for (const sortieFloorId of [null, 'B1F', 'B2F']) add(renderDungeonView, fresh({ view: 'dungeon', sortieFloorId }), data);
  const ctx = createCombatSession({ state: fresh(), data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  Object.assign(ctx.combat, { shield: 5, playerPoison: 2, calcGauge: 100 });
  Object.assign(ctx.combat.enemy, { shield: 5, burn: 2, reflect: true });
  add(renderCombatView, ctx);

  for (const html of screens) {
    assert.match(html, /<svg class="ui-ico /);
    assert.doesNotMatch(html, /(?:title|aria-label)="[^"]*<svg/);
  }
});

test('Exploring: buttons and badges use icons, while the map, its legend and the feed keep emoji', () => {
  const s = createLegacyState(data);
  assert.equal(switchFloor(s, 'B1F').ok, true);
  s.floorStates.B1F.flags.bossDead = true;
  s.stepFeed = [{ floorId: 'B1F', x: 0, y: 0, kind: 'loot', icon: '🪙', text: '골드' }];
  Object.assign(s, {
    showLegend: true,
    endingCleared: true,
    activeContracts: ['fortified', 'famine'],
    runBlessing: { id: 'meal', remaining: 2 },
  });
  const box = { innerHTML: '' };
  renderDungeonView(box, s, data);
  const html = box.innerHTML;

  assert.match(html, /<span class="node-orb">🧙‍♀️<\/span>/);
  assert.match(html, /<span>🕹️레버<\/span>/);
  assert.match(html, /<span class="step-feed-ico">🪙<\/span>/);
  assert.match(html, /aria-label="리스크 계약 철벽, 기근"/);
  for (const id of ['left', 'up', 'down', 'right']) {
    assert.ok(html.match(new RegExp(`id="btn-step-${id}"[^>]*>(.*?)</button>`))[1] === icon(id), id);
  }
  const buttons = [...html.matchAll(/<button[^>]*class="btn[^>]*>.*?<\/button>/gs)].map(([button]) => button);
  const badges = [...html.matchAll(/<span class="badge[^>]*>.*?<\/span>/gs)].map(([badge]) => badge);
  assert.ok(buttons.length >= 8 && badges.length >= 4);
  assert.doesNotMatch([...buttons, ...badges].join(''), /\p{Extended_Pictographic}/u);
});
