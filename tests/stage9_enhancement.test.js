import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { getEffectiveStats, getEnhanceBonus } from '../src/engine/stats.js';
import { clearFracture, enhanceGear, getEnhanceQuote } from '../src/engine/workshop.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/save.js';
import { renderWorkshopView } from '../src/ui/renderWorkshop.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';

const data = await loadGameData();
function stocked(level) {
  const s = createTownParty(data, {});
  Object.assign(s, { lv:10, gold:1e10,shards:1e10,stones:100,catalysts:10,stabilizers:1,suppressants:1 });
  for (const key of Object.keys(s.materials)) s.materials[key] = 3;
  Object.assign(s.inventoryGear[0], { enhance:level, itemLv:7,reqLv:5,level:7, quality:90, affixId:'swift', locked:true });
  return s;
}

test('Cost depends only on target step. Stones alone at 6..9, floor materials only at breakthroughs',()=>{
  for (const n of [...Array.from({length:24},(_,i)=>i+1),50,99,1000]) {
    const s=stocked(n-1);
    const other=structuredClone(s);
    other.proficiencies.alchemy=300;
    other.inventoryGear[0].itemLv=55;
    const q=getEnhanceQuote(s,data,'g1');
    assert.deepEqual(q.cost,getEnhanceQuote(other,data,'g1').cost);
    assert.ok(q.canEnhance);
    assert.equal(q.cost.catalysts,0);
    assert.equal(q.cost.materials.length>0,[10,15,20].includes(n));
    if (n>=6 && n<=9) assert.deepEqual([q.cost.gold,q.cost.shards,q.cost.stones],[0,0,n-5]);
    else assert.deepEqual([q.cost.gold,q.cost.shards,q.cost.stones],[36+8*n+4*n*n,20+4*n+3*n*n,0]);
    const before=structuredClone(s);
    let draws=0;
    const result=enhanceGear(s,data,'g1',{expectedLevel:n-1},()=>{draws++;return 0;});
    assert.equal(draws,n>5?1:0);
    assert.deepEqual(result.cost,q.cost);
    assert.equal(result.toLevel,n);
    for (const k of ['gold','shards','stones','catalysts']) assert.equal(before[k]-s[k],q.cost[k]);
    for (const k of Object.keys(s.materials)) assert.equal(before.materials[k]-s.materials[k],Number(q.cost.materials.includes(k)));
    assert.equal(getEnhanceQuote(s,data,'g1').targetLevel,n+1);
  }
});

test('Beyond +10, 5 percentage points per step apply to base only, flat bonuses stay separate',()=>{
  for (const n of [5,10,11,20,99,1000]) for (const id of ['staff_zero_point','mantle_infinite','compass_worldline']) {
    const db=data.gearsById[id];
    const bonus=getEnhanceBonus(db,{enhance:n,itemLv:7,quality:90});
    const breaks=Math.min(4,Math.floor(n/5));
    const flat={weapon:{atk:n+2*breaks},armor:{def:n,maxHp:6*breaks},acc:{maxHp:2*n,calc:breaks}}[db.slot];
    for (const [k,b] of Object.entries(db.baseStats)) {
      const pct=(n<=10 ? 7*n : 70+(n-10)*5)/100;
      assert.equal(bonus[k],Math.round(b*1.24*(0.90+pct))-Math.round(b*1.24*0.90)+(flat[k]||0));
    }
  }
  const s=stocked(99);
  const before=getEffectiveStats(s,data);
  assert.ok(enhanceGear(s,data,'g1',{},()=>0).ok);
  assert.ok(getEffectiveStats(s,data).atk >= before.atk);
  assert.equal(decodeSaveCode(encodeSaveCode(s),data).inventoryGear[0].enhance,100);
});

test('30% conditional cracks, no lost steps and one stabilizer only if needed',()=>{
  for(const n of [6,9,10,15,20,21,99]) for(const useStabilizer of [true,false]) {
    const base=stocked(n-1);
    const threshold=getEnhanceQuote(base,data,'g1').rates.success/100;
    for(const [roll,crack,expected] of [[threshold-.001,0,'success'],[threshold,.2999,useStabilizer?'protected':'fracture'],[.999,.30,'failure']]) {
      const s=structuredClone(base);
      const draws=[roll,crack];
      const r=enhanceGear(s,data,'g1',{useStabilizer},()=>draws.shift());
      assert.equal(r.outcome,expected);
      assert.equal(r.toLevel,expected==='success'?n:n-1);
      assert.equal(s.inventoryGear[0].stability,expected==='success'?0:5);
      assert.equal(s.stabilizers,expected==='protected'?0:1);
      if(expected!=='success') assert.deepEqual(s.materials,base.materials);
      if(expected==='fracture') {
        assert.equal(enhanceGear(s,data,'g1').reason,'fractured');
        assert.ok(clearFracture(s,data,'g1').ok);
      }
    }
  }
});

test('Stability persists through a save and reaches guaranteed success, then resets',()=>{
  let s=stocked(9);
  for(let i=0;i<11;i++) {
    assert.equal(getEnhanceQuote(s,data,'g1').rates.success,45+i*5);
    assert.equal(enhanceGear(s,data,'g1',{},()=>.999).outcome,'failure');
    s=decodeSaveCode(encodeSaveCode(s),data);
  }
  assert.equal(getEnhanceQuote(s,data,'g1').rates.success,100);
  assert.equal(enhanceGear(s,data,'g1',{},()=>assert.fail()).outcome,'success');
  assert.equal(s.inventoryGear[0].stability,0);
});

test('Stale, unaffordable and unrepresentable attempts do not cost resources or roll',()=>{
  for(const [reason,change] of [
    ['level_mismatch',s=>{s.inventoryGear[0].enhance=11;}],
    ['insufficient_materials',s=>{s.materials.outer_rivet=0;}],
    ['no_stabilizer',s=>{s.stabilizers=0;}],
    ['insufficient_gold',s=>{s.gold=449;}],
    ['insufficient_shards',s=>{s.shards=359;}],
    ['invalid_level',s=>{s.inventoryGear[0].enhance=Number.MAX_SAFE_INTEGER;}],
  ]) {
    const s=stocked(9);
    change(s);
    const original=structuredClone(s);
    const options={expectedLevel:reason==='invalid_level'?undefined:9,useStabilizer:true};
    const res=enhanceGear(s,data,'g1',options,()=>assert.fail('Unexpected RNG call'));
    assert.equal(res.reason,reason);
    assert.deepEqual(s,original);
  }
  const s=stocked(5);
  s.stones=0;
  assert.equal(enhanceGear(s,data,'g1').reason,'insufficient_stones');
});

test('The workshop, shop and bag show correct materials, stability and no cap',()=>{
  const s=stocked(12);
  const box={};
  s.workshopSubView='enhance';
  renderWorkshopView(box,s,data);
  assert.match(box.innerHTML,/\+12 → \+13/);
  assert.match(box.innerHTML,/data-expected-level="12"[^>]*>조율 \+13/);
  assert.match(box.innerHTML,/Lv\.7 · 요구 Lv\.5 · 품질 90 · 접두 날렵한/);
  assert.doesNotMatch(box.innerHTML,/최고 단계|하락/);
  s.inventoryTab='consumables';
  for (const key of ['debug_fragment','eternal_shard']) {
    s.selectedInvItem='item:'+key;
    renderInventoryView(box,s,data);
    assert.match(box.innerHTML,/\+20 돌파/);
  }
  s.selectedInvItem='item:stabilizer';
  renderInventoryView(box,s,data);
  for (const text of [box.innerHTML,data.shopById.shop_stabilizer.desc]) assert.match(text,/\+6부터/);
});
