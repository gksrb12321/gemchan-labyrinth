import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/stage10.js';
import { validateEvent, passes, successPct } from '../src/engine/nodeEvents.js';
import { stream } from '../src/engine/nodeGraph.js';

const d=await g.loadGameData();
function start(seed=1,floor='B1F') {
  const s=g.createInitialState(d,{});
  for (const f of d.floorOrder.slice(0,d.floorOrder.indexOf(floor))) s[f.toLowerCase()+'Cleared']=true;
  assert.ok(g.startRun(s,d,floor,{seed}).ok);
  return s;
}
const reload=s=>g.decodeSaveCode(g.encodeSaveCode(s),d);
function go(s,node) {
  const r=g.move(s,d,node.id,s.revision);
  assert.ok(r.ok,r.reason);
  assert.equal(s.run.pending.nodeId,node.id);
  return r.receiptId;
}
function choose(s,id,actor,opts) {
  const result=g.chooseOption(s,d,s.run.pending.receiptId,id,actor,s.revision,opts);
  assert.ok(result.ok,result.reason);
  return result;
}
function victory(s) {
  // Isolate the last hit so receipt tests do not depend on combat balance.
  const b=s.run.battle;
  b.enemy.hp=1;b.enemy.shield=0;b.enemy.reflect=false;b.enemy.wave=null;
  const cmd=g.commandFor(s,'cast',b.actor==='gemchan'?'bolt':'gp_bash');
  const result=g.applyAction(s,d,cmd);
  assert.equal(result.outcome,'win');
  return cmd;
}
function laneFor(s,kind) {
  return Object.values(s.run.graph.nodes).find(n=>n.kind===kind && n.row===3).lane;
}
function straight(s,lane) {return g.nextNodes(s).find(n=>n.lane===lane)??g.nextNodes(s)[0];}
function advance(s,lane) {
  const n=straight(s,lane);
  go(s,n);
  const choice=s.run.pending.event.choices.find(c=>c.actor==='auto' && !c.check && c.costs.length===0);
  choose(s,choice.id);
  if (s.run.battle) victory(s);
}
test('G01 · 11,000 seeded maps, complete paths, no adjacent elites, crossings or unreachable rooms',()=>{
  let edges=0;
  for (const [i,f] of d.floorOrder.entries()) {
    const events=new Set();
    for (let seed=1;seed<=1000;seed++) {
      const graph=g.generateNodeGraph(d,f,seed);
      assert.ok(g.validateGraph(graph,d));
      if (seed===25) assert.deepEqual(g.generateNodeGraph(d,f,seed),graph);
      const list=Object.values(graph.nodes);
      assert.equal(list.length,i<3?26:i<6?32:38);
      const paths=[new Set(),new Set(),new Set()];
      const dirs=new Map();
      for (const n of list) {
        if (n.kind==='event') events.add(n.eventId);
        paths[n.lane].add(n.kind);
        for (const next of n.next) {
          const to=graph.nodes[next];
          edges++;
          if (n.kind==='start' || to.kind==='boss' || n.lane===to.lane) continue;
          const dir=to.lane-n.lane;
          assert.equal(dirs.get(n.row)??dir,dir);
          dirs.set(n.row,dir);
        }
      }
      assert.ok(paths.some(set=>set.has('spring') && !set.has('elite')));
      assert.ok(paths.some(set=>set.has('elite') && set.has('treasure')));
    }
    assert.deepEqual([...events].sort(),[...d.nodeEvents.pools[f]].sort());
    assert.ok(events.size>=5);
  }
  assert.equal(edges,581000);
});
test('G02 · only resolved rooms count, one-way movement, floor-clear receipt and descent',()=>{
  let s=start();
  const lane=laneFor(s,'battle');
  const invalid=g.move(s,d,s.run.graph.bossId,s.revision);
  assert.equal(invalid.reason,'invalid_node');
  const first=straight(s,lane),old=g.nextNodes(s).find(n=>n.id!==first.id);
  go(s,first);
  assert.equal(g.getFloorExplorationStats(s).visited,0);
  assert.equal(g.move(s,d,old.id,s.revision).ok,false);
  choose(s,'fight');
  s=reload(s);
  victory(s);
  assert.equal(g.move(s,d,old.id,s.revision).ok,false);
  for (let i=1;i<5;i++) advance(s,lane);
  assert.deepEqual(g.getFloorExplorationStats(s),{visited:5,total:9,pct:56});
  const flags=s.codex.nodeTasks.B1F.flags;
  assert.equal(flags.half,true);assert.equal(flags.deep,false);
  for (let i=5;i<9;i++) advance(s,lane);
  assert.equal(s.run.phase,'floorClear');
  assert.equal(s.b1fCleared,true);assert.equal(g.nextNodes(s).length,0);
  assert.equal(g.getFloorSurvey(s,'B1F').bestPct,100);
  s=reload(s);
  const trip=structuredClone(s.expedition);
  assert.ok(g.startRun(s,d,'B2F',{seed:88}).ok);
  assert.deepEqual(s.expedition,trip);assert.equal(s.run.id,'r2');
});
test('G03 · pursuit replaces a normal node, consumes noise and grants no pity credit',()=>{
  let s=start();
  s.expedition.noise=3;
  const n=g.nextNodes(s)[0];
  assert.equal(n.pursuerId,d.chasersByFloor.B1F.id);
  go(s,n);
  assert.equal(s.run.pending.event.id,'node_pursuer');
  choose(s,'fight');
  assert.equal(s.run.battle.enemy.tier,'pursuer');
  s=reload(s);
  victory(s);
  assert.ok(s.expedition.pursuerDefeated);assert.equal(s.expedition.noise,0);
  assert.deepEqual(s.materialPity,{});assert.equal(Object.keys(s.run.receipts).length,1);
  assert.ok(s.unidentifiedRelics.length>=1);
});
test('G04 · checkpoints reject forged edges, phase jumps, forged receipts and altered choices',()=>{
  const s=start();
  go(s,g.nextNodes(s)[0]);
  for (const corrupt of [
    r=>r.graph.nodes[r.current].next.push(r.graph.startId),
    r=>r.phase='floorClear',r=>r.receipts.fake={},
    r=>r.pending.event.choices[0].success.effects.push({op:'give',key:'gold',amount:999}),
  ]) {
    const bad=structuredClone(s);corrupt(bad.run);
    assert.throws(()=>reload(bad),/invalid_run/);
  }
  choose(s,'fight');
  const bad=structuredClone(s);
  bad.run.battle.after.win=[{op:'give',key:'gold',amount:999}];
  assert.throws(()=>reload(bad),/invalid_run/);
  assert.deepEqual(reload(s),s);
});
test('V01 · 60% and 70% gate checks, natural 1/20, success threshold 9, cost and win-only reward',()=>{
  const seen=new Set();
  for (let seed=1;seed<=500 && seen.size<4;seed++) {
    let s=start(seed);
    const lane=laneFor(s,'battle');
    const gate=Object.values(s.run.graph.nodes).find(n=>n.row===2 && n.lane===lane);
    const roll=1+Math.floor(stream(gate.seed,'check','rewire')()*20);
    if (![1,8,9,20].includes(roll) || seen.has(roll)) continue;
    seen.add(roll);
    advance(s,lane);
    go(s,gate);
    const p=s.run.pending;
    assert.equal(p.event.id,'relay_gate');
    assert.equal(g.quoteChoice(s,d,'rewire','gemchan').check.successPct,60);
    assert.equal(g.quoteChoice(s,d,'brace','gptchan').check.successPct,70);
    s.party[1].hp=8;
    assert.equal(g.quoteChoice(s,d,'brace','gptchan').reason,'insufficient_hp');
    s.party[1].hp=116;
    const before=structuredClone(s);
    const result=choose(s,'rewire','gemchan');
    assert.equal(result.roll,roll);
    assert.equal(result.passed,roll>=9);
    assert.equal(s.party[0].mp,49);
    assert.equal(s.stones,before.stones);
    assert.equal(g.chooseOption(s,d,p.receiptId,'rewire','gemchan',before.revision).reason,'stale_action');
    s=reload(s);
    if (roll>=9) {
      assert.equal(s.shards,before.shards+12);assert.ok(s.run.evidence.lever);
    } else {
      assert.equal(s.party[0].hp,73);assert.equal(s.expedition.noise,1);
      assert.equal(s.run.pending.roll,roll);
      victory(s);assert.equal(s.stones,before.stones+2);
    }
  }
  assert.equal(seen.size,4);
});
test('V02 · chest voucher charged once, reload during guardian and duplicate final command',()=>{
  let s=start();
  const lane=laneFor(s,'treasure');
  advance(s,lane);advance(s,lane);
  const n=straight(s,lane);
  n.chestId='chest_3';
  s.run.graph.nodes[n.id].chestId=n.chestId;
  s.upgradeVouchers=1;
  go(s,n);
  const prev=s.party[1].hp;
  const rev=s.revision,receipt=s.run.pending.receiptId;
  choose(s,'ticket','gptchan',{ticket:'upgradeVouchers'});
  assert.equal(s.upgradeVouchers,0);
  assert.equal(s.party[1].hp,prev-12);
  assert.ok(s.run.battle.after.chestPlan.guardMobId);
  s=reload(s);
  const count=s.inventoryGear.length;
  const last=victory(s);
  assert.equal(s.inventoryGear.length,count+1);
  assert.equal(s.upgradeVouchers,0);
  const after=structuredClone(s);
  assert.equal(g.applyAction(s,d,last).ok,false);
  assert.equal(g.chooseOption(s,d,receipt,'ticket','gptchan',rev).ok,false);
  assert.deepEqual(s,after);
});
test('V03 · 8,020 d20 outcomes match the displayed probability, even at the caps',()=>{
  for (let bonus=-200;bonus<=200;bonus++) {
    let wins=0;
    for (let roll=1;roll<=20;roll++) if (passes(roll,bonus,0)) wins++;
    assert.equal(wins*5,successPct(bonus,0));
    assert.ok(wins>=1 && wins<=19);
  }
});
test('V04 · event schema rejects nested battles, negative costs and unregistered effects',()=>{
  for (const edit of [c=>c.costs[0].n=-1,c=>c.failure=null,c=>c.success.effects.push({op:'eval'}),
    c=>c.failure.fight.win.push({op:'openChest'}),c=>c.failure.fight.win.push({op:'noise',n:1,fight:{}})]) {
    const event=structuredClone(d.nodeEvents.byId.relay_gate);edit(event.choices[0]);
    assert.throws(()=>validateEvent(event),/invalid_event/);
  }
});
test('V05 · a single survivor can always advance, a spring revives the other member exactly once',()=>{
  const s=start();
  const lane=laneFor(s,'battle');
  for (let i=0;i<3;i++) advance(s,lane);
  s.party[1].hp=0;s.party[1].life='down';s.party[1].mp=0;
  const spring=straight(s,lane);
  assert.equal(spring.kind,'spring');
  go(s,spring);
  choose(s,'revive');
  assert.deepEqual([s.party[1].life,s.party[1].hp,s.party[1].mp],['up',41,8]);
  assert.equal(g.move(s,d,spring.id,s.revision).ok,false);
});

test('B1F through EX with real actions and reloads after every choice and command',()=>{
  let s=g.createInitialState(d,{});
  // Overlevel both heroes to isolate persistence and progression from the win-rate benchmark.
  for (const hero of s.party) hero.lv=120;
  assert.ok(g.restInTown(s,d).ok);
  for (const [i,floor] of d.floorOrder.entries()) {
    const run=g.startRun(s,d,floor,{seed:420+i});
    assert.ok(run.ok,run.reason);
    const lane=1;
    while (s.run?.phase==='chooseNode') {
      const node=straight(s,lane);
      go(s,node);
      const option=s.run.pending.event.choices.find(c=>c.actor==='auto' && !c.check && !c.costs.length && c.id!=='return');
      assert.ok(option,node.eventId);
      choose(s,option.id);
      s=reload(s);
      while (s.run?.battle) {
        const actor=s.run.battle.actor;
        const cmd=g.commandFor(s,'cast',actor==='gemchan'?'blade':'gp_bash');
        const result=g.applyAction(s,d,g.quoteAction(s,d,cmd).ok?cmd:g.commandFor(s,'hold'));
        assert.ok(result.ok,result.reason);
        assert.notEqual(result.outcome,'loss',floor+' '+node.id);
        s=reload(s);
      }
    }
    assert.equal(s.run.phase,'floorClear',floor);
    assert.equal(g.getFloorSurvey(s,floor).bestPct,100);
  }
  assert.ok(s.endingCleared);
  assert.equal(s.exDepth,2);
  assert.ok(g.returnFromRun(s,d).ok);
  assert.equal(reload(s).run,null);
});

test('Survey combines historical and node evidence, keeps the best fraction and pays only once',()=>{
  let s=start();
  s.codex.floorExploration.B1F={visited:4,total:5};
  (s.codex.surveys ??= {}).B1F={events:['earlier'],finds:['loot','lore'],tasks:{lever:true,spring:true,elite:true}};
  const lane=laneFor(s,'battle');
  advance(s,lane);
  assert.equal(g.getFloorSurvey(s,'B1F').bestPct,80);
  while (s.run.phase==='chooseNode') advance(s,lane);
  const node=s.codex.nodeTasks.B1F;
  Object.assign(node.flags,{events:true,finds:true,chest:true});
  node.events.push('relay_gate');
  node.finds.push('relic');
  assert.equal(g.getFloorSurvey(s,'B1F').completed,10);
  assert.equal(g.getCodexExplorationSummary(s).floors[0].visited,9);
  assert.equal(g.claimSurvey(s,'B1F'),false);
  assert.ok(g.returnFromRun(s,d).ok);
  const catalysts=s.catalysts;
  assert.equal(g.claimSurvey(s,'B1F'),true);
  s=reload(s);
  assert.equal(g.claimSurvey(s,'B1F'),false);
  assert.equal(s.catalysts,catalysts+1);
  assert.deepEqual(s.codex.floorExploration.B1F,{visited:4,total:5});
});
