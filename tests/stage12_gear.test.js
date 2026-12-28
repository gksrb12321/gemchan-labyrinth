import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import {memberView} from '../src/engine/party.js';
import {activeSets} from '../src/engine/partySets.js';
import {nextUid} from '../src/engine/state.js';
import {createGear} from '../src/engine/gear.js';
import {getAppraisalPoolForBucket, getRelicCandidates, appraiseRelic} from '../src/engine/appraiser.js';
import {awardNodeChest} from '../src/engine/gradedChest.js';

const d=await game.loadGameData();
const gear=d.gears.filter(db=>db.stage===12);
const fresh=()=>game.createInitialState(d,{});
const reload=s=>game.decodeSaveCode(game.encodeSaveCode(s),d);
const pieces=id=>gear.filter(g=>g.setId===id);
const tiers={고급:'uncommonGear',희귀:'rareGear',영웅:'epicGear',전설:'legendaryGear',신화:'mythicGear'};

function wear(s,hero,id,slot,traits) {
  const item=createGear(nextUid(s,'g'),id,traits);
  s.inventoryGear.push(item);
  assert.ok(game.equip(s,d,hero,slot,item.uid).ok,id);
  return item;
}

test('Stage 12 · 11 expedition sets, one trio per floor, excluded from legacy and earlier loot',()=>{
  assert.equal(gear.length,33);
  assert.equal(new Set(gear.map(item=>item.name)).size,33);
  assert.deepEqual(d.expeditionSets.map(row=>row.unlockFloor),game.FLOOR_IDS);
  for (const [i,set] of d.expeditionSets.entries()) {
    const members=pieces(set.id);
    assert.deepEqual(members.map(g=>g.slot).sort(),['acc','armor','weapon']);
    assert.equal(new Set(members.map(g=>g.rarity)).size,1);
    assert.equal(set,d.expeditionSetsById[set.id]);
    assert.ok(Object.keys(set.bonus).length);
    for (const db of members) {
      assert.equal(db.unlockFloor,set.unlockFloor);
      assert.ok(db.slots>=1 && db.slots<=3 && !db.partyOnly);
      assert.deepEqual(Object.keys(db.stats).sort(),['agi','atk','calc','def','maxHp','maxMp']);
      for (const [key,n] of Object.entries(set.bonus)) assert.ok(key in db.stats && Number.isInteger(n) && n>0);
      const bucket=tiers[db.rarity];
      assert.ok(bucket && !d.legacy.gearsById[db.id]);
      assert.ok(!getAppraisalPoolForBucket(bucket,'EX',d.legacy).includes(db.id));
      for (const [j,f] of game.FLOOR_IDS.entries()) {
        const count=getAppraisalPoolForBucket(bucket,f,d).filter(id=>id===db.id).length;
        assert.equal(count,Number(j>=i),f+' '+db.id);
      }
    }
  }
});

test('Stage 12 · all 33 pieces obtainable from paid appraisal and graded chests with mythic gates intact',()=>{
  const total=rows=>rows.reduce((n,r)=>n+r.weight,0);
  for (const db of gear) {
    const s=fresh(),floorId=db.unlockFloor;
    const source=floorId==='B10F'?{source:'final',mobId:'boss_omega_bug'}:
      floorId==='EX'?{source:'guardian',mobId:'ex_eternal_warden',dropDepth:3}:{source:'elite'};
    const relic={uid:nextUid(s,'r'),kind:'gear',catalog:'expansion',rolledRarity:db.rarity,floorId,...source};
    const rows=getRelicCandidates(relic,d),i=rows.findIndex(row=>row.itemId===db.id);
    assert.ok(i>=0,db.id);
    assert.ok(!getRelicCandidates({...relic,catalog:undefined},d).some(r=>r.itemId===db.id));
    if (floorId==='EX') assert.deepEqual(getRelicCandidates({...relic,dropDepth:2},d),[]);
    const roll=(total(rows.slice(0,i))+rows[i].weight/2)/total(rows);
    s.gold=500;
    s.unidentifiedRelics.push(relic);
    assert.ok(appraiseRelic(s,d,relic.uid,()=>roll).ok);
    assert.equal(s.inventoryGear.at(-1).id,db.id);
    assert.ok(s.gold<500 && !s.unidentifiedRelics.length);
    s.currentFloor=floorId;
    s.exDepth=3;
    const grade={고급:1,희귀:2,영웅:4,전설:5,신화:5}[db.rarity];
    let found=false;
    for (let seed=1;seed<=256 && !found;seed++) {
      awardNodeChest(s,d,{grade,slot:db.slot,lootSeed:seed});
      found=s.inventoryGear.pop().id===db.id;
      if (found && floorId==='EX') {
        s.exDepth=2;
        awardNodeChest(s,d,{grade,slot:db.slot,lootSeed:seed});
        assert.notEqual(d.gearsById[s.inventoryGear.pop().id].rarity,'신화');
      }
    }
    assert.ok(found,db.id);
  }
});

test('Stage 12 · each hero earns a flat bonus once at two distinct pieces, reflected in effective and inspected stats',()=>{
  for (const set of d.expeditionSets) for (const hero of ['gemchan','gptchan']) {
    const s=fresh(),other=hero==='gemchan'?'gptchan':'gemchan';
    const partner=game.getEffectiveStats(s,d,other);
    const [weapon,armor,acc]=pieces(set.id);
    wear(s,hero,weapon.id,'weapon');
    assert.deepEqual(activeSets(s,d,hero),[]);
    assert.ok(game.equip(s,d,hero,'armor',null).ok);
    const before=game.getEffectiveStats(s,d,hero);
    wear(s,hero,armor.id,'armor');
    const bd=game.getDetailedStatsBreakdown(s,d,hero);
    assert.deepEqual(bd.setBonus,set.bonus);
    assert.deepEqual(activeSets(memberView(s,hero),d),[set]);
    const {byStat}=game.getStatInspectionData(s,d,hero);
    for (const [key,n] of Object.entries(armor.stats)) {
      assert.equal(bd.final[key]-before[key],n+(set.bonus[key]||0),set.id+' '+key);
      if (set.bonus[key]) assert.ok(byStat[key].impacts.some(row=>row.text.includes(set.name)));
    }
    assert.equal(bd.final.spd,game.speed(bd.final.agi));
    assert.equal(bd.final.dodgeBP,game.dodgeBP(bd.final.agi));
    wear(s,hero,acc.id,'acc1');
    const after=reload(s);
    assert.deepEqual(activeSets(after,d,hero),[set]);
    assert.deepEqual(game.getDetailedStatsBreakdown(after,d,hero).setBonus,set.bonus);
    assert.deepEqual(game.getEffectiveStats(after,d,other),partner);
  }
});

test('Stage 12 · copies, split ownership and transfers do not combine, two distinct pairs stack and clamp on loss',()=>{
  const s=fresh();
  wear(s,'gemchan','exp_graft_acc','acc1');
  wear(s,'gemchan','exp_graft_acc','acc2');
  const armor=wear(s,'gptchan','exp_graft_armor','armor');
  for (const m of s.party) assert.deepEqual(activeSets(s,d,m.id),[]);
  assert.ok(game.transfer(s,d,{hero:'gptchan',slot:'armor'},{hero:'gemchan',slot:'armor'},armor.uid,s.revision).ok);
  assert.deepEqual(activeSets(s,d,'gemchan').map(set=>set.id),['exp_graft']);
  wear(s,'gemchan','exp_sentry_weapon','weapon',{affixId:'sharp'});
  wear(s,'gemchan','exp_sentry_acc','acc2');
  const result=game.getDetailedStatsBreakdown(s,d,'gemchan');
  assert.deepEqual(result.setBonus,{agi:2,maxHp:10});
  // The two pairs still grant AGI 2 and HP 10 once. Four uncommon pieces
  // contribute flat rarity bonuses independently of either pair.
  assert.equal(result.gearBonus.atk,8+4);
  assert.equal(result.gearBonus.agi,6+2);
  assert.equal(result.gearBonus.maxHp,34+6+6);
  s.party[0].hp=result.final.maxHp;
  assert.ok(game.equip(s,d,'gemchan','acc1',null).ok);
  assert.equal(s.party[0].hp,result.final.maxHp-18-6);
  assert.deepEqual(activeSets(reload(s),d,'gemchan').map(set=>set.id),['exp_sentry']);
});

test('Stage 12 · level, quality and enhancement cannot multiply a flat set bonus',()=>{
  const s=fresh(),hero='gptchan';
  s.party[1].lv=25;
  const traits={itemLv:25,quality:120};
  const weap=wear(s,hero,'exp_frost_weapon','weapon',traits);
  const plate=wear(s,hero,'exp_frost_armor','armor',traits);
  weap.enhance=plate.enhance=12;
  const withoutSets={...d,expeditionSetsById:{}};
  const base=game.getEffectiveStats(s,withoutSets,hero);
  const actual=game.getEffectiveStats(s,d,hero);
  assert.equal(actual.maxHp-base.maxHp,6);
  assert.equal(actual.def-base.def,3);
  const {byDerived}=game.getStatInspectionData(s,d,hero);
  const rows=byDerived.incoming_ratio.defIncomingRatio.sources[0].parts.filter(r=>r.kind==='set');
  assert.deepEqual(rows.map(row=>[row.id,row.value]),[['exp_frost',3]]);
});
