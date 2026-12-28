import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/stage10.js';
import {arena, kits, pool, corridor} from '../scripts/depth-kits.mjs';
import {start} from '../scripts/party-bots.mjs';

const d=await g.loadGameData();
const bonuses=s=>s.party.map(m=>g.revisitBonusPct(s,m));
const worn=(s,i,slot)=>s.inventoryGear.find(x=>x.uid===s.party[i].equipped[slot]);

test('Depth · all equipped parties enter rested with identical skills, gear and stats on both sides of the floor boundary',()=>{
  for(const [i,[floor,level,rank,jewels]] of kits.entries()) {
    const deep=i===8;
    const f=arena(d,i,floor,'battle',deep?3:1);
    const {s}=f;
    assert.deepEqual(bonuses(s),[0,0]);
    for(const [j,m] of s.party.entries()) {
      const st=g.getEffectiveStats(s,d,m.id);
      assert.deepEqual([m.lv,m.hp,m.mp],[level,st.maxHp,st.maxMp]);
      assert.deepEqual(m.equippedSkills,d.heroes[m.id].deck);
      assert.equal(g.activeSets(s,d,m.id).length,2);
      assert.deepEqual(['weapon','armor','acc1','acc2','core'].map(slot=>worn(s,j,slot).enhance),
        [rank,rank,jewels,jewels,0]);
    }
    if(deep) continue;
    const prev=arena(d,i,d.floorOrder[i+2],'battle');
    assert.deepEqual(prev.s.party,s.party);
    assert.deepEqual(prev.s.inventoryGear,s.inventoryGear);
    assert.deepEqual(prev.stats,f.stats);
    assert.deepEqual(bonuses(prev.s),i?[90,90]:[60,60]);
  }
});

test('Depth · only worn weapon and armour count for their own hero on a cleared floor, with a cap and no EX bonus',()=>{
  const {s}=arena(d,4,'B7F','elite');
  for(const item of s.inventoryGear) item.enhance=0;
  assert.deepEqual(bonuses(s),[0,0]);
  worn(s,0,'weapon').enhance=1;
  worn(s,0,'acc1').enhance=9;
  worn(s,1,'armor').enhance=2;
  assert.deepEqual(bonuses(s),[15,30]);
  worn(s,0,'armor').enhance=12;
  assert.deepEqual(bonuses(s),[90,30]);
  s.b7fCleared=false;
  assert.deepEqual(bonuses(s),[0,0]);
  s.currentFloor='EX';s.exCleared=true;
  assert.deepEqual(bonuses(s),[0,0]);
});

test('Depth · first clear and return use identical enemies, increased skill damage matches the preview for both owners',()=>{
  for(const id of ['gemchan','gptchan']) {
    const f=arena(d,1,'B4F','battle');
    // The preview shows noncritical damage. Both heroes roll a normal hit here.
    const a=start(f,'frost_skeleton',12003);
    f.s.b4fCleared=false;
    const b=start(f,'frost_skeleton',12003);
    const damage=[];
    for(const s of [a,b]) {
      if(s.run.battle.actor!==id) assert.ok(g.applyAction(s,d,g.commandFor(s,'end')).ok);
      assert.equal(s.run.battle.actor,id);
      const cmd=g.commandFor(s,'cast',id==='gemchan'?'blade':'gp_bash');
      const hp=s.run.battle.enemy.hp;
      const p=g.preview(s,d,cmd);
      assert.ok(p.valid);
      damage.push(hp-p.enemyHpAfter);
      assert.ok(g.applyAction(s,d,cmd).ok);
      assert.equal(s.run.battle.enemy.hp,p.enemyHpAfter);
    }
    assert.equal(a.run.battle.enemy.maxHp,b.run.battle.enemy.maxHp);
    assert.ok(Math.abs(damage[0]-1.9*damage[1])<=1.5);
    assert.ok(a.run.battle.log.some(line=>line.includes('재탐험')));
    assert.ok(!b.run.battle.log.some(line=>line.includes('재탐험')));
  }
});

test('Depth · a saved return keeps the bonus and previews, with no new persistent currency or counter',()=>{
  const s=g.createInitialState(d,{});
  worn(s,0,'weapon').enhance=3;
  s.b1fCleared=true;
  assert.ok(g.startRun(s,d,'B1F',{seed:322}).ok);
  const n=g.nextNodes(s).find(n=>n.kind==='battle');
  assert.ok(g.move(s,d,n.id,s.revision).ok);
  assert.ok(g.chooseOption(s,d,s.run.pending.receiptId,'fight',null,s.revision).ok);
  const copy=g.decodeSaveCode(g.encodeSaveCode(s),d);
  assert.deepEqual(bonuses(copy),[45,0]);
  const cmd=g.commandFor(s,'cast','bolt');
  assert.ok(g.preview(s,d,cmd).valid);
  assert.deepEqual(g.preview(copy,d,cmd),g.preview(s,d,cmd));
});

test('Depth · all node roles including promoted elites, variants and EX hunters keep rewards and leave time to react',()=>{
  const original={...d,enemyRules:{...d.enemyRules,encounters:{}}};
  for(const [index,[floor]] of kits.slice(0,8).entries()) {
    for(const kind of ['battle','elite','pursuer','boss']) {
      const f=arena(d,index,floor,kind);
      const ids=pool(d,floor,kind);
      assert.ok(ids.length);
      for(const id of ids) {
        const e=g.scaleEnemy(d,id,floor,{kind}),old=g.scaleEnemy(original,id,floor,{kind});
        assert.equal(e.tier,kind==='battle'?'normal':kind==='boss'&&floor==='B10F'?'final':kind);
        assert.ok(e.atkFactor>old.atkFactor);
        assert.deepEqual([e.gold,e.shards,e.exp],[old.gold,old.shards,old.exp]);
        const s=start(f,id,12001);
        assert.equal(s.run.battle.enemy.tier,e.tier);
        assert.ok(s.party.every(m=>m.hp>0),floor+' '+id);
        assert.equal(s.run.battle.phase,'awaitInput');
      }
    }
  }
});

test('Depth · the scripted corridor uses real settlement and shares no HP, XP or consumables between runs',()=>{
  const f=arena(d,0,'B4F','route');
  const original=structuredClone(f.s);
  const r=corridor(f,12001,'tactical');
  assert.equal(r.battles,4);
  assert.ok(['win','loss'].includes(r.outcome));
  assert.deepEqual(f.s,original);
});
