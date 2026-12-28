import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, getActiveCurseCount, getSealedCurseUid } from '../src/engine/state.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { applyPreset, equipGear, purifyEngraving, savePreset, socketEngraving, synthesizeMutation } from '../src/engine/workshop.js';
import { applyEngravingCraft, fuseForbidden, promoteEngraving, quoteEngravingCraft } from '../src/engine/engravingCraft.js';
import { benefit, describeEngraving, forbiddenCount, rankInfo, recoveryRate } from '../src/engine/engravingEffects.js';
import { progressEngraving } from '../src/engine/engravingHooks.js';
import { goldFromEngravings, postureBonus } from '../src/engine/engravingCombat.js';
import { getEffectiveStats, getSkillBasePower } from '../src/engine/stats.js';
import { applyPlayerDamage, createCombatSession, dealEnemyDamage, endPlayerTurn, fleeCombat,
  getEffectiveSkillCost, previewPlayerSkillEffect, useCombatSkill } from '../src/engine/combat.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { openEngravingAlchemy } from '../src/ui/engravingAlchemy.js';

const data = await loadGameData();
const template = createLegacyState(data,{seedB1F:17});
const {rules,steps,scalingTable} = data.engravingPromotions;
const fusions = data.forbiddenFusions.recipes;
const fresh = (...engr) => Object.assign(structuredClone(template), {
  gold:10000,shards:10000,catalysts:100,engravingsBag:engr,
  view:'town',tab:'town',townFacility:'workshop',workshopSubView:'mutate'
});
const e = (id,uid,rank=1,state='active') => ({id,uid,rank,state,progress:0});
const roundTrip = s => decodeSaveCode(encodeSaveCode(s),data);
const render = s => { const el = {}; renderTownView(el,s,data); return el.innerHTML; };
const stats = s => getEffectiveStats(s,data);
const fixed = ()=>0.99;
const equipped = (...engs) => {
  const s = fresh();
  s.inventoryGear[0].extraSlots = 5;
  s.inventoryGear[0].engravings = engs;
  return s;
};
const encounter = s => {
  const ctx = createCombatSession({state:s,data,mobId:'goblin_raider',rng:fixed});
  Object.assign(ctx.combat.enemy,{hp:9999,maxHp:9999,def:0});
  return ctx;
};
const fight = name => encounter(equipped(e('ff_'+name,'ff')));
const hit = ctx => dealEnemyDamage(ctx,100,{kind:'magic',baseAp:2},0);
const close = (v,w) => assert.ok(Math.abs(v-w)<1e-6,v+' ≠ '+w);

test('44 originals and 14 party engravings promote twice by UID with exact costs, progress, rank table, fixed AP and limits',()=>{
  assert.equal(data.engravings.filter(e=>!e.partyOnly).length,44);
  assert.equal(data.engravings.filter(e=>e.partyOnly).length,14);
  for (const db of data.engravings) {
    const id=db.id;
    const base = {...e(id,'base',1,db.mutated?'overcome':'active'),progress:1};
    const s=fresh(base,e(id,'first'),e(id,'second',2));
    const tier=db.mutated?'mutated':db.tier;
    for (const [i,step] of steps.entries()) {
      const before = {gold:s.gold,shards:s.shards,catalysts:s.catalysts};
      const res=promoteEngraving(s,data,'base',i?'second':'first',fixed);
      assert.equal(res.ok,true,id);
      assert.equal(res.result,base);
      assert.equal(base.uid,'base');
      assert.equal(base.progress,1);
      assert.equal(base.state,db.mutated?'overcome':'active');
      assert.equal(base.rank,step.toRank);
      for (const [k,n] of Object.entries(step.costByTier[tier])) assert.equal(before[k]-s[k],n,id+' '+k);
      const row=rankInfo(data,base);
      for (const k of [...rules.neverScaleFields,'thirdSkillAp0LimitPerTurn']) {
        assert.equal(row.benefit[k],db.ranks[0].benefit[k]);
        assert.equal(row.penalty[k],db.ranks[0].penalty[k]);
      }
      if (!db.mutated) {
        const check=scalingTable[id];
        for (const [field,values] of Object.entries(check.benefitByRank)) assert.equal(benefit(data,base,field),values[i+1],id+' '+field);
        for (const [field,values] of Object.entries(check.curseByRank || {})) assert.equal(row.penalty[field],values[i+1],id+' '+field);
        if (check.targetByRank) assert.equal(row.target,check.targetByRank[i+1]);
      }
      assert.doesNotMatch(describeEngraving(data,base).optDesc,/undefined|NaN|\{/);
    }
    assert.deepEqual(s.engravingsBag,[base]);
    assert.equal(s.proficiencies.alchemy,18);
    s.engravingsBag.push(e(id,'last',3));
    assert.equal(promoteEngraving(s,data,'base','last').ok,false);
  }
});

test('Alternative two-I payment, purification ratio and a promoted combat target persist',()=>{
  const s=fresh(e('glass_cannon','a',2,'purified'),e('glass_cannon','b'),e('glass_cannon','c'));
  assert.equal(promoteEngraving(s,data,'a','b').ok,false);
  assert.ok(promoteEngraving(s,data,'a',['b','c']).ok);
  const saved=roundTrip(s).engravingsBag[0];
  assert.equal(saved.rank,3);
  assert.equal(saved.state,'purified');
  assert.equal(benefit(data,saved,'allDmgPct'),22);
  const ctx=encounter(equipped(saved));
  assert.equal(hit(ctx).dealt,122);
  close(stats(ctx.state).dmgTakenMult,1);
  saved.state='active';
  const goal=rankInfo(data,saved).target;
  progressEngraving(ctx,saved.id,goal-1);
  assert.equal(saved.state,'active');
  progressEngraving(ctx,saved.id);
  assert.equal(saved.state,'overcome');
  assert.equal(hit(ctx).dealt,144);
  close(stats(ctx.state).dmgTakenMult,1);
});

test('Crafting refuses duplicate, protected, stale, unaffordable and unowned materials atomically',()=>{
  const req={type:'promote',uids:['a','b']};
  for (const change of [
    s=>s.engravingsBag[1].locked=true,
    s=>s.presets[0]={engravingUids:['b']},
    s=>s.inventoryGear[1].engravings.push(e('overload','a')),
    s=>s.engravingsBag.push(e('overload','b')),
    s=>s.gold=0, s=>s.shards=0, s=>s.inDungeon=true,
    s=>s.engravingsBag.pop(), s=>s.engravingsBag[0].id='c_atk_2',
    s=>s.engravingsBag[0].progress=4,
  ]) {
    const s=fresh(e('overload','a'),e('overload','b'));
    const q=quoteEngravingCraft(s,data,req);
    change(s);
    const snap=structuredClone(s);
    assert.equal(applyEngravingCraft(s,data,q).ok,false);
    assert.deepEqual(s,snap);
  }
  const s=fresh(e('overload','a'));
  assert.equal(promoteEngraving(s,data,'a','a').reason,'invalid_uids');
});

test('All ten forbidden recipes consume the exact two rare ingredients and stay cursed through save',()=>{
  assert.equal(fusions.length,10);
  for(const r of fusions){
    const [a,b]=r.ingredients;
    const s=fresh(e(a,'a',3,'overcome'),e(b,'b',2),e(a,'untouched'));
    assert.equal(fuseForbidden(s,data,r.id,['a','untouched']).ok,false);
    s.engravingsBag[1].locked=true;
    assert.equal(fuseForbidden(s,data,r.id,['a','b']).ok,false);
    s.engravingsBag[1].locked=false;
    const res=fuseForbidden(s,data,r.id,['b','a'],fixed);
    assert.equal(res.ok,true,r.id);
    assert.equal(res.result.state,'active');
    for(const [key,amount] of Object.entries(r.cost)) assert.equal(s[key],(key==='catalysts'?100:10000)-amount);
    assert.equal(s.engravingsBag[0].uid,'untouched');
    assert.equal(purifyEngraving(s,data,res.result.uid).ok,false);
    assert.equal(promoteEngraving(s,data,res.result.uid,'untouched').ok,false);
    const forged={...res.result,state:'overcome',rank:3,progress:1000};
    const worn=equipped(forged);
    const restored=roundTrip(worn);
    const sealed=restored.inventoryGear[0].engravings[0];
    assert.equal(sealed.rank,1);
    assert.equal(sealed.state,'active');
    assert.equal(getActiveCurseCount(restored,data),2);
    const ctx=encounter(restored);
    progressEngraving(ctx,r.id,999);
    assert.equal(sealed.progress,0);
    assert.equal(sealed.state,'active');
    const preview=previewPlayerSkillEffect(restored,ctx.combat,'bolt',data);
    assert.ok(useCombatSkill(ctx,'bolt').ok);
    assert.equal(preview.playerHpAfter,restored.hp,r.id);
    assert.equal(preview.mpAfter,restored.mp,r.id);
    assert.equal(preview.enemyHpAfter,ctx.combat.enemy.hp,r.id);
    assert.equal(preview.calcAfter,ctx.combat.calcGauge,r.id);
  }
});

test('Two-fusion limit covers socketing, equipment replacement, presets, migration and ring sealing',()=>{
  const s=equipped(e(fusions[0].id,'e1'),e(fusions[1].id,'e2'));
  s.inventoryGear[1].extraSlots=2;
  s.engravingsBag.push(e(fusions[2].id,'e3'));
  assert.equal(socketEngraving(s,data,'g2','e3').reason,'forbidden_limit');
  s.inventoryGear.push({...s.inventoryGear[1],uid:'g3',id:'ring_abyss_seal',engravings:[]});
  assert.ok(socketEngraving(s,data,'g3','e3').ok);
  assert.equal(equipGear(s,data,'g3').reason,'forbidden_limit');
  s.equipped.acc1='g3';
  assert.equal(savePreset(s,0,'금기').reason,'forbidden_limit');
  s.presets[0]={name:'금기',equipped:{...s.equipped},equippedSkills:[...s.equippedSkills]};
  s.equipped.acc1=null;
  assert.equal(applyPreset(s,data,0).reason,'forbidden_limit');
  assert.equal(s.equipped.acc1,null);
  const sanitized=roundTrip(s);
  assert.equal(forbiddenCount(sanitized,sanitized.presets[0].equipped),2);
  s.equipped.acc1='g3';
  const saved=roundTrip(s);
  assert.equal(forbiddenCount(saved),2);
  assert.equal(saved.engravingsBag[0].uid,'e3');
  assert.equal(getActiveCurseCount(saved,data),4);
  assert.equal(getSealedCurseUid(saved,data),null);
  saved.inventoryGear[1].engravings.push(e('overload','e4'));
  assert.equal(getSealedCurseUid(saved,data),'e4');
});

test('Workshop investment discounts match displayed purification and catalyst jobs refund paid shards',()=>{
  const s=equipped(e('overload','a',3));
  s.townUpgrades.workshop=5;
  Object.assign(s,{workshopSubView:'engrave',selectedWorkshopEngUid:'a',gold:18,shards:10});
  assert.match(render(s),/강제정화 \(18G\+◆10\)/);
  assert.ok(purifyEngraving(s,data,'a').ok);
  assert.deepEqual([s.gold,s.shards],[0,0]);
  const f=fresh(...fusions[0].ingredients.map(id=>e(id,id)));
  f.townUpgrades.workshop=5;
  const res=fuseForbidden(f,data,fusions[0].id,fusions[0].ingredients,()=>0);
  assert.equal(res.cost.gold,405);
  assert.equal(res.cost.shards,357);
  assert.equal(res.refunded,89);
  assert.equal(f.shards,10000-357+89);
  assert.equal(f.proficiencies.alchemy,12);
  assert.equal(f.alchemyCredit,50);
  const rec=data.mutationRecipes[0];
  f.engravingsBag.push(e(rec.a,'a',3),e(rec.b,'b',2));
  assert.ok(synthesizeMutation(f,data,0,['a','b']).ok);
  assert.equal(f.engravingsBag.at(-1).rank,1);
  assert.equal(f.proficiencies.alchemy,25);
  assert.equal(f.alchemyCredit,0);
});

test('Workshop shows both paths and takes explicit donor UIDs before consuming them',()=>{
  const s=fresh(e('c_atk_1','a'),e('c_atk_1','b'),e('c_atk_1','c'));
  assert.match(render(s),/data-action="promote-eng"/);
  assert.match(render(s),/data-action="fuse-forbidden"/);
  let body,choices,result;
  const modal={open(_title,text,buttons){body=text; choices=buttons;}};
  const open=(action,dataset={})=>openEngravingAlchemy(modal,s,data,action,dataset,r=>result=r);
  const click=part=>choices.find(x=>x.label.includes(part)).onSelect();
  open('lock-eng',{engUid:'c'});
  open('promote-eng');
  assert.equal(choices.some(x=>x.label.includes('#c')),false);
  click('#b'); click('#a');
  assert.match(body,/소모할 각인/);
  assert.equal(s.engravingsBag.length,3);
  click('승급 확정');
  assert.equal(result.result.uid,'b');
  assert.equal(result.result.rank,2);
  assert.equal(roundTrip(s).engravingsBag.find(x=>x.uid==='c').locked,true);
  const r=fusions[0];
  s.engravingsBag.push(...r.ingredients.map(id=>e(id,id)));
  open('fuse-forbidden');
  assert.equal(choices.filter(x=>x.cls==='pack-choice').length,10);
  click(r.name); click('#'+r.ingredients[0]); click('#'+r.ingredients[1]);
  assert.match(body,/정화·극복·승급·봉인 불가/);
  click('금기 융합 확정');
  assert.equal(result.result.id,r.id);
});

test('High rank boosts never grant extra AP, follow-ups, free casts or trigger depth',()=>{
  for (const rank of [1,2,3]) {
    const ctx=encounter(equipped(e('mad_chain','a',rank),e('blitz_tempo','b',rank),
      e('mut_akashic_accel','c',rank,'overcome'),e('ff_greed_tempo','d')));
    assert.equal(ctx.combat.ap,4);
    assert.equal(ctx.combat.bonusApGranted,2);
    assert.equal(ctx.bus.maxTriggerDepth,data.statsConfig.combatConstants.maxTriggerDepth);
    for (const skill of ['bolt','blade']) assert.equal(useCombatSkill(ctx,skill).ok,true);
    assert.equal(ctx.combat.chainFreeReady,true);
    assert.equal(useCombatSkill(ctx,'bolt').ok,true);
    assert.equal(ctx.combat.ap,2);
    assert.equal(ctx.combat.chainFreeReady,false);
    assert.equal(useCombatSkill(ctx,'blade').ok,true);
    assert.equal(ctx.combat.ap,1);
    assert.equal(ctx.combat.akashicBonusApNextTurn,true);
    endPlayerTurn(ctx);
    assert.equal(ctx.combat.ap,3);
    assert.equal(ctx.bus.loopGuardHits,0);
  }
});

test('Crimson Overclock boosts spells and posture, charges HP and exhausts next turn AP',()=>{
  const ctx=fight('crimson_overclock');
  close(stats(ctx.state).overclockMultiplier,2.05);
  assert.equal(hit(ctx).dealt,150);
  close(postureBonus(ctx.state,data,false),1.35);
  ctx.combat.calcGauge=100;
  const p=previewPlayerSkillEffect(ctx.state,ctx.combat,'bolt',data);
  assert.equal(p.playerHpAfter,72);
  assert.equal(useCombatSkill(ctx,'bolt').isOverclock,true);
  assert.equal(ctx.state.hp,p.playerHpAfter);
  assert.equal(ctx.combat.enemy.hp,p.enemyHpAfter);
  assert.equal(ctx.combat.overclockExhaustNextTurn,true);
  ctx.combat.shield=100;
  endPlayerTurn(ctx);
  assert.equal(ctx.state.hp,67);
  assert.equal(ctx.combat.ap,1);
});

test('Execution Glass enforces both enemy HP thresholds, +95% cap and 45 gauge loss',()=>{
  const ctx=fight('execution_glass');
  assert.equal(hit(ctx).dealt,115);
  ctx.combat.enemy.hp=7000;
  assert.equal(hit(ctx).dealt,135);
  ctx.combat.enemy.hp=4000;
  assert.equal(hit(ctx).dealt,195);
  close(stats(ctx.state).dmgTakenMult,1.4);
  ctx.combat.calcGauge=80;
  applyPlayerDamage(ctx,15,'external_attack');
  assert.equal(ctx.combat.calcGauge,35);
});

test('Mana Singularity charges every cast and only direct non-crits trigger self damage',()=>{
  const ctx=fight('mana_singularity');
  close(stats(ctx.state).critMultiplier,2.25);
  assert.equal(getEffectiveSkillCost(ctx.state,ctx.combat,data.skillsById.shield,data).mp,data.skillsById.shield.mp+5);
  assert.equal(hit(ctx).dealt,155);
  assert.equal(ctx.state.hp,77);
  assert.equal(ctx.state.mp,49);
  dealEnemyDamage(ctx,10,{kind:'magic',forceCrit:true});
  dealEnemyDamage(ctx,10,{kind:'magic',isFollowUp:true});
  assert.equal(ctx.state.hp,77);
  assert.equal(ctx.state.mp,49);
});

test('Plague Pyre applies both stacks, strengthens both ticks and preserves concentration',()=>{
  const ctx=fight('plague_pyre');
  const c=ctx.combat;
  assert.equal(hit(ctx).dealt,70);
  assert.deepEqual([c.enemy.poison,c.enemy.burn],[2,2]);
  const before=c.enemy.hp;
  c.shield=100;
  c.calcGauge=33;
  endPlayerTurn(ctx);
  assert.equal(before-c.enemy.hp,Math.round(8*1.45)+Math.round(10*1.45));
  assert.deepEqual([c.enemy.poison,c.enemy.burn],[1,1]);
  assert.equal(ctx.state.hp,73);
  assert.equal(c.calcGauge,33);
});

test('Abyssal Aegis distinguishes heavy telegraphs and responds when shield breaks',()=>{
  const ctx=fight('abyssal_aegis');
  assert.equal(stats(ctx.state).def,stats(template).def-10);
  assert.equal(hit(ctx).dealt,80);
  ctx.combat.enemy.turnIdx=2;
  assert.equal(hit(ctx).isCrit,true);
  close(postureBonus(ctx.state,data,true),1.4);
  const before=ctx.combat.enemy.hp;
  Object.assign(ctx.combat,{shield:10,guardFocus:true});
  const result=applyPlayerDamage(ctx,10,'external_attack');
  assert.equal(result.playerShieldBroken,true);
  assert.equal(result.hpLoss,0);
  assert.equal(ctx.combat.guardFocus,false);
  assert.equal(ctx.combat.calcGauge,25);
  assert.ok(ctx.combat.enemy.hp<before);
});

test('Phantom Siphon blocks regeneration and restores HP and MP on dodge or kill',()=>{
  const ctx=fight('phantom_siphon');
  const st=stats(ctx.state);
  assert.equal(st.maxHp,Math.round(stats(template).maxHp*.72));
  close(st.dodgeChance,stats(template).dodgeChance+.28);
  close(st.dmgTakenMult,1.2);
  ctx.state.mp=0;
  ctx.state.hp=10;
  ctx.bus.emit('onDodge',{ctx},0);
  assert.equal(ctx.state.mp,10);
  assert.equal(ctx.combat.enemy.hp,9999-Math.round(st.atk*.95));
  ctx.bus.emit('onKill',{ctx},0);
  assert.deepEqual([ctx.state.mp,ctx.state.hp],[28,20]);
  ctx.combat.shield=100;
  endPlayerTurn(ctx);
  assert.equal(ctx.state.mp,28);
});

test('Frost Iron Vow scales shield creation, grants next shield on hold, weakens and chills',()=>{
  const ctx=fight('frost_iron_vow');
  const plain=encounter(fresh());
  assert.equal(stats(ctx.state).atk,Math.round(stats(template).atk*.8));
  assert.equal(stats(ctx.state).agi,stats(template).agi-10);
  const def=c=>previewPlayerSkillEffect(c.state,c.combat,'shield',data).shieldGain;
  assert.equal(def(ctx),Math.round(Math.round(getSkillBasePower(data.skillsById.shield,stats(ctx.state)))*1.6));
  ctx.combat.ap=1;
  endPlayerTurn(ctx,{hold:true});
  endPlayerTurn(plain,{hold:true});
  assert.ok(ctx.state.hp>plain.state.hp);
  assert.equal(ctx.combat.shield,25);
  endPlayerTurn(ctx);
  assert.equal(ctx.combat.playerChill,1);
});

test('Blood Breach bypasses reflect, amplifies barriers, reduces gauge and hits an unguarded player harder',()=>{
  const ctx=fight('blood_phys_breach');
  ctx.combat.enemy.reflect=true;
  assert.equal(hit(ctx).dealt,280);
  assert.equal(ctx.combat.enemy.reflect,false);
  close(postureBonus(ctx.state,data,false),1.3);
  close(stats(ctx.state).dmgTakenMult,1.25);
  assert.ok(useCombatSkill(ctx,'bolt').ok);
  assert.equal(ctx.combat.calcGauge,13);
  ctx.combat.guardFocus=true;
  const guarded=applyPlayerDamage(ctx,10,'external_attack');
  const normal=applyPlayerDamage(ctx,10,'external_attack');
  assert.equal(normal.hpLoss,guarded.hpLoss+12);
});

test('Greed Tempo obeys opening AP, curse ratios, flee restriction and capped incoming damage',()=>{
  const ctx=fight('greed_tempo');
  const st=stats(ctx.state);
  assert.equal(ctx.combat.ap,3);
  assert.equal(hit(ctx).dealt,171);
  close(goldFromEngravings(ctx.state,data,st.activeCurses),1.7);
  close(st.enemyCritChanceBonus,.2);
  assert.equal(fleeCombat(ctx).fled,false);
  ctx.combat.shield=999;
  for(const v of [0,0,.15,.30,.45,.45]) {
    endPlayerTurn(ctx);
    close(ctx.combat.blitzExtraDmgMult,v);
  }
  assert.equal(hit(ctx).dealt,136);
});

test('Martyr Circuit pays on encounter, counts HP loss once, halves MP and settles lethal entry',()=>{
  const ctx=fight('martyr_circuit');
  assert.equal(ctx.state.hp,68);
  assert.equal(ctx.combat.calcGauge,20);
  ctx.state.hp=20;
  ctx.state.mp=0;
  applyPlayerDamage(ctx,2,'self_curse');
  assert.equal(ctx.combat.calcGauge,40);
  assert.equal(ctx.state.mp,10);
  assert.equal(getEffectiveSkillCost(ctx.state,ctx.combat,data.skillsById.bolt,data).mp,2);
  assert.equal(hit(ctx).dealt,165);
  close(recoveryRate(ctx.state,data),.3);
  const lethal=equipped(e('ff_martyr_circuit','x'));
  lethal.hp=1;
  const dead=encounter(lethal);
  assert.equal(dead.combat.outcome,'defeat');
  assert.equal(dead.combat.resolved,true);
});
