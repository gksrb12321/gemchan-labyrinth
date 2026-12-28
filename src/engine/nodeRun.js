import { settleJob } from './expeditionJobs.js';
import { isFloorUnlocked, validateContracts, generateRandomSeed, addProficiencyXp } from './state.js';
import { changed, fail, memberView, canEdit } from './party.js';
import { generateNodeGraph, pickMob, derive } from './nodeGraph.js';
import { resolveChoice, applyEffects, evidence } from './nodeEvents.js';
import { gameSnapshot } from './save.js';
import { beginExpedition, endExpedition, backpack, pursuer, protectRelic, settleDefeat, rollFloorMaterial } from './expeditionRisk.js';
import { innMenu } from './workshop.js';
import { townEffects } from './town.js';
import { awardNodeChest, payNodeChest, quoteNodeChest } from './gradedChest.js';
import { createPartyBattle } from './partyCombat.js';
import { effects, battleRng } from './partyEffects.js';
import { getEffectiveStats } from './stats.js';
import { rollPrimaryRelicDrop, grantUnidentifiedRelic, getRelicEyeMultiplier } from './appraiser.js';
import { tryDropSkillBook } from './library.js';
import { recordCodexEncounter } from './combat.js';
import { settleLibraryMastery } from './skillMastery.js';
import { goldFromEngravings } from './engravingCombat.js';
import { grantChaserRewards } from './chasers.js';

export function startRun(s,d,floorId,{seed=generateRandomSeed(),contracts=[],expectedRevision=s.revision}={}) {
  if (s.revision!==expectedRevision) return fail('stale_action');
  if (!isFloorUnlocked(s,floorId)) return fail('floor_locked');
  if (s.run && (s.run.phase!=='floorClear' ||
      d.floorOrder[Math.min(10,d.floorOrder.indexOf(s.currentFloor)+1)]!==floorId)) return fail('busy');
  const active=s.run?s.activeContracts:contracts;
  const reason=validateContracts(s,floorId,active);
  if (reason) return fail(reason);
  if (!seed || (seed>>>0)!==seed) return fail('invalid_seed');
  const graph=generateNodeGraph(d,floorId,seed,s.exDepth,s.run?.evidence.events);
  if (!s.run) {
    beginExpedition(s);
    const menu=innMenu(s);
    const activate=id=>menu[id]?{id,remaining:menu[id].uses}:null;
    s.activeContracts=[...active]; s.bossWelcomeUsed=false;
    s.runBlessing=activate(s.pendingBlessing);s.extraBlessing=activate(s.extraBooking);
    s.pendingBlessing=s.extraBooking=null;
    s.storedPotions=Math.max(0,s.potions-4-(townEffects(s,'inn').expeditionPotionCapAdd||0));
    s.potions-=s.storedPotions;
  }
  s.currentFloor=floorId;
  s.inDungeon=true;
  s.run={id:'r'+(++s.runSeq),graph,current:graph.startId,path:[graph.startId],resolved:[graph.startId],
    phase:'chooseNode',pending:null,battle:null,receipts:{},evidence:{events:[],finds:[],lever:false},randomIndex:{}};
  const total=s.codex.nodeTotals[floorId]??={runs:0,nodes:0};
  total.runs++;
  return changed(s,{runId:s.run.id});
}

export function nextNodes(s) {
  const r=s.run;
  if (r?.phase!=='chooseNode') return [];
  return r.graph.nodes[r.current].next.map(id=>{
    const node=structuredClone(r.graph.nodes[id]);
    if (node.kind==='battle' && pursuer(s).ready) node.pursuerId=pursuer(s).mobId;
    return node;
  });
}
export function move(s,d,to,expectedRevision) {
  const r=s.run;
  if (expectedRevision!==s.revision || r?.phase!=='chooseNode') return fail('stale_action');
  const n=nextNodes(s).find(n=>n.id===to);
  if (!n || r.path.includes(to)) return fail('invalid_node');
  const receiptId=r.id+'/'+to;
  const event=d.nodeEvents.byId[n.pursuerId?'node_pursuer':n.eventId];
  r.pending={nodeId:to,receiptId,event:structuredClone(event),stage:'offered',actor:null,choiceId:null,roll:null,total:null,passed:null};
  r.current=to;r.path.push(to);r.phase='chooseOption';
  return changed(s,{receiptId});
}
function recordProgress(s,n,p,chest) {
  const r=s.run,f=s.currentFloor,c=s.codex;
  const visited=r.resolved.length-1,total=r.graph.rows-1,old=c.nodeBest[f];
  if (!old || visited*old.total>old.visited*total) c.nodeBest[f]={visited,total};
  c.nodeTotals[f].nodes++;
  const prior=c.surveys?.[f];
  const row=c.nodeTasks[f]??={flags:{...prior?.tasks},events:prior?.events?.slice()??[],finds:prior?.finds?.slice()??[]};
  if (n.kind==='event') r.evidence.events.push(p.event.id);
  if (n.kind==='spring') evidence(s,'buff');
  if (chest) evidence(s,'relic');
  for (const k of ['events','finds']) row[k]=[...new Set([...row[k],...r.evidence[k]])];
  const flags={entered:true,half:visited*2>=total,deep:visited*5>=total*4,lever:r.evidence.lever,
    spring:n.kind==='spring',events:row.events.length>=2,finds:row.finds.length>=3,
    elite:n.kind==='elite',chest:!!chest,boss:n.kind==='boss'};
  for (const [k,v] of Object.entries(flags)) row.flags[k]=!!(v||row.flags[k]);
  addProficiencyXp(s,'explore',1);
}
function finish(s,outcome,chest=false) {
  const r=s.run,p=r.pending,n=r.graph.nodes[r.current];
  if (!p || p.nodeId!==n.id || r.receipts[p.receiptId]) throw Error('invalid_run');
  r.receipts[p.receiptId]={id:p.receiptId,nodeId:n.id,action:p.choiceId,revision:s.revision+1,outcome};
  r.resolved.push(n.id);
  if (r.job?.id==='survey' && n.kind==='event' && p.passed && p.roll!==null) r.receipts[p.receiptId].passedCheck=true;
  recordProgress(s,n,p,chest);
  if (n.kind==='boss') {
    const f=s.currentFloor;
    if (f==='EX') s.exMaxDepth=Math.max(s.exMaxDepth,++s.exDepth);
    else s[f.toLowerCase()+'Cleared']=true;
    if (f==='B10F' && !s.endingCleared) s.endingCleared=s.pendingEndingModal=true;
    r.phase='floorClear';
    settleJob(s);
  } else r.phase='chooseNode';
  r.pending=null; r.battle=null;
}

function goHome(s,d,outcome) {
  if (outcome==='return') settleJob(s);
  if (outcome==='loss') settleDefeat(s);
  else if (outcome==='flee') {
    const bag=backpack(s);
    if (!bag.exempt) for (const k of ['gold','shards']) s[k]-=Math.floor(bag[k]*15/100);
  }
  if (s.expedition) endExpedition(s);
  for (const m of s.party) {
    if (outcome==='loss') {
      const st=getEffectiveStats(s,d,m.id);
      m.hp=Math.ceil(st.maxHp/4); m.mp=Math.ceil(st.maxMp/4);
    }
    m.hp=Math.max(1,m.hp);m.life='up';m.carryShield=m.carryCalcGauge=0;
  }
  s.potions+=s.storedPotions; s.storedPotions=0;
  Object.assign(s,{inDungeon:false,run:null,activeContracts:[],runBlessing:null,extraBlessing:null,
    bossWelcomeUsed:false,carryEnemyShield:0,winStreak:0});
}
export function returnFromRun(s,d,revision=s.revision) {
  if (revision!==s.revision) return fail('stale_action');
  if (!s.run || !canEdit(s)) return fail('busy');
  goHome(s,d,'return');
  return changed(s);
}

function rewards(s,d,b) {
  const e=b.enemy,f=s.currentFloor,rng=battleRng(b,'loot');
  const hero=b.legacy.killer??s.party.find(m=>m.hp).id;
  const x=effects(s,d,b,hero);
  const source=({normal:'normal',elite:'elite',boss:'guardian',final:'final',pursuer:'elite'})[e.tier];
  const grade=e.sourceTier,mobId=d.monstersById[e.id]?.baseId??e.id;
  const hunter=e.tier==='pursuer'?pursuer(s):null;
  const multiplier=s.activeContracts.reduce((v,k)=>v+(k==='fatigue'?18:15),100)/100;
  const bonus=goldFromEngravings(x.ctx.state,d,x.st.activeCurses);
  const gold=Math.round(e.gold*bonus*(b.legacy.chaser?1:.4)*multiplier)+(hunter && !b.legacy.chaser?hunter.gold:0);
  const shards=Math.round(e.shards*(b.legacy.chaser?1:.4)*multiplier)+(hunter && !b.legacy.chaser?hunter.shards:0);
  s.gold+=gold; s.shards+=shards; s.stones++; s.winStreak++;
  recordCodexEncounter(s,e.id,true);
  evidence(s,'loot');
  if (!hunter) rollFloorMaterial(s,f,grade,rng);
  const kind=hunter?'gear':rollPrimaryRelicDrop(source,{rng,relicEyeMult:getRelicEyeMultiplier(x.ctx.state,d),
    contractCount:s.activeContracts.filter(c=>c!=='fatigue').length});
  const gem=memberView(s,'gemchan');
  const relic=kind && grantUnidentifiedRelic(gem,{kind,source,floorId:f,mobId,label:f+' 미감정 유물',
    ...(f==='EX'?{dropDepth:s.exDepth}:{})},rng,d);
  if (hunter) {
    evidence(s,'ambush');
    s.expedition.noise=0;s.expedition.pursuerDefeated=true;
    if (b.legacy.chaser) grantChaserRewards({state:gem,data:d,rng},hunter,relic);
  } else tryDropSkillBook(s,d,{floorId:f,mobId,tier:grade,source:'combat',rng});
  x.fire('onKill',{enemy:e,goldGained:gold,shardsGained:shards,droppedRelic:!!relic});
  for (const m of s.party) {
    m.exp+=e.exp;
    const growth=d.heroes[m.id].levelGrowth;
    while (m.exp>=50*m.lv) {
      m.exp-=50*m.lv; m.lv++;
      if (m.hp) { m.hp+=growth.maxHp; m.mp+=growth.maxMp; }
    }
    if (m.hp) {
      const st=getEffectiveStats(s,d,m.id);
      m.hp=Math.min(m.hp,st.maxHp);m.mp=Math.min(m.mp+8,st.maxMp);
    }
  }
  return {gold,shards,expEach:e.exp};
}
export function settleBattle(s,d) {
  const r=s.run,b=r?.battle,a=b?.after;
  if (b?.practice && b.phase==='settled' && b.outcome) {
    goHome(s,d,'practice');
    return {practice:true};
  }
  if (b?.phase!=='settled' || !b.outcome || a.receiptId!==r.pending?.receiptId ||
      a.nodeId!==r.current || r.receipts[a.receiptId]) return fail('stale_action');
  if (b.outcome!=='flee') for (const m of s.party) settleLibraryMastery(effects(s,d,b,m.id).ctx);
  if (b.outcome!=='win') {goHome(s,d,b.outcome);return {};}
  const loot=rewards(s,d,b);
  applyEffects(s,d,r.pending.actor,a.win);
  const chest=a.chestPlan && awardNodeChest(s,d,a.chestPlan);
  finish(s,'win',!!chest);
  return {loot,chest,text:a.winText};
}

function choose(s,d,choiceId,actor,options) {
  const r=s.run,p=r.pending,n=r.graph.nodes[r.current];
  if (choiceId==='return' && n.kind==='boss') {goHome(s,d,'return');return {ok:true};}
  const result=resolveChoice(s,d,choiceId,actor);
  if (!result.ok) return result;
  const {branch,passed,roll,total}=result;
  const feedback={ok:true,passed,roll,total,text:branch.text};
  let fight=branch.fight,plan=null;
  if (branch.effects.some(e=>e.op==='openChest')) {
    if (choiceId==='ticket' && !options.ticket || choiceId==='open' && options.ticket) return fail('invalid_ticket');
    const q=quoteNodeChest(s,d,n,p.actor,options);
    if (!q.ok) return q;
    plan=payNodeChest(s,d,n,q,derive(n.seed,'loot',p.receiptId));
    if (!plan.guardMobId) {
      feedback.chest=awardNodeChest(s,d,plan);
      finish(s,'chest',true);
      return feedback;
    }
    fight={pool:plan.guardMobId==='mimic_greed'?'mimic':'guardian',opener:'none',win:[],winText:'상자를 열었다.'};
  }
  if (!fight) {finish(s,passed?'success':'failure');return feedback;}
  let mobId=n.mobId,kind=n.kind;
  if (plan) {
    mobId=plan.guardMobId;
    kind=fight.pool==='mimic'?'battle':'elite';
  } else if (fight.pool==='pursuer') {
    if (!pursuer(s).ready) return fail('invalid_pursuit');
    if (choiceId==='protect' && options.uid && !protectRelic(s,options.uid)) return fail('invalid_relic');
    kind='pursuer';mobId=pursuer(s).mobId;
  } else if (fight.pool==='guardian') {
    if (!n.variants.includes(options.variant)) return fail('invalid_variant');
    mobId=options.variant;
  } else if (fight.pool==='normal' || fight.pool==='elite') {
    kind=fight.pool==='normal'?'battle':'elite';
    mobId=pickMob(d,s.currentFloor,kind,n.seed);
  } else if (fight.pool==='mimic') {mobId='mimic_greed';kind='battle';}
  const after={receiptId:p.receiptId,nodeId:n.id,choiceId,win:fight.win,winText:fight.winText,chestPlan:plan};
  const b=createPartyBattle(s,d,{mobId,kind,opener:fight.opener,after,seed:n.seed});
  if (b.outcome) Object.assign(feedback,{outcome:b.outcome},settleBattle(s,d));
  return feedback;
}
export function chooseOption(s,d,receiptId,choiceId,actor,expectedRevision,options={}) {
  const p=s.run?.pending;
  if (s.revision!==expectedRevision || s.run?.phase!=='chooseOption' || p?.stage!=='offered' ||
      p.receiptId!==receiptId || s.run.receipts[receiptId] || !p.event.choices.some(c=>c.id===choiceId))
    return fail('stale_action');
  const draft=gameSnapshot(s);
  const result=choose(draft,d,choiceId,actor,options);
  if (!result.ok) return result;
  Object.assign(s,draft);
  return changed(s,result);
}
