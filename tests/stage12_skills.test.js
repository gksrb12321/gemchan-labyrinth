import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import { bookInfo, takeBook } from '../src/engine/books.js';
import { combatFeedback } from '../src/portable/components/combatFeedback.js';

const data=await game.loadGameData();
const books=data.skills.filter(sk=>sk.stage===12);
const feedback=combatFeedback({stats:game.getEffectiveStats,name:id=>data.heroes[id].name,pill:label=>label});
const reload=s=>game.decodeSaveCode(game.encodeSaveCode(s),data);
function action(s,...args) {
  const r=game.applyAction(s,data,game.commandFor(s,...args));
  assert.ok(r.ok,args.join(' ')+' '+r.reason);
  return s.run.battle;
}
function opening(...ids) {
  const s=game.createInitialState(data,{});
  for (const [index,id] of ids.entries()) {
    const book=data.skillsById[id];
    assert.ok(takeBook(s,book));
    assert.ok(game.useSkillBook(s,data,id).ok);
    assert.ok(game.equipSkill(s,data,book.owner,index,id).ok);
  }
  game.startRun(s,data,'B1F',{seed:322});
  game.move(s,data,game.nextNodes(s)[0].id,s.revision);
  game.chooseOption(s,data,s.run.pending.receiptId,'fight',null,s.revision);
  if (ids[0].startsWith('gp_')) action(s,'end');
  return s;
}
const cast=(s,...args)=>action(s,'cast',...args);
function quote(s,id,target,chant=false) {
  const before=structuredClone(s);
  const p=game.preview(s,data,game.commandFor(s,'cast',id,target,chant),{details:true});
  assert.ok(p.valid,id+' '+p.reason);
  assert.deepEqual(s,before,'preview spent resources');
  return p;
}

test('S12 · eight skill books per hero, two per grade, learned casts award XP in the right save record',()=>{
  assert.equal(books.length,16);
  for (const owner of ['gemchan','gptchan']) {
    const own=books.filter(skill=>skill.owner===owner);
    for (const [rarity,floor] of [['고급','B2F'],['희귀','B3F'],['영웅','B5F'],['전설','B7F']]) {
      const tier=own.filter(sk=>sk.rarity===rarity);
      assert.equal(tier.length,2);
      for (const sk of tier) {
        assert.ok(sk.requiresSkillBook && !sk.unlockedByDefault && sk.desc);
        assert.equal(bookInfo(sk).floor,floor);
        assert.ok(!data.legacy.skillsById[sk.id]);
        const s=opening(sk.id),target=sk.target==='ally'?'gemchan':undefined;
        const prediction=quote(s,sk.id,target);
        assert.ok(Number.isFinite(prediction.enemyHpAfter));
        cast(s,sk.id,target);
        const saved=reload(s);
        assert.equal(game.member(saved,owner).skillMastery[sk.id].xp,1);
        assert.equal(saved.run.battle.unit[owner].readyAt[sk.id],2+sk.cd);
      }
    }
  }
});

test('S12 · cold mark slows next round, pinned target becomes breached, breach restores MP once per living hero',()=>{
  const s=opening('frost_tag','gp_pin');
  const b=cast(s,'frost_tag');
  assert.equal(b.mark.kind,'arcane');
  assert.equal(b.enemy.fx.nextSlow,true);
  action(s,'end');
  const pin=cast(s,'gp_pin');
  assert.equal(pin.mark.kind,'breach');
  assert.ok(pin.unit.gptchan.threat>=70);
  const drain=opening('rift_return');
  drain.party[0].mp=20;
  drain.party[1].mp=33;
  const ordinary=quote(drain,'rift_return');
  assert.deepEqual([ordinary.allies.gemchan.mp,ordinary.allies.gptchan.mp],[13,33]);
  drain.run.battle.mark={kind:'breach',throughRound:2};
  const enhanced=quote(drain,'rift_return');
  assert.equal(enhanced.postureAfter-ordinary.postureAfter,12);
  assert.equal(cast(drain,'rift_return').mark,null);
  assert.deepEqual(drain.party.map(m=>m.mp),[19,36]);
  const reflected=opening('frost_tag');
  reflected.run.battle.enemy.reflect=true;
  const miss=cast(reflected,'frost_tag');
  assert.equal(miss.mark,null);
  assert.equal(miss.enemy.fx.nextSlow,false);
});

test('S12 · initiative bonuses follow the current queue, including breaks and heavy enemy attacks',()=>{
  function enemyActedFirst({run:{battle:b}}) {
    const [enemy]=b.order.splice(b.order.findIndex(x=>x.id==='enemy'),1);
    b.order.unshift({...enemy,status:'done',spd:b.order[0].spd+1});
    b.order.forEach((slot,index)=>slot.index=index);
    b.cursor=b.order.findIndex(slot=>slot.id===b.actor);
  }
  const blade=opening('slipstream');
  const early=quote(blade,'slipstream');
  enemyActedFirst(blade);
  assert.equal(early.postureAfter-quote(blade,'slipstream').postureAfter,15);
  const chase=opening('gp_pursuit');
  const untouched=quote(chase,'gp_pursuit');
  chase.run.battle.intent.cancelled=true;
  const broken=quote(chase,'gp_pursuit');
  assert.ok(broken.enemyHpAfter<untouched.enemyHpAfter);
  chase.run.battle.intent.cancelled=false;
  enemyActedFirst(chase);
  assert.equal(quote(chase,'gp_pursuit').enemyHpAfter,broken.enemyHpAfter);
  const anchor=opening('gp_moor');
  const heavy=quote(anchor,'gp_moor');
  anchor.run.battle.intent.heavy=false;
  assert.equal(heavy.postureAfter-quote(anchor,'gp_moor').postureAfter,15);
  assert.equal(cast(anchor,'gp_moor').intent.tauntBy,'gptchan');
});

test('S12 · target-aware recovery, famine penalties, cleanses and the displayed amounts agree',()=>{
  const ward=opening('lifeline'),gem=ward.party[0];
  gem.hp=33;
  assert.equal(quote(ward,'lifeline','gemchan').allies.gemchan.hp,33);
  gem.hp=32;
  const before=quote(ward,'lifeline','gemchan');
  assert.equal(before.allies.gemchan.hp,42);
  assert.match(feedback.guardOption(ward,data,'gemchan',before),/HP \+10/);
  ward.activeContracts=['famine'];
  cast(ward,'lifeline','gemchan');
  assert.equal(ward.party[0].hp,39);
  const aid=opening('gp_first_aid');
  aid.party[0].hp=78;
  aid.run.battle.unit.gemchan.fx.burn=3;
  const q=quote(aid,'gp_first_aid','gemchan');
  assert.match(feedback.guardOption(aid,data,'gemchan',q),/HP \+2/);
  const b=cast(aid,'gp_first_aid','gemchan');
  assert.equal(aid.party[0].hp,80);
  assert.equal(b.unit.gemchan.fx.burn,0);
  const thaw=opening('gp_resolve');
  Object.assign(thaw.run.battle.unit.gemchan.fx,{chill:2,silence:1,poison:3});
  const t=cast(thaw,'gp_resolve','gemchan').unit.gemchan;
  assert.deepEqual([t.fx.chill,t.fx.silence,t.fx.poison,t.focusGuard],[0,0,3,true]);
});

test('S12 · supply and transfer restore only the living partner, without an MP loop on self-cast',()=>{
  const strike=opening('gp_supply');
  strike.party[0].mp=5;
  cast(strike,'gp_supply');
  assert.equal(strike.party[0].mp,9);
  const s=opening('relay_ward');
  s.party[1].mp=34;
  const ally=quote(s,'relay_ward','gptchan');
  assert.match(feedback.guardOption(s,data,'gptchan',ally),/MP \+2/);
  const self=quote(s,'relay_ward','gemchan');
  assert.equal(self.allies.gemchan.mp,s.party[0].mp-8);
  assert.equal(self.allies.gptchan.mp,34);
  Object.assign(s.party[1],{life:'down',hp:0});
  assert.equal(game.quoteAction(s,data,game.commandFor(s,'cast','relay_ward','gptchan')).reason,'invalid_target');
  const down=opening('gp_supply');
  Object.assign(down.party[0],{life:'down',hp:0,mp:0});
  cast(down,'gp_supply');
  assert.equal(down.party[0].mp,0);
});

test('S12 · ward-based wave, HP threshold after blood chant, and per-recipient last wall',()=>{
  const mirror=opening('mirror_surge');
  const empty=quote(mirror,'mirror_surge');
  mirror.run.battle.unit.gptchan.shield=40;
  const protectedHit=quote(mirror,'mirror_surge');
  assert.equal(protectedHit.allies.gptchan.shield,40);
  assert.ok(protectedHit.enemyHpAfter<empty.enemyHpAfter);
  const comet=opening('red_comet');
  const price=quote(comet,'red_comet',undefined,true).cost.hp;
  comet.party[0].hp=33+price;
  const above=quote(comet,'red_comet',undefined,true);
  comet.party[0].hp--;
  assert.ok(quote(comet,'red_comet',undefined,true).enemyHpAfter<above.enemyHpAfter);
  const wall=opening('gp_last_wall');
  const full=quote(wall,'gp_last_wall');
  wall.party[0].hp=32;
  const wounded=quote(wall,'gp_last_wall');
  assert.ok(wounded.allies.gemchan.shield>full.allies.gemchan.shield);
  assert.equal(wounded.allies.gptchan.shield,full.allies.gptchan.shield);
  Object.assign(wall.party[0],{life:'down',hp:0});
  assert.equal(quote(wall,'gp_last_wall').allies.gemchan.shield,0);
});

test('S12 · twin flame and iron rain break individual ice layers without repeating burn or posture bonuses',()=>{
  const flame=opening('cinder_twin');
  flame.run.battle.enemy.iceShell=3;
  const after=cast(flame,'cinder_twin');
  assert.equal(after.enemy.iceShell,1);
  assert.equal(after.enemy.burn,2);
  const rain=opening('gp_iron_rain');
  const b=rain.run.battle;
  b.enemy.iceShell=3;
  const p=quote(rain,'gp_iron_rain');
  assert.equal(b.enemy.hp-p.enemyHpAfter,3);
  assert.equal(p.postureAfter,22);
});
