import test from 'node:test';
import assert from 'node:assert/strict';
import {loadGameData} from '../src/engine/dataLoader.js';
import {createLegacyState} from '../src/engine/state.js';
import {getEffectiveStats} from '../src/engine/stats.js';
import {encodeSaveCode,decodeSaveCode,migrateSaveState} from '../src/engine/legacySave.js';
import {switchFloor,returnToTown} from '../src/engine/dungeon.js';
import {protectRelic,backpack,settleDefeat} from '../src/engine/expeditionRisk.js';
import {investTown,investmentQuote,grantExtras,exchangeShards} from '../src/engine/town.js';
import {getRestCost,restInTown,buyInnBlessing,innMenu,savePreset,applyPreset,getEnhanceQuote,enhanceGear} from '../src/engine/workshop.js';
import {benchQuotes,applyBench,fusionQuotes} from '../src/engine/fusion.js';
import {affixSlots,createGear} from '../src/engine/gear.js';
import {huntBook,bookChance,useBookmark,getBindingProgress} from '../src/engine/books.js';
import {createCombatSession} from '../src/engine/combat.js';
import {appraiseRelic,appraiseBatch,identifyRelic,getAppraisalCost,dismantleGear} from '../src/engine/appraiser.js';
import {renderTownView} from '../src/ui/renderTown.js';
import {openTownInvestment} from '../src/ui/townUpgrades.js';
import {createTownParty} from './partyFixture.js';

const d=await loadGameData();
const base=createLegacyState(d,{seedB1F:100});
const fresh=(levels={})=>{
  const s=structuredClone(base);
  Object.assign(s.townUpgrades,levels);
  return Object.assign(s,{gold:50000,shards:30000});
};
function restore(s) {return decodeSaveCode(encodeSaveCode(s),d);}
function relic(n,rolledRarity='희귀') {
  return {uid:'r'+n,kind:'gear',source:'final',mobId:'boss_omega_bug',floorId:'B10F',catalog:'expansion',label:'수문장 유물',rolledRarity,dropPlayerLv:3};
}
test('Final · save version 9 defaults, sanitization and unchanged R1 equipment',()=>{
  const s=fresh(); delete s.townUpgrades;
  const old=restore(s);
  assert.equal(old.saveVersion,9);
  assert.deepEqual(old.townUpgrades,{inn:0,library:0,workshop:0,appraiser:0});
  assert.deepEqual(old.inventoryGear,s.inventoryGear);
  s.townUpgrades={inn:-2,library:61,workshop:2.7,appraiser:'2'};
  s.extractedAffixes=[{id:'wrong',tier:1},{id:'sharp',tier:9}];
  const loaded=migrateSaveState(s,d);
  assert.deepEqual(loaded.townUpgrades,{inn:0,library:5,workshop:0,appraiser:0});
  assert.equal(loaded.presets.length,5);
  assert.deepEqual(loaded.extractedAffixes,[]);
});
test('Final · all 20 investment gates, exact prices, stale requests and permanent save',()=>{
  const s=fresh();
  let gold=s.gold,shards=s.shards;
  assert.equal(investTown(s,d,'inn').reason,'floor');
  s.inDungeon=true;
  assert.equal(investTown(s,d,'inn').reason,'in_dungeon');
  s.inDungeon=false;
  for(const [id,facility] of Object.entries(d.stage9Pack.townUpgrades.facilities)) {
    for(const row of facility.levels) {
      const gate=d.floorOrder[d.floorOrder.indexOf(row.unlockFloor)-1].toLowerCase()+'Cleared';
      s[gate]=false;
      assert.equal(investTown(s,d,id).reason,'floor');
      s[gate]=true;
      assert.equal(investTown({...s,shards:row.cost.shards-1},d,id).reason,'funds');
      assert.equal(investTown(s,d,id,row.lv).ok,false);
      assert.ok(investTown(s,d,id,row.lv-1).ok);
      gold-=row.cost.gold; shards-=row.cost.shards;
      assert.deepEqual([s.gold,s.shards],[gold,shards]);
      assert.equal(restore(s).townUpgrades[id],row.lv);
    }
    assert.equal(investmentQuote(s,d,id).reason,'max');
  }
  assert.deepEqual([50000-gold,30000-shards],[24250,12770]);
  assert.ok(savePreset(s,4,'다섯째').ok);
  assert.ok(applyPreset(restore(s),d,4).ok);
  assert.ok(!savePreset(s,5,'여섯째').ok);
  const box={}; renderTownView(box,Object.assign(createTownParty(d),{townUpgrades:s.townUpgrades}),d);
  assert.equal(box.innerHTML.match(/data-action="apply-preset"/g).length,5);
  assert.match(box.innerHTML,/town-invest/);
});
test('Final · town UI commits once, offers exact exchange without debt or circular sales',()=>{
  const s=fresh();s.b1fCleared=true;
  let choices,updates=0;
  openTownInvestment({open:(_t,_b,c)=>{choices=c;}},s,d,()=>updates++);
  choices[0].onSelect();
  const confirm=choices[0].onSelect;
  confirm();confirm();
  assert.equal(updates,1);
  const {gold,shards}=s;
  for (const n of [-10,0,1,NaN,0.5,99999]) assert.ok(!exchangeShards(s,n));
  assert.ok(exchangeShards(s,250));
  s.inDungeon=true;
  assert.ok(!exchangeShards(s,10));
  assert.deepEqual([s.gold,s.shards],[gold-500,shards+250]);
});
test('Final · inn bookings, potion storage, first shield, focus and guardian benefits survive reload',()=>{
  let s=fresh({inn:5});
  Object.assign(s,{potions:8,hp:10,b10fCleared:true});
  assert.equal(getRestCost(s),15);
  assert.equal(innMenu(s).warmup.calc,25);
  assert.ok(restInTown(s,d).ok);
  const start=s.gold;
  assert.ok(buyInnBlessing(s,'meal').ok);
  assert.ok(!buyInnBlessing(s,'meal').ok);
  assert.ok(buyInnBlessing(s,'focus_tonic').ok);
  assert.ok(!buyInnBlessing(s,'warmup').ok);
  assert.equal(start-s.gold,85);
  s=restore(s);
  assert.ok(switchFloor(s,'B1F',{data:d}).ok);
  s=restore(s);
  assert.deepEqual([s.potions,s.storedPotions,s.runBlessing.remaining,s.extraBlessing.remaining],[5,3,4,3]);
  const combat=mobId=>createCombatSession({state:s,data:d,floorId:'B1F',mobId,rng:()=>0.5}).combat;
  const first=combat('goblin_raider');
  assert.ok(first.guardFocus);
  assert.equal(first.shield,33);
  assert.equal(combat('goblin_raider').shield,23);
  combat('goblin_raider');
  assert.equal(s.extraBlessing,null);
  s.hp=11;
  const boss=combat('mirror_warden');
  assert.ok(boss.guardFocus);
  const hp=11+Math.round(getEffectiveStats(s,d).maxHp/10);
  assert.equal(s.hp,hp);
  s=restore(s);
  combat('mirror_warden');
  assert.equal(s.hp,hp);
  returnToTown(s);
  assert.deepEqual([s.potions,s.storedPotions,s.bossWelcomeUsed],[8,0,false]);
});
test('Final · failure retains level, workshop increases stability and reduces fracture chance',()=>{
  for(const [level,rate] of [[0,30],[1,30],[3,25],[5,20]]) {
    const s=fresh({workshop:level}),g=s.inventoryGear[0];
    s.stones=20;g.enhance=5;
    const q=getEnhanceQuote(s,d,g.uid);
    assert.equal(q.crackPct,rate);
    const rolls=[0.99,0.24];
    const result=enhanceGear(s,d,g.uid,{},()=>rolls.shift());
    assert.equal(result.fractured,rate>24);
    assert.equal(g.stability,level?6:5);
    assert.equal(g.enhance,5);
    assert.deepEqual([s.gold,s.shards,s.stones],[50000,30000,19]);
  }
});
test('Final · discounts, reforge, crystal to dust, polishing, extraction and actual re-inscription',()=>{
  let s=fresh({workshop:5});s.lv=20;
  const donor=createGear('g7','staff_novice',{itemLv:20});
  donor.affixes={prefix:{id:'sharp',tier:3}};
  s.inventoryGear.push(donor);
  const q=fusionQuotes(s,d,'g1','g7');
  assert.equal(q.find(r=>r.op==='level').patch.itemLv,6);
  assert.equal(q.find(r=>r.op==='quality').shards,66);
  assert.equal(q.find(r=>r.op==='quality').gold,79);
  grantExtras(s,{affixDust:2,affixCrystal:{rank:2,count:1}});
  const polish=benchQuotes(s,d,'g1')[0];
  assert.ok(applyBench(s,d,polish).ok);
  assert.equal(s.inventoryGear[0].quality,101);
  assert.ok(!applyBench(s,d,polish).ok);
  assert.equal(s.affixDust,7);
  const extraction=benchQuotes(s,d,'g7').find(r=>r.action==='extract');
  assert.equal(extraction.preserve,80);
  assert.ok(applyBench(s,d,extraction,()=>0.79).ok);
  assert.deepEqual(affixSlots(donor,d),{});
  s=restore(s);
  assert.ok(applyBench(s,d,benchQuotes(s,d,'g1').find(r=>r.action==='insert')).ok);
  assert.deepEqual(affixSlots(s.inventoryGear[0],d).prefix,{id:'sharp',tier:3});
  assert.equal(s.extractedAffixes.length,0);
  assert.ok(!benchQuotes(s,d,'g1').some(r=>r.action==='extract'));
});
test('Final · partial binding survives load, mixed tiers, bookmark and floor restrictions',()=>{
  let s=fresh({library:2});
  const sk=d.skillsById.sk_cinder_wick;
  s.trackedBook=sk.id;
  switchFloor(s,'B1F',{data:d});s.b1fCleared=true;
  const fight=tier=>huntBook(s,d,{tier,floorId:'B1F',rng:()=>0.99});
  fight('일반');
  s=restore(s);
  assert.equal(getBindingProgress(s,sk).won,1.5);
  fight('정예');
  assert.equal(getBindingProgress(s,sk).earned,1);
  fight('수문장');
  assert.equal(getBindingProgress(s,sk).won,4);
  grantExtras(s,{bookmarks:2});
  assert.ok(!useBookmark(s,d,sk.id));
  returnToTown(s);
  assert.ok(useBookmark(s,d,sk.id));
  assert.ok(useBookmark(s,d,sk.id));
  assert.ok(s.skillBooks.includes(sk.id));
  assert.equal(s.bookmarks,0);
  s.trackedBook=d.skills.find(r=>r.rarity==='전설').id;
  s.bookmarks=1;
  assert.ok(!useBookmark(s,d,s.trackedBook));
  assert.ok(useBookmark(s,d,null));
});
test('Final · unlearned book weight, duplicate recovery +25% with fractional carry',()=>{
  let s=fresh({library:3});
  assert.ok(Math.abs(bookChance(s,'정예')-0.23)<1e-10);
  s.unlockedSkills=d.skills.map(r=>r.id);
  switchFloor(s,'B1F',{data:d});
  const start=s.shards;
  for(let i=0;i<4;i++) {
    assert.equal(huntBook(s,d,{tier:'정예',floorId:'B1F',rng:()=>0.1}),null);
    s=restore(s);
  }
  assert.deepEqual([s.shards-start,s.bookmarks],[20,5]);
});
test('Final · two protected relics restore and rotate, defeat removes exactly one exposed relic',()=>{
  let s=fresh({appraiser:3});
  s.b1fCleared=true;
  switchFloor(s,'B1F',{data:d});
  s.unidentifiedRelics=[1,2,3].map(i=>({...relic(i),risky:true}));
  for(const id of ['r1','r2','r3']) assert.ok(protectRelic(s,id));
  s=restore(s);
  assert.deepEqual(backpack(s).protectedRelics.map(r=>r.uid),['r2','r3']);
  settleDefeat(s);
  assert.deepEqual(s.unidentifiedRelics.map(r=>r.uid),['r2','r3']);
});
test('Final · slot preview, 88 minimum quality, exact fractional appraisal XP and dust recovery',()=>{
  let s=fresh({appraiser:4});s.lv=40;
  const before=s.proficiencies.appraisal;
  for(let i=0;i<4;i++) {
    const r=relic(i+17);
    s.unidentifiedRelics.push(r);
    const lens=identifyRelic(s,d,r);
    assert.ok(lens.slot && !lens.dual);
    assert.ok(appraiseRelic(s,d,r.uid,()=>0).ok);
    const item=s.inventoryGear.at(-1);
    assert.equal(d.gearsById[item.id].slot,lens.slot);
    assert.equal(item.quality,88);
    assert.ok(item.itemLv<=6);
    assert.ok(dismantleGear(s,d,item.uid).ok);
    s=restore(s);
  }
  assert.equal(s.proficiencies.appraisal-before,15);
  assert.equal(s.affixDust,4);
});
test('Final · fixed dual appraisal, no batch bypass, stable after cancel/reload and actual chosen option',()=>{
  for(const grade of ['전설','신화']) for(const option of [0,1]) {
    let s=fresh({appraiser:5});s.lv=40;
    const r=relic(81,grade);
    s.unidentifiedRelics.push(r);
    const lens=identifyRelic(s,d,r);
    assert.ok(lens.dual);
    assert.equal(lens.rows.length,2);
    assert.equal(new Set(lens.rows.map(row=>row.itemId+row.info)).size,2);
    for(const row of lens.rows) assert.deepEqual([d.gearsById[row.itemId].rarity,d.gearsById[row.itemId].slot],[grade,lens.slot]);
    const before=structuredClone(s);
    assert.equal(appraiseRelic(s,d,r.uid).reason,'choice_required');
    assert.equal(appraiseBatch(s,d).count,0);
    assert.deepEqual(s,before);
    s=restore(s);
    assert.deepEqual(identifyRelic(s,d,s.unidentifiedRelics[0]),lens);
    const a=appraiseRelic(s,d,r.uid,()=>0.999,option);
    assert.equal(a.gearInfo,lens.rows[option].info);
    assert.equal(a.itemId,lens.rows[option].itemId);
    assert.equal(before.gold-s.gold,getAppraisalCost(grade,before));
  }
});
