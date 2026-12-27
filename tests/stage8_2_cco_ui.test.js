import { bootApp, buttonOf, rowOf } from './fakeDom.js';
import { clearFloor, createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { appraiseBatch, dismantleBatch } from '../src/engine/appraiser.js';
import { FLOOR_IDS, FLOOR_MATERIAL_KEYS, validateContracts } from '../src/engine/state.js';
import { craftTargetedRelic, savePreset } from '../src/engine/workshop.js';
import { FLOOR_MATERIALS } from '../src/ui/gearSlots.js';
import { CONTRACTS, getFloorTopRarity, renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { CRAFT_COST } from '../src/ui/renderWorkshop.js';

const data = await loadGameData();
const fresh = (patch) => Object.assign(createTownParty(data, { seedB1F: 17 }), { view: 'town', tab: 'town' }, patch);
const render = (view, s) => {
  const box = {};
  view(box, s, data);
  return box.innerHTML;
};
const gear = (uid, id, extra = {}) => ({ uid, id, extraSlots: 0, enhance: 0, fractured: false, locked: false, engravings: [], ...extra });
const relic = (uid, rolledRarity = '일반') => ({ uid, kind: 'gear', source: 'normal', floorId: 'B1F', label: '유물', rolledRarity });

test('A locked piece carries the lock on its row and the card offers the opposite action', () => {
  const s = fresh();
  s.inventoryGear.push(gear('a', 'staff_oak', { locked: true }), gear('b', 'staff_oak'));
  const list = render(renderInventoryView, s);
  assert.match(rowOf(list, 'gear:a'), /aria-label="잠김"/);
  assert.doesNotMatch(rowOf(list, 'gear:b'), /잠김/);
  assert.equal(rowOf(list, 'gear:g1'), undefined);
  s.selectedInvItem = 'gear:a';
  assert.match(buttonOf(render(renderInventoryView, s), 'toggle-gear-lock'), /data-gear-uid="a"[\s\S]*ico-unlock[\s\S]* 해제/);
  s.selectedInvItem = null;
  s.selectedEquippedSlot = 'weapon';
  assert.match(buttonOf(render(renderInventoryView, s), 'toggle-gear-lock'), /ico-lock[\s\S]* 잠금/);
  s.inventoryGear[0].locked = true;
  assert.match(buttonOf(render(renderInventoryView, s), 'inspect-equipped', 'data-eq-slot="weapon"'), /aria-label="[^"]* 잠김/);
});

test('Batch buttons promise exactly what the engine then does, and rendering changes nothing', () => {
  for (const [gold, appraisal] of [[500, 0], [500, 18], [75, 0], [19, 0], [0, 300]]) {
    const s = fresh({ townFacility: 'appraiser', gold });
    s.proficiencies.appraisal = appraisal; // 18: the level rises during the batch
    s.unidentifiedRelics = [relic('a'), relic('b', '영웅'), relic('c', '고급'), relic('d'), relic('e', '손상')];
    const before = structuredClone(s);
    const button = buttonOf(render(renderTownView, s), 'appraise-batch');
    assert.deepEqual(s, before);
    const res = appraiseBatch(s, data);
    assert.ok(button.includes(`${res.count}개 · ${res.totalGoldSpent}G`), `${gold} ${button}`);
    assert.equal(/ disabled/.test(button), res.count === 0);
  }
  for (const maxRarity of ['일반', '고급']) {
    const s = fresh({ townFacility: 'appraiser', appraiserSubView: 'dismantle' });
    s.inventoryGear.push(
      gear('a', 'staff_oak'), gear('b', 'staff_silver'), gear('c', 'staff_oak', { locked: true }),
      gear('d', 'staff_oak', { enhance: 1 }), gear('e', 'ring_pain')
    );
    const before = structuredClone(s);
    const button = buttonOf(render(renderTownView, s), 'dismantle-batch', `data-max-rarity="${maxRarity}"`);
    assert.deepEqual(s, before);
    const res = dismantleBatch(s, data, { maxRarity });
    assert.equal(res.count, maxRarity === '일반' ? 1 : 2);
    assert.ok(button.includes(`(${res.count})`) && button.includes(`+${res.totalGold}G · ◆+${res.totalShards}`));
  }
});

test('Town shows three presets, marks the worn one and escapes imported names', () => {
  const s = fresh();
  assert.match(buttonOf(render(renderTownView, s), 'apply-preset', 'data-preset-index="0"'), / disabled/);
  savePreset(s, 0, '기본');
  savePreset(s, 1, '<img src=x>');
  s.presets[1].members.gemchan.equipped.weapon = null;
  const html = render(renderTownView, s);
  assert.match(buttonOf(html, 'apply-preset', 'data-preset-index="0"'), /aria-pressed="true"/);
  assert.match(buttonOf(html, 'apply-preset', 'data-preset-index="1"'), /aria-pressed="false"/);
  assert.doesNotMatch(html, /<img/);
  s.unidentifiedRelics = [relic('a'), relic('b')];
  s.inventoryGear.push(gear('j', 'staff_oak'));
  const card = buttonOf(render(renderTownView, s), 'id="fac-appraiser"');
  assert.match(card, /미감정 2</);
  s.unidentifiedRelics = []; // With nothing to appraise the card points at the junk instead
  assert.match(buttonOf(render(renderTownView, s), 'id="fac-appraiser"'), /분해 1</);
});

test('Workshop shows the proficiency levels, and crafting quotes the real price', () => {
  const s = fresh({ townFacility: 'workshop' });
  s.proficiencies = { alchemy: 60, appraisal: 0, explore: 300 };
  assert.match(render(renderTownView, s), /연금 Lv\.2<[\s\S]*감정 Lv\.0 · 할인 없음<[\s\S]*탐사 Lv\.5 · 판정 \+2</);

  s.workshopSubView = 'craft';
  assert.match(buttonOf(render(renderTownView,s),'craft-targeted-relic'),/ disabled/);
  Object.assign(s, { b1fCleared: true, b2fCleared: true, gold: 40, shards: 15, craftSlot: 'acc' });
  s.metal=1;
  s.craftFloorId='B2F';
  const html = render(renderTownView, s);
  assert.equal((html.match(/select-craft-floor/g) || []).length, 3);
  const button = buttonOf(html, 'craft-targeted-relic'); // Honor the selected unlocked floor
  assert.match(button, /data-slot="acc" data-floor="B2F"/);
  assert.doesNotMatch(button, / disabled/);
  const res = craftTargetedRelic(s, data, 'acc', 'B2F');
  assert.deepEqual(res.cost, CRAFT_COST);
  assert.match(buttonOf(render(renderTownView, s), 'craft-targeted-relic'), / disabled/);
  assert.deepEqual(Object.fromEntries(FLOOR_MATERIALS.map((m) => [m.floorId, m.key])), { ...FLOOR_MATERIAL_KEYS });
});

test('The briefing follows the picked floor; contracts need a cleared floor and stop at two', () => {
  const s = fresh({ view: 'dungeon', b1fCleared: true });
  const first = render(renderDungeonView, s); // No pick yet: the deepest open floor
  assert.match(buttonOf(first, 'confirm-sortie'), /data-floor="B2F"/);
  assert.match(buttonOf(first, 'select-sortie-floor', 'data-floor="B3F"'), / disabled/);

  s.sortieFloorId = 'B2F';
  const open = render(renderDungeonView, s);
  assert.doesNotMatch(open, /set-tactics|전술 전투/);
  for (const mob of data.floors.B2F.monsters) {
    assert.ok(open.includes(mob.name), mob.name);
  }
  assert.match(buttonOf(open, 'confirm-sortie'), /data-floor="B2F"/);
  assert.doesNotMatch(open, /toggle-risk-contract/);

  Object.assign(s, { sortieFloorId: 'B1F', sortieContracts: ['fury', 'famine'] });
  const risky = render(renderDungeonView, s);
  assert.match(buttonOf(risky, 'data-contract="fortified"'), / disabled/);
  assert.match(risky, /드롭률 \+30%/);
  assert.match(buttonOf(risky, 'data-contract="fatigue"'), /식지 않는 손/);
  s.sortieContracts = ['fatigue', 'fury'];
  assert.match(render(renderDungeonView, s), /골드·파편 \+33% · 유물 드롭률 \+15%/);
  s.sortieFloorId = 'B9F'; // Locked: a stale pick falls back to an open floor
  assert.match(buttonOf(render(renderDungeonView, s), 'confirm-sortie'), /data-floor="B2F"/);
  for (const c of CONTRACTS) assert.equal(validateContracts(s, 'EX', [c.id]), null);
});

test('The codex button opens the briefing; going down after a boss still enters at once', async (t) => {
  const s = fresh({ townFacility: 'codex', b1fCleared: true, sortieContracts: ['fury'] });
  const app = await bootApp(t, data, s);
  app.click('data-action="codex-jump-floor"', 'data-floor="B1F"');
  const { sortieFloorId, sortieContracts, run } = app.load();
  assert.deepEqual([sortieFloorId, sortieContracts, run], ['B1F', [], null]);
  assert.match(app.html, /id="sortie-brief"/);

  app.click('data-action="confirm-sortie"');
  assert.equal(app.load().currentFloor, 'B1F');
  assert.match(app.html, /id="node-map"/);
});

test('After the guardian falls the map offers the next floor, and one tap starts it', async (t) => {
  const s = fresh({ b1fCleared: true });
  clearFloor(s, data);
  const app = await bootApp(t, data, s);
  app.click('data-action="run-descend"', 'data-floor="B2F"');
  assert.equal(app.load().currentFloor, 'B2F');
  assert.match(app.html, /id="node-map"/);
});

test('Top rarity follows the drop tables floor by floor', () => {
  assert.deepEqual(
    FLOOR_IDS.map((id) => getFloorTopRarity(id, data)),
    ['희귀', '영웅', '영웅', '영웅', '전설', '전설', '전설', '전설', '전설', '신화', '신화']
  );
});
