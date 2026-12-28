import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import { createPartyBattle } from '../src/engine/partyCombat.js';
import { getAppraisalPoolForBucket, getRelicCandidates, appraiseRelic } from '../src/engine/appraiser.js';
import { awardNodeChest } from '../src/engine/gradedChest.js';
import { buyShopItem, getEnhanceQuote } from '../src/engine/workshop.js';

const d=await game.loadGameData();
const fresh=()=>game.createInitialState(d,{});
const reload=s=>game.decodeSaveCode(game.encodeSaveCode(s),d);
const tiers=['고급','희귀','영웅','전설'];
const stock=d.shopItems.filter(item=>item.kind==='gear');
const cores=d.gears.filter(g=>g.slot==='core');

test('Stage 11 · all 13 fixed cores respect crafting costs, ownership, AGI speed and save/load',()=>{
  assert.equal(cores.length,13);
  assert.equal(cores.filter(c=>c.coreEffect).length,10);
  assert.deepEqual(new Set(cores.map(c=>c.rarity)),new Set(tiers));
  for (const core of cores) {
    const s=fresh(), price=core.craftCost??{metal:2,shards:30};
    Object.assign(s,price);
    s.shards--;
    const before=structuredClone(s);
    assert.equal(game.craftCore(s,d,core.id).reason,'insufficient_material');
    assert.deepEqual(s,before);
    s.shards++;
    const {uid}=game.craftCore(s,d,core.id);
    assert.deepEqual([s.metal,s.shards,core.slots],[0,0,0]);
    assert.equal(getEnhanceQuote(s,d,uid).reason,'fixed_core');
    for (const m of s.party) {
      const base=game.getEffectiveStats(s,d,m.id);
      assert.ok(game.equip(s,d,m.id,'core',uid).ok);
      const now=game.getEffectiveStats(s,d,m.id);
      for (const [key,n] of Object.entries(core.stats)) assert.equal(now[key]-base[key],n,core.id);
      assert.equal(now.spd,game.speed(base.agi+(core.stats.agi||0)));
      assert.deepEqual(reload(s),s);
      assert.ok(game.equip(s,d,m.id,'core',null).ok);
    }
  }
});

test('Stage 11 · all ten shop pieces require floor access, suit either hero and retain stats on reload',()=>{
  assert.equal(stock.length,10);
  assert.deepEqual(new Set(stock.map(item=>d.gearsById[item.targetId].slot)),new Set(['weapon','armor','acc']));
  assert.deepEqual(new Set(stock.map(item=>d.gearsById[item.targetId].rarity)),new Set(tiers));
  for (const item of stock) {
    const s=fresh(),db=d.gearsById[item.targetId],floor=game.FLOOR_IDS.indexOf(item.unlockFloor);
    assert.equal(item.unlockFloor,db.unlockFloor);
    assert.ok(floor>=0 && db.stats.def>0 && db.slots>0);
    assert.ok(!d.legacy.gearsById[db.id] && !d.legacy.shopById[item.id]);
    s.gold=item.cost;
    if (floor) {
      const before=structuredClone(s);
      assert.equal(buyShopItem(s,d,item.id).reason,'floor_locked');
      assert.deepEqual(s,before);
      for (const f of game.FLOOR_IDS.slice(0,floor)) s[f.toLowerCase()+'Cleared']=true;
    }
    assert.ok(buyShopItem(s,d,item.id).ok);
    const {uid,id}=s.inventoryGear.at(-1);
    assert.equal(id,db.id);
    assert.equal(s.gold,0);
    const slot=db.slot==='acc'?'acc1':db.slot;
    for (const m of s.party) {
      assert.ok(game.equip(s,d,m.id,slot,null).ok);
      const base=game.getEffectiveStats(s,d,m.id);
      assert.ok(game.equip(s,d,m.id,slot,uid).ok);
      const now=game.getEffectiveStats(reload(s),d,m.id);
      for (const [key,n] of Object.entries(db.stats)) assert.equal(now[key]-base[key],n,id);
      assert.ok(game.equip(s,d,m.id,slot,null).ok);
    }
  }
});

test('Stage 11 · battle relic appraisal and graded chests can actually award every new tank piece',()=>{
  for (const {targetId:id,unlockFloor:floorId} of stock) {
    const db=d.gearsById[id],tier=tiers.indexOf(db.rarity),s=fresh();
    const bucket=['uncommonGear','rareGear','epicGear','legendaryGear'][tier];
    const floor=game.FLOOR_IDS.indexOf(floorId);
    if (floor) assert.ok(!getAppraisalPoolForBucket(bucket,game.FLOOR_IDS[floor-1],d).includes(id));
    assert.ok(!getAppraisalPoolForBucket(bucket,floorId,d.legacy).includes(id));
    const relic={uid:'r333',catalog:'expansion',kind:'gear',source:'elite',floorId,rolledRarity:db.rarity};
    const rows=getRelicCandidates(relic,d),index=rows.findIndex(row=>row.itemId===id);
    assert.ok(index>=0,id);
    const sum=rows=>rows.reduce((n,row)=>n+row.weight,0);
    const roll=(sum(rows.slice(0,index))+rows[index].weight/2)/sum(rows);
    s.unidentifiedRelics.push(relic);
    s.gold=2000;
    assert.ok(appraiseRelic(s,d,relic.uid,()=>roll).ok);
    assert.equal(s.inventoryGear.at(-1).id,id);
    s.currentFloor=floorId;
    let found=false;
    for (let seed=1;seed<=256 && !found;seed++) {
      awardNodeChest(s,d,{grade:[1,2,4,5][tier],slot:db.slot,lootSeed:seed});
      found=s.inventoryGear.pop().id===id;
    }
    assert.ok(found,id);
  }
});

// Start a real scout encounter, with both actions before the enemy's first hit.
function fight(core,hero='gemchan',alone=false) {
  const s=fresh(),seed=4;
  Object.assign(s,{metal:14,shards:300});
  const {uid}=game.craftCore(s,d,'core_'+core);
  assert.ok(uid && game.equip(s,d,hero,'core',uid).ok);
  game.startRun(s,d,'B1F',{seed});
  const node=game.nextNodes(s)[0];
  game.move(s,d,node.id,s.revision);
  const p=s.run.pending;
  Object.assign(p,{actor:'gptchan',choiceId:'fight',passed:true,stage:'committed'});
  const after={receiptId:p.receiptId,nodeId:node.id,choiceId:p.choiceId,win:[],winText:'승리'};
  for (const m of s.party) {
    m.mp=0;
    if (alone && m.id!==hero) Object.assign(m,{hp:0,life:'down'});
  }
  createPartyBattle(s,d,{mobId:'mirror_warden',opener:'scout',seed,after});
  return s;
}

test('Stage 11 · entry shields, MP circulation, partner transfer and living-pair conditions',()=>{
  const shields=s=>s.party.map(m=>s.run.battle.unit[m.id].shield);
  const mp=s=>s.party.map(m=>m.mp);
  assert.deepEqual(shields(fight('scout')),[5,0]);
  assert.deepEqual(shields(fight('twin','gptchan')),[10,10]);
  assert.deepEqual(shields(fight('twin','gemchan',true)),[0,0]);
  assert.deepEqual(mp(fight('rhythm')),[2,0]);
  assert.deepEqual(mp(fight('dynamo')),[4,0]);
  assert.deepEqual(mp(fight('relay')),[0,3]);
  assert.deepEqual(mp(fight('resonance','gptchan')),[3,3]);
  assert.deepEqual(mp(fight('resonance','gemchan',true)),[0,0]);
});

test('Stage 11 · blocked attacks trigger core retaliation or MP, taunt amplifies and bypass prevents it',()=>{
  function blocked(core,taunt=false,pierceBP=0) {
    const s=fight(core,'gptchan'),b=s.run.battle;
    b.enemy.flatSPD=-20;
    Object.assign(b.intent.snapshot,{dmg:8,pierceBP});
    b.unit.gptchan.shield=30;
    if (taunt) b.intent.tauntBy='gptchan';
    for (let i=0;i<2;i++) assert.ok(game.applyAction(s,d,game.commandFor(s,'end')).ok);
    return [b.enemy.hp-s.run.battle.enemy.hp,s.party[1].mp];
  }
  assert.deepEqual(blocked('barb'),[3,0]);
  assert.deepEqual(blocked('induction'),[0,3]);
  assert.deepEqual(blocked('rampart'),[4,0]);
  assert.deepEqual(blocked('rampart',true),[9,0]);
  assert.deepEqual(blocked('bastion',true),[14,0]);
  assert.deepEqual(blocked('bastion',true,10000),[0,0]);
});
