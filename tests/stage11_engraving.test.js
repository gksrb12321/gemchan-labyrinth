import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData, createInitialState, startRun, applyAction, commandFor, preview, equipSkill,
  encodeSaveCode, decodeSaveCode } from '../src/engine/stage10.js';
import { createPartyBattle } from '../src/engine/partyCombat.js';
import { createGear } from '../src/engine/gear.js';
import { appraiseRelic, getRelicCandidates } from '../src/engine/appraiser.js';
import { grantPartyEngraving, rankInfo } from '../src/engine/engravingEffects.js';
import { socketEngraving, synthesizeMutation } from '../src/engine/workshop.js';

const d=await loadGameData();
const extensions=d.engravings.filter(e=>e.partyOnly);
const recipes=d.mutationRecipes.filter(r=>r.partyOnly);
const fresh=()=>createInitialState(d,{});
const gear=(s,m)=>s.inventoryGear.find(g=>g.uid===m.equipped.weapon);

test('party engravings unlock in pairs at appraisal, preserve earlier relic catalogues and cannot grant a mutation directly',()=>{
  assert.equal(extensions.length,14);
  assert.equal(extensions.filter(e=>!e.mutated).length,10);
  assert.equal(recipes.length,4);
  for (const db of extensions) {
    assert.ok(db.target>0 && db.hooks.length===1 && db.tier===(db.mutated?'mutated':'rare'));
    for (const field of ['optDesc','curseDesc','overcomeDesc']) {
      assert.ok(db[field] && db.rankText[field]);
      for (const row of db.ranks) assert.doesNotMatch(row[field],/\{|NaN|undefined/);
    }
  }
  const s=fresh();
  s.gold=10000;
  assert.equal(grantPartyEngraving(s,d,'mut_relay'),null);
  assert.equal(grantPartyEngraving(s,d,'unknown'),null);
  const eligible=relic=>getRelicCandidates(relic,d).filter(row=>d.engravingsById[row.itemId]?.partyOnly);
  for (let floor=1;floor<=5;floor++) {
    const relic={uid:'r'+floor,kind:'engraving',source:'elite',rolledRarity:'희귀',floorId:'B'+floor+'F'};
    assert.deepEqual(eligible(relic),[]);
    relic.catalog='expansion';
    const pool=eligible(relic);
    assert.equal(pool.length,floor*2);
    assert.ok(pool.every(row=>!d.engravingsById[row.itemId].mutated));
    s.unidentifiedRelics.push(relic);
    const reward=appraiseRelic(s,d,relic.uid,()=>.999999);
    assert.ok(reward.ok && pool.some(row=>row.itemId===reward.itemId));
    assert.equal(s.engravingsBag.at(-1).rank,1);
  }
});

function makePiece(s,db) {
  if (!db.mutated) return grantPartyEngraving(s,d,db.id);
  const i=d.mutationRecipes.findIndex(r=>r.result===db.id);
  const r=d.mutationRecipes[i];
  const pair=[r.a,r.b].map(id=>grantPartyEngraving(s,d,id).uid);
  assert.ok(synthesizeMutation(s,d,i,pair).ok);
  assert.ok(s.discoveredRecipes.includes(r.id));
  assert.equal(s.engravingsBag.at(-1).id,db.id);
  assert.equal(s.engravingsBag.at(-1).state,'overcome');
  return s.engravingsBag.at(-1);
}

function equipBoth(db,status='active',rank=1) {
  const s=fresh();
  s.gold=10000;
  s.shards=10000;
  for (const m of s.party) {
    const g=gear(s,m);
    if (!d.gearsById[g.id].slots) g.extraSlots=1;
    const piece=makePiece(s,db);
    piece.rank=rank;
    if (!db.mutated) {
      piece.state=status;
      piece.progress=rankInfo(d,piece).target-1;
    }
    assert.ok(socketEngraving(s,d,g.uid,piece.uid).ok);
  }
  return s;
}

test('all four mutation recipes and promoted socket UIDs round-trip on both party members',()=>{
  for (const db of extensions) {
    const s=equipBoth(db,'active',3);
    const copy=decodeSaveCode(encodeSaveCode(s),d);
    assert.deepEqual(copy.discoveredRecipes,s.discoveredRecipes);
    for (const m of s.party) assert.deepEqual(gear(copy,m).engravings,gear(s,m).engravings);
  }
});

function fight(s) {
  assert.ok(startRun(s,d,'B1F',{seed:1}).ok);
  for (const m of s.party) {m.mp=18;m.carryShield=4;}
  const b=createPartyBattle(s,d,{mobId:'shard_mole',kind:'battle',seed:1,practice:true,after:{receiptId:'arena'}});
  b.threshold=300;
  assert.deepEqual(b.order.map(e=>e.id),['gemchan','gptchan','enemy']);
  return s;
}

function command(s,id,target) {
  const cmd=commandFor(s,id?'cast':'end',id,target);
  const before=structuredClone(s);
  assert.ok(preview(s,d,cmd).valid,id);
  assert.deepEqual(s,before,'preview must not spend or advance sockets');
  const result=applyAction(s,d,cmd);
  assert.ok(result.ok,result.reason);
}

function encounter(s,hook) {
  fight(s);
  if (hook==='onPartyBreach' || hook==='onPartyLink') command(s,'bolt');
  command(s);
  if (hook==='onPartyTaunt') command(s,'gp_call');
  if (hook==='onPartyBarrier') command(s,'gp_wall','gemchan');
  if (hook==='onPartyBreach' || hook==='onPartyLink') command(s,'gp_bash');
  return s;
}

test('each party hook applies its own benefits and active costs to both wearers, then removes only the curse on mastery',()=>{
  for (const db of extensions) {
    const [hook]=db.hooks;
    const baseline=encounter(fresh(),hook);
    const old=baseline.run.battle;
    for (const status of db.mutated?['overcome']:['active','overcome','purified']) {
      const s=encounter(equipBoth(db,status),hook),b=s.run.battle;
      const row=db.ranks[0];
      const bonus=key=>Math.round((row.benefit[key]||0)*(status==='purified' ? 0.5 : 1));
      const cost=key=>status==='active'?row.penalty[key]||0:0;
      const label=db.id+' '+status;
      assert.equal(old.enemy.hp-b.enemy.hp,bonus('damage')*2,label);
      assert.equal(b.posture-old.posture,bonus('posture')*2,label);
      for (const [i,m] of s.party.entries()) {
        const [piece]=gear(s,m).engravings;
        const u=b.unit[m.id],v=old.unit[m.id];
        assert.equal(m.mp-baseline.party[i].mp,bonus('mp')-cost('mpDrain'),label);
        assert.equal(u.shield-v.shield,bonus('shield')-cost('shieldDrain'),label);
        assert.equal(u.threat-v.threat,cost('threat'),label);
        assert.equal(piece.state,status==='purified'?'purified':'overcome',label);
        if (status==='active') assert.equal(piece.progress,db.target,label);
      }
    }
  }
});

test('no party trigger on self shields, SPD ties, or repeated attacks by one hero',()=>{
  const self=fight(equipBoth(d.engravingsById.pair_wall));
  command(self,'shield','gemchan');
  assert.ok(self.party.every(m=>gear(self,m).engravings[0].state==='active'));
  const speed=fight(equipBoth(d.engravingsById.pair_stride));
  const b=speed.run.battle;
  b.order[1].spd=b.order[2].spd;
  command(speed);
  assert.equal(gear(speed,speed.party[1]).engravings[0].state,'active');
  const link=fight(equipBoth(d.engravingsById.pair_echo));
  command(link,'bolt');
  command(link,'blade');
  assert.ok(link.party.every(m=>gear(link,m).engravings[0].state==='active'));
  command(link,'gp_bash');
  assert.ok(link.party.every(m=>gear(link,m).engravings[0].state==='overcome'));
});

test('new skill books trigger party effects from the actual taunt, cross shield, mark conversion and linked strike',()=>{
  for (const [id,gem,gpt,expected='overcome'] of [
    ['pair_banner',null,'gp_intercept'],['pair_banner',null,'gp_counter'],
    ['pair_wall',null,'gp_absorb'],['pair_wall',null,'gp_link'],
    ['pair_wall','charged_veil'],['pair_wall','haste_formula'],
    ['pair_wall',null,'gp_regroup','active'],
    ['pair_fracture','chain_mark','gp_quake'],['pair_fracture','chain_mark','gp_crush'],
    ['pair_fracture',null,'gp_bash','active'],['pair_echo','chain_mark','gp_colossus'],
    ['pair_echo','singularity','gp_bash'],
  ]) {
    const s=equipBoth(d.engravingsById[id]);
    for (const [index,skill] of [gem,gpt].entries()) {
      if (!skill || !d.skillsById[skill].requiresSkillBook) continue;
      const hero=s.party[index];
      hero.unlockedSkills.push(skill);
      assert.ok(equipSkill(s,d,hero.id,1,skill).ok);
    }
    fight(s);
    if (gem) command(s,gem,d.skillsById[gem].target==='ally'?'gptchan':undefined);
    if (gpt) {
      if (s.run.battle.actor==='gemchan') command(s);
      command(s,gpt,d.skillsById[gpt].target==='ally'?'gemchan':undefined);
    }
    for (const m of s.party) assert.equal(gear(s,m).engravings[0].state,expected,gem+' / '+gpt);
  }
});

test('two copies progress once per socket, with a curse seal applying only to the first UID',()=>{
  const s=fresh(),owner=s.party[0];
  const ring=createGear('g42','ring_abyss_seal');
  s.inventoryGear.push(ring);
  owner.equipped.acc1=ring.uid;
  for (const rank of [1,3]) {
    const piece=grantPartyEngraving(s,d,'pair_vanguard');
    piece.rank=rank;
    assert.ok(socketEngraving(s,d,ring.uid,piece.uid).ok);
  }
  fight(s);
  const pieces=s.inventoryGear.find(g=>g.uid===ring.uid).engravings;
  assert.deepEqual(pieces.map(e=>e.progress),[1,1]);
  assert.equal(s.party[0].mp,18-2);
  assert.equal(s.run.battle.unit.gemchan.shield,4+5+7);
});
