import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLegacyData as loadGameData, pickDialogue } from '../src/engine/dataLoader.js';
import { createLegacyState } from '../src/engine/state.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { getRelicCandidates, grantUnidentifiedRelic, dismantleBatch } from '../src/engine/appraiser.js';
import { fusionQuotes, applyFusion } from '../src/engine/fusion.js';
import { createGear, canInscribe } from '../src/engine/gear.js';
import { tryDropSkillBook, useSkillBook, learnSkill } from '../src/engine/library.js';
import { bookInfo } from '../src/engine/books.js';
import { socketEngraving } from '../src/engine/workshop.js';

import { recordSurvey, recordFloorExploration, claimSurvey } from '../src/engine/exploration.js';
import { switchFloor, returnToTown } from '../src/engine/dungeon.js';

const data = await loadGameData();
const fresh = () => createLegacyState(data, {});
const restore = state => decodeSaveCode(encodeSaveCode(state), data);

test('The expanded catalogue can appraise every new gear at its listed floor without changing old drops', () => {
  assert.equal(data.expansionGears.length, 40);
  assert.equal(data.affixes.length, 60);
  for (const gear of data.expansionGears) {
    const meta = {
      source: gear.rarity === '신화' ? 'final' : 'guardian', mobId: 'boss_omega_bug',
      kind: 'gear', floorId: gear.unlockFloor, rolledRarity: gear.rarity,
    };
    function eligible(relic) {
      return getRelicCandidates(relic, data).some(c => c.itemId === gear.id && c.weight > 0);
    }
    assert.equal(eligible(meta), false);
    meta.catalog = 'expansion';
    assert.equal(eligible(meta), true, gear.id);
    const prev = data.floorOrder[data.floorOrder.indexOf(meta.floorId) - 1];
    if (prev) assert.equal(eligible({...meta, floorId:prev}), false);
  }
  const s = fresh();
  const relic = grantUnidentifiedRelic(s, {kind:'gear', source:'normal', floorId:'B1F'}, () => 0);
  assert.equal(restore(s).unidentifiedRelics[0].catalog, 'expansion');
  const pool = getRelicCandidates(relic, data);
  const weight = list => list.reduce((sum,x) => sum+x.weight,0);
  const local = pool.filter(c => data.gearsById[c.itemId].unlockFloor === 'B1F');
  assert.ok(Math.abs(weight(local)/weight(pool) - 0.6) < 1e-8);
});

function setup() {
  const state = fresh();
  state.lv = 6;
  state.gold = state.shards = 1300;
  const donor = createGear('g3','ux_brush_blade',{level:6,quality:112,affixId:'sharp'});
  donor.enhance = 3;
  donor.extraSlots = 1;
  state.inventoryGear.push(donor);
  assert.ok(socketEngraving(state,data,'g3','e2').ok);
  return state;
}
const quote = (s, op) => fusionQuotes(s,data,'g1','g3').find(q => q.op === op);
test('Transfer and enhancement consume one item, return its engraving and survive a save round trip', () => {
  const state = setup();
  const before = getEffectiveStats(state, data);
  const q = quote(state, 'both-px_ink');
  assert.match(q.description, /먹빛/);
  assert.equal(q.gold, 215);
  assert.equal(q.shards, 185);
  q.patch.enhance = 999;
  assert.deepEqual(applyFusion(state, data, q), {ok:true,returned:1});
  assert.equal(applyFusion(state, data, q).ok, false);
  const s = restore(state);
  assert.deepEqual(s.inventoryGear.map(g => g.uid), ['g1','g2']);
  assert.equal(s.inventoryGear[0].enhance, 3);
  assert.equal(s.inventoryGear[0].inscription, 'px_ink');
  assert.equal(s.inventoryGear[0].affixId, null);
  assert.deepEqual(s.engravingsBag.map(e => e.uid), ['e1','e2']);
  assert.equal(s.gold, 1300-q.gold);
  assert.equal(s.shards, 1300-q.shards);
  const after = getEffectiveStats(s, data);
  assert.equal(after.atk, before.atk+2);
  assert.equal(after.agi, before.agi+1);
});

test('Fusion rejects stale, duplicate, locked, equipped, preset, insolvent and wrong-slot donors', () => {
  const s = setup();
  const q = quote(s, 'level');
  assert.equal(q.patch.level, 5);
  assert.equal(quote(s, 'quality').patch.quality, 106);
  assert.equal(quote(s, 'move-px_ink').patch.affixes.prefix.id,'px_ink');
  assert.equal(fusionQuotes(s,data,'g1','g1').length,0);
  const mutations = [
    x => x.inventoryGear[2].quality++,
    x => x.inventoryGear.push({...x.inventoryGear[2]}),
    x => x.inventoryGear[2].locked = true,
    x => x.inventoryGear[2].fractured = true,
    x => x.equipped.weapon = 'g3',
    x => x.presets[0] = {equipped:{weapon:'g3'}},
    x => x.inventoryGear[2].id = 'robe_academy',
    x => x.inventoryGear[2].engravings[0].uid = 'e1',
    x => x.inDungeon = true,
    x => x.shards = 0,
  ];
  for (const change of mutations) {
    const modified = structuredClone(s);
    change(modified);
    const before = structuredClone(modified);
    assert.equal(applyFusion(modified, data, q).ok, false);
    assert.deepEqual(modified, before);
  }
  s.lv = 3;
  assert.equal(quote(s, 'level').patch.level, 3);
  s.inventoryGear[0].quality = 119;
  assert.equal(quote(s, 'quality').patch.quality, 120);
  assert.equal(canInscribe(data, s.inventoryGear[0], ['px_ink']), false);
  assert.equal(canInscribe(data, s.inventoryGear[1], 'px_ink'), false);
  assert.equal(canInscribe(data, s.inventoryGear[2], 'px_ink'), true);
});

test('Batch dismantling preserves perfect, transferred and alternate loadout gear', () => {
  const s = fresh();
  for (const uid of ['perfect','other','transfer','trash']) s.inventoryGear.push(createGear(uid,'staff_novice'));
  s.inventoryGear[2].quality = 120;
  s.presets[0] = {equipped:{weapon:'other'}};
  s.inventoryGear[4].inscription = 'px_ink';
  assert.deepEqual(dismantleBatch(s,data).dismantledUids,['trash']);
});

test('Books for the next floor are guaranteed, without locking out an existing guaranteed drop', () => {
  for (const [floorId, id] of Object.entries({
    B1F:'purge_veil',B2F:'spark_tap',B3F:'cryo_reserve',B4F:'triple_dart',B7F:'flare_nova',
  })) {
    const s = fresh();
    s.inDungeon = true;
    s.currentFloor = floorId;
    s.trackedBook = 'sk_sleet_shard';
    const drop = tryDropSkillBook(s, data, {floorId,tier:'수문장',rng:()=>0});
    assert.equal(drop.id,id);
    assert.deepEqual(s.skillBooks,[id]);
    assert.equal(s.bookWins.sk_sleet_shard,1);
    assert.equal(useSkillBook(s,data,id).ok,false);
    s.inDungeon = false;
    assert.ok(useSkillBook(s,data,id).ok);
    assert.equal(useSkillBook(s,data,id).ok,false);
  }
  const s = fresh();
  s.inDungeon = true;
  s.currentFloor = 'B4F';
  s.b4fCleared = true;
  s.trackedBook = 'sk_cinder_wick';
  assert.equal(tryDropSkillBook(s,data,{floorId:'B4F',tier:'정예',mobId:'ice_golem',rng:()=>0}).id,'triple_dart');
  assert.deepEqual(s.skillBooks,['triple_dart']);
  assert.equal(s.bookWins.sk_cinder_wick,1);
});

test('All 51 non-default books are trackable. Progress persists through saves and switching targets', () => {
  let s = fresh();
  assert.equal(data.skills.filter(sk => bookInfo(sk)).length,51);
  s.trackedBook = 'sk_cinder_wick';
  s.inDungeon = true;
  const win = () => tryDropSkillBook(s,data,{floorId:'B1F',tier:'일반',rng:()=>0.99});
  for (let i=0;i<5;i++) assert.equal(win(),null);
  s.trackedBook = 'sk_moss_spore';
  assert.equal(win(),null);
  s = restore(s);
  assert.equal(s.trackedBook,'sk_moss_spore');
  assert.equal(s.bookWins.sk_cinder_wick,5);
  s.trackedBook = 'sk_cinder_wick';
  assert.equal(win().id,'sk_cinder_wick');
  assert.equal(s.trackedBook,null);
  assert.equal(s.bookWins.sk_cinder_wick,undefined);
  assert.equal(s.bookWins.sk_moss_spore,1);
  s.inDungeon = false;
  assert.ok(useSkillBook(s,data,'sk_cinder_wick').ok);
  s.trackedBook = 'sk_moss_spore';
  s.lv = 2;
  s.shards = 999;
  assert.ok(learnSkill(s,data,s.trackedBook).ok);
  assert.equal(s.trackedBook,null);
  assert.deepEqual(s.bookWins,{});
});

test('Mythic tracking advances only at the final boss or EX 3+ guardian', () => {
  for (const [floorId,tier,depth,eligible] of [
    ['B9F','수문장',1,false],['B10F','정예',1,false],['B10F','최종 보스',1,true],
    ['EX','수문장',2,false],['EX','일반',3,false],['EX','수문장',3,true],
  ]) {
    const s = fresh();
    s.inDungeon = true;
    s.currentFloor = floorId;
    s.exDepth = depth;
    s.trackedBook = 'sk_white_horizon';
    tryDropSkillBook(s,data,{floorId,tier,rng:()=>0.99});
    assert.equal(!!s.bookWins.sk_white_horizon,eligible);
  }
});

test('Dialogue cycles have separate bags, avoid boundary repeats and leave catalogue order intact', () => {
  const sample = {dialogues:{a:['x','y','z'], b:['w','b']}};
  const draw = key => pickDialogue(sample,key,{rng:()=>0});
  assert.deepEqual([draw('a'),draw('b'),draw('a'),draw('a')],['x','w','y','z']);
  assert.notEqual(pickDialogue(sample,'a',{rng:()=>1}), 'z');
  assert.deepEqual(sample.dialogues.a,['x','y','z']);
  assert.equal(Object.values(data.dialogues).flat().length,346);
});

test('Full exploration pays once per floor. Counts survive return and cannot multiply on reload', () => {
  let s = fresh();
  switchFloor(s, 'B1F', { data });
  const f = s.floorStates.B1F;
  const count = f.layout.map.join('').replaceAll('#','').length;
  f.layout.map.forEach((row,y) => [...row].forEach((tile,x) => {
    if (tile !== '#') f.flags.roomsEntered[x + ',' + y] = true;
  }));
  Object.assign(f.flags,{gateOpen:true,eliteDead:true,chestOpen:true,bossDead:true});
  for (const type of ['loot','buff','hazard']) recordSurvey(s,'B1F','finds',type);
  for (const id of ['evt_smith','evt_field_anvil']) recordSurvey(s,'B1F','events',id);
  recordFloorExploration(s,'B1F');
  assert.equal(claimSurvey(s,'B1F'),false);
  s = restore(s);
  returnToTown(s);
  assert.deepEqual(s.codex.floorTotals.B1F, {rooms:count,runs:1});
  assert.equal(claimSurvey(s,'B1F'),true);
  assert.equal(claimSurvey(s,'B2F'),false);
  s = restore(s);
  assert.equal(claimSurvey(s,'B1F'),false);
  assert.equal(s.catalysts,1);
  switchFloor(s, 'B1F', { data });
  returnToTown(s);
  assert.deepEqual(s.codex.floorTotals.B1F, {rooms:count+1,runs:2});
});
