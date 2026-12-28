import { persistPanels, townState } from '../src/ui/partyBridge.js';
import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { equipSkillToSlot, learnSkill } from '../src/engine/library.js';
import { createSaveManager } from '../src/engine/save.js';
import { describeSkillStatScaling, getEffectiveStats } from '../src/engine/stats.js';
import { socketEngraving } from '../src/engine/workshop.js';
import { icon } from '../src/ui/icons.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderTownView } from '../src/ui/renderTown.js';

const data = await loadGameData();
const fresh = (patch) => Object.assign(createTownParty(data, { seedB1F: 17 }), { view: 'town', tab: 'town' }, patch);
const render = (view, s) => {
  const box = {};
  view(box, s, data);
  return box.innerHTML;
};
const countOf = (html, re) => (html.match(re) || []).length;
const gear = (uid, id, extra = {}) => ({ uid, id, extraSlots: 0, enhance: 0, fractured: false, engravings: [], ...extra });
const eng = (uid, id, state = 'active') => ({ uid, id, state, progress: 0 });
const buttonOf = (html, ...attrs) =>
  (html.match(/<button\b[\s\S]*?<\/button>/g) || []).find((b) => attrs.every((a) => b.includes(a)));

test('No OS dropdown is left in the source or in any town screen', async () => {
  const dir = new URL('../src/ui/', import.meta.url);
  for (const file of await readdir(dir)) {
    assert.doesNotMatch(await readFile(new URL(file, dir), 'utf8'), /<select|<option/, file);
  }
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /equip-skill-select|getElementById\(\s*['"`]sel-/);
  const s = fresh();
  for (const [facility, key, subs] of [
    ['library', 'librarySubView', ['loadout', 'decode']],
    ['workshop', 'workshopSubView', ['menu', 'enhance', 'engrave', 'mutate', 'expand']],
  ]) {
    for (const sub of subs) {
      Object.assign(s, { townFacility: facility, [key]: sub });
      assert.doesNotMatch(render(renderTownView, s), /<select/, sub);
    }
  }
});

test('Loadout shows four slots, every owned skill with its slot badge, and one equip button', () => {
  const s = fresh({ townFacility: 'library', selectedSkillSlot: 2 });
  const stats = getEffectiveStats(s, data);
  const closed = render(renderTownView, s);
  assert.equal(countOf(closed, /data-action="select-library-slot"/g), 4);
  assert.equal(countOf(closed, /aria-pressed="true"/g), 1);
  assert.match(buttonOf(closed, 'data-slot-index="2"'), /is-selected/);
  assert.equal(countOf(closed, /class="skill-tile /g), s.unlockedSkills.length);
  s.equippedSkills.forEach((id, i) => {
    assert.ok(buttonOf(closed, 'skill-tile', `data-skill-id="${id}"`).includes(`${i + 1}번`));
    assert.ok(closed.includes(describeSkillStatScaling(data.skillsById[id], stats, data).shortLabel));
  });
  assert.doesNotMatch(closed, /quick-equip-skill|library-skill-detail/);

  s.selectedLibrarySkillId = 'focus_pulse';
  const spare = render(renderTownView, s);
  assert.match(buttonOf(spare, 'quick-equip-skill'), /data-slot-index="2"[^>]*>선택 슬롯\(3번\)에 교체/);
  assert.ok(spare.includes(data.skillsById.focus_pulse.desc));

  s.selectedLibrarySkillId = 'bolt';
  const swap = render(renderTownView, s);
  assert.match(buttonOf(swap, 'quick-equip-skill'), /1번 ↔ 3번/);
  const bolt = describeSkillStatScaling(data.skillsById.bolt, stats, data);
  assert.ok(swap.includes(`기본 피해 ${bolt.base}`) && swap.includes(bolt.shortLabel));
  assert.equal(swap.includes(bolt.detailLines[0]), false);
  assert.doesNotMatch(buttonOf(swap, 'select-library-slot', 'data-slot-index="1"'), /loadout-scale/); // Names only while choosing

  s.librarySkillDetail = true; // The full maths takes the place of the tiles
  const maths = render(renderTownView, s);
  for (const line of bolt.detailLines) assert.ok(maths.includes(line), line);
  assert.doesNotMatch(maths, /class="skill-tile /);
  assert.ok(buttonOf(maths, 'quick-equip-skill'));
  s.librarySkillDetail = false;

  s.selectedLibrarySkillId = s.equippedSkills[2];
  assert.doesNotMatch(render(renderTownView, s), /quick-equip-skill/);
  Object.assign(s, { selectedSkillSlot: 99, selectedLibrarySkillId: 'flare_nova' }); // Broken or stale values
  const stale = render(renderTownView, s);
  assert.match(buttonOf(stale, 'data-slot-index="0"'), /is-selected/);
  assert.doesNotMatch(stale, /library-skill-detail/);
});

test('Decode lists only skills of the current level, with one teaser and one skill-book notice', () => {
  const s = fresh({ townFacility: 'library', librarySubView: 'decode', skillBooks: ['triple_dart'] });
  for (const [lv, next] of [[1, 2], [2, null], [4, null], [7, null], [10, null], [13, null], [16, null]]) {
    s.lv = lv;
    const html = render(renderTownView, s);
    for (const sk of data.skills.filter((k) => !k.unlockedByDefault)) {
      assert.equal(html.includes(`data-skill-id="${sk.id}"`), !sk.requiresSkillBook && sk.reqLv <= lv, `${lv} ${sk.id}`);
    }
    assert.equal(countOf(html, /ico-lock/g), next ? 1 : 0);
    if (next) assert.ok(html.includes(`${icon('lock')} Lv.${next} 달성 시 일반 4종 해독 가능`));
    assert.equal(countOf(html, /ico-skillbook/g), 1);
  }
});

test('Skills open level by level: hidden and refused before the level, decoded once at it', () => {
  const s = fresh({ townFacility: 'library', librarySubView: 'decode', shards: 9999 });
  const tile = (id) => buttonOf(render(renderTownView, s), 'skill-tile', `data-skill-id="${id}"`);
  const order = data.skills.filter((sk) => !sk.unlockedByDefault && !sk.requiresSkillBook).sort((a, b) => a.reqLv - b.reqLv);
  assert.ok(order.length > 0);
  for (const sk of order) {
    s.lv = sk.reqLv - 1;
    const shards = s.shards;
    assert.equal(tile(sk.id), undefined, sk.id);
    assert.equal(learnSkill(s, data, sk.id).reason, 'level_too_low');
    assert.equal(s.shards, shards);

    s.lv = sk.reqLv;
    assert.ok(tile(sk.id), sk.id);
    s.selectedLibrarySkillId = sk.id;
    assert.ok(buttonOf(render(renderTownView, s), 'learn-skill', `data-skill-id="${sk.id}"`));
    assert.equal(learnSkill(s, data, sk.id).ok, true);
    assert.ok(s.shards < shards);
    assert.equal(tile(sk.id), undefined); // Decoded: it moves to the loadout tab
    s.librarySubView = 'loadout';
    assert.ok(tile(sk.id));
    s.librarySubView = 'decode';
  }
});

test('Equipping into the selected slot replaces or swaps, never duplicates', () => {
  const s = fresh({ townFacility: 'library', selectedSkillSlot: 1 });
  const [a, b, c, d] = s.equippedSkills;
  /** Does what the button on screen says. */
  const press = (id) => {
    s.selectedLibrarySkillId = id;
    const [, slot, skill] = buttonOf(render(renderTownView, s), 'quick-equip-skill').match(/data-slot-index="(\d)" data-skill-id="(\w+)"/);
    assert.equal(equipSkillToSlot(s, data, Number(slot), skill).ok, true);
  };
  press('focus_pulse');
  assert.deepEqual(s.equippedSkills, [a, 'focus_pulse', c, d]);
  press(d);
  assert.deepEqual(s.equippedSkills, [a, d, c, 'focus_pulse']);
  press(b);
  assert.deepEqual(s.equippedSkills, [a, b, c, 'focus_pulse']);
  assert.equal(new Set(s.equippedSkills).size, 4);
});

test('Transfer moves the picked engraving until the gear is full, then nothing is lost', () => {
  const s = fresh({ townFacility: 'workshop', workshopSubView: 'engrave', selectedWorkshopGearUid: 'm1' });
  s.inventoryGear.push(gear('m1', 'staff_zero_point'));
  const max = data.gearsById.staff_zero_point.slots;
  s.engravingsBag = Array.from({ length: max + 1 }, (_, i) => eng(`t${i}`, 'c_hp_1'));
  const target = s.inventoryGear.at(-1);
  for (let i = 0; i < max; i += 1) {
    s.selectedWorkshopEngUid = `t${i}`;
    const button = buttonOf(render(renderTownView, s), 'btn-gold', 'socket-eng');
    assert.doesNotMatch(button, / disabled/);
    const [, gearUid, engUid] = button.match(/data-gear-uid="(\w+)" data-eng-uid="(\w+)"/);
    assert.equal(socketEngraving(s, data, gearUid, engUid).ok, true);
    assert.equal(target.engravings.length, i + 1);
  }
  s.selectedWorkshopEngUid = `t${max}`;
  assert.match(buttonOf(render(renderTownView, s), 'btn-gold', 'socket-eng'), / disabled/);
  assert.equal(socketEngraving(s, data, 'm1', `t${max}`).reason, 'slots_full');
  assert.deepEqual([target.engravings.length, s.engravingsBag.length], [max, 1]);
});

test('Engraving workshop shows the selected gear sockets and names the gear on the transfer button', () => {
  const s = fresh({ townFacility: 'workshop', workshopSubView: 'engrave', gold: 100, shards: 100 });
  s.inventoryGear.push(gear('m1', 'staff_zero_point', { enhance: 7, engravings: [eng('x1', 'glass_cannon')] }));
  s.engravingsBag = [eng('a', 'c_atk_2'), eng('b', 'iron_price'), eng('c', 'wraith_step', 'overcome'), eng('d', 'mut_perpetual', 'overcome')];
  const max = data.gearsById.staff_zero_point.slots;

  const first = render(renderTownView, s);
  assert.match(buttonOf(first, 'data-action="select-workshop-gear"', 'aria-expanded="true"'), /data-gear-uid="g1"/);
  assert.equal(countOf(first, /data-action="select-workshop-eng"/g), 4);
  for (const [uid, tone] of [['a', 'rarity-uncommon'], ['b', 'tone-curse'], ['c', 'tone-gold'], ['d', 'rarity-legendary']]) {
    assert.ok(buttonOf(first, `data-eng-uid="${uid}"`).includes(tone), uid);
  }

  Object.assign(s, { selectedWorkshopGearUid: 'm1', selectedWorkshopEngUid: 'b' });
  const html = render(renderTownView, s);
  assert.match(buttonOf(html, 'data-gear-uid="m1"', 'aria-expanded="true"'), /rarity-mythic[\s\S]*\+7/);
  assert.match(html, new RegExp(`빈 슬롯 ${max - 1}<`));
  assert.equal(buttonOf(html, 'unsocket-eng'), undefined); // Folded while a storage engraving is picked
  assert.match(buttonOf(html, 'btn-gold', 'socket-eng'), /data-gear-uid="m1" data-eng-uid="b"\s*>\[영점의 연산봉\]에 전승하기/);
  for (const field of ['optDesc', 'curseDesc', 'overcomeDesc']) assert.ok(html.includes(data.engravingsById.iron_price[field]));

  s.selectedWorkshopEngUid = null;
  const idle = render(renderTownView, s);
  assert.equal(countOf(idle, /\+ 빈 슬롯/g), max - 1);
  assert.ok(buttonOf(idle, 'socket-row', 'data-eng-uid="x1"').includes(data.engravingsById.glass_cannon.optDesc));
  assert.doesNotMatch(idle, /unsocket-eng|purify-eng/);
  s.selectedWorkshopEngUid = 'x1'; // A socketed engraving opens in place with its own buttons
  const opened = render(renderTownView, s);
  assert.ok(opened.includes(data.engravingsById.glass_cannon.curseDesc));
  assert.ok(buttonOf(opened, 'unsocket-eng', 'data-eng-uid="x1"'));
  assert.ok(buttonOf(opened, 'purify-eng', 'data-eng-uid="x1"'));
  assert.doesNotMatch(opened, /engrave-preview/);
  s.selectedWorkshopEngUid = 'b';

  s.inventoryGear.at(-1).engravings = Array.from({ length: max }, (_, i) => eng(`f${i}`, 'c_hp_1'));
  const full = render(renderTownView, s);
  assert.match(buttonOf(full, 'btn-gold', 'socket-eng'), / disabled>/);
  assert.match(full, /data-sub="expand"/);
  s.workshopSlotFilter = 'armor'; // The selected weapon is filtered out: fall back to what is on screen
  assert.match(buttonOf(render(renderTownView, s), 'btn-gold', 'socket-eng'), /data-gear-uid="g2"/);
});

test('Crit and dodge appear once as a total with the stat share inside it', () => {
  const s = fresh();
  const rows = (html) => (html.match(/<div class="rate-row">[\s\S]*?<\/div>/g) || []).map((r) => r.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const custom = structuredClone(data);
  // The custom common staff has no rarity bonus. Its scalable stats and
  // catalogue total both need to describe the test's CALC-only weapon.
  const baseStats = { atk: 0, calc: 4, agi: 0, def: 0, maxHp: 0, maxMp: 0 };
  Object.assign(custom.gearsById.staff_novice, { baseStats, stats: { ...baseStats } });
  const show = (state) => {
    const box = {};
    renderInventoryView(box, state, custom);
    return box.innerHTML;
  };
  const chips = (html) => (html.match(/<span class="diff-chip[\s\S]*?<\/small><\/span>|<span class="diff-chip[^<]*<\/span>/g) || []).map((r) => r.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  s.selectedEquippedSlot = 'weapon';
  assert.deepEqual(chips(show(s)), ['연산 +4 → 치명타율 +2%']);
  s.inspectTab = 'stats';
  assert.deepEqual(rows(show(s)), ['치명타율 총 +2% 연산 +4 효과']);
  assert.doesNotMatch(show(s), /<span>치명타율<\/span>/);
  s.inventoryGear[0].engravings.push(eng('k', 'c_crit_1'));
  assert.deepEqual(rows(show(s)), ['치명타율 총 +6% 연산 +4 효과 +2% · 각인·패시브 +4%']);
  // The first level that reaches the 95% cap
  s.lv = Array.from({ length: 200 }, (_, i) => i + 1).find((n) => getEffectiveStats({ ...s, party:[{...s.party[0],lv:n},s.party[1]] }, custom,'gemchan').critChance >= 0.95);
  assert.match(rows(show(s))[0], /상한 95% 적용/);
  s.lv = 1;
  s.equipped.weapon = null; // Not equipped: the comparison shows the same single total
  s.selectedInvItem = 'gear:g1';
  assert.equal(rows(show(s)).length, 1);
  s.inspectTab = 'summary';
  assert.deepEqual(chips(show(s)), ['연산 ▲4', '치명타율 총 ▲6%']);
});

test('The gear card opens one part at a time and hides the grid for the long ones', () => {
  const s = fresh({ selectedEquippedSlot: 'weapon' });
  s.inventoryGear[0].engravings.push(eng('k', 'glass_cannon'));
  const curse = data.engravingsById.glass_cannon.curseDesc;
  const show = (tab) => render(renderInventoryView, Object.assign(s, { inspectTab: tab }));
  for (const [tab, grid, hasCurse] of [['summary', true, false], ['stats', false, false], ['engravings', false, true], ['broken', true, false]]) {
    const html = show(tab);
    assert.equal(html.includes('class="inv-grid"'), grid, tab);
    assert.equal(html.includes(curse), hasCurse, tab);
    assert.equal(countOf(html, /aria-selected="true" data-action="inspect-tab"/g), 1);
    assert.ok(buttonOf(html, 'unequip-gear'));
  }
  s.selectedEquippedSlot = null; // No card open: a leftover tab must not hide the grid
  assert.match(show('stats'), /class="inv-grid"/);
});

test('Enhance, expand and mutate work on one selected item at a time', () => {
  const s = fresh({ townFacility: 'workshop', workshopSubView: 'enhance', selectedWorkshopGearUid: 'm1', gold: 999, shards: 999 });
  s.inventoryGear.push(gear('m1', 'staff_zero_point', { enhance: 2 }), gear('m2', 'ring_pain', { fractured: true }));
  const enhance = render(renderTownView, s);
  assert.equal(countOf(enhance, /data-action="enhance-gear"/g), 1);
  assert.ok(buttonOf(enhance, 'enhance-gear', 'data-gear-uid="m1"'));
  s.selectedWorkshopGearUid = 'm2';
  const broken = render(renderTownView, s);
  assert.ok(buttonOf(broken, 'data-gear-uid="m2"', '수리'));
  assert.doesNotMatch(broken, /enhance-gear/);
  Object.assign(s, { workshopSubView: 'expand', selectedWorkshopGearUid: 'm1', catalysts: 1 });
  assert.equal(countOf(render(renderTownView, s), /data-action="expand-slot"/g), 1);

  s.workshopSubView = 'mutate';
  const idx = data.mutationRecipes.length - 1;
  const recipe = data.mutationRecipes[idx];
  s.engravingsBag = [eng('p', recipe.a, 'overcome'), eng('q', recipe.b, 'overcome')];
  const mutate = render(renderTownView, s); // The recipe that can be made is offered first
  assert.equal(countOf(mutate, /data-action="select-recipe"/g), data.mutationRecipes.length);
  assert.ok(buttonOf(mutate, 'synthesize-mut', `data-recipe-idx="${idx}"`));
  assert.doesNotMatch(buttonOf(mutate, 'synthesize-mut'), / disabled/);
  s.workshopRecipeIdx = 0;
  assert.match(buttonOf(render(renderTownView, s), 'synthesize-mut'), /data-recipe-idx="0" disabled/);
});

/** Just enough DOM to boot src/main.js and click what it renders. */
function installFakeDom(savedState) {
  const makeNode = () => {
    const listeners = {};
    return {
      children: [], style: { setProperty() {} }, dataset: {}, listeners, textContent: '', innerHTML: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      setAttribute() {}, focus() {}, remove() {}, append() {}, appendChild: (n) => n,
      closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    };
  };
  const nodes = new Map();
  const doc = Object.assign(makeNode(), { body: makeNode(), createElement: makeNode });
  doc.getElementById = (id) => nodes.get(id) || nodes.set(id, makeNode()).get(id);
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
  return {
    main,
    load: () => townState(createSaveManager({ data }).load().state,data,true),
    click(...attrs) {
      const tag = buttonOf(main.innerHTML, ...attrs)?.match(/^<button\b[^>]*>/)[0];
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

test('main.js: slot and tile taps equip a skill, gear and engraving taps transfer and return it', async (t) => {
  const previous = ['window', 'document', 'fetch', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const s = fresh({ townFacility: 'library' });
  s.inventoryGear.push(gear('m1', 'staff_zero_point'));
  // Each fake document needs its own boot, even when Node shares the ESM cache.
  const app = installFakeDom(s);
  await import('../src/main.js?pickers');
  for (let i = 0; i < 200 && !app.main.innerHTML; i += 1) await new Promise((r) => setTimeout(r, 10));
  globalThis.window = { scrollTo() {} }; // Only after boot: the data loader uses it to tell browsers from Node

  app.click('data-slot-index="3"');
  app.click('skill-tile', 'data-skill-id="focus_pulse"');
  app.click('toggle-skill-detail');
  assert.equal(app.load().librarySkillDetail, true);
  app.click('quick-equip-skill');
  assert.equal(app.load().equippedSkills[3], 'focus_pulse');
  app.click('skill-tile', 'data-skill-id="focus_pulse"');
  assert.equal(app.load().selectedLibrarySkillId, null);

  const [first] = app.load().equippedSkills; // A skill from another slot trades places
  app.click('skill-tile', `data-skill-id="${first}"`);
  app.click('quick-equip-skill');
  assert.deepEqual([app.load().selectedSkillSlot, app.load().equippedSkills[0], app.load().equippedSkills[3]], [3, 'focus_pulse', first]);

  app.click('data-facility="hub"');
  app.click('data-facility="workshop"');
  app.click('data-sub="engrave"');
  app.click('data-gear-uid="m1"');
  app.click('data-eng-uid="e2"');
  app.click('btn-gold', 'socket-eng');
  const after = app.load();
  assert.deepEqual(after.inventoryGear.at(-1).engravings.map((e) => e.uid), ['e2']);
  assert.deepEqual(after.engravingsBag.map((e) => e.uid), ['e1']);
  assert.equal(after.selectedWorkshopEngUid, null);
  app.click('socket-row', 'data-eng-uid="e2"');
  app.click('unsocket-eng', 'data-eng-uid="e2"');
  assert.equal(app.load().engravingsBag.length, 2);
  assert.equal(app.load().selectedWorkshopEngUid, null);

  app.click('data-sub="menu"');
  app.click('data-sub="mutate"');
  app.click('select-recipe', 'data-recipe-idx="2"');
  assert.equal(app.load().workshopRecipeIdx, 2);
});
