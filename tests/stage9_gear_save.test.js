import test from 'node:test';
import assert from 'node:assert/strict';
import * as p1 from '../src/engine/stage10.js';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION } from '../src/engine/state.js';
import { switchFloor } from '../src/engine/dungeon.js';
import { createGear, getGearInfo, normalizeGearTraits, rollGearTraits } from '../src/engine/gear.js';
import { appraiseRelic, getRelicCandidates } from '../src/engine/appraiser.js';
import { buyShopItem, savePreset } from '../src/engine/workshop.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { getEffectiveStats, getStatInspectionData } from '../src/engine/stats.js';
import {
  createSaveManager, decodeSaveCode, encodeSaveCode, migrateSaveState, SAVE_KEY,
} from '../src/engine/legacySave.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderAppraiserView } from '../src/ui/renderAppraiser.js';

const data = await loadGameData();
const current = await p1.loadGameData();
const fresh = () => createLegacyState(data, {});
const neutral = { itemLv:1, level:1, reqLv:1, quality:100, affixId:null, stability:0 };
const roundTrip = (s) => decodeSaveCode(encodeSaveCode(s), data);

test('v8 storage is preferred to v7 and upgraded once without rerolling gear or removing the backup', () => {
  const old = fresh();
  old.saveVersion = 8;
  old.proficiencies = { alchemy: 20, appraisal: 120, explore: 60 };
  old.gold = 555;
  old.codex.seenMobs.goblin_raider = { kills: 1 };
  old.codex.claimedRewards['goblin_raider:0'] = true;
  old.inventoryGear = old.inventoryGear.map(({ level, quality, affixId, ...g }) => g);
  Object.assign(old.inventoryGear[0], { locked: true, enhance: 10, extraSlots: 1, fractured: true });
  old.inventoryGear[0].engravings.push(old.engravingsBag.pop());
  assert.equal(savePreset(old, 0, '즐겨찾기').ok, true);
  const backup = JSON.stringify(old);
  const records = new Map([
    ['gemchan_labyrinth_save_v7', '{"saveVersion":7,"gold":1}'],
    ['gemchan_labyrinth_save_v8', backup],
  ]);
  let writes = 0;
  const sm = createSaveManager({ storage: {
    getItem: k => records.get(k),
    setItem(k, v) { writes++; records.set(k, v); },
  }, data });
  const loaded = sm.load().state;
  assert.equal(CURRENT_SAVE_VERSION, 9);
  assert.equal(data.statsConfig.saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(loaded.saveVersion, 9);
  assert.equal(loaded.gold, 555);
  assert.deepEqual(loaded.inventoryGear, old.inventoryGear.map(g => ({ ...g, ...neutral,freeReforge:true })));
  assert.deepEqual(getEffectiveStats(loaded, data), getEffectiveStats(old, data));
  for (const key of ['equipped', 'proficiencies', 'presets', 'uidSeq']) {
    assert.deepEqual(loaded[key], old[key], key);
  }
  assert.deepEqual(loaded.codex.seenMobs,old.codex.seenMobs);
  assert.deepEqual(loaded.codex.claimedRewards,old.codex.claimedRewards);
  assert.deepEqual(JSON.parse(records.get(SAVE_KEY)).inventoryGear, loaded.inventoryGear);
  assert.deepEqual(sm.load().state, loaded);
  assert.equal(writes, 1);
  assert.equal(records.get('gemchan_labyrinth_save_v8'), backup);
  const party = p1.migrateSaveState(loaded,current);
  assert.equal(party.saveVersion,10);
  assert.equal(current.statsConfig.saveVersion,p1.CURRENT_SAVE_VERSION);
  assert.deepEqual(party.inventoryGear.slice(0,loaded.inventoryGear.length),loaded.inventoryGear);
  assert.equal(party.presets[0].members.gemchan.equipped.weapon,loaded.equipped.weapon);
  assert.deepEqual(p1.decodeSaveCode(p1.encodeSaveCode(party),current),party);
});

test('v9 import validates numbers and affix IDs, keeps high enhancement and never changes the source', () => {
  const s = fresh();
  s.inventoryGear = [
    { uid: 'g1', id: 'staff_novice', level: '6.9', quality: 234, affixId: 'sharp', enhance: '452.7', engravings: null },
    { uid: 'g2', id: 'robe_academy', level: -8, quality: -15, affixId: '__proto__', enhance: Infinity, engravings: [null, { id: 'c_hp_1', state: 'active' }] },
    { uid: 'x', id: 'dagger_mana', level: [], quality: NaN, affixId: '<img onerror=x>', enhance: -7 },
    { uid: 'z', id: 'dagger_mana', level: {}, quality: '47.9', affixId: ['sharp'], enhance: 1e30 },
    null,
  ];
  const original = structuredClone(s);
  const m = migrateSaveState(s, data);
  assert.deepEqual(s, original);
  assert.deepEqual(m.inventoryGear.map(({ level, quality, affixId, enhance }) => [level, quality, affixId, enhance]), [
    [6, 120, 'sharp', 452], [1, 85, null, 0], [1, 100, null, 0], [1, 100, null, 0],
  ]);
  assert.ok(m.inventoryGear.every(g => Array.isArray(g.engravings)));
  assert.deepEqual(m.inventoryGear[0].engravings, []);
  assert.deepEqual(m.inventoryGear[1].engravings, [{ id: 'c_hp_1', state: 'active', uid: 'e21' }]);
  assert.deepEqual(roundTrip(m), m);
  assert.deepEqual(decodeSaveCode(JSON.stringify(m), data), m);
  assert.throws(() => migrateSaveState({ ...s, saveVersion: 10 }, data), /saveVersion/);
});

test('Starter items, fixed event rewards and shop purchases get independent neutral instances', () => {
  const s = fresh();
  const evt = resolveDungeonEvent({
    state: s, data, eventId: 'evt_senior_adventurer', floorState: s.floorStates.B1F, tileKey: 'test',
  });
  evt.choices[0].action();
  const shopById = { dagger: { kind: 'gear', currency: 'gold', cost: 1, targetId: 'dagger_mana' } };
  assert.ok(buyShopItem(s, { ...data, shopById }, 'dagger').ok);
  assert.equal(s.inventoryGear.length, 4);
  for (const g of s.inventoryGear) assert.deepEqual(g, createGear(g.uid, g.id, neutral));
  assert.equal(new Set(s.inventoryGear.map(g => g.uid)).size, 4);
  assert.notEqual(s.inventoryGear[2].engravings, s.inventoryGear[3].engravings);
});

test('Appraisal uses the selected weight interval for quality and affix, including later candidates and boxes', () => {
  for (const [kind, floorId, source, level] of [['gear', 'B4F', 'normal', 4], ['relic_box', 'EX', 'purple', 4]]) {
    const s = fresh();
    s.gold = 1000;
    const relic = { uid: 'r', kind, floorId, source, rolledRarity: '고급' };
    s.unidentifiedRelics = [relic];
    const pool = getRelicCandidates(relic, data);
    const chosen = pool.findIndex((c, i) => i > 0 && c.itemKind === 'gear');
    assert.ok(chosen > 0);
    const weight = rows => rows.reduce((sum, r) => sum + r.weight, 0);
    // Last quality and affix bucket of the chosen item.
    const roll = (weight(pool.slice(0, chosen)) + 0.9999 * pool[chosen].weight) / weight(pool);
    let calls = 0;
    const result = appraiseRelic(s, data, relic.uid, () => (++calls === 1 ? roll : 0.5));
    assert.equal(calls, kind === 'gear' ? 1 : 3);
    const gear = s.inventoryGear.at(-1);
    assert.equal(gear.id, pool[chosen].itemId);
    assert.deepEqual(normalizeGearTraits(gear), { ...neutral,itemLv:level,level,reqLv:2,quality:120,affixId:'sturdy' });
    assert.equal(result.gearInfo, `Lv.${level} · 요구 Lv.2 · 품질 120 · 접두 견고한 I`);
    assert.deepEqual(roundTrip(s).inventoryGear, s.inventoryGear);
  }
});

test('Quality endpoints and every affix are reachable independently', () => {
  assert.deepEqual(rollGearTraits(1, 0), {...neutral,quality:85});
  assert.deepEqual(rollGearTraits(2, 1), {...neutral,itemLv:4,level:4,reqLv:2,quality:120,affixId:'sturdy'});
  for (let q = 85; q <= 120; q++) {
    const traits = Array.from({ length: 8 }, (_, i) => rollGearTraits(2, (q-85 + (i + 0.5) / 40) / 36));
    assert.ok(traits.every(t => t.quality === q));
    assert.deepEqual(traits.map(t => t.affixId), [null, null, null, null, 'sharp', 'lucid', 'swift', 'sturdy']);
  }
});

test('Level, quality, affix and enhancement contribute exactly once per UID and match both inspection panels', () => {
  const s = fresh();
  const initial = getEffectiveStats(s, data);
  const gear = createGear('spare', 'staff_novice', { level: 7, quality: 120, affixId: 'lucid' });
  gear.enhance = 12;
  s.inventoryGear.push(gear);
  assert.deepEqual(getEffectiveStats(s, data), initial);
  s.selectedInvItem = 'gear:spare';
  const box = {};
  renderInventoryView(box, s, data);
  assert.ok(box.innerHTML.includes(getGearInfo(gear)));
  assert.match(box.innerHTML, /출력 ▲6/);
  assert.match(box.innerHTML, /연산 ▲2/);
  s.appraiserSubView = 'dismantle';
  renderAppraiserView(box, s, data);
  assert.ok(box.innerHTML.includes(getGearInfo(gear)));
  s.equipped.weapon = gear.uid;
  s.selectedInvItem = null;
  s.selectedEquippedSlot = 'weapon';
  s.inspectTab = 'stats';
  const final = getEffectiveStats(s, data);
  assert.equal(final.atk - initial.atk, Math.round(4*1.24*(1.2+0.8))-4);
  assert.equal(final.calc - initial.calc, 2);
  const rows = getStatInspectionData(s, data).byDerived.crit.critChance.sources;
  const affix = rows.find(r => r.id === 'calc').parts.find(p => p.kind === 'affix');
  assert.deepEqual([affix.uid, affix.value], ['spare', 2]);
  renderInventoryView(box, s, data);
  assert.match(box.innerHTML, /기본 \+4 · 장비 레벨 \+1 · 품질 \+1 · 강화 \+4/);
  assert.match(box.innerHTML, /수식어 \+2/);
  assert.doesNotMatch(box.innerHTML, /각인·패시브/);
  assert.equal(data.gearsById.staff_novice.stats.atk, 4);
});

test('v8 expedition, contracts, blessings and targeted relics survive migration and a second load', () => {
  const s = fresh();
  s.b1fCleared = true;
  s.pendingBlessing = 'meal';
  assert.ok(switchFloor(s, 'B1F', { contracts: ['fortified', 'fury'] }).ok);
  s.unidentifiedRelics = [{
    uid: 'r3', kind: 'gear', targetSlot: 'armor', source: 'event', floorId: 'B2F', rolledRarity: '고급',
  }];
  s.saveVersion = 8;
  delete s.codex.floorExploration;
  const m = roundTrip(s);
  assert.equal(m.saveVersion, 9);
  assert.equal(m.codex.floorExploration.B1F.visited, 1);
  for (const key of ['inDungeon', 'currentFloor', 'floorStates', 'activeContracts', 'runBlessing', 'unidentifiedRelics']) {
    assert.deepEqual(m[key], s[key]);
  }
  assert.deepEqual(roundTrip(m), m);
  const party = p1.migrateSaveState(m,current);
  assert.equal(party.migratedFrom.returnedFrom,'B1F');
  assert.equal(party.run,null);
  assert.deepEqual(party.activeContracts,[]);
  assert.deepEqual(party.unidentifiedRelics,m.unidentifiedRelics);
  assert.deepEqual(party.codex.floorExploration,m.codex.floorExploration);
});

test('Armor HP and accessory MP cross quality and level thresholds separately, without healing', () => {
  const s = fresh();
  const ring = createGear('ring', 'ring_silver_atk');
  s.inventoryGear.push(ring);
  s.equipped.acc2 = ring.uid;
  const armor = s.inventoryGear[1];
  const initial = getEffectiveStats(s, data);
  const vitals = [s.hp, s.mp];
  armor.id='mantle_infinite';
  ring.id='compass_worldline';
  const base = getEffectiveStats(s,data);
  for (const [itemLv,quality] of [[2,85],[3,99],[3,100],[11,120]]) {
    for (const g of [armor,ring]) Object.assign(g,normalizeGearTraits({itemLv,quality}));
    const after = getEffectiveStats(s,data);
    for (const key of ['maxHp','maxMp','atk','agi','calc','def']) {
      const delta = [armor,ring].reduce((sum,g)=>{
        const raw = data.gearsById[g.id].stats[key];
        return sum+Math.round(raw*(1+0.04*(itemLv-1))*(quality/100))-raw;
      },0);
      assert.equal(after[key]-base[key],delta,key);
    }
    assert.deepEqual([s.hp,s.mp],vitals);
  }
});
