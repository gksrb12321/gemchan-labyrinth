import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/stage10.js';
import { scheduleSpeedEffect } from '../src/engine/turnOrder.js';
import { createPartyBattle, advanceUntilInput } from '../src/engine/partyCombat.js';
import { selectIntent, splitHit, addCondition } from '../src/engine/partyEnemy.js';
import { down, posture } from '../src/engine/partyEffects.js';
import { createGear } from '../src/engine/gear.js';

const d=await g.loadGameData();
function fight(mobId='mirror_warden',seed=4,opener='none',rules=d) {
  const s=g.createInitialState(d,{});
  g.startRun(s,d,'B1F',{seed});
  const n=g.nextNodes(s)[0];
  g.move(s,d,n.id,s.revision);
  const p=s.run.pending;
  Object.assign(p,{actor:'gptchan',choiceId:'fight',passed:true,stage:'committed'});
  const after={receiptId:p.receiptId,nodeId:n.id,choiceId:p.choiceId,win:[],winText:'승리'};
  createPartyBattle(s,rules,{mobId,opener,seed,after});
  return s;
}
function action(s,kind,id,target,chant=false) {
  const r=g.applyAction(s,d,g.commandFor(s,kind,id,target,chant));
  assert.ok(r.ok,r.reason);
  return r;
}
const cast=(s,id,target)=>action(s,'cast',id,target);
const end=s=>action(s,'end');
const b=s=>s.run.battle;
const order=s=>b(s).order.map(e=>e.id);
const kill=(s,id)=>{
  const m=g.member(s,id);
  m.hp=0;down(s,b(s),id);
};
test('T01 · ties, caps and integer AGI growth',()=>{
  const equal=['enemy','gemchan','gptchan'].map(id=>({id,agi:14}));
  assert.deepEqual(g.initiative(equal).map(e=>e.id),['gptchan','gemchan','enemy']);
  assert.deepEqual([0,9,12,13,20,90].map(n=>g.speed(n)),[20,33,38,39,50,155]);
  assert.equal(g.speed(1000),300);assert.equal(g.speed(0,{slow:80}),1);
  assert.equal(g.dodgeBP(100),4500);assert.equal(g.dodgeBP(12,150,50),700);
  assert.equal(g.initiative([{id:'enemy',agi:12},{id:'gemchan',agi:10,flatSPD:3}])[0].id,'enemy');
});
test('T02 · haste and slow are consumed once at the next snapshot, never reordering this round',()=>{
  const s=fight('mirror_warden',4,'scout'),snapshot=structuredClone(b(s).order);
  const slowed=39+b(s).enemy.flatSPD-12;
  scheduleSpeedEffect(b(s),'enemy','slow');
  scheduleSpeedEffect(b(s),'gptchan','haste');
  scheduleSpeedEffect(b(s),'gptchan','haste');
  assert.deepEqual(b(s).order,snapshot);
  assert.deepEqual(g.nextOrder(s,d).map(e=>e.spd),[43,38,slowed]);
  end(s);end(s);
  assert.equal(b(s).round,2);
  assert.deepEqual(b(s).order.map(e=>e.spd),[43,38,slowed]);
  assert.equal(b(s).enemy.fx.nextSlow,false);
  assert.equal(g.nextOrder(s,d).find(e=>e.id==='gptchan').spd,33);
});
test('T03 · when the enemy acts between members the slower hero answers a fresh telegraph',()=>{
  const s=fight('mirror_warden',4,'scout');
  Object.assign(b(s).enemy,{agi:10,flatSPD:0});
  b(s).unit.gptchan.shield=60; // Keep the responder alive for two attacks.
  end(s); end(s);
  assert.deepEqual(order(s),['gemchan','enemy','gptchan']);
  end(s);
  assert.equal(b(s).intent.seq,3);
  assert.equal(b(s).actor,'gptchan');
  assert.equal(b(s).order[1].status,'done');
  cast(s,'gp_call');
  assert.equal(b(s).intent.answeredBy,'gptchan');
});
test('T04 · stun skips the next unused slot, respects immunity, and two stuns do not cause a wipe',()=>{
  const s=fight('mirror_warden',4,'scout');
  b(s).enemy.fx.nextSlow=true;
  const other=b(s).unit.gptchan;
  addCondition(b(s),'gptchan','chill',3,{});
  assert.equal(other.fx.stun,1);
  end(s);
  assert.equal(b(s).unit.gptchan.fx.stunImmuneThrough,2);
  addCondition(b(s),'gptchan','stun',1,{});
  assert.equal(b(s).unit.gptchan.fx.stun,0);
  const second=fight('mirror_warden',4,'scout');
  b(second).unit.gptchan.shield=60;
  for (const u of Object.values(b(second).unit)) u.fx.stun=1;
  b(second).phase='roundStart';
  advanceUntilInput(second,d);
  assert.equal(b(second).round,2);
  assert.equal(b(second).phase,'awaitInput');
  assert.ok(second.party.every(m=>m.hp>0));
});
test('K01 · lethal damage cleans the unit, rescue is paid once and skips this round',()=>{
  const s=fight();
  kill(s,'gptchan');
  assert.equal(b(s).unit.gptchan.threat,0);
  s.potions=0;
  const cmd=g.commandFor(s,'rescue',null,'gptchan');
  const before=structuredClone(s);
  assert.equal(g.applyAction(s,d,cmd).reason,'cannot_rescue');
  assert.deepEqual(s,before);
  s.potions=1;
  b(s).intent.cancelled=true;
  assert.ok(g.applyAction(s,d,cmd).ok);
  assert.equal(s.party[1].hp,29);
  assert.equal(b(s).unit.gptchan.eligibleRound,2);
  assert.equal(s.potions,0);
  kill(s,'gptchan');s.potions=1;
  assert.equal(g.applyAction(s,d,g.commandFor(s,'rescue',null,'gptchan')).reason,'cannot_rescue');
});
test('K02 · AoE uses individual charms before deciding whether the party was wiped out',()=>{
  const s=fight('mirror_warden',4,'scout');
  s.inventoryGear.push(createGear('charm','charm_phase'));
  s.party[1].equipped.acc1='charm';
  for (const m of s.party) m.hp=1;
  b(s).intent.target='all';
  b(s).enemy.flatSPD=0;
  b(s).enemy.fx.nextSlow=true; // Inspect after this slot, before a faster second enemy turn.
  end(s);end(s);
  assert.equal(s.party[0].life,'down');
  assert.equal(s.party[1].hp,1);
  assert.ok(b(s).unit.gptchan.charmUsed);
  assert.equal(b(s).unit.gptchan.shield,12);
});
test('K03 · simultaneous poison defeat wins priority over monster death and applies trip losses only once',()=>{
  const s=fight(); s.b1fCleared=true;
  s.gold+=101;s.shards+=19;
  s.unidentifiedRelics.push({uid:'a',risky:true},{uid:'b',risky:true});
  s.expedition.protectedUid='a';
  b(s).enemy.hp=1;b(s).enemy.poison=1;
  b(s).intent.cancelled=true;
  for (const m of s.party) {m.hp=1; b(s).unit[m.id].fx.poison=2;}
  end(s);
  const last=g.commandFor(s,'end');
  assert.equal(g.applyAction(s,d,last).outcome,'loss');
  assert.deepEqual([s.gold,s.shards,s.run,s.inDungeon],[131,39,null,false]);
  assert.equal(s.codex.seenMobs.mirror_warden.kills,0);
  assert.deepEqual(s.unidentifiedRelics,[{uid:'a'}]);
  assert.deepEqual(s.party.map(m=>m.hp),[20,29]);
  assert.equal(g.applyAction(s,d,last).reason,'stale_action');
});
test('K04 · a solo victory awards both members full XP, but leveling never revives',()=>{
  const s=fight();kill(s,'gptchan');b(s).enemy.hp=1;
  const r=cast(s,'bolt');
  assert.equal(r.outcome,'win');
  assert.deepEqual(s.party.map(m=>[m.lv,m.exp]),[[2,40],[2,40]]);
  assert.equal(s.party[1].hp,0);
  assert.equal(s.codex.seenMobs.mirror_warden.kills,1);
  assert.equal(s.stones,1);
  assert.ok(g.returnFromRun(s,d).ok);assert.equal(s.party[1].hp,1);
});
test('K05 · defeat time limit and safe retreat',()=>{
  const s=fight();
  b(s).round=30;
  end(s);assert.equal(end(s).outcome,'loss');
  assert.equal(s.gold,60);
  const t=fight();t.b1fCleared=true;t.gold+=101;t.shards+=19;
  assert.equal(action(t,'flee').outcome,'flee');
  assert.deepEqual([t.gold,t.shards,t.run],[146,42,null]);
});
test('C01 · 제5.6 mirror warden reference, including party synergy and shield retention',()=>{
  // Reproduce the published §5.6 board, including its original enemy numbers.
  const reference={...d,enemyRules:{...d.enemyRules,encounters:{}}};
  const s=fight('mirror_warden',4,'none',reference);
  assert.deepEqual(b(s).order.map(e=>e.spd),[38,33,31]);
  assert.deepEqual([b(s).enemy.maxHp,b(s).threshold],[336,140]);
  cast(s,'bolt');cast(s,'blade');
  assert.deepEqual([b(s).posture,b(s).unit.gemchan.gauge,s.party[0].mp],[45,35,46]);
  cast(s,'gp_bash');
  assert.equal(b(s).mark.kind,'breach');
  const pred=g.preview(s,d,g.commandFor(s,'cast','gp_call'));
  assert.equal(pred.incoming.gptchan.hits[0].incoming,11);
  cast(s,'gp_call');
  assert.deepEqual([b(s).enemy.hp,b(s).posture,s.party[1].hp,b(s).unit.gptchan.shield],[279,67,116,1]);
  assert.equal(b(s).order[2].spd,27);
});
test('C02 · chant confirmation is revision bound, non-serializable and never lethal',()=>{
  const s=fight();
  s.party[0].hp=13;
  const cmd=g.commandFor(s,'cast','bolt','enemy',true);
  assert.equal(g.quoteAction(s,d,cmd).reason,'chant_hp');
  s.party[0].hp=25;
  const before=structuredClone(s);
  assert.ok(g.preview(s,d,cmd).confirmationRequired);
  const ask=g.applyAction(s,d,cmd);
  assert.equal(ask.reason,'confirm_chant');
  assert.deepEqual(s,before);
  cmd.confirmKey=ask.confirmKey;
  assert.equal(g.applyAction(structuredClone(s),d,cmd).reason,'confirm_chant');
  assert.ok(g.applyAction(s,d,cmd).ok);
  assert.equal(s.party[0].hp,12);assert.equal(s.party[0].mp,55);
  assert.equal(g.applyAction(s,d,cmd).reason,'stale_action');
});
test('C03 · break suppresses the whole slot, exposure resists a second cancellation',()=>{
  const s=fight('mirror_warden',4,'scout');
  b(s).posture=b(s).threshold-25;b(s).intent.answer='defense';
  b(s).enemy.fx.nextSlow=true;
  cast(s,'shield','gemchan');assert.equal(b(s).intent.cancelled,true);
  cast(s,'shield','gemchan');assert.equal(b(s).posture,b(s).threshold);
  s.party[1].mp=10;
  end(s);
  assert.equal(s.party[1].mp,16);
  assert.equal(b(s).exposedSeq,2);assert.equal(b(s).resistSeq,2);
  assert.equal(b(s).posture,0);posture(b(s),999);
  assert.equal(b(s).posture,b(s).threshold-1);assert.equal(b(s).intent.cancelled,false);
});
test('C04 · cross barrier privately tracks cost, shield split and cooldown',()=>{
  const s=fight();end(s);
  cast(s,'gp_wall','gemchan');
  assert.deepEqual([b(s).unit.gemchan.shield,b(s).unit.gptchan.shield],[35,14]);
  assert.equal(b(s).unit.gptchan.readyAt.gp_wall,3);
  assert.equal(g.quoteAction(s,d,g.commandFor(s,'cast','gp_wall','gemchan')).reason,'cooldown');
  assert.equal(g.quoteAction(s,d,g.commandFor(s,'cast','bolt')).reason,'invalid_skill');
});
test('C05 · summoned vanguard blocks a body hit',()=>{
  const s=fight('reactor_overseer');
  const e=b(s).enemy;
  assert.ok(e.wave);
  e.wave.aux=e.wave.auxMax=20;
  const cmd=g.commandFor(s,'cast','bolt');
  const forecast=g.preview(s,d,cmd);
  assert.equal(forecast.enemyHpAfter,e.hp);
  assert.ok(forecast.auxHpAfter<20);
  cast(s,'bolt');
  assert.equal(b(s).enemy.hp,e.hp);
});
test('C06 · per-hit bypass, punishment and periodic empowered AoE',()=>{
  assert.deepEqual(splitHit(80,40,32,2500),{incoming:32,bypass:8,absorbed:24,hpLoss:8,shieldAfter:16});
  const s=fight();
  b(s).pressure=2;
  const cursor=b(s).enemy.patternCursor;
  selectIntent(s,d,b(s),3);
  assert.equal(b(s).enemy.patternCursor,cursor);
  assert.equal(b(s).intent.source,'punish');assert.equal(b(s).intent.snapshot.pierceBP,5000);
  b(s).pressure=0;b(s).enemy.patternCursor=2;b(s).legacy.guarded=true;
  selectIntent(s,d,b(s),6);
  assert.equal(b(s).intent.target,'all');assert.equal(b(s).intent.speedMod,-6);
  assert.equal(b(s).intent.snapshot.pierceBP,2500);
});
test('C07 · one response per intent and stable previews',()=>{
  const s=fight('mirror_warden',4,'scout');
  const cmd=g.commandFor(s,'cast','bolt');
  const before=structuredClone(s);
  for (let i=0;i<100;i++) assert.equal(g.preview(s,d,cmd).postureAfter,32);
  assert.deepEqual(s,before);
  cast(s,'bolt');cast(s,'bolt');
  assert.equal(b(s).posture,37);
  assert.equal(b(s).intent.answeredBy,'gemchan');
});
test('C08 · EX scaling, fallback elites and contracts apply once without modifying source records',()=>{
  const base=d.monstersById.ex_rift_stalker;
  const ex=g.scaleEnemy(d,base.id,'EX',{kind:'battle',depth:3,contracts:['fortified','fury']});
  assert.equal(ex.maxHp,Math.round(598*2.67*1.7*.95*1.36*1.25));
  assert.equal(ex.threshold,199);
  assert.equal(ex.exp,138);assert.equal(base.maxHp,920);
  const mob=d.monstersById.gravity_eye;
  const e=g.scaleEnemy(d,mob.id,'B5F',{kind:'elite'});
  assert.equal(e.maxHp,Math.round(Math.round(mob.maxHp*1.75)*1.62*1.8));
  assert.deepEqual([e.agi,e.def,e.threshold],[26,mob.def+4,182]);
  const final=g.scaleEnemy(d,'boss_omega_bug','B10F');
  assert.deepEqual([final.agi,final.threshold,final.shieldBP],[47,245,16000]);
});

test('All 88 skills preview and execute from their owner, then survive a v10 checkpoint',()=>{
  for (const sk of d.skills) {
    const s=g.createInitialState(d,{});
    g.startRun(s,d,'B1F',{seed:322});
    const hero=g.member(s,sk.owner);
    if (!hero.unlockedSkills.includes(sk.id)) hero.unlockedSkills.push(sk.id);
    if (!hero.equippedSkills.includes(sk.id)) assert.ok(g.equipSkill(s,d,hero.id,0,sk.id).ok);
    const n=g.nextNodes(s)[0];
    g.move(s,d,n.id,s.revision);
    g.chooseOption(s,d,s.run.pending.receiptId,'fight',null,s.revision);
    if (sk.owner==='gptchan') end(s);
    const cmd=g.commandFor(s,'cast',sk.id,sk.target==='ally'?'gemchan':undefined);
    const before=JSON.stringify(s);
    const forecast=g.preview(s,d,cmd);
    assert.ok(forecast.valid && Number.isFinite(forecast.enemyHpAfter),sk.id);
    assert.equal(JSON.stringify(s),before);
    assert.ok(g.applyAction(s,d,cmd).ok,sk.id);
    const restored=g.decodeSaveCode(g.encodeSaveCode(s),d);
    assert.deepEqual(restored,JSON.parse(JSON.stringify(s)),sk.id);
  }
});
