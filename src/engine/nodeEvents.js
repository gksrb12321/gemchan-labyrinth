import { materialName } from './expeditionJobs.js';
import { getProficiencyLevel, healingMultiplier, nextUid, FLOOR_MATERIAL_KEYS } from './state.js';
import { getEffectiveStats } from './stats.js';
import { HEROES, member, fail } from './party.js';
import { makeNoise, settleSpending } from './expeditionRisk.js';
import { createGear } from './gear.js';
import { takeBook } from './books.js';
import { grantPartyEngraving } from './engravingEffects.js';
import { stream } from './nodeGraph.js';

const resources=['gold','shards','potions','antidotes','manaPotions','stones','bookmarks'];
const attributes=['atk','agi','def','calc'];
const ids=v=>typeof v==='string' && /^[a-z][a-z0-9_]{0,79}$/.test(v);
const text=v=>typeof v==='string' && v.trim().length>0;
const nat=n=>Number.isSafeInteger(n) && n>=0 && n<=1e6;
const valid=condition=>{if (!condition) throw Error('invalid_event');};
const effects=['healPct','hurtPct','restoreMpPct','revivePct','carryShield'];
// Only ordinary, named catalogue entries can be paid out. Never deserialize item instances.
function awardEntry(d,e) {
  valid(ids(e.id) && ['core','engraving','book'].includes(e.kind));
  if (!d) return; // Standalone schema checks have no catalogue. Load and save validation always supply it.
  const db=e.kind==='core'?d.gearsById[e.id]:e.kind==='book'?d.skillsById[e.id]:d.engravingsById[e.id];
  valid(db && (e.kind==='core'?db.slot==='core':e.kind==='book'?db.requiresSkillBook:db.partyOnly && !db.mutated));
  return db;
}
export function awardLabel(s,d,e) {
  if (e.op==='salvage') return materialName(s.currentFloor)+' +1';
  const db=awardEntry(d,e);
  if (e.kind==='book') return s.skillBooks.includes(e.id) || s.party.some(m=>m.unlockedSkills.includes(e.id))
    ? '중복 도서 · 책갈피 +1' : db.name+' 스킬북';
  return db.name+(e.kind==='engraving'?' 각인':'');
}
function validateEffects(list,{chest=false,paidReward=false,catalog}={}) {
  valid(Array.isArray(list));
  for (const e of list) {
    valid(e && !e.fight);
    if (e.op==='give') valid(resources.includes(e.key) && (nat(e.amount) ||
      (nat(e.amount?.base) && nat(e.amount?.perFloor))));
    else if (e.op==='noise') valid(nat(e.n) && e.n>0 && e.n<=3);
    else if (e.op==='evidence') valid(['lever','loot','lore','hazard','buff','relic','ambush'].includes(e.key));
    else if (e.op==='salvage') valid(paidReward && e.n===1 && Object.keys(e).length===2);
    else if (e.op==='award') {
      valid(paidReward);
      awardEntry(catalog,e);
    }
    else if (e.op==='openChest') valid(chest && list.length===1);
    else valid(effects.includes(e.op) && [...HEROES,'actor','partner','eachUp','down'].includes(e.who)
      && (e.op==='carryShield'?nat(e.n) && e.n>0:nat(e.pct) && e.pct>=1 && e.pct<=100));
  }
}
export function validateEvent(event,catalog) {
  valid(ids(event?.id) && event.version===1 && text(event.title) && text(event.scene)
    && Array.isArray(event.choices) && [2,3].includes(event.choices.length));
  const seen=new Set();
  for (const c of event.choices) {
    valid(ids(c?.id) && !seen.has(c.id) && text(c.label) && [...HEROES,'pick','auto'].includes(c.actor)
      && Array.isArray(c.costs) && c.costs.every(cost=>[...resources,'hp','mp'].includes(cost.key) && nat(cost.n)));
    seen.add(c.id);
    const q=c.check;
    valid(q===null ? c.failure===null : attributes.includes(q?.stat) && (q.assist===null || attributes.includes(q.assist))
      && nat(q.baseDC) && q.baseDC>0 && c.failure);
    for (const b of q?[c.success,c.failure]:[c.success]) {
      valid(text(b?.text));
      validateEffects(b.effects,{
        chest:event.id==='node_treasure' && b.fight===null,
        paidReward:b===c.success && b.fight===null && c.costs.some(cost=>cost.n>0),
        catalog,
      });
      if (b.fight!==null) {
        const f=b.fight;
        valid(['node','normal','elite','guardian','pursuer','mimic'].includes(f?.pool)
          && ['none','ambush','scout'].includes(f.opener) && text(f.winText) && !f.fight);
        validateEffects(f.win);
      }
    }
  }
  valid(event.choices.some(c=>c.actor==='auto' && !c.check && !c.costs.length &&
    c.success.effects.every(e=>!['partner','down',...HEROES].includes(e.who) && e.op!=='openChest')));
  return true;
}
export function validateEvents({events,pools},floors,catalog) {
  const byId={};
  for (const event of events) {
    validateEvent(event,catalog);
    valid(!Object.hasOwn(byId,event.id));
    byId[event.id]=event;
  }
  for (const id of ['battle','elite','boss','treasure','spring','pursuer']) valid(byId['node_'+id]);
  for (const f of floors) valid(Array.isArray(pools[f]) && pools[f].length>=5 && new Set(pools[f]).size===pools[f].length &&
    pools[f].every(id=>Object.hasOwn(byId,id) && !id.startsWith('node_')));
  return {byId,pools};
}
export const passes=(roll,bonus,dc)=>roll===20 || (roll!==1 && roll+bonus>=dc);
export const successPct=(bonus,dc)=>5*Math.min(19,Math.max(1,21+bonus-dc));

export function checkQuote(s,d,id,check) {
  const partner=s.party.find(m=>m.id!==id && m.hp);
  const stat=getEffectiveStats(s,d,id)[check.stat];
  const assist=partner && check.assist?Math.min(4,Math.floor(getEffectiveStats(s,d,partner.id)[check.assist]/10)):0;
  const bonus=Math.floor(stat/4)+assist+Math.min(3,Math.floor(getProficiencyLevel(s,'explore')/2));
  const dc=check.baseDC+Math.floor(1.5*d.floorOrder.indexOf(s.currentFloor))+
    (s.currentFloor==='EX'?Math.min(5,s.run.graph.depth-1):0);
  return {stat,bonus,assist,dc,successPct:successPct(bonus,dc)};
}
function targets(s,actor,who) {
  return s.party.filter(m=>who==='down'?!m.hp:m.hp && (who==='eachUp' || who===m.id ||
    (who==='partner' && m.id!==actor) || (who==='actor' && m.id===actor)));
}
export function quoteChoice(s,d,choiceId,hero) {
  const p=s.run?.pending;
  const c=p?.event.choices.find(c=>c.id===choiceId);
  if (!c || p.stage!=='offered') return fail('stale_action');
  const id=c.actor==='auto'?(s.party[1].hp?'gptchan':'gemchan'):c.actor==='pick'?hero:c.actor;
  const m=member(s,id);
  if (!m?.hp || (hero && c.actor!=='auto' && id!==hero)) return fail('invalid_actor');
  const costs={};
  for (const {key,n} of c.costs) costs[key]=(costs[key]||0)+n;
  for (const [key,n] of Object.entries(costs)) {
    const available=key==='hp'?m.hp-1:key==='mp'?m.mp:s[key];
    if (!(available>=n)) return fail('insufficient_'+key);
  }
  for (const branch of [c.success,c.failure].filter(Boolean)) {
    for (const e of branch.effects) if (e.who && !targets(s,id,e.who).length) return fail('invalid_target');
  }
  return {ok:true,actor:id,costs,check:c.check?checkQuote(s,d,id,c.check):null,
    success:structuredClone(c.success),failure:structuredClone(c.failure)};
}
export function evidence(s,key) {
  const e=s.run.evidence;
  if (key==='lever') e.lever=true;
  else if (!e.finds.includes(key)) e.finds.push(key);
}
export function applyEffects(s,d,actor,list) {
  // Bind targets once, so a revival and its MP refill refer to the same patient.
  const awards=[];
  const bound=list.map(e=>targets(s,actor,e.who));
  for (const [i,e] of list.entries()) {
    if (e.op==='give') {
      const n=typeof e.amount==='number'?e.amount:e.amount.base+e.amount.perFloor*d.floorOrder.indexOf(s.currentFloor);
      if (!Number.isSafeInteger(s[e.key]+n)) throw Error('invalid_event');
      s[e.key]+=n;
    } else if (e.op==='salvage') {
      const key=FLOOR_MATERIAL_KEYS[s.currentFloor];
      const amount=s.materials?.[key]??0;
      valid(key && e.n===1 && Number.isSafeInteger(amount) && amount>=0 && Number.isSafeInteger(amount+1));
      (s.materials??={})[key]=amount+1;
      awards.push(awardLabel(s,d,e));
    } else if (e.op==='award') {
      awards.push(awardLabel(s,d,e));
      if (e.kind==='core') s.inventoryGear.push(createGear(nextUid(s,'g'),e.id));
      else if (e.kind==='engraving') valid(grantPartyEngraving(s,d,e.id));
      else if (!takeBook(s,d.skillsById[e.id])) {
        valid(Number.isSafeInteger(s.bookmarks+1));
        s.bookmarks++;
      }
    } else if (e.op==='noise') {
      for (let j=0;j<e.n;j++) makeNoise(s);
    } else if (e.op==='evidence') evidence(s,e.key);
    else if (e.op!=='openChest') for (const m of bound[i]) {
      const {maxHp,maxMp}=getEffectiveStats(s,d,m.id);
      const amount=Math.ceil(maxHp*e.pct/100);
      if (e.op==='hurtPct') { m.hp=Math.max(1,m.hp-amount); evidence(s,'hazard'); }
      if (e.op==='healPct') m.hp=Math.min(maxHp,m.hp+Math.round(amount*healingMultiplier(s)));
      if (e.op==='restoreMpPct') m.mp=Math.min(maxMp,m.mp+Math.ceil(maxMp*e.pct/100));
      if (e.op==='revivePct') { m.hp=amount; m.life='up'; }
      if (e.op==='carryShield') m.carryShield+=e.n;
    }
  }
  return awards;
}
export function resolveChoice(s,d,choiceId,hero) {
  const q=quoteChoice(s,d,choiceId,hero);
  if (!q.ok) return q;
  const p=s.run.pending, node=s.run.graph.nodes[p.nodeId];
  const m=member(s,q.actor);
  for (const [key,n] of Object.entries(q.costs)) (key==='hp'||key==='mp'?m:s)[key]-=n;
  settleSpending(s);
  const roll=q.check?1+Math.floor(stream(node.seed,'check',choiceId)()*20):null;
  const passed=!q.check || passes(roll,q.check.bonus,q.check.dc);
  const branch=passed?q.success:q.failure;
  Object.assign(p,{actor:q.actor,stage:'committed',choiceId,roll,total:q.check?roll+q.check.bonus:null,passed});
  if (q.check) s.run.randomIndex[p.receiptId+'/check/'+choiceId]=1;
  const awards=applyEffects(s,d,q.actor,branch.effects);
  if (awards.length) branch.text+=' · '+awards.join(', ');
  return {ok:true,branch,roll,passed,total:p.total,actor:q.actor};
}
