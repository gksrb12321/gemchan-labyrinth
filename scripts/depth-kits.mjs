import assert from 'node:assert/strict';
import {createInitialState, equip, quoteSetGear, getEffectiveStats, startRun,
  move, chooseOption, applyAction} from '../src/engine/stage10.js';
import {choose} from './party-bots.mjs';
import {createGear} from '../src/engine/gear.js';
import {nextUid} from '../src/engine/state.js';
import {mobPool, pickMob, derive} from '../src/engine/nodeGraph.js';
import {pursuer} from '../src/engine/expeditionRisk.js';

// Frontier, hero level, weapon/armor upgrade, accessory upgrade. Split two
// two-piece sets between the last two unlocked forges on each character.
export const kits=[
  ['B4F',11,2,0], ['B5F',14,3,0], ['B6F',17,3,1], ['B7F',19,4,1],
  ['B8F',23,5,2], ['B9F',26,6,2], ['B10F',29,7,3], ['EX',33,8,3],
  ['EX',36,9,5]
];

export function arena(d,index,floor,kind,depth=1) {
  const [,lv,upgrade,jewels]=kits[index];
  const s=createInitialState(d,{});
  for(const f of d.floorOrder.slice(0,Math.min(10,index+3))) s[f.toLowerCase()+'Cleared']=true;
  Object.assign(s,{exDepth:depth,exMaxDepth:Math.max(index===8?3:1,depth),potions:2,antidotes:1,manaPotions:1});
  const sets=d.expeditionSets.map(x=>x.id);
  const recent=sets[index+2], prior=sets[index+1];
  const cores=index<4?['core_relay','core_rampart']:['core_resonance','core_bastion'];
  const stats=[];
  for (const m of s.party) m.lv=lv;
  for (const [i,m] of s.party.entries()) {
    for (const [slot,id,prefix,level] of [
      ['weapon',(i?prior:recent)+'_weapon','sharp',upgrade],
      ['armor',(i?recent:prior)+'_armor','sturdy',upgrade],
      ['acc1',recent+'_acc','swift',jewels],
      ['acc2',prior+'_acc','lucid',jewels],
      ['core',cores[i],null,0],
    ]) {
      const q=prefix?quoteSetGear(s,d,id,prefix):{ok:true,itemLv:1};
      assert.ok(q.ok&&!q.lock, id+' '+JSON.stringify(q));
      const item=createGear(nextUid(s,'g'),id,{itemLv:q.itemLv,quality:100,affixId:prefix});
      item.enhance=level;
      s.inventoryGear.push(item);
      const result=equip(s,d,m.id,slot,item.uid,s.revision);
      assert.ok(result.ok,id+' '+JSON.stringify(result));
    }
  }
  // equip() commits a replacement party. Rest the committed members.
  for(const m of s.party) {
    const st=getEffectiveStats(s,d,m.id);
    m.hp=st.maxHp;
    m.mp=st.maxMp;
    stats.push([m.hp,m.mp,st.atk,st.def,st.calc,st.spd,st.dodgeBP]);
  }
  const result=startRun(s,d,floor,{seed:10001});
  assert.ok(result.ok,JSON.stringify(result));
  assert.equal(s.run.graph.depth,depth);
  assert.deepEqual(s.party.map(m=>[m.hp,m.mp]),stats.map(row=>row.slice(0,2)));
  // Practice uses only the current node and the depth. Avoid copying a whole
  // floor and unequipped starter items for every skill preview.
  s.run.graph.nodes={[s.run.current]:s.run.graph.nodes[s.run.current]};
  const worn=new Set(s.party.flatMap(m=>Object.values(m.equipped)));
  s.inventoryGear=s.inventoryGear.filter(item=>worn.has(item.uid));
  const total=s.party.reduce((sum,m)=>sum+m.hp,0);
  return {s,d,kind,stats,measure(end,record) {
    // Practice debrief floors downed heroes at 1 HP and awards no loot or healing.
    record.hp=end.party.reduce((sum,m)=>sum+m.hp,0)/total;
  }};
}

export function pool(d,floor,kind) {
  if(kind==='pursuer') return [pursuer({currentFloor:floor}).mobId];
  return mobPool(d,floor,kind).flatMap(m=>[m.id,...(kind==='boss'?d.tacticalVariants[m.id]??[]:[]).map(v=>v.id)]);
}

// Controlled attrition test. Only the corridor layout is synthetic. Go through
// normal node actions, including XP, masteries, field damage and spring costs.
export function corridor({s:initial,d},seed,policy) {
  const s=structuredClone(initial), floor=s.currentFloor;
  let rounds=0, battles=0;
  for (const [i,kind] of ['battle','battle','elite','spring','boss'].entries()) {
    const g=s.run.graph,id='room'+i,n=derive(seed,floor,i);
    g.nodes[s.run.current].next=[id];
    g.nodes[id]={id,kind,seed:n,next:[],eventId:'node_'+kind,denseMist:false,
      mobId:kind==='spring'?null:pickMob(d,floor,kind,n)};
    const step=move(s,d,id,s.revision);
    assert.ok(step.ok,step.reason);
    const choice=kind==='spring'?(s.party.some(m=>!m.hp)?'revive':'share'):'fight';
    const result=chooseOption(s,d,step.receiptId,choice,null,s.revision);
    assert.ok(result.ok,result.reason);
    if(kind==='spring') continue;
    battles++;
    let outcome=result.outcome;
    while(!outcome) {
      const b=s.run.battle;
      assert.ok(b.actionSeq<500);
      const {cmd}=choose(s,d,policy);
      const action=applyAction(s,d,cmd);
      assert.ok(action.ok,action.reason);
      outcome=action.outcome;
      if(outcome) rounds+=b.round;
    }
    if(outcome==='loss') return {outcome,battles};
    assert.equal(outcome,'win');
  }
  assert.equal(s.run.phase,'floorClear');
  const max=s.party.reduce((total,m)=>total+getEffectiveStats(s,d,m.id).maxHp,0);
  return {outcome:'win',battles,round:rounds,hp:s.party.reduce((sum,m)=>sum+m.hp,0)/max};
}
