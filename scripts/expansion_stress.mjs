// Synthetic builds are separate from the fresh campaign and the original 1,000-fight benchmark.
import assert from 'node:assert/strict';
import {loadLegacyData as loadGameData} from '../src/engine/dataLoader.js';
import {createLegacyState as createInitialState} from '../src/engine/state.js';
import {createSeededRng} from '../src/engine/mapGenerator.js';
import {beginExpedition} from '../src/engine/expeditionRisk.js';
import {getEffectiveStats} from '../src/engine/stats.js';
import {createCombatSession,previewPlayerSkillEffect,endPlayerTurn,useCombatSkill,toggleBloodChant} from '../src/engine/combat.js';

const data=await loadGameData();
const pack=data.stage9Pack;
const targets=pack.chasers.floorChasers.map(m=>({mobId:m.id,floorId:m.floorId,pursuit:true}));
for(const wave of pack.waveGimmicks.gimmicks) {
  const mobId=wave.recommendedTargets[0];
  const floorId=data.floorOrder.find(f=>data.floors[f].monstersById[mobId]);
  assert.ok(floorId,mobId);
  targets.push({floorId,mobId});
}
const {maxBonusApPerTurn,maxCurrentAp,maxTriggerDepth}=pack.meta.globalGuards;
const forbidden=pack.forbiddenFusions.recipes;
const summary={fights:0,chasers:0,waves:0,casts:0,chants:0,holds:0,peakAp:0,peakBonus:0,peakDepth:0,loopGuards:0,zeroApStarts:0,anomalies:0,timeouts:0};
const outcomes={};
const template=createInitialState(data,{seedB1F:9721});
const waveIds=new Set();
for(let i=0;i<1000;i++) {
  const target=targets[i%targets.length];
  const state=structuredClone(template);
  const rng=createSeededRng(56011+i);
  Object.assign(state,{inDungeon:true,currentFloor:target.floorId,lv:6+(i%35),equippedSkills:['blade','bolt','shield','burst']});
  beginExpedition(state);
  state.expedition.noise=target.pursuit?3:0;
  for(const id of Object.keys(state.townUpgrades)) state.townUpgrades[id]=i%6;
  // Rotate all pairs across the floor chasers, independently of target index.
  const a=Math.floor(i/targets.length)%10, b=(a+1+(i%9))%10;
  for(const [j,g] of state.inventoryGear.entries()) {
    g.itemLv=g.level=state.lv;
    g.enhance=i%25;
    g.extraSlots=2;
    g.engravings=[{uid:'e'+(j+10),id:forbidden[j?b:a].id,state:'active',rank:1,progress:0},
      {uid:'e'+(j+20),id:j?'blade_flash':'breaker_wedge',state:'active',rank:3,progress:0}];
  }
  const st=getEffectiveStats(state,data);
  state.hp=st.maxHp;state.mp=st.maxMp;
  const ctx=createCombatSession({state,data,rng,...target});
  const c=ctx.combat;
  if(target.pursuit) {assert.ok(c.chaser);summary.chasers++;}
  else {assert.ok(c.wave);waveIds.add(c.wave.id);summary.waves++;}
  function check() {
    if (![state.hp,state.mp,c.enemy.hp,c.ap,c.bonusApGranted,c.shield,c.calcGauge,c.tactics.posture].every(Number.isFinite)) summary.anomalies++;
    assert.ok(c.ap>=0 && c.ap<=maxCurrentAp && c.bonusApGranted<=maxBonusApPerTurn);
    summary.peakAp=Math.max(summary.peakAp,c.ap);
    summary.peakBonus=Math.max(summary.peakBonus,c.bonusApGranted);
  }
  for(let turn=0;turn<100 && !c.resolved;turn++) {
    if(c.ap<1) summary.zeroApStarts++;
    check();
    if(turn===0) toggleBloodChant(ctx);
    for(let k=0;k<10 && !c.resolved && c.ap>0;k++) {
      if(k && c.ap===1 && (i+turn)%2===0) break;
      const opts=state.equippedSkills.map(id=>({id,p:previewPlayerSkillEffect(state,c,id,data)}))
        .filter(o=>o.p.ok && !o.p.reflected && o.p.totalDamage)
        .sort((a,b)=>b.p.totalDamage-a.p.totalDamage);
      if(!opts.length) break;
      const id=opts[0].id;
      let res=useCombatSkill(ctx,id);
      if(!res.ok && c.bloodChantConfirm) res=useCombatSkill(ctx,id);
      if(!res.ok) break;
      summary.casts++;check();
    }
    if(c.resolved) break;
    if(c.ap===1) summary.holds++;
    endPlayerTurn(ctx,{hold:c.ap===1});
    check();
  }
  summary.fights++;
  if(!c.resolved) summary.timeouts++;
  outcomes[c.outcome]=(outcomes[c.outcome]||0)+1;
  summary.chants+=Number(c.bloodChantUses>0);
  summary.loopGuards+=ctx.bus.loopGuardHits;
  for(const h of ctx.bus.emitHistory) summary.peakDepth=Math.max(summary.peakDepth,h.triggerDepth||0);
}
console.log('Final stress ·',JSON.stringify(summary),outcomes);
assert.equal(waveIds.size,5);
assert.equal(summary.anomalies+summary.timeouts+summary.zeroApStarts+summary.loopGuards,0);
assert.ok(summary.peakDepth<=maxTriggerDepth && summary.chants && summary.holds);
