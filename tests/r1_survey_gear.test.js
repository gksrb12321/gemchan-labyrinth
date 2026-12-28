import test from 'node:test';
import assert from 'node:assert/strict';
import {loadGameData} from '../src/engine/dataLoader.js';
import {FLOOR_IDS,createLegacyState} from '../src/engine/state.js';
import {switchFloor,returnToTown} from '../src/engine/dungeon.js';
import {getCodexExplorationSummary,getFloorSurvey,recordSurvey,recordFloorExploration,getFloorExplorationStats} from '../src/engine/exploration.js';
import {resolveDungeonEvent} from '../src/engine/events.js';
import {createGear,activeAffixes,affixSlots,getGearTraitBonuses} from '../src/engine/gear.js';
import {getEffectiveStats} from '../src/engine/stats.js';
import {applyFusion,fusionQuotes,singleGearAction,promotionModifiers} from '../src/engine/fusion.js';
import {equipGear,savePreset,applyPreset} from '../src/engine/workshop.js';
import {grantUnidentifiedRelic,appraiseRelic,dismantleBatch} from '../src/engine/appraiser.js';
import {migrateSaveState,decodeSaveCode,encodeSaveCode} from '../src/engine/legacySave.js';

const data=await loadGameData();
const fresh=()=>createLegacyState(data,{});
const reload=s=>decodeSaveCode(encodeSaveCode(s),data);

test('Survey import accepts room fractions and clear flags, never an invented 60% or a visited preview',()=>{
  const s=fresh();
  delete s.rulesRevision;
  s.b1fCleared=true;
  s.codex.floorExploration={B2F:{visited:5,total:10,pct:99},B3F:{pct:100}};
  s.codex.surveys={B1F:{bestPct:60,tasks:{elite:true},events:['evt1','evt2']}};
  s.floorStates.B3F.flags.clearedTiles={'0,1':true,'0,2':true};
  const migrated=migrateSaveState(s,data);
  const {floors,mainTasks,exTasks}=getCodexExplorationSummary(migrated);
  assert.deepEqual([mainTasks,exTasks],[3,0]);
  assert.deepEqual(floors.slice(0,3).map(f=>[f.bestPct,f.surveyPct]),[[0,10],[50,20],[0,0]]);
  assert.deepEqual(floors[0].tasks.filter(t=>t.complete).map(t=>t.id),['boss']);
  assert.deepEqual(reload(migrated).codex,migrated.codex);
});

test('Survey counts unique resolved IDs, three discovery types, one run thresholds and main 100 / EX 10',()=>{
  let s=fresh();
  switchFloor(s,'B1F',{data});
  const floor=s.floorStates.B1F;
  for (const tileKey of ['a','b']) {
    const modal=resolveDungeonEvent({state:s,data,floorState:floor,tileKey,eventId:'evt_spark_notice'});
    modal.choices[0].action();
  }
  assert.equal(getFloorSurvey(s,'B1F').eventCount,1);
  for (const kind of ['loot','loot','buff']) recordSurvey(s,'B1F','finds',kind);
  assert.equal(getFloorSurvey(s,'B1F').findCount,2);
  returnToTown(s);
  s=reload(s);
  for (const id of FLOOR_IDS) {
    if (id==='EX') {
      const summary=getCodexExplorationSummary(s);
      assert.deepEqual([summary.mainTasks,summary.exTasks],[100,0]);
    }
    assert.ok(switchFloor(s,id,{data}).ok);
    const {layout,flags}=s.floorStates[id];
    layout.map.forEach((row,y)=>[...row].forEach((ch,x)=>{if(ch!=='#') flags.roomsEntered[x+','+y]=true;}));
    Object.assign(flags,{gateOpen:true,eliteDead:true,chestOpen:true,bossDead:true});
    for(const kind of ['buff','loot','hazard'])recordSurvey(s,id,'finds',kind);
    for(const event of ['evt_spark_notice','evt_cracked_capsule']) recordSurvey(s,id,'events',event);
    recordFloorExploration(s,id);
    if(id!=='EX')s[id.toLowerCase()+'Cleared']=true;
    returnToTown(s);
    s=reload(s);
    assert.equal(getFloorExplorationStats(s,id).visited,0);
    const survey=getFloorSurvey(s,id);
    assert.equal(survey.tasks.length,10);
    assert.equal(survey.completed,10);
    assert.equal(survey.surveyPct,100);
    assert.equal(s.codex.surveys[id].bestPct,100);
  }
  const {mainTasks,exTasks}=getCodexExplorationSummary(s);
  assert.deepEqual([mainTasks,exTasks],[100,10]);
});

test('Pre-R1 v9 gets one reforge per old UID and retains sockets, lock and high enhancement',()=>{
  const old=fresh();
  delete old.rulesRevision;
  old.tacticalMode=true;
  old.lv=11;
  old.b1fCleared=true;
  Object.assign(old.inventoryGear[0],{enhance:30,extraSlots:4,locked:true,quality:0,engravings:[old.engravingsBag.pop()]});
  const s=reload(old);
  assert.ok(!('tacticalMode' in s));
  assert.equal(s.inventoryGear[0].quality,100);
  assert.ok(s.inventoryGear.every(g=>g.freeReforge));
  const before=structuredClone(s.inventoryGear[0]);
  assert.ok(singleGearAction(s,data,'g1','free').ok);
  const m=reload(s);
  assert.deepEqual(m.inventoryGear[0],{...before,itemLv:6,level:6,reqLv:4,freeReforge:false});
  assert.equal(singleGearAction(m,data,'g1','free').ok,false);
  assert.ok(m.inventoryGear[1].freeReforge);
  assert.equal(m.gold,old.gold);
  assert.equal(m.shards,old.shards);
  assert.equal(createGear('new','staff_novice').freeReforge,false);
});

test('Drop cap is frozen at acquisition. Equip, preset and imported loadout all enforce itemLv minus two',()=>{
  const s=fresh();
  s.gold=9999;
  const r=grantUnidentifiedRelic(s,{source:'normal',kind:'gear',floorId:'B9F'},()=>0,data);
  s.lv=40;
  const high=reload(s);
  assert.ok(appraiseRelic(high,data,r.uid,()=>0.995).ok);
  const found=high.inventoryGear.at(-1);
  assert.deepEqual([found.itemLv,found.reqLv],[4,2]);
  const newWeapon=createGear('candidate','staff_novice',{itemLv:4});
  s.inventoryGear.push(newWeapon);
  assert.ok(equipGear(s,data,'candidate').ok);
  assert.ok(savePreset(s,0,'후보').ok);
  s.lv=1;
  const m=reload(s);
  assert.equal(m.equipped.weapon,null);
  assert.equal(equipGear(m,data,'candidate').reason,'level_requirement');
  assert.ok(equipGear(m,data,'g1').ok);
  const applied=applyPreset(m,data,0);
  assert.equal(applied.skippedGear[0].reason,'level_requirement');
  assert.equal(m.equipped.weapon,'g1');
  m.lv=2;
  assert.ok(equipGear(m,data,'candidate').ok);
});

test('Dismantling funds two distinct promotion designs. One choice consumes exactly two bases and four metal',()=>{
  const s=fresh();
  for(let i=0;i<4;i++)s.inventoryGear.push(createGear('trash'+i,'staff_novice'));
  assert.equal(dismantleBatch(s,data).count,4);
  assert.deepEqual([s.stones,s.metal],[4,4]);
  s.gold=s.shards=900;
  s.lv=8;
  const donor=createGear('other','ux_brush_blade',{quality:119,itemLv:9});
  donor.enhance=11;
  donor.engravings.push(s.engravingsBag.pop());
  s.inventoryGear.push(donor);
  s.inventoryGear[0].enhance=5;
  const options=fusionQuotes(s,data,'g1','other').filter(q=>q.metal);
  assert.equal(options.length,2);
  assert.notEqual(options[0].patch.id,options[1].patch.id);
  for(const q of options){
    assert.ok(promotionModifiers(s,data,q).some(m=>m.id==='px_ink'));
    const x=structuredClone(s);
    x.metal=3;
    const before=structuredClone(x);
    assert.equal(applyFusion(x,data,q).ok,false);
    assert.deepEqual(x,before);
    x.metal=4;
    assert.equal(applyFusion(x,data,q,'not_a_mod').ok,false);
    assert.equal(x.metal,4);
    assert.ok(applyFusion(x,data,q,'px_ink').ok);
    const m=reload(x);
    const g=m.inventoryGear[0];
    assert.equal(data.gearsById[g.id].rarity,'고급');
    assert.deepEqual([g.uid,g.id,g.itemLv,g.reqLv,g.enhance,g.quality],['g1',q.patch.id,9,7,5,109]);
    assert.equal(affixSlots(g,data).prefix.id,'px_ink');
    assert.deepEqual([m.gold,m.shards,m.metal,m.inventoryGear.length,m.engravingsBag.length],[760,810,0,2,2]);
    assert.equal(applyFusion(m,data,q).ok,false);
  }
});

test('Two active affixes, legendary reserve, same-tier merges, no duplicate passives or reserve stats',()=>{
  let s=fresh();
  s.gold=s.shards=5000;
  const main=s.inventoryGear[0];
  main.id='staff_hourglass';
  const add=(id,tier,op)=>{
    const donor=createGear('donor','staff_novice');
    donor.affixes={[id==='sx_flash'?'suffix':'prefix']:{id,tier}};
    s.inventoryGear.push(donor);
    const q=fusionQuotes(s,data,'g1','donor').find(q=>q.op===op+'-'+id);
    assert.ok(q,'quote '+op+' '+id);
    assert.ok(applyFusion(s,data,q).ok);
  };
  const before=getEffectiveStats(s,data);
  add('sharp',1,'move');
  add('sharp',1,'move');
  assert.equal(main.affixes.prefix.tier,2);
  add('sharp',2,'move');
  assert.equal(main.affixes.prefix.tier,3);
  add('sx_flash',1,'move');
  const two=getEffectiveStats(s,data);
  assert.equal(two.atk,before.atk+3+1);
  add('lucid',1,'reserve');
  assert.deepEqual(getEffectiveStats(s,data),two);
  assert.equal(activeAffixes(main,data).length,2);
  const lesser=createGear('other','ring_silver_atk',{affixId:'sharp'});
  s.inventoryGear.push(lesser);
  s.equipped.acc1='other';
  // The silver ring contributes base 4 and uncommon 2. Its weaker sharp
  // prefix takes effect only after the higher tier moves into reserve.
  assert.equal(getEffectiveStats(s,data).atk,two.atk+4+2);
  s=reload(s);
  assert.ok(singleGearAction(s,data,'g1','swap').ok);
  const after=s.inventoryGear[0];
  assert.equal(after.affixes.reserve.id,'sharp');
  assert.equal(getGearTraitBonuses('weapon',after,data).affix.calc,2);
  assert.equal(getEffectiveStats(s,data).atk,two.atk+4+2-3+2);
  after.id='staff_novice';
  assert.equal(affixSlots(after,data).reserve,undefined);
  assert.equal(singleGearAction(s,data,'g1','swap').ok,false);
});
