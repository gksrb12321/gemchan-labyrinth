import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import { createLegacyState } from '../src/engine/state.js';
import { createGear } from '../src/engine/gear.js';
import { dismantleGear } from '../src/engine/appraiser.js';
import { fusionQuotes } from '../src/engine/fusion.js';
import { getEnhanceQuote, expandGearSlot } from '../src/engine/workshop.js';
import { bookInfo } from '../src/engine/books.js';

const d=await game.loadGameData(), fresh=()=>game.createInitialState(d,{});
const legacy=()=>createLegacyState(d.legacy,{});
const stats=(s,id)=>game.getEffectiveStats(s,d,id);
const roundTrip=s=>game.decodeSaveCode(game.encodeSaveCode(s),d);
function storage() {
  const entries=new Map();
  return {getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
}
test('P1 catalogues retain 56 Gemchan skills and 103 original gear records',()=>{
  assert.deepEqual([d.skills.length,d.gears.length,d.legacy.skills.length,d.legacy.gears.length],[72,128,56,103]);
  const s=fresh();
  assert.ok(!('hp' in s) && !('equipped' in s) && !('floorStates' in s));
  assert.equal(s.saveVersion,10);
  assert.deepEqual(s.party.map(m=>m.id),['gemchan','gptchan']);
  for (const m of s.party) {
    assert.deepEqual(Object.keys(m.equipped),game.EQUIP_SLOT_ORDER);
    assert.deepEqual(m.equippedSkills,d.heroes[m.id].deck);
    const st=stats(s,m.id);
    assert.deepEqual(['maxHp','maxMp','atk','calc','agi','def'].map(k=>st[k]),
      m.id==='gemchan'?[80,55,22,20,12,12]:[116,36,20,10,9,18]);
  }
  for (const sk of s.party[1].equippedSkills) assert.equal(bookInfo(d.skillsById[sk]),null);
  assert.throws(()=>stats(s),/hero_required/);
  assert.deepEqual(roundTrip(s),s);
});

test('S01 · import old JSON and Base64 once, including the original four-slot preset',()=>{
  const old=legacy();
  Object.assign(old,{lv:7,exp:91,hp:41,mp:23});
  old.presets[0]={name:'원본',equipped:old.equipped,equippedSkills:old.equippedSkills};
  const s=game.decodeSaveCode(JSON.stringify(old),d);
  assert.deepEqual(s.party.map(m=>[m.lv,m.exp,m.hp,m.mp]),[[7,91,41,23],[7,91,170,54]]);
  assert.equal(s.uidSeq,22);
  assert.deepEqual(s.party[1].equipped,{weapon:'g21',armor:'g22',acc1:null,acc2:null,core:null});
  assert.deepEqual(s.presets[0].members.gemchan.equipped,s.party[0].equipped);
  assert.notEqual(s.presets[0].members.gptchan.equipped,s.party[1].equipped);
  assert.deepEqual(roundTrip(s),s);
  assert.deepEqual(game.decodeSaveCode(game.encodeSaveCode(old),d),s);
  assert.deepEqual(game.migrateSaveState(s,d),s);
});
test('S02 · v8 grants a single free reforge, R1 preserves quality, socket progress and skill credit',()=>{
  const v=legacy();
  Object.assign(v.inventoryGear[0],{quality:118,enhance:9,locked:true,fractured:true});
  v.inventoryGear[0].engravings.push(v.engravingsBag.pop());
  v.skillMastery.bolt={xp:23,branch:'A',credit:32};
  const s=game.migrateSaveState(v,d);
  assert.deepEqual(s.inventoryGear[0],v.inventoryGear[0]);
  assert.deepEqual(s.party[0].skillMastery,v.skillMastery);
  const older=game.migrateSaveState({...v,saveVersion:8},d);
  assert.equal(older.inventoryGear[0].freeReforge,true);
  older.inventoryGear[0].freeReforge=false;
  assert.equal(roundTrip(older).inventoryGear[0].freeReforge,false);
});
test('S03 · risky expedition returns once with original earnings, relics and no fabricated win',()=>{
  const v=legacy();
  Object.assign(v,{hp:0,gold:99,potions:4,storedPotions:6,inDungeon:true,expedition:{safeGold:4,safeShards:0,noise:3},
    unidentifiedRelics:[{uid:'r121',risky:true},{uid:'r501',risky:true}]});
  const s=game.migrateSaveState(v,d);
  assert.equal(s.migratedFrom.returnedFrom,'B1F');
  assert.equal(s.party[0].hp,1);assert.equal(s.gold,99);
  assert.deepEqual([s.potions,s.storedPotions],[10,0]);
  assert.deepEqual(s.unidentifiedRelics,[{uid:'r121'},{uid:'r501'}]);
  assert.equal(s.party[1].equipped.weapon,'g502');
  assert.equal(s.expedition,null);assert.equal(s.run,null);assert.deepEqual(s.codex.seenMobs,{});
  assert.equal(v.expedition.noise,3);
  assert.deepEqual(roundTrip(s),s);
});
test('S04 · corrupt or newer saves block writes, quota errors leave the good key and exportable draft',()=>{
  const store=storage(),s=fresh();
  const key=game.SAVE_KEY;
  const oldKey='gemchan_labyrinth_save_v9',raw=JSON.stringify(legacy());
  store.setItem(oldKey,raw);
  const manager=game.createSaveManager({storage:store,data:d});
  assert.equal(manager.load().state.saveVersion,10);
  assert.equal(store.getItem(oldKey),raw);assert.equal(store.getItem(key+'.tmp'),null);
  const good=store.getItem(key);
  for (const [bad,code] of [['{','invalid_save'],['{"saveVersion":11}','future_version']]) {
    store.setItem(key,bad);
    assert.equal(manager.load().error,code);
    assert.equal(manager.save(s).ok,false);
    assert.equal(store.getItem(key),bad);
  }
  store.setItem(key,good);
  assert.ok(manager.load().ok);
  store.setItem=()=>{throw Error('quota');};
  assert.equal(manager.save(s).fallback,'memory');
  assert.deepEqual(JSON.parse(manager.getBackup()),s);
  assert.equal(store.getItem(key),good);
});
test('S05 · physical UID conflicts abort migration, missing definitions are quarantined',()=>{
  const v=legacy();
  v.inventoryGear.push(createGear('g1','robe_academy'));
  assert.throws(()=>game.migrateSaveState(v,d),/duplicate_uid/);
  v.inventoryGear[2]=createGear('g77','missing');
  v.equipped.acc1='g77';
  const s=game.migrateSaveState(v,d);
  assert.equal(s.quarantine[0].raw.uid,'g77');
  assert.equal(s.party[0].equipped.acc1,null);
  assert.equal(s.uidSeq,79);
});
test('E01 · atomic 10-slot transfer, reverse level check and all-preset material protection',()=>{
  const s=fresh(),a={hero:'gemchan',slot:'weapon'},b={hero:'gptchan',slot:'weapon'};
  const before=structuredClone(s);
  assert.equal(game.equip(s,d,'gptchan','weapon','g1').reason,'already_worn');
  assert.equal(game.transfer(s,d,a,b,'g1',99).reason,'stale_action');
  assert.deepEqual(s,before);
  s.party[1].lv=9;s.inventoryGear[2].itemLv=10;
  assert.equal(game.transfer(s,d,a,b,'g1',0).reason,'level_required');
  assert.deepEqual(game.ownerOf(s,'g1'),a);
  s.inventoryGear[2].itemLv=1;
  assert.ok(game.savePartyPreset(s,0,'양쪽').ok);
  assert.ok(game.transfer(s,d,a,b,'g1',s.revision).ok);
  assert.deepEqual(game.ownerOf(s,'g1'),b);
  assert.ok(game.equip(s,d,'gptchan','weapon',null).ok);
  assert.equal(dismantleGear(s,d,'g1').reason,'preset');
  assert.deepEqual(fusionQuotes(s,d,'g1','g21'),[]);
  assert.ok(game.applyPartyPreset(s,d,0).ok);
  assert.deepEqual(game.ownerOf(s,'g1'),a);
});
test('E02 · core speed and evasion affect only the wearer and cores cannot be processed',()=>{
  const s=fresh();s.metal=2;s.shards=30;
  const other=stats(s,'gptchan');
  const {uid}=game.craftCore(s,d,'core_quick');
  assert.deepEqual([s.metal,s.shards],[0,0]);
  assert.equal(stats(s,'gemchan').spd,38);
  assert.ok(game.equip(s,d,'gemchan','core',uid).ok);
  assert.equal(stats(s,'gemchan').spd,42);
  assert.equal(stats(s,'gemchan').dodgeBP,750);
  assert.deepEqual(stats(s,'gptchan'),other);
  assert.equal(getEnhanceQuote(s,d,uid).canEnhance,false);
  assert.equal(expandGearSlot(s,d,uid).ok,false);
  assert.ok(game.equip(s,d,'gemchan','core',null).ok);
  assert.equal(dismantleGear(s,d,uid).ok,false);
  assert.deepEqual(roundTrip(s),s);
});
test('E03 · personal decks swap independently, and one inn payment heals both',()=>{
  const s=fresh(),gem=structuredClone(s.party[0]);
  assert.equal(game.equipSkill(s,d,'gptchan',0,'bolt').ok,false);
  assert.ok(game.equipSkill(s,d,'gptchan',0,'gp_finish').ok);
  assert.equal(s.party[1].equippedSkills[3],'gp_bash');
  assert.deepEqual(s.party[0],gem);
  s.b1fCleared=true;s.party[0].hp=s.party[1].hp=4;
  assert.ok(game.restInTown(s,d).ok);
  assert.deepEqual([s.gold,...s.party.map(m=>m.hp)],[57,80,116]);
});

test('Practice runs the initiative queue in isolation and charges only the entry fee',()=>{
  const s=fresh();
  s.townUpgrades.library=5;
  s.shards=75;
  const expected=structuredClone(s);
  expected.shards-=40;
  expected.revision++;
  const {session}=game.startPractice(s,d,'goblin_raider',{rng:()=>0.5});
  assert.ok(session.run.battle.practice);
  assert.deepEqual(s,expected);
  assert.throws(()=>roundTrip(session),/invalid_run/);
  assert.ok(game.applyAction(session,d,game.commandFor(session,'item','potion','gemchan')).ok);
  assert.equal(session.potions,s.potions-1);
  const result=game.applyAction(session,d,game.commandFor(session,'flee'));
  assert.ok(result.practice);
  assert.equal(session.run,null);
  assert.deepEqual(roundTrip(s),expected);
});

test('Books go to Gemchan, both members can use supplies, downed targets require rescue',()=>{
  const s=fresh();
  s.skillBooks=['purge_veil'];
  const gp=structuredClone(s.party[1]);
  assert.deepEqual(game.getLibrarySnapshot(s,d,'gptchan').skillBooks,[]);
  assert.equal(game.learnSkill(s,d,'gp_bash').reason,'invalid_skill');
  assert.ok(game.useSkillBook(s,d,'purge_veil').ok);
  assert.ok(game.equipSkill(s,d,'gemchan',1,'purge_veil').ok);
  assert.deepEqual(s.party[1],gp);
  s.party[1].hp=1;
  assert.ok(game.useFieldPotion(s,d,'gptchan').ok);
  assert.equal(s.party[1].hp,36);
  s.party[1].mp=1;
  s.manaPotions=1;
  assert.ok(game.useFieldManaPotion(s,d,'mana_potion','gptchan').ok);
  assert.equal(s.party[1].mp,21);
  game.startRun(s,d,'B1F',{seed:1});
  Object.assign(s.party[1],{hp:0,life:'down'});
  const before=structuredClone(s);
  assert.equal(game.useFieldPotion(s,d,'gptchan').reason,'invalid_target');
  assert.deepEqual(s,before);
  assert.deepEqual(roundTrip(s),s);
});

test('P1 reload omits personal aliases and rejects an incomplete two-member preset',()=>{
  const s=fresh();
  const raw={...s,hp:3000,mp:1,equipped:{},player:{},view:'bad'};
  assert.deepEqual(game.migrateSaveState(raw,d),s);
  game.savePartyPreset(s,0,'둘');
  delete s.presets[0].members.gptchan;
  assert.throws(()=>roundTrip(s),/invalid_save/);
});
