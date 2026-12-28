import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as g from '../src/engine/stage10.js';
import {awardLabel,validateEvent} from '../src/engine/nodeEvents.js';
import {bookInfo,takeBook} from '../src/engine/books.js';
import {buyShopItem,socketEngraving} from '../src/engine/workshop.js';
import {stream} from '../src/engine/nodeGraph.js';

const d=await g.loadGameData();
const fresh=()=>g.createInitialState(d,{});
const reload=s=>g.decodeSaveCode(g.encodeSaveCode(s),d);
const {byId,pools}=d.nodeEvents;
const common=['blind_loom','split_paybox','red_standard','glass_siphon','mirror_drill',
  'hollow_lift','clamped_door','borrowed_breath','skip_clock','sealed_invoice'];
const local=['rubble_watch','thorn_root','relay_coil','frosted_syllable','weightless_fault'];
const events=[...common,...local].map(id=>byId[id]);
const floorsFor=id=>d.floorOrder.filter(f=>pools[f].includes(id));

test('Stage 11 · 15 common stories and five more local stories, paid actions and a safe exit',()=>{
  assert.equal(Object.keys(byId).filter(id=>byId[id].stage!==12 && floorsFor(id).length>1).length,15);
  for (const id of common) assert.ok(floorsFor(id).length>1);
  local.forEach((id,i)=>assert.deepEqual(floorsFor(id),[d.floorOrder[i]]));
  for (const event of events) {
    assert.ok(validateEvent(event,d));
    assert.match(event.scene,/젬쨩/);
    assert.match(event.scene,/지피쨩/);
    assert.deepEqual(event.choices.map(c=>c.actor),['gemchan','gptchan','auto']);
    for (const c of event.choices) {
      if (c.actor==='auto') {
        assert.deepEqual([c.check,c.costs,c.success.effects,c.success.fight],[null,[],[],null]);
        continue;
      }
      const gem=c.actor==='gemchan';
      assert.ok((gem?['calc','agi']:['def','atk']).includes(c.check.stat));
      assert.ok((gem?['def','atk']:['calc','agi']).includes(c.check.assist));
      assert.ok(c.costs.some(v=>v.n>0));
      assert.ok(c.failure.effects.some(e=>['noise','hurtPct'].includes(e.op)));
      assert.ok(c.success.effects.some(e=>!['evidence','noise','hurtPct'].includes(e.op)));
      for (const e of c.success.effects.filter(e=>e.op==='award')) {
        const floor=e.kind==='book'?bookInfo(d.skillsById[e.id]).floor:d.engravingsById[e.id]?.unlockFloor;
        if (floor) assert.ok(d.floorOrder.indexOf(floorsFor(event.id)[0])>=d.floorOrder.indexOf(floor));
      }
    }
  }
});

test('Stage 11 · maps draw without replacement and defer encounters from the preceding floor',()=>{
  for (const floor of d.floorOrder) for (let seed=1;seed<=30;seed++) {
    const recent=floor==='B1F'?[]:pools[floor].slice(0,3);
    const graph=g.generateNodeGraph(d,floor,seed,1,recent);
    const ids=Object.values(graph.nodes).filter(n=>n.kind==='event').map(n=>n.eventId);
    assert.equal(ids.length,new Set(ids).size);
    assert.ok(!ids.some(id=>recent.includes(id)));
  }
});

// Use the real map and receipt path. Find a reachable early node with the desired
// roll. End only the unrelated first battle on one hit, as in the Stage 10 tests.
function offer(id,choice,pass=true) {
  const floor=floorsFor(id)[0],index=d.floorOrder.indexOf(floor);
  for (let seed=1;seed<=3000;seed++) {
    const graph=g.generateNodeGraph(d,floor,seed);
    const node=Object.values(graph.nodes).find(n=>n.eventId===id && n.row<=(index<3?2:1));
    if (!node) continue;
    const roll=1+Math.floor(stream(node.seed,'check',choice)()*20);
    if (pass?roll<17:roll>3) continue;
    const s=fresh();
    for (const f of d.floorOrder.slice(0,index)) s[f.toLowerCase()+'Cleared']=true;
    for (const m of s.party) {
      m.lv=1+index*3;
      const st=g.getEffectiveStats(s,d,m.id);
      m.hp=st.maxHp;
      m.mp=st.maxMp;
    }
    Object.assign(s,{gold:200,shards:150,antidotes:3});
    assert.ok(g.startRun(s,d,floor,{seed}).ok);
    if (node.row===2) {
      const first=g.nextNodes(s).find(n=>n.next.includes(node.id));
      assert.ok(g.move(s,d,first.id,s.revision).ok);
      assert.ok(g.chooseOption(s,d,s.run.pending.receiptId,'fight',null,s.revision).ok);
      const b=s.run.battle;
      Object.assign(b.enemy,{hp:1,shield:0,reflect:false,wave:null});
      const cmd=g.commandFor(s,'cast',b.actor==='gemchan'?'bolt':'gp_bash');
      if (g.applyAction(s,d,cmd).outcome!=='win' || s.party.some(m=>!m.hp)) continue;
    }
    assert.ok(g.move(s,d,node.id,s.revision).ok);
    const q=g.quoteChoice(s,d,choice);
    if (q.ok && pass===(roll===20 || (roll!==1 && roll+q.check.bonus>=q.check.dc))) return s;
  }
  assert.fail('No seed for '+id+' '+choice);
}
function choose(s,id) {
  return g.chooseOption(s,d,s.run.pending.receiptId,id,null,s.revision);
}
test('Stage 11 · both outcomes for 30 paid actions survive reload, receipts prevent rerolls and double claims',()=>{
  const prizes=new Set();
  for (const event of events) for (const c of event.choices.slice(0,2)) for (const pass of [false,true]) {
    const s=offer(event.id,c.id,pass);
    const before=reload(s),receipt=s.run.pending.receiptId;
    const q=g.quoteChoice(s,d,c.id);
    assert.equal(q.actor,c.actor);
    assert.ok(q.check.assist>0,event.id+" "+c.id+" "+s.party.map(m=>m.hp));
    const result=choose(s,c.id);
    assert.ok(result.ok && result.passed===pass,event.id);
    assert.deepEqual(choose(before,c.id),result);
    assert.deepEqual(before,s);
    assert.deepEqual(reload(s),s);
    assert.equal(g.chooseOption(s,d,receipt,c.id,null,s.revision).reason,'stale_action');
    assert.deepEqual(before,s);
    const e=c.success.effects.find(e=>e.op==='award');
    if (pass && e) {
      const bag=e.kind==='core'?s.inventoryGear:e.kind==='engraving'?s.engravingsBag:s.skillBooks;
      assert.ok(bag.some(x=>(x.id??x)===e.id));
      prizes.add(e.kind);
    }
    if (!pass && c.failure.fight) assert.equal(s.run.phase,'combat');
  }
  assert.deepEqual(prizes,new Set(['book','core','engraving']));
});

test('Stage 11 · invalid grants, unpayable costs and tampered event saves cannot produce rewards',()=>{
  const s=offer('rubble_watch','decode');
  for (const edit of [c=>c.costs=[],c=>c.success.effects[0].id='gp_training_ram',
    c=>c.success.effects[0].kind='currency',c=>c.success.effects[0]={op:'award',kind:'engraving',id:'mut_relay'},
    c=>c.success.effects[0]={op:'award',kind:'book',id:'bolt'}]) {
    const bad=structuredClone(s),event=bad.run.pending.event;
    edit(event.choices[0]);
    assert.throws(()=>validateEvent(event,d),/invalid_event/);
    assert.throws(()=>reload(bad),/invalid_run/);
  }
  s.party[0].mp=0;
  const before=structuredClone(s);
  assert.equal(choose(s,'decode').reason,'insufficient_mp');
  assert.deepEqual(s,before);
  assert.ok(choose(s,'leave').ok);
  for (const k of ['inventoryGear','engravingsBag','skillBooks','bookmarks','gold','shards','party']) assert.deepEqual(s[k],before[k]);
});

test('Stage 11 · known or bagged books convert to exactly one bookmark and the UI quotes the same payout',()=>{
  const original=offer('mirror_drill','brace');
  for (const learned of [false,true]) {
    const s=reload(original),prior=s.bookmarks,hp=s.party[1].hp;
    const e=g.quoteChoice(s,d,'brace').success.effects[0];
    (learned?s.party[1].unlockedSkills:s.skillBooks).push(e.id);
    const label=awardLabel(s,d,e);
    assert.match(label,/책갈피/);
    assert.ok(choose(s,'brace').text.includes(label));
    assert.equal(s.bookmarks,prior+1);
    assert.equal(s.party[1].hp,hp-13);
    assert.equal(s.skillBooks.filter(id=>id===e.id).length,learned?0:1);
    assert.deepEqual(reload(s),s);
  }
});

test('Stage 11 · load the existing Stage 10 map, retain its chosen events and initial decks',async()=>{
  const raw=JSON.parse(await readFile(new URL('./fixtures/stage10-ui/b1f-85-won.json',import.meta.url)))[g.SAVE_KEY];
  const s=g.migrateSaveState(raw,d);
  assert.deepEqual(s.run.graph,raw.run.graph);
  assert.deepEqual(fresh().party.map(m=>m.equippedSkills),[
    ['bolt','shield','blade','burst'],['gp_bash','gp_wall','gp_call','gp_finish']]);
  assert.ok(g.move(s,d,'B1F/1/2/1',s.revision).ok);
  assert.equal(reload(s).run.pending.event.id,'relay_gate');
});

test('Stage 11 · from an event to town to a new combat, a socketed party weapon, core and book persist together',()=>{
  let s=offer('red_standard','brace');
  assert.ok(choose(s,'brace').passed);
  assert.ok(g.returnFromRun(s,d).ok);
  s=reload(s);
  const piece=s.engravingsBag.find(e=>e.id==='pair_banner');
  assert.equal(piece.rank,1);
  Object.assign(s,{gold:1000,metal:2,shards:100});
  assert.ok(buyShopItem(s,d,'shop_gp_brace').ok);
  const weapon=s.inventoryGear.at(-1).uid;
  assert.ok(socketEngraving(s,d,weapon,piece.uid).ok);
  assert.ok(g.equip(s,d,'gptchan','weapon',weapon).ok);
  const core=g.craftCore(s,d,'core_scout');
  assert.ok(g.equip(s,d,'gemchan','core',core.uid).ok);
  assert.ok(takeBook(s,d.skillsById.gp_intercept));
  assert.ok(g.useSkillBook(s,d,'gp_intercept').ok);
  assert.ok(g.equipSkill(s,d,'gptchan',2,'gp_intercept').ok);
  s=reload(s);
  assert.ok(g.startRun(s,d,'B1F',{seed:322}).ok);
  assert.ok(g.move(s,d,g.nextNodes(s)[0].id,s.revision).ok);
  assert.ok(choose(s,'fight').ok);
  assert.equal(s.run.battle.unit.gemchan.shield,5);
  assert.ok(g.applyAction(s,d,g.commandFor(s,'end')).ok);
  const cmd=g.commandFor(s,'cast','gp_intercept');
  const progress=state=>state.inventoryGear.find(item=>item.uid===weapon).engravings[0].progress;
  const forecast=g.preview(s,d,cmd,{details:true});
  assert.equal(progress(s),0);
  assert.ok(g.applyAction(s,d,cmd).ok);
  const saved=reload(s);
  assert.equal(saved.run.battle.unit.gptchan.shield,forecast.allies.gptchan.shield);
  assert.equal(saved.run.battle.intent.tauntBy,'gptchan');
  assert.equal(saved.party[1].skillMastery.gp_intercept.xp,1);
  assert.equal(progress(saved),1);
});
