import assert from 'node:assert/strict';
import test from 'node:test';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, getFloorState } from '../src/engine/state.js';
import {
  switchFloor, pursuitEncounter, pursuitTile, resolveTileStepIncident, stepOneTile, returnToTown,
} from '../src/engine/dungeon.js';
import { makeNoise, pursuer } from '../src/engine/expeditionRisk.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { resolvePackedEvent } from '../src/engine/eventPack.js';
import { appraiseRelic, getRelicCandidates } from '../src/engine/appraiser.js';
import { chaserDefense } from '../src/engine/chasers.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  checkCombatEnd, createCombatSession, dealEnemyDamage, endPlayerTurn, fieldAction, fleeCombat,
  getCoreCycleStage, previewEndTurnDots, previewEnemyIncomingDamage, previewPlayerSkillEffect, useCombatSkill,
} from '../src/engine/combat.js';
import { renderCombatView } from '../src/ui/renderCombat.js';
import { tacticalMonsterArt } from '../src/ui/tacticalArt.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';

const data = await loadGameData();
const template = createLegacyState(data, { seedB1F:14 });
const pack = data.stage9Pack.chasers.floorChasers;
const reload = s => decodeSaveCode(encodeSaveCode(s),data);
function enter(id) {
  const state = structuredClone(template);
  for (const f of data.floorOrder.slice(0,10)) state[f.toLowerCase() + 'Cleared'] = true;
  assert.ok(switchFloor(state, id, {data}).ok);
  return state;
}
function chase(number, roll = 0.99, onWin) {
  const state = enter('B'+number+'F');
  state.expedition.noise = 3;
  const ctx = createCombatSession({state,data,...pursuitEncounter(state),rng:() => roll,onWin});
  state.hp = 9999;
  return ctx;
}
function preview(ctx,hold=false) {
  return previewEndTurnDots(ctx.state,ctx.combat,data,{hold});
}
function turn(ctx,hold=false) {
  const before = ctx.state.hp;
  const expected = preview(ctx,hold);
  endPlayerTurn(ctx,{hold});
  assert.equal(ctx.state.hp, before - expected.player.total - (expected.incomingAfterDots?.hpDamage || 0));
  return expected.incomingAfterDots;
}

test('Stage 9 replaces only B1F to B10F and shows each exact profile, hold response and independent icon', () => {
  assert.equal(Object.keys(data.chasersById).length, 10);
  const art = new Set();
  for (const [index,mob] of pack.entries()) {
    const ctx = chase(index+1);
    const {state,combat:c} = ctx;
    assert.equal(pursuer(state).mobId,mob.id);
    assert.equal(data.monstersById[mob.id],undefined);
    assert.equal(c.wave,undefined);
    assert.deepEqual([c.enemy.maxHp,c.enemy.def,c.tactics.threshold],[mob.maxHp,mob.def,mob.poise]);
    art.add(tacticalMonsterArt(mob.id));
    c.calcGauge = 80;
    const box = { innerHTML:'', querySelectorAll:() => [] };
    const before = JSON.stringify(c);
    renderCombatView(box,ctx);
    assert.ok(box.innerHTML.includes(mob.name));
    assert.ok(box.innerHTML.includes(mob.holdCounter.label));
    assert.ok(box.innerHTML.includes(mob.weaknesses.join('·')));
    assert.equal(JSON.stringify(c),before,'render must not consume charges or apply a hold');
    turn(ctx,true);
    assert.equal(c.tactics.posture,mob.holdCounter.enemyPoiseDmg);
  }
  assert.equal(art.size,10);
  const ex=enter('EX');
  ex.expedition.noise=3;
  assert.equal(pursuitEncounter(ex).mobId,'ex_rift_stalker');
  assert.equal(pursuer(ex).name,'영원의 밀렵꾼');
});

test('Noise intercepts a fresh plain room, never a chest or entrance. A reload cannot change the pending fight', () => {
  const state=createLegacyState(data,{seedB1F:1});
  assert.ok(switchFloor(state,'B1F',{data}).ok);
  const f=getFloorState(state);
  makeNoise(state);
  const first = f.layout.map.flatMap((r,y)=>[...r].map((ch,x)=>({ch,x,y})));
  assert.equal(first.some(({x,y})=>pursuitTile(state,x,y)),false);
  makeNoise(state);
  const eligible=first.filter(({x,y})=>pursuitTile(state,x,y));
  assert.ok(eligible.length);
  for (const tile of eligible) {
    assert.ok(!f.layout.packedMap[tile.x+','+tile.y] && tile.ch!=='W');
  }
  const {x,y}=eligible.find(t=>t.x===4&&t.y===4);
  makeNoise(state);
  const result=stepOneTile(state,f.layout,{x,y});
  assert.ok(result.moved);
  assert.ok(state.expedition.pursuitActive);
  const incident=resolveTileStepIncident({state,data,x,y,rng:()=>assert.fail('no normal incident')});
  assert.equal(incident.combat.mobId,pack[0].id);
  assert.equal(pursuitTile(state,x,y),false);
  const resumed=reload(state);
  assert.ok(resumed.expedition.pursuitActive);
  const ctx=createCombatSession({state:resumed,data,...pursuitEncounter(resumed)});
  assert.ok(fleeCombat(ctx).fled);
  assert.equal(resumed.expedition.noise,2);
  assert.equal(resumed.expedition.pursuitActive,false);
});

test('All high-risk rewards are single-use, configured, durable and appraisable. The EX material table is untouched', () => {
  for (const [i,mob] of pack.entries()) for (const roll of [0,0.9999]) {
    let receipt;
    const ctx=chase(i+1,roll,r=>receipt=r);
    const {state,combat:c}=ctx;
    const loot=mob.highRiskLoot;
    const prior=state.engravingsBag.length;
    c.enemy.hp=0;
    checkCombatEnd(ctx);
    const won=structuredClone(state);
    checkCombatEnd(ctx);
    assert.deepEqual(state,won);
    assert.equal(receipt.goldGained,mob.gold);
    assert.equal(receipt.shardsGained,mob.shards);
    assert.equal(receipt.expGained,mob.exp);
    assert.equal(receipt.materialGained,null);
    assert.deepEqual(state.materialPity,{});
    assert.equal(state.expedition.noise,0);
    assert.equal(state.expedition.pursuerDefeated,true);
    assert.equal(pursuitEncounter(state),null);
    assert.equal(state.unidentifiedRelics.length,1);
    const relic=state.unidentifiedRelics[0];
    const rarities=Object.keys(loot.guaranteedRelic.rarityWeights);
    assert.equal(relic.rolledRarity,roll ? rarities.at(-1) : rarities[0]);
    assert.equal(relic.guaranteedAffixCount,loot.guaranteedRelic.guaranteedAffixCount);
    assert.ok(getRelicCandidates(relic,data).length);
    assert.equal(state.slotVouchers,Number(loot.chestTargetVoucher==='slot_pick'));
    assert.equal(state.poisonVouchers,Number(loot.chestTargetVoucher==='book_poison'));
    assert.equal(state.upgradeVouchers,Number(!!loot.chestUpgradeVoucher));
    assert.equal(state.affixDust,(loot.affixDust||0)+(loot.affixCrystal?.rank||0)*3);
    assert.equal(state.bookmarks,(loot.bookmarks||0)+(loot.skillBookShards||0));
    assert.equal(state.catalysts,Number(roll<loot.catalystChance));
    assert.equal(state.suppressants,loot.consumables?.suppressants || 0);
    assert.equal(state.engravingsBag.length-prior,Number(loot.guaranteedCursedEngravingRelic || roll<(loot.cursedEngravingRelicChance || 0)));
    assert.equal(state.skillBooks.length,Number(roll<(loot.skillBookChance?.chance || 0)));
    if (i===9 && !roll) assert.equal(data.skillsById[state.skillBooks[0]].rarity,'전설');
    returnToTown(state);
    const saved=reload(state);
    saved.gold=99999;
    const item=appraiseRelic(saved,data,relic.uid,()=>roll);
    assert.ok(item.ok, mob.id+' '+item.reason);
    const gear=saved.inventoryGear.at(-1);
    assert.equal(data.gearsById[gear.id].rarity,relic.rolledRarity);
    if (relic.guaranteedAffixCount) assert.ok(gear.affixes.prefix && gear.affixes.suffix);
  }
  const {state,combat,...ctx}=chase(10,0);
  state.unlockedSkills=data.skills.map(s=>s.id);
  combat.enemy.hp=0;
  checkCombatEnd({state,combat,...ctx});
  assert.equal(state.bookmarks,4);
});

test('Two pending callbacks can never pay out for the same hunter twice', () => {
  const first=chase(10,0);
  const {state}=first;
  const second=createCombatSession({state,data,...pursuitEncounter(state),rng:()=>0});
  first.combat.enemy.hp=second.combat.enemy.hp=0;
  checkCombatEnd(first);
  const once=structuredClone(state);
  checkCombatEnd(second);
  assert.deepEqual(state,once);
});

test('After victory both legacy and packed risk choices close. Safe alternatives remain usable', () => {
  const ctx=chase(1);
  const {state}=ctx, floorState=getFloorState(state);
  ctx.combat.enemy.hp=0;
  checkCombatEnd(ctx);
  const old=resolveDungeonEvent({state,data,eventId:'evt_spark_notice',floorState,tileKey:'board'});
  const risky=old.choices.find(c=>c.greedy);
  assert.ok(risky.disabled);
  assert.equal(risky.action().type,'none');
  assert.ok(old.choices.some(c=>!c.disabled));
  const tileKey='3,5';
  floorState.playerPos={x:3,y:5};
  const event=Object.values(data.packedEventsById).find(e=>e.floors.includes('B1F')&&e.choices.some(c=>c.reward?.gear || c.reward?.engraving));
  floorState.layout.packedMap[tileKey]=event.id;
  const modal=resolvePackedEvent({state,data,floorState,tileKey});
  assert.ok(modal.choices.some(c=>c.disabled && c.label.includes('봉쇄')));
  assert.ok(modal.choices.some(c=>!c.disabled));
});

test('B1F to B5F passives change the attacks, effects and forecasts before damage is dealt', () => {
  const dog=chase(1);
  for(let i=0;i<2;i++){
    assert.ok(useCombatSkill(dog,'blade').ok);
    turn(dog);
  }
  assert.equal(dog.combat.chaser.streak,2);
  assert.equal(preview(dog).incomingAfterDots.rawDmg,55);
  assert.equal(preview(dog,true).incomingAfterDots.rawDmg,0,'extra posture cancels heavy');
  dog.combat.tactics.posture=0;
  assert.equal(preview(dog,true).incomingAfterDots.rawDmg,31);
  const poison=chase(2);
  poison.combat.playerPoison=5;
  assert.equal(previewEnemyIncomingDamage(poison.state,data,poison.combat).rawDmg,34);
  turn(poison,true);
  assert.equal(poison.combat.playerPoison,4);
  const breaker=chase(3);
  breaker.state.mp=55;
  turn(breaker,true);
  assert.equal(breaker.state.mp,55);
  turn(breaker);
  const attack=turn(breaker,true);
  assert.equal(attack.rawDmg,63);
  assert.equal(breaker.state.mp,55);
  const frost=chase(4);
  turn(frost);
  assert.equal(chaserDefense(frost.combat),frost.combat.enemy.def+4);
  turn(frost,true);
  assert.equal(frost.combat.frozenSkillId,null);
  assert.equal(frost.combat.playerChill,0);
  const orbit=chase(5);
  orbit.combat.shield=90;
  assert.equal(preview(orbit).incomingAfterDots.shieldAbsorbed,0);
  assert.ok(turn(orbit,true).halfPierce);
  assert.equal(orbit.combat.chaser.debuffTurn,2);
  assert.ok(!preview(orbit).incomingAfterDots.pierceShield);
  turn(orbit);
  assert.ok(preview(orbit).incomingAfterDots.pierceShield);
});

test('B6F to B10F support interruption, heat damage, calculation transfer, a fixed counter and deferred adaptation', () => {
  const shadow=chase(6);
  shadow.combat.chaser.copyPower=100;
  assert.equal(preview(shadow).incomingAfterDots.rawDmg,89);
  assert.equal(turn(shadow,true).rawDmg,0);
  const heat=chase(7);
  heat.combat.playerBurn=2;
  heat.combat.enemy.burn=3;
  assert.equal(preview(heat,true).player.total,18);
  turn(heat,true);
  assert.equal(chaserDefense(heat.combat),heat.combat.enemy.def-10);
  assert.equal(heat.combat.playerBurn,3);
  for(const hold of [true,false]){
    const silence=chase(8);
    silence.combat.calcGauge=90;
    silence.combat.shield=100;
    turn(silence,hold);
    assert.equal(silence.combat.calcGauge,hold?70:65);
    assert.ok(silence.combat.playerSilenced);
  }
  const gold=chase(9);
  gold.combat.ap=4;
  for(let i=0;i<2;i++)assert.ok(useCombatSkill(gold,'blade').ok);
  const hp=gold.state.hp;
  const pred=previewPlayerSkillEffect(gold.state,gold.combat,'blade',data);
  assert.equal(pred.selfDamage,24);
  assert.ok(useCombatSkill(gold,'blade').ok);
  assert.equal(gold.state.hp,hp-24);
  turn(gold,true);
  assert.equal(gold.combat.chaser.mitigation,false);
  const zero=chase(10);
  assert.ok(useCombatSkill(zero,'blade').ok);
  turn(zero,true);
  assert.equal(getCoreCycleStage(zero.combat),1);
  assert.equal(zero.combat.chaser.resist,'physical');
  zero.combat.tactics.posture=zero.combat.tactics.threshold;
  turn(zero);
  assert.equal(zero.combat.chaser.resist,null);
  assert.ok(zero.combat.tactics.exposed);
});

function wave(id) {
  const floor=data.floorOrder.find(fid=>data.floors[fid].monstersById[id]);
  const state=enter(floor);
  const ctx=createCombatSession({state,data,mobId:id,rng:()=>0.99});
  state.hp=9999;
  return ctx;
}
const hit=(ctx,damage)=>dealEnemyDamage(ctx,damage,{kind:'physical',ignoreDef:true}).dealt;

test('Only one target and one wave at a time, including variants and the shared Chimera recommendation', () => {
  const seen=new Set();
  for (const w of data.stage9Pack.waveGimmicks.gimmicks) for(const id of w.recommendedTargets) {
    const ctx=wave(id);
    const { combat:c }=ctx;
    assert.ok(c.wave);
    seen.add(c.wave.id);
    const box={innerHTML:'',querySelectorAll:()=>[]};
    const before=JSON.stringify(c);
    renderCombatView(box,ctx);
    assert.ok(box.innerHTML.includes(c.wave.config.name));
    assert.doesNotMatch(box.innerHTML,/data-action="(?:choose|select)-target"/);
    assert.equal(JSON.stringify(c),before);
    const alt=data.tacticalVariants[id]?.[0];
    if(alt) assert.equal(wave(alt.id).combat.wave.id,c.wave.id);
  }
  assert.equal(seen.size,5);
});

test('Vanguard spawns at both thresholds, intercepts hits and poison, gives calculation and cancels a heavy', () => {
  const ctx=wave('reactor_overseer'),c=ctx.combat,w=c.wave;
  hit(ctx,9999);
  assert.equal(c.enemy.hp,Math.floor(c.enemy.maxHp*.7));
  assert.equal(w.aux,Math.round(c.enemy.maxHp*.22));
  const hp=c.enemy.hp;
  c.enemy.poison=2;
  const attack=turn(ctx,true);
  assert.equal(c.enemy.hp,hp);
  assert.equal(w.aux,w.auxMax-Math.round(w.auxMax*.15)-8);
  assert.deepEqual(attack.hits,[Math.round(25*.35*.4)]);
  c.enemy.reflect=true;
  hit(ctx,9999);
  assert.equal(c.enemy.hp,hp);
  assert.equal(c.calcGauge,15);
  assert.equal(c.tactics.posture,25);
  assert.equal(preview(ctx).incomingAfterDots.rawDmg,0);
  c.enemy.poison=0;
  turn(ctx);
  assert.equal(w.cancelHeavy,false);
  c.enemy.shield=0;
  hit(ctx,9999);
  assert.equal(w.stage,2);
  assert.equal(c.enemy.hp,Math.floor(c.enemy.maxHp*.35));
});

test('Reinforcement carries shield, focus and overkill without granting early loot', () => {
  const ctx=wave('vial_chimera'),c=ctx.combat;
  assert.equal(c.enemy.maxHp,Math.round(328*.55));
  c.shield=80;
  turn(ctx,true);
  ctx.state.mp=0;
  c.enemy.shield=0;
  hit(ctx,9999);
  assert.equal(c.enemy.maxHp,Math.round(328*.65));
  assert.equal(ctx.state.mp,Math.min(8,getEffectiveStats(ctx.state,data).maxMp));
  assert.equal(c.tactics.posture,Math.floor(c.tactics.threshold*.4));
  assert.ok(c.guardFocus);
  assert.equal(c.shield,40);
  assert.equal(ctx.state.stones,0);
  assert.equal(checkCombatEnd(ctx),false);
  hit(ctx,9999);
  assert.equal(checkCombatEnd(ctx),true);
  assert.equal(ctx.state.stones,1);
});

test('Swarm loses hits immediately and a single focus guard covers the entire volley', () => {
  const ctx=wave('rust_sentinel'),c=ctx.combat;
  turn(ctx);
  c.guardFocus=true;
  c.calcGauge=90;
  const snap=preview(ctx).incomingAfterDots;
  assert.equal(snap.hits.length,3);
  assert.equal(preview(ctx,true).incomingAfterDots.hits.length,2);
  turn(ctx);
  assert.equal(c.calcGauge,90);
  c.enemy.shield=0;
  hit(ctx,62);
  assert.equal(c.wave.units,2);
  assert.equal(c.tactics.posture,12);
  assert.equal(preview(ctx).incomingAfterDots.hits.length,2);
  c.enemy.poison=2;
  assert.equal(preview(ctx).enemy.hpLoss,10);
  hit(ctx,64);
  assert.equal(c.wave.units,1);
  assert.equal(preview(ctx).incomingAfterDots.hits.length,1);
});

test('Twins alternate every two turns and on hold, share a single revival, interruptible by break or disruption', () => {
  const ctx=wave('gold_automaton'),c=ctx.combat;
  turn(ctx);turn(ctx);
  assert.equal(c.wave.stage,1);
  turn(ctx,true);
  assert.equal(c.wave.stage,0);
  c.enemy.shield=0;
  hit(ctx,9999);
  assert.equal(c.wave.stage,1);
  assert.ok(c.wave.reviveAt);
  turn(ctx);
  turn(ctx);
  assert.equal(c.wave.reserve,Math.round(c.wave.reserveMax*.2));
  assert.equal(c.wave.revives,1);
  for(const interrupt of ['break','skill']){
    const copy=wave('boss_axiom'),fight=copy.combat;
    hit(copy,9999);
    if (interrupt==='break') fight.tactics.posture=fight.tactics.threshold;
    else dealEnemyDamage(copy,1,{kind:'physical',drainEnemyCalc:25});
    turn(copy);
    assert.equal(fight.wave.reviveAt,0);
    assert.equal(fight.wave.reserve,0);
  }
});

test('A single core intercepts damage, accepts one extension and breaks the boss, or explodes exactly once', () => {
  const ctx=wave('boss_proto03'),c=ctx.combat;
  hit(ctx,9999);
  assert.equal(c.wave.countdown,2);
  assert.equal(c.enemy.hp,Math.floor(c.enemy.maxHp*.45));
  assert.equal(c.wave.aux,Math.round(c.enemy.maxHp*.2));
  turn(ctx,true);
  assert.equal(c.wave.countdown,2);
  assert.notEqual(fieldAction(c)?.id,'cool');
  const before=c.enemy.hp;
  hit(ctx,9999);
  assert.equal(c.enemy.hp,before-Math.round(c.enemy.maxHp*.1));
  assert.equal(c.tactics.posture,c.tactics.threshold);
  assert.equal(c.wave.aux,0);
  turn(ctx);
  assert.equal(c.wave.countdown,0);
  const explode=wave('boss_proto03');
  hit(explode,9999);
  turn(explode);
  const shield=explode.combat.enemy.shield;
  const snap=turn(explode);
  assert.equal(snap.hits.at(-1),Math.round(explode.combat.wave.heavy*1.25));
  assert.equal(explode.combat.enemy.shield,shield+(snap.intent.shield||0)+Math.round(explode.combat.enemy.maxHp*.12));
  assert.equal(explode.combat.wave.aux,0);
  assert.equal(explode.combat.disruptedTurns,1);
});
