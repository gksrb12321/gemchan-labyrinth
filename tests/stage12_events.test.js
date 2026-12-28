import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import { FLOOR_MATERIAL_KEYS } from '../src/engine/state.js';
import { stream } from '../src/engine/nodeGraph.js';
import { validateEvent } from '../src/engine/nodeEvents.js';
import { bookInfo } from '../src/engine/books.js';

const d=await game.loadGameData();
const stories=Object.values(d.nodeEvents.byId).filter(e=>e.stage===12);
const floorsFor=id=>d.floorOrder.filter(f=>d.nodeEvents.pools[f].includes(id));
const reload=s=>game.decodeSaveCode(game.encodeSaveCode(s),d);
const choose=(s,id)=>game.chooseOption(s,d,s.run.pending.receiptId,id,null,s.revision);

test('Stage 12 · 13 shared encounters and one salvage story per floor, two paid risks and a safe exit',()=>{
  assert.equal(stories.length,24);
  assert.equal(stories.filter(e=>floorsFor(e.id).length>1).length,13);
  assert.equal(new Set(stories.map(e=>e.title)).size,stories.length);
  const local=[];
  for (const event of stories) {
    assert.ok(validateEvent(event,d));
    const floors=floorsFor(event.id);
    assert.ok(floors.length);
    const prizes=event.choices.flatMap(c=>c.success.effects);
    if (floors.length===1) local.push(floors[0]);
    assert.equal(prizes.filter(e=>e.op==='salvage').length,Number(floors.length===1));
    for (const award of prizes.filter(e=>e.op==='award')) {
      const floor=award.kind==='book'?bookInfo(d.skillsById[award.id]).floor:d.engravingsById[award.id]?.unlockFloor;
      if (floor) assert.ok(d.floorOrder.indexOf(floor)<=d.floorOrder.indexOf(floors[0]),award.id);
    }
    assert.deepEqual(event.choices.map(c=>c.actor),['gemchan','gptchan','auto']);
    const roles=[['calc','agi'],['def','atk']];
    for (const [i,choice] of event.choices.slice(0,2).entries()) {
      assert.ok(event.scene.includes(d.heroes[choice.actor].name));
      assert.ok(roles[i].includes(choice.check.stat) && roles[1-i].includes(choice.check.assist));
      assert.ok(choice.costs.some(c=>c.n>0));
      assert.ok(choice.failure.effects.some(e=>['noise','hurtPct'].includes(e.op)));
      assert.ok(choice.success.effects.some(e=>!['noise','evidence','hurtPct'].includes(e.op)));
    }
    const exit=event.choices[2];
    assert.deepEqual([exit.costs,exit.check,exit.success.effects,exit.success.fight],[[],null,[],null]);
  }
  assert.deepEqual(local.sort(),[...d.floorOrder].sort());
});

// Locate a real seeded offer on its first eligible floor. Only the unrelated
// opening battle in B1–3 is shortened, leaving the event RNG intact.
function offer(event,choice,pass) {
  const floor=floorsFor(event.id)[0],index=d.floorOrder.indexOf(floor);
  for (let seed=1;seed<=5000;seed++) {
    const graph=game.generateNodeGraph(d,floor,seed);
    const node=Object.values(graph.nodes).find(n=>n.eventId===event.id && n.row<=(index<3?2:1));
    if (!node) continue;
    const roll=1+Math.floor(stream(node.seed,'check',choice.id)()*20);
    if (pass?roll<16:roll>4) continue;
    const s=game.createInitialState(d,{});
    for (const f of d.floorOrder.slice(0,index)) s[f.toLowerCase()+'Cleared']=true;
    Object.assign(s,{gold:500,shards:100,antidotes:2,potions:3,stones:10});
    for (const m of s.party) {
      m.lv=1+index*3;
      const st=game.getEffectiveStats(s,d,m.id);
      m.hp=st.maxHp;
      m.mp=st.maxMp;
    }
    assert.ok(game.startRun(s,d,floor,{seed}).ok);
    assert.ok(game.jobAction(s,'survey',s.revision).ok);
    if (node.row===2) {
      const first=game.nextNodes(s).find(n=>n.next.includes(node.id));
      assert.ok(game.move(s,d,first.id,s.revision).ok);
      assert.ok(choose(s,'fight').ok);
      const b=s.run.battle;
      Object.assign(b.enemy,{hp:1,shield:0,reflect:false,wave:null});
      const cmd=game.commandFor(s,'cast',b.actor==='gemchan'?'bolt':'gp_bash');
      if (game.applyAction(s,d,cmd).outcome!=='win' || s.party.some(m=>!m.hp)) continue;
    }
    assert.ok(game.move(s,d,node.id,s.revision).ok);
    const q=game.quoteChoice(s,d,choice.id);
    if (q.ok && pass===(roll===20 || (roll!==1 && roll+q.check.bonus>=q.check.dc))) return s;
  }
  assert.fail('Missing seeded offer '+[event.id,choice.id,pass].join('/'));
}

test('Stage 12 · all 96 paid outcomes reload and issue unique receipts, including ambush and scout battles',()=>{
  for (const event of stories) for (const choice of event.choices.slice(0,2)) for (const pass of [true,false]) {
    const s=offer(event,choice,pass), prior=reload(s), receipt=s.run.pending.receiptId;
    const branch=pass?choice.success:choice.failure;
    const denied=structuredClone(s), {key,n}=choice.costs[0];
    const payer=['hp','mp'].includes(key)?game.member(denied,choice.actor):denied;
    payer[key]=n-1;
    const untouched=structuredClone(denied);
    assert.equal(choose(denied,choice.id).reason,'insufficient_'+key);
    assert.deepEqual(denied,untouched);
    const result=choose(s,choice.id);
    assert.equal(result.passed,pass,event.id);
    assert.deepEqual(choose(prior,choice.id),result);
    assert.deepEqual(s,prior);
    assert.deepEqual(reload(s),s);
    assert.equal(game.chooseOption(s,d,receipt,choice.id,null,s.revision).reason,'stale_action');
    assert.deepEqual(s,prior);
    for (const e of branch.effects.filter(e=>e.op==='award')) {
      const items=e.kind==='book'?s.skillBooks:e.kind==='core'?s.inventoryGear:s.engravingsBag;
      assert.ok(items.some(item=>(item.id??item)===e.id),e.id);
    }
    if (branch.fight) {
      assert.equal(s.run.phase,'combat');
      assert.equal(s.run.battle.openerSPD,pass?-6:10);
      assert.deepEqual(s.run.battle.after.win,branch.fight.win);
      assert.equal(game.jobStatus(s).phase,'active');
    } else {
      assert.equal(game.jobStatus(s).phase,pass?'ready':'active');
    }
  }
});

test('Stage 12 · paid salvage is separate from the survey reward in B1F through EX',()=>{
  const local=stories.filter(e=>floorsFor(e.id).length===1);
  for (const event of local) {
    const c=event.choices.find(c=>c.success.effects.some(e=>e.op==='salvage'));
    const s=offer(event,c,true),floor=s.currentFloor,key=FLOOR_MATERIAL_KEYS[floor];
    const stock=s.materials?.[key]??0;
    assert.ok(choose(s,c.id).text.includes(game.materialName(floor)));
    assert.equal(s.materials[key],stock+1);
    const revived=reload(s);
    assert.ok(game.jobAction(revived,'bank',revived.revision).ok);
    assert.equal(revived.materials[key],stock+2);
    assert.ok(game.returnFromRun(revived,d).ok);
    assert.equal(reload(revived).materials[key],stock+2);
  }
});

test('Stage 12 · a free, substituted or amplified floor reward fails validation',()=>{
  const event=d.nodeEvents.byId.failing_arch;
  for (const modify of [
    c=>c.costs=[],
    c=>c.success.effects[0].n=9,
    c=>c.success.effects[0].key='eternal_shard',
    c=>c.failure.effects.push({op:'salvage',n:1}),
  ]) {
    const copy=structuredClone(event);
    modify(copy.choices[0]);
    assert.throws(()=>validateEvent(copy,d),/invalid_event/);
  }
});
