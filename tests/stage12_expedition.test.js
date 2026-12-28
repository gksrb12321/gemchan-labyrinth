import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/stage10.js';
import { FLOOR_MATERIAL_KEYS } from '../src/engine/state.js';
import { DROP_LEVELS } from '../src/engine/gear.js';

const d=await g.loadGameData();
const initial=()=>g.createInitialState(d,{});
const reload=s=>g.decodeSaveCode(g.encodeSaveCode(s),d);
function accept(result) {
  assert.ok(result.ok,result.reason);
  return result;
}
function rejectUnchanged(s,call) {
  const snapshot=structuredClone(s);
  assert.equal(call().ok,false);
  assert.deepEqual(s,snapshot);
}
function start(id) {
  const s=initial();
  accept(g.startRun(s,d,'B1F',{seed:85}));
  if (id) accept(g.jobAction(s,id,s.revision));
  return s;
}
function enter(s,lane) {
  const nodes=g.nextNodes(s);
  const n=nodes.find(n=>n.lane===lane)??nodes[0];
  accept(g.move(s,d,n.id,s.revision));
  return n.kind;
}
function choose(s,choice,actor=null) {
  return accept(g.chooseOption(s,d,s.run.pending.receiptId,choice,actor,s.revision));
}
// Use the actual node/choice/settlement path, shortening only unrelated combat.
function finishFight(s) {
  const b=s.run.battle;
  if (!b) return;
  Object.assign(b.enemy,{hp:1,shield:0,reflect:false,wave:null});
  const cmd=g.commandFor(s,'cast',b.actor==='gemchan'?'bolt':'gp_bash');
  assert.equal(g.applyAction(s,d,cmd).outcome,'win');
}
function advance(s,lane) {
  enter(s,lane);
  const option=s.run.pending.event.choices.find(c=>c.actor==='auto' && !c.check && !c.costs.length);
  choose(s,option.id);
  finishFight(s);
}
function hunted() {
  const s=start('hunt');
  advance(s,0);
  advance(s,0);
  assert.equal(enter(s,0),'elite');
  choose(s,'fight');
  assert.equal(g.jobStatus(s).phase,'active');
  finishFight(s);
  assert.equal(g.jobStatus(s).phase,'ready');
  return reload(s);
}

test('Stage 12 · jobs are optional, once per floor, before moving and revision guarded',()=>{
  const s=reload(start());
  const {jobs,phase}=g.jobStatus(s);
  assert.equal(phase,'open');
  assert.deepEqual(jobs.map(j=>j.id),['survey','recover','hunt']);
  for (const id of ['invalid','bank','stake']) rejectUnchanged(s,()=>g.jobAction(s,id,s.revision));
  rejectUnchanged(s,()=>g.jobAction(s,'survey',s.revision-1));
  advance(s,1);
  assert.equal(g.jobStatus(s),null);
  rejectUnchanged(s,()=>g.jobAction(s,'survey',s.revision));
  const t=start('hunt');
  for (const id of ['recover','survey','hunt','stake','bank']) rejectUnchanged(t,()=>g.jobAction(t,id,t.revision));
  assert.equal(g.jobStatus(reload(t)).phase,'active');
});

test('Stage 12 · real survey, payment, return, forge and equip on one B1F save',()=>{
  let s=start('survey');
  advance(s,1);
  assert.equal(enter(s,1),'event');
  assert.equal(choose(s,'decode').passed,true);
  s=reload(s);
  assert.equal(g.jobStatus(s).phase,'ready');
  const metal=s.metal,mat=s.materials.outer_rivet;
  const rev=s.revision;
  accept(g.jobAction(s,'bank',rev));
  for (const v of [rev,s.revision]) rejectUnchanged(s,()=>g.jobAction(s,'bank',v));
  const craft=()=>g.craftSetGear(s,d,'exp_sentry_armor','sturdy',s.revision);
  rejectUnchanged(s,craft);
  accept(g.returnFromRun(s,d));
  assert.equal(s.materials.outer_rivet,mat+1);
  assert.equal(s.metal,metal+1);
  const {uid}=accept(craft());
  assert.equal(s.materials.outer_rivet,mat);
  assert.equal(s.metal,metal);
  accept(g.equip(s,d,'gptchan','armor',uid,s.revision));
  assert.equal(reload(s).party[1].equipped.armor,uid);
});

test('Stage 12 · a skipped chest does not qualify, an opened chest pays on safe return',()=>{
  for (const open of [false,true]) {
    const s=start('recover');
    advance(s,1);
    advance(s,1);
    assert.equal(enter(s,1),'treasure');
    if (open) choose(s,'open','gptchan');
    else choose(s,'skip');
    finishFight(s);
    const copy=reload(s);
    assert.equal(g.jobStatus(copy).phase,open?'ready':'active');
    const before=copy.metal;
    accept(g.returnFromRun(copy,d));
    assert.equal(copy.metal,before+(open?2:0));
  }
});

test('Stage 12 · staking pays only on a guardian victory, independent of first-clear loot',()=>{
  const ready=hunted();
  for (const mode of ['stake','bank','ready']) {
    let s=reload(ready);
    const before=s.metal;
    if (mode!=='ready') accept(g.jobAction(s,mode,s.revision));
    s=reload(s);
    for (let i=4;i<9;i++) advance(s,0);
    assert.equal(enter(s,0),'boss');
    const mat=s.materials.outer_rivet;
    const retreat=reload(s);
    choose(retreat,'return');
    assert.equal(retreat.metal,before+(mode==='stake'?0:3));
    assert.equal(retreat.materials.outer_rivet,mat+(mode==='ready'?1:0));
    choose(s,'fight');
    finishFight(s);
    s=reload(s);
    assert.equal(s.run.phase,'floorClear');
    assert.equal(g.jobStatus(s).phase,mode==='stake'?'double':'banked');
    assert.equal(s.materials.outer_rivet,mat+1+({bank:0,ready:1,stake:2})[mode]);
    assert.equal(s.metal,before+(mode==='stake'?6:3));
    const paid=s.metal;
    accept(g.startRun(s,d,'B2F',{seed:1}));
    assert.equal(g.jobStatus(s).phase,'open');
    assert.equal(s.metal,paid);
  }
});

test('Stage 12 · return, flee or defeat forfeits a stake without touching banked metal',()=>{
  const ready=hunted();
  for (const outcome of ['return','flee','loss']) for (const action of ['stake','bank']) {
    const s=reload(ready);
    accept(g.jobAction(s,action,s.revision));
    const before=s.metal;
    if (outcome==='return') accept(g.returnFromRun(s,d));
    else {
      advance(s,0);
      assert.equal(enter(s,0),'battle');
      choose(s,'fight');
      if (outcome==='flee') assert.equal(g.applyAction(s,d,g.commandFor(s,'flee')).outcome,'flee');
      else for (let i=0;i<40 && s.run;i++) accept(g.applyAction(s,d,g.commandFor(s,'end')));
    }
    assert.equal(s.run,null);
    assert.equal(reload(s).metal,before);
  }
});

test('Stage 12 · malformed jobs or duplicate set claims cannot be reloaded',()=>{
  const s=start();
  for (const job of [null,{id:'hunt',phase:'staked'},{id:'hunt',phase:'double'},{id:'missing',phase:'active'}]) {
    s.run.job=job;
    assert.throws(()=>reload(s));
  }
  const t=initial();
  for (const ids of [['exp_sentry','exp_sentry'],['fake'],[null],{}]) {
    t.codex.setClaims=ids;
    assert.throws(()=>reload(t));
  }
});

const rich=()=>{
  const s=initial();
  s.metal=s.shards=100000;
  for (const key of Object.values(FLOOR_MATERIAL_KEYS)) s.materials[key]=500;
  return s;
};
test('Stage 12 · all 132 recipes respect local level caps, rarity costs, floor and endgame gates',()=>{
  const s=rich();
  s.party[0].lv=50;
  s.party[1].lv=40;
  const prices={고급:[1,1,18],희귀:[1,2,45],영웅:[2,3,90],전설:[2,5,160],신화:[3,8,280]};
  assert.equal(g.forgePrefixes.length,4);
  for (const [i,floor] of d.floorOrder.entries()) {
    const set=d.expeditionSets.find(row=>row.unlockFloor===floor);
    const {pieces}=g.setCollection(s,d,set.id);
    assert.equal(pieces.length,3);
    const attempt=()=>g.craftSetGear(s,d,pieces[0].id,'sharp',s.revision);
    if (i) {
      rejectUnchanged(s,attempt);
      s[d.floorOrder[i-1].toLowerCase()+'Cleared']=true;
    }
    if (floor==='B10F' || floor==='EX') {
      rejectUnchanged(s,attempt);
      if (floor==='B10F') s.b10fCleared=true;
      else s.exMaxDepth=3;
    }
    for (const {id,rarity} of pieces) for (const prefix of g.forgePrefixes) {
      const q=accept(g.quoteSetGear(s,d,id,prefix));
      assert.ok(q.canCraft && q.materialName,JSON.stringify(q));
      assert.equal(q.key,FLOOR_MATERIAL_KEYS[floor]);
      const [material,metal,shards]=prices[rarity];
      assert.deepEqual(q.cost,{material,metal,shards});
      const amounts=()=>[s.materials[q.key],s.metal,s.shards];
      const before=amounts();
      const receipt=accept(g.craftSetGear(s,d,id,prefix,q.revision));
      const item=s.inventoryGear.at(-1);
      assert.deepEqual([item.id,item.uid,item.affixId,item.itemLv,item.quality],
        [id,receipt.uid,prefix,Math.min(40,DROP_LEVELS[i]),100]);
      assert.deepEqual(amounts(),before.map((v,j)=>v-prices[rarity][j]));
    }
  }
  assert.deepEqual(reload(s).inventoryGear,s.inventoryGear);
});
test('Stage 12 · recipe rejection is atomic, and collecting requires three distinct pieces only once',()=>{
  const s=initial();
  const set='exp_sentry';
  const make=(slot,prefix='sharp',revision=s.revision)=>g.craftSetGear(s,d,set+'_'+slot,prefix,revision);
  rejectUnchanged(s,()=>make('weapon'));
  s.shards=100;s.materials.outer_rivet=s.metal=5;
  rejectUnchanged(s,()=>make('weapon','invalid'));
  rejectUnchanged(s,()=>make('core'));
  const before=s.revision;
  accept(make('weapon'));
  rejectUnchanged(s,()=>make('weapon','sharp',before));
  accept(make('weapon'));
  accept(make('armor'));
  const claim=()=>g.claimCollection(s,d,set,s.revision);
  assert.equal(g.setCollection(s,d,set).owned.length,2);
  rejectUnchanged(s,claim);
  const {uid}=accept(make('acc'));
  accept(g.equip(s,d,'gemchan','acc1',uid,s.revision));
  const old=[s.catalysts,s.bookmarks];
  accept(claim());
  rejectUnchanged(s,claim);
  const t=reload(s);
  assert.deepEqual([t.catalysts,t.bookmarks],[old[0]+1,old[1]+2]);
  assert.equal(g.setCollection(t,d,set).claimed,true);
  rejectUnchanged(t,()=>g.claimCollection(t,d,set,t.revision));
});
