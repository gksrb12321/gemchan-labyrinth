import test from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/stage10.js';
import { memberView } from '../src/engine/party.js';
import { bookInfo, canBind, getBindingProgress, huntBook, missingBook, takeBook, useBookmark, validateBookCatalog } from '../src/engine/books.js';
import { describeSkillStatScaling } from '../src/engine/stats.js';
import { resolveSkill } from '../src/engine/skillMastery.js';

const d=await game.loadGameData(), fresh=()=>game.createInitialState(d,{});
const books=Object.values(d.signatures).filter(sk=>sk.requiresSkillBook).map(sk=>d.skillsById[sk.id]);
const reload=s=>game.decodeSaveCode(game.encodeSaveCode(s),d);
const other=id=>id==='gemchan'?'gptchan':'gemchan';

function equip(s,id,slot=0) {
  const sk=d.skillsById[id];
  assert.ok(takeBook(s,sk));
  assert.ok(game.useSkillBook(s,d,id).ok);
  assert.ok(game.equipSkill(s,d,sk.owner,slot,id).ok);
}
function opening(...ids) {
  const s=fresh();
  for (const [slot,id] of ids.entries()) equip(s,id,slot);
  game.startRun(s,d,'B1F',{seed:322});
  game.move(s,d,game.nextNodes(s)[0].id,s.revision);
  game.chooseOption(s,d,s.run.pending.receiptId,'fight',null,s.revision);
  if (ids[0].startsWith('gp_')) act(s,'end');
  return s;
}
function act(s,kind,id,target) {
  const cmd=game.commandFor(s,kind,id,target);
  const result=game.applyAction(s,d,cmd);
  assert.ok(result.ok,id+' '+result.reason);
  return s.run.battle;
}
const cast=(s,id,target)=>act(s,'cast',id,target);
const preview=(s,id,target)=>game.preview(s,d,game.commandFor(s,'cast',id,target),{details:true});

test('S11 books · 8 vanguard and 4 synergy titles, all four rarities, unchanged starters',()=>{
  validateBookCatalog(d);
  assert.deepEqual(fresh().party.map(m=>m.equippedSkills),[
    ['bolt','shield','blade','burst'],['gp_bash','gp_wall','gp_call','gp_finish']
  ]);
  for (const [owner,count] of [['gemchan',4],['gptchan',8]]) {
    const titles=books.filter(sk=>sk.owner===owner && sk.stage!==12);
    assert.equal(titles.length,count);
    for (const rarity of ['고급','희귀','영웅','전설']) {
      assert.equal(titles.filter(sk=>sk.rarity===rarity).length,count/4);
    }
    for (const sk of titles) {
      assert.ok(sk.desc && sk.requiresSkillBook && !sk.unlockedByDefault);
      assert.equal(sk.learnCostShards,0);
      assert.ok(bookInfo(sk));
    }
  }
});

test('S11 books · vanguard tooltip includes defensive scaling and respects zero ATK',()=>{
  const stats={atk:20,def:18};
  const scaling=id=>describeSkillStatScaling(d.skillsById[id],stats,d);
  assert.equal(scaling('gp_call').base,14);
  assert.equal(scaling('gp_crush').base,33);
  assert.equal(scaling('gp_colossus').base,57);
  assert.ok(scaling('gp_crush').shortLabel.includes('내구 ×1.0'));
  for (const sk of books.filter(sk=>sk.owner==='gptchan')) {
    assert.ok(scaling(sk.id).detailLines.every(line=>!line.includes('연산')));
  }
});

test('S11 books · targeted drops, ownership checks, equipment and saves for every title',()=>{
  for (const sk of books) {
    let s=fresh();
    const {id,owner}=sk, floorId=bookInfo(sk).floor;
    const win=()=>huntBook(s,d,{floorId:s.currentFloor,tier:'일반',rng:()=>0});
    Object.assign(s,{trackedBook:id,currentFloor:'B1F',inDungeon:true});
    assert.notEqual(win()?.id,id);
    s.currentFloor=floorId;
    assert.equal(win()?.id,id);
    assert.equal(s.trackedBook,null);
    assert.equal(game.useSkillBook(s,d,id).reason,'in_dungeon');
    Object.assign(s,{inDungeon:false,currentFloor:'B1F'});
    s=reload(s);
    assert.ok(game.getLibrarySnapshot(s,d,owner).skillBooks.some(b=>b.id===id));
    assert.ok(!game.getLibrarySnapshot(s,d,other(owner)).skillBooks.some(b=>b.id===id));
    assert.equal(game.useSkillBook(memberView(s,other(owner)),d,id).reason,'invalid_skill');
    assert.ok(game.useSkillBook(s,d,id).ok);
    assert.equal(takeBook(s,sk),null);
    assert.equal(missingBook(s,sk),false);
    assert.equal(game.equipSkill(s,d,other(owner),2,id).ok,false);
    assert.ok(game.equipSkill(s,d,owner,2,id).ok);
    s=reload(s);
    assert.equal(game.member(s,owner).equippedSkills[2],id);
    assert.ok(!game.member(s,other(owner)).unlockedSkills.includes(id));
    assert.ok(!s.skillBooks.includes(id));
  }
});

test('S11 books · bind with bookmarks, retain partial progress, never duplicate',()=>{
  for (const sk of books) {
    let s=fresh();
    const {floor,wins}=bookInfo(sk);
    s.trackedBook=sk.id;
    s.bookmarks=wins;
    assert.equal(canBind(s,d),false);
    s[d.floorOrder[d.floorOrder.indexOf(floor)-1].toLowerCase()+'Cleared']=true;
    assert.ok(canBind(s,d));
    assert.ok(useBookmark(s,d,sk.id));
    s=reload(s);
    assert.equal(getBindingProgress(s,sk).remaining,wins-1);
    for (let i=1;i<wins;i++) assert.ok(useBookmark(s,d,sk.id));
    assert.equal(s.bookmarks,0);
    assert.deepEqual(s.skillBooks,[sk.id]);
    assert.equal(s.trackedBook,null);
    assert.equal(takeBook(s,sk),null);
  }
});

test('S11 books · mastery, training and branch selection are personal for the vanguard',()=>{
  const s=fresh(), sk=d.skillsById.gp_crush;
  equip(s,sk.id);
  s.shards=10000;
  for (let i=1;i<5;i++) {
    const {xp}=game.getSkillTrainingQuote(s,sk);
    assert.ok(game.trainSkill(s,d,sk.id,xp).ok);
  }
  assert.ok(game.selectSkillBranch(s,d,sk.id,'B').ok);
  const saved=reload(s);
  assert.equal(game.getSkillMastery(saved,sk).current.level,5);
  assert.equal(resolveSkill(saved,sk).mp,sk.mp-1);
  assert.equal(resolveSkill(saved,sk).calcGain,0);
  assert.equal(saved.party[0].skillMastery[sk.id],undefined);
  assert.equal(saved.party[1].skillMastery[sk.id].branch,'B');
});

test('S11 books · chain marks, breach conversion, speed changes and armor breaking',()=>{
  const s=opening('chain_mark','gp_quake');
  assert.equal(cast(s,'chain_mark').mark.kind,'arcane');
  act(s,'end');
  const quake=cast(s,'gp_quake');
  assert.equal(quake.mark.kind,'breach');
  assert.equal(quake.enemy.fx.nextSlow,true);
  const haste=opening('haste_formula');
  const next=game.nextOrder(haste,d).find(m=>m.id==='gptchan').spd;
  cast(haste,'haste_formula','gptchan');
  assert.equal(game.nextOrder(haste,d).find(m=>m.id==='gptchan').spd,next+10);
  const crush=opening('gp_crush');
  crush.run.battle.enemy.shield=200;
  const normal=preview(crush,'gp_crush');
  crush.run.battle.mark={kind:'arcane',throughRound:2};
  const marked=preview(crush,'gp_crush');
  assert.equal(marked.postureAfter-normal.postureAfter,14);
  assert.ok(marked.enemyShieldAfter<160);
  assert.equal(cast(crush,'gp_crush').mark.kind,'breach');
});

test('S11 books · shield cap, mana recovery, party cleanse, focus and shared wards',()=>{
  const s=opening('gp_absorb');
  s.party[0].mp=0;
  s.run.battle.unit.gemchan.shield=45;
  assert.equal(preview(s,'gp_absorb','gemchan').allies.gemchan.mp,0);
  s.run.battle.unit.gemchan.shield=0;
  cast(s,'gp_absorb','gemchan');
  assert.equal(s.party[0].mp,5);
  const clean=opening('gp_regroup');
  for (const u of Object.values(clean.run.battle.unit)) Object.assign(u.fx,{poison:2,burn:1});
  for (const u of Object.values(cast(clean,'gp_regroup').unit)) {
    assert.deepEqual([u.fx.poison,u.fx.burn],[0,0]);
  }
  const link=cast(opening('gp_link'),'gp_link').unit;
  assert.ok(link.gptchan.shield>0);
  assert.equal(link.gemchan.shield,Math.round(.7*link.gptchan.shield));
  const veil=opening('charged_veil');
  const low=preview(veil,'charged_veil','gptchan').allies.gptchan.shield;
  veil.run.battle.unit.gemchan.gauge=50;
  const charged=cast(veil,'charged_veil','gptchan').unit;
  assert.ok(charged.gemchan.focusGuard);
  assert.ok(charged.gptchan.shield>low);
});

test('S11 books · redirect, persist and resolve one counter for an incoming attack',()=>{
  const s=opening('gp_intercept');
  s.run.battle.unit.gemchan.threat=999;
  const target=preview(s,'gp_intercept');
  assert.deepEqual(target.targetBefore,['gemchan']);
  assert.deepEqual(target.targetAfter,['gptchan']);
  const counter=opening('gp_counter');
  const before=cast(counter,'gp_counter');
  assert.equal(before.intent.tauntBy,'gptchan');
  const saved=reload(counter);
  const after=act(saved,'end');
  assert.ok(after.enemy.hp<before.enemy.hp);
  assert.equal(after.log.filter(m=>m.startsWith('반격 태세')).length,1);
  assert.equal(after.unit.gptchan.legacy.counterSeq,undefined);
  assert.equal(saved.party[1].skillMastery.gp_counter.xp,1);
});

test('S11 books · finishing attacks scale with current shield, gauge and breach',()=>{
  const s=opening('gp_colossus'), noWard=preview(s,'gp_colossus');
  s.run.battle.unit.gptchan.shield=40;
  const ward=preview(s,'gp_colossus');
  assert.ok(ward.enemyHpAfter<noWard.enemyHpAfter);
  assert.equal(ward.allies.gptchan.shield,40);
  const gem=opening('singularity'), base=preview(gem,'singularity');
  gem.run.battle.unit.gemchan.gauge=40;
  assert.ok(preview(gem,'singularity').enemyHpAfter<base.enemyHpAfter);
  gem.run.battle.mark={kind:'breach',throughRound:2};
  assert.equal(preview(gem,'singularity').postureAfter-base.postureAfter,12);
  assert.equal(cast(gem,'singularity').mark,null);
});
