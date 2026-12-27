import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
const buttonOf = (html, ...attrs) =>
  (html.match(/<button\b[\s\S]*?<\/button>/g) || []).find((b) => attrs.every((a) => b.includes(a)));

test('A locked piece carries the grid mark and the card offers the opposite action', () => {
  const s = fresh();
  s.inventoryGear.push(gear('a', 'staff_oak', { locked: true }), gear('b', 'staff_oak'));
  const grid = render(renderInventoryView, s);
  assert.match(buttonOf(grid, 'gear:a'), /cell-lock/);
  assert.doesNotMatch(buttonOf(grid, 'gear:b'), /cell-lock/);
  assert.equal(buttonOf(grid, 'gear:g1'), undefined);
  s.selectedInvItem = 'gear:a';
  assert.match(buttonOf(render(renderInventoryView, s), 'toggle-gear-lock'), /data-gear-uid="a"[\s\S]*ico-unlock[\s\S]* 해제/);
  s.selectedInvItem = null;
  s.selectedEquippedSlot = 'weapon';
  assert.match(buttonOf(render(renderInventoryView, s), 'toggle-gear-lock'), /ico-lock[\s\S]* 잠금/);
  s.inventoryGear[0].locked = true;
  assert.match(buttonOf(render(renderInventoryView, s), 'inspect-equipped', 'data-eq-slot="weapon"'), /cell-lock/);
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
    assert.ok(button.includes(`가능 ${res.count}개 · 총 ${res.totalGoldSpent}G`), `${gold} ${button}`);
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
  assert.match(card, /유물 2/);
  assert.match(card, /잡템 1/);
});

test('Workshop lobby shows the proficiency levels, and crafting quotes the real price', () => {
  const s = fresh({ townFacility: 'workshop' });
  s.proficiencies = { alchemy: 60, appraisal: 0, explore: 300 };
  assert.match(render(renderTownView, s), /연금 <b>Lv\.2[\s\S]*조율[\s\S]*감정 <b>Lv\.0[\s\S]*탐사 <b>Lv\.5[\s\S]*\+15%p/);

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

test('Picking a floor opens a briefing; contracts need a cleared floor and stop at two', () => {
  const s = fresh({ view: 'dungeon', b1fCleared: true });
  const closed = render(renderDungeonView, s);
  assert.doesNotMatch(closed, /confirm-sortie|sortie-brief/);
  assert.match(buttonOf(closed, 'data-floor="B3F"'), / disabled/);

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
  s.sortieFloorId = 'B9F'; // Locked: a stale pick opens nothing
  assert.doesNotMatch(render(renderDungeonView, s), /sortie-brief/);
  for (const c of CONTRACTS) assert.equal(validateContracts(s, 'EX', [c.id]), null);
});

test('The codex button opens the briefing; going down after a boss still enters at once', async () => {
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const handlerOf = (action) => main.split(`if (action === '${action}') {`)[1].split('if (action === ')[0];
  const jump = handlerOf('codex-jump-floor');
  assert.doesNotMatch(jump, /switchFloor/);
  assert.match(jump, /state\.sortieFloorId = target\.dataset\.floor;[\s\S]*openView\('dungeon'\)/);
  assert.match(handlerOf('descend-next-floor'), /switchFloor\(state, nextFloor, \{ data \}\)/);
  assert.match(handlerOf('next-ex-depth'), /advanceExDepth\(state, data\)/);
});

test('Top rarity follows the drop tables floor by floor', () => {
  assert.deepEqual(
    FLOOR_IDS.map((id) => getFloorTopRarity(id, data)),
    ['희귀', '영웅', '영웅', '영웅', '전설', '전설', '전설', '전설', '전설', '신화', '신화']
  );
});
