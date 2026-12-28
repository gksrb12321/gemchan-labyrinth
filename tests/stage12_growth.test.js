import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/stage10.js';
import { createGear, getGearTraitBonuses, getEnhanceBonus } from '../src/engine/gear.js';
import { nextUid } from '../src/engine/state.js';
import { enhanceGear, getEnhanceQuote } from '../src/engine/workshop.js';

const d=await g.loadGameData();
const fresh=()=>g.createInitialState(d,{});
const stats=(s,id='gemchan')=>g.getEffectiveStats(s,d,id);
const reload=s=>g.decodeSaveCode(g.encodeSaveCode(s),d);
function add(s,id,enhance=0,attrs={}) {
  const item=createGear(nextUid(s,'g'),id,attrs);
  item.enhance=enhance;
  s.inventoryGear.push(item);
  return item;
}
function wear(s,hero,item,slot=d.gearsById[item.id].slot) {
  assert.ok(g.equip(s,d,hero,slot,item.uid,s.revision).ok);
}
function values(st) {
  return [st.atk,st.def,st.maxHp,st.maxMp,st.calc,st.agi];
}

test('Growth · startup unchanged, rarity is flat and starter gear gains real output on the first step',()=>{
  const s=fresh();
  assert.deepEqual(values(stats(s)),[22,12,80,55,20,12]);
  assert.deepEqual(values(stats(s,'gptchan')),[20,18,116,36,10,9]);
  assert.equal(d.legacy.gearsById.staff_crystal.stats.atk,10);
  assert.equal(d.gearsById.staff_crystal.stats.atk,17);
  const list=['staff_novice','exp_sentry_weapon','staff_crystal','exp_orbit_weapon','exp_verdict_weapon','exp_loop_weapon'];
  for (const [i,id] of list.entries()) {
    const db=d.gearsById[id];
    const expected=[0,4,7,10,14,18][i];
    const base=db.baseStats.atk;
    assert.equal(db.growth.rarity.atk,expected);
    assert.equal(g.gearStats(db,{itemLv:26,quality:120,enhance:5}).atk,Math.round(base*2*1.55)+expected+7);
  }
  s.shards=27;
  const q=getEnhanceQuote(s,d,'g1');
  assert.equal(q.nextBonus.atk-q.currentBonus.atk,1);
  const result=enhanceGear(s,d,'g1',{expectedLevel:0});
  assert.equal(result.outcome,'success');
  assert.match(result.gem.text,/출력 \+1/);
  assert.equal(stats(s).atk,23);
  assert.equal(stats(reload(s)).atk,23);
});

test('Growth · every normal item gains at each step across qualities and levels, without double-counting affixes',()=>{
  let count=0;
  for (const db of d.gears) {
    if (db.slot==='core') {
      assert.deepEqual(Object.entries(db.stats).map(([k])=>g.gearStats(db,{enhance:10})[k]),Object.values(db.stats));
      assert.equal(db.growth,undefined);
      continue;
    }
    count++;
    const src=db.baseStats;
    const item=createGear('g100',db.id);
    const direct=g.gearStats(db,item),traits=getGearTraitBonuses(db.slot,item,d);
    for (const k of Object.keys(direct)) {
      assert.equal(direct[k]+(traits.affix[k]||0),db.stats[k]||0,db.id+' '+k);
    }
    for (const [itemLv,quality] of [[1,85],[1,100],[7,90],[36,120]]) {
      const key={weapon:'atk',armor:'def',acc:'maxHp'}[db.slot];
      const gain=db.slot==='acc'?2:1;
      let before=g.gearStats(db,{itemLv,quality});
      for (let enhance=1;enhance<=21;enhance++) {
        const now=g.gearStats(db,{itemLv,quality,enhance});
        assert.ok(now[key]>=before[key]+gain,db.id+' +'+enhance);
        for (const k in now) assert.ok(now[k]>=before[k] && now[k]>=(src[k]||0)*0.85-0.5);
        before=now;
      }
    }
  }
  assert.equal(count,148);
});

test('Growth · accessory identity uses the original base, not a prefix or another item',()=>{
  for (const [id,key,value] of [['exp_sentry_acc','agi',2],['exp_graft_acc','maxHp',6],
    ['ring_pain','calc',3],['pendant_mana','maxMp',4],['gp_anchor','def',2]]) {
    const db=d.gearsById[id];
    assert.deepEqual(db.growth.rarity,{[key]:value});
    const item={id,enhance:5,itemLv:1,quality:100,affixId:'swift'};
    const extra=getEnhanceBonus(db,item);
    assert.equal(extra[key],Math.round(db.baseStats[key]*1.35)-db.baseStats[key]+(key==='maxHp'?13:key==='maxMp'?2:1));
    assert.equal(item.enhance,5);
    assert.equal(g.gearStats(db,item)[key],db.baseStats[key]+value+extra[key]);
  }
});

test('Growth · milestone is paid once on success, not on failure or stale input',()=>{
  const s=fresh(),item=s.inventoryGear[0];
  Object.assign(s,{gold:99999,shards:99999,stones:99,stabilizers:1});
  item.enhance=4;
  const before=stats(s).atk;
  const q=getEnhanceQuote(s,d,item.uid);
  assert.equal(q.nextBonus.atk-q.currentBonus.atk,3);
  assert.equal(enhanceGear(s,d,item.uid,{expectedLevel:4}).outcome,'success');
  const after=stats(s).atk;
  assert.equal(after-before,3);
  assert.equal(enhanceGear(s,d,item.uid,{expectedLevel:4}).reason,'level_mismatch');
  assert.equal(enhanceGear(s,d,item.uid,{expectedLevel:5,useStabilizer:true},()=>0.99).outcome,'failure');
  assert.equal(stats(s).atk,after);
  assert.equal(getEnhanceBonus(d.gearsById.gp_training_plate,20).maxHp,Math.round(8*2.2)-8+24);
  assert.equal(getEnhanceBonus(d.gearsById.gp_training_plate,25).maxHp,Math.round(8*2.45)-8+24);
});

test('Growth · real owner and active deck determine the workshop projection, shield cap included',()=>{
  const s=fresh();
  const item=add(s,'gp_rivets',0);
  wear(s,'gptchan',item);
  const before=structuredClone(s);
  const p=g.gearCombatPreview(s,d,'gemchan','weapon',item,true);
  assert.equal(p.hero,'gptchan');
  assert.equal(p.slot,'armor');
  assert.deepEqual(p.rows.map(r=>[r.label,r.before,r.after]),[
    ['방패 밀치기',28,29],['교차 방벽',45,48],['위력 100 피격',67,65]]);
  assert.deepEqual(s,before);
  assert.equal(s.party[1].hp,116);
  assert.equal(stats(s,'gptchan').maxHp,128);
  const sword=add(s,'exp_sentry_weapon',5);
  const change=g.gearCombatPreview(s,d,'gemchan','weapon',sword);
  assert.deepEqual(change.rows.map(r=>[r.id,r.before,r.after]),[['bolt',22,37],['shield',38,48]]);
  wear(s,'gemchan',sword);
  assert.equal(stats(s).atk,37);
  assert.ok(!g.gearCombatPreview(s,d,'gemchan','weapon',sword,true).rows.some(r=>r.kind==='shield'));
});

test('Growth · a real hit and a guardian shield use the new stats on the original save format',()=>{
  let s=fresh();
  wear(s,'gemchan',add(s,'exp_sentry_weapon',5));
  wear(s,'gptchan',add(s,'gp_rivets',5));
  s=reload(s);
  assert.ok(g.startRun(s,d,'B1F',{seed:322}).ok);
  assert.ok(g.move(s,d,'B1F/1/1/0',s.revision).ok);
  assert.ok(g.chooseOption(s,d,s.run.pending.receiptId,'fight',null,s.revision).ok);
  const cmd=(...args)=>g.commandFor(s,...args);
  const b=s.run.battle,hp=b.enemy.hp;
  assert.equal(hp-g.preview(s,d,cmd('cast','bolt')).enemyHpAfter,34);
  assert.ok(g.applyAction(s,d,cmd('cast','bolt')).ok);
  assert.equal(hp-s.run.battle.enemy.hp,34);
  assert.ok(g.applyAction(s,d,cmd('end')).ok);
  assert.ok(g.applyAction(s,d,cmd('cast','gp_wall','gptchan')).ok);
  assert.equal(reload(s).run.battle.unit.gptchan.shield,56);
});
