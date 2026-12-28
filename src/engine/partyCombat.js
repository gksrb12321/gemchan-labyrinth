import { member, fail, HEROES, changed } from './party.js';
import { getEffectiveStats } from './stats.js';
import { gameSnapshot } from './save.js';
import { B9F_AXIOMS, recordCodexEncounter } from './combat.js';
import { innMenu } from './workshop.js';
import { townEffects } from './town.js';
import { getOrder, beginRound } from './turnOrder.js';
import { effects, shield, roll, battleRng, gain } from './partyEffects.js';
import { statuses, scaleEnemy, selectIntent, targetsOf, incoming, partyStats, addCondition, enemyShield } from './partyEnemy.js';
import { quoteAction, perform } from './partySkills.js';
import { triggerPartyEngravings } from './partyEngravings.js';
import { waveFor, startWave, finishWaveTurn, wavePower } from './waves.js';
import { createChaser, beginChaserTurn, afterChaserIntent } from './chasers.js';
import { enemyDotRates } from './engravingCombat.js';
import { settleBattle } from './nodeRun.js';
import { enterCore, startCoreTurn, absorbWithCore, revisitBonusPct } from './partyGear.js';
import { reactToGuard } from './partySkillReactions.js';
export { commandFor, quoteAction, ITEMS } from './partySkills.js';
export { scaleEnemy, targetsOf, incoming } from './partyEnemy.js';

function unit(m) {
  return {ap:0,shield:0,gauge:0,threat:m.hp?(m.id==='gemchan'?10:30):0,fx:statuses(),focusGuard:false,
    chantUsed:false,charmUsed:false,readyAt:{},refundCount:0,castCount:0,freeCount:0,itemUsed:false,
    commandCount:0,lastSkill:null,heldFor:null,eligibleRound:1,legacy:{}};
}
function enter(s,d,b) {
  const menu=innMenu(s),inn=townEffects(s,'inn');
  let ward=s.postRestShield?inn.postRestFirstCombatShield||0:0,calc=0,focus=false;
  s.postRestShield=false;
  for (const key of ['runBlessing','extraBlessing']) {
    const active=s[key];
    if (!active?.remaining) continue;
    const blessing=menu[active.id];
    ward+=blessing.shield||0; calc+=blessing.calc||0; focus ||= !!blessing.focusProtect;
    if (--active.remaining===0) s[key]=null;
  }
  const welcome=!s.bossWelcomeUsed && inn.bossEntryFocusProtectOncePerRun && ['boss','final'].includes(b.enemy.tier);
  if (welcome) s.bossWelcomeUsed=true;
  for (const m of s.party) {
    const u=b.unit[m.id],st=getEffectiveStats(s,d,m.id);
    if (m.hp) {
      const bonus=revisitBonusPct(s,m);
      if (bonus) b.log.push(`[재탐험] ${d.heroes[m.id].name} 공격 스킬 피해 +${bonus}%`);
      shield(u,st,ward+m.carryShield);
      enterCore(s,d,b,m,st);
      if (m.id==='gemchan') {gain(u,calc+m.carryCalcGauge); u.focusGuard=!!(welcome||focus);}
      if (welcome) m.hp=Math.min(st.maxHp,m.hp+Math.round(st.maxHp*inn.bossEntryHealMaxHpPctOncePerRun/100));
    }
    m.carryShield=m.carryCalcGauge=0;
  }
  b.enemy.shield=s.carryEnemyShield;
  s.carryEnemyShield=0;
}
export function createPartyBattle(s,d,{mobId,kind,opener='none',after,seed,practice=false}) {
  const enemy=scaleEnemy(d,mobId,s.currentFloor,{kind,depth:s.run.graph.depth,contracts:s.activeContracts});
  const mob=d.chasersById[mobId]??d.monstersById[mobId];
  const b={id:after.receiptId+'/fight',seed,round:1,phase:'roundStart',order:[],cursor:0,actor:null,actionSeq:0,
    openerSPD:opener==='ambush'?10:opener==='scout'?-6:0,unit:Object.fromEntries(s.party.map(m=>[m.id,unit(m)])),
    enemy,intent:null,posture:0,threshold:enemy.threshold,pressure:0,resistSeq:null,exposedSeq:null,
    rescueUsed:false,mark:null,teamHoldSeq:null,heldFieldRound:null,randomIndex:{},after,practice,
    legacy:{defended:0,unguarded:0,mist:1,heldAction:null,chaser:mob.holdCounter?createChaser(mob):null},
    log:[],outcome:null};
  s.run.battle=b; s.run.phase='combat';
  if (s.currentFloor==='B9F') b.legacy.axiom=B9F_AXIOMS[Math.floor(battleRng(b,'proc')()*3)].id;
  if (!practice) recordCodexEncounter(s,mobId);
  enter(s,d,b);
  const config=waveFor(d,mob);
  if (config) startWave(effects(s,d,b,'gemchan').ctx,config);
  selectIntent(s,d,b,1);
  advanceUntilInput(s,d);
  return b;
}
function checkOutcome(s,b) {
  if (!s.party.some(m=>m.hp)) b.outcome='loss';
  else if (b.enemy.hp<=0) b.outcome='win';
  if (!b.outcome) return false;
  b.actor=null; b.cursor=3; b.phase='settled';
  for (const entry of b.order) {
    if (entry.status==='acting') entry.status='done';
    if (entry.status==='waiting') Object.assign(entry,{status:'skipped',reason:'resolved'});
  }
  return true;
}

function notifyHit(s,d,b,id,hit,preview) {
  const x=effects(s,d,b,id,preview), {u,m,fire,hurt,st}=x;
  const a=hit.move;
  const dodged=hit.hits.length && roll(b,'hit',hit.dodgeBP,preview);
  if (dodged) fire('onDodge',{intent:a});
  let lost=0,absorbed=0;
  if (!dodged) for (const packet of hit.hits) {
    if (!m.hp) break;
    const block=Math.min(u.shield,packet.absorbed);
    absorbed+=block;
    u.shield-=block;
    if (block && !u.shield) fire('onShieldBreak',{target:'player',amount:block});
    lost+=hurt(packet.incoming-block,'external_attack',block);
  }
  if (m.hp && absorbed) absorbWithCore(s,d,b,x);
  reactToGuard(s,d,b,id,hit,dodged,preview);
  if (!m.hp) return;
  if (lost && id==='gemchan') {
    if (!u.focusGuard) { gain(u,-30); u.fx.disrupted=1; }
    u.focusGuard=false;
  }
  u.legacy.cursed=false;
  if (b.intent.cancelled || a.type==='cancel') return;
  if (lost) {
    const extra=hit.statusBP && roll(b,'status',hit.statusBP,preview)?b.enemy.band.status:null;
    for (const key of ['poison','burn','chill','silence','stun']) {
      const n=Math.max(a[key]>0?a[key]+1:0,extra===key?(['burn','poison'].includes(key)?2:1):0);
      if (n) addCondition(b,id,key,n,st);
    }
    if (a.mpDrain && m.mp) {
      m.mp=Math.max(0,m.mp-Math.ceil(1.25*a.mpDrain));
      if (a.selfShield) enemyShield(b.enemy,a.selfShield);
    }
  }
  if (a.freezeSlot && b.legacy.heldAction!=='thaw' && !st.cryoImmune)
    u.legacy.frozen=m.equippedSkills[preview?0:Math.floor(battleRng(b,'proc')()*4)];
  if (a.silencePlayer) addCondition(b,id,'silence',1,st);
  if (a.tempCurse) u.legacy.cursed=true;
  if (a.type==='frost_gaze' && !dodged && !st.cryoImmune && !u.legacy.enemyGazeInterrupted) u.legacy.apPenaltyNextTurn=1;
}

function enemyAct(s,d,b,preview) {
  const e=b.enemy,i=b.intent,l=b.legacy,a=i.snapshot;
  const ids=targetsOf(s,b);
  const lead=ids[0]??s.party.find(m=>m.hp).id;
  const x=effects(s,d,b,lead,preview);
  if (i.cancelled) {
    Object.assign(b.order[b.cursor],{status:'skipped',reason:'break'});
    b.posture=0;
    for (const m of s.party) if (m.hp) m.mp=Math.min(getEffectiveStats(s,d,m.id).maxMp,m.mp+6);
  }
  // Resolve every packet from the same pre-impact board, even if a counter kills the enemy.
  const packets=(ids.length?ids:[lead]).map(id=>{
    const bonus=getEffectiveStats(s,d,id).enemyCritChanceBonus;
    return [id,incoming(s,d,b,id,bonus>0 && roll(b,'crit',Math.round(10000*bonus),preview))];
  });
  for (const [id,hit] of packets) notifyHit(s,d,b,id,hit,preview);
  e.reflect=false;
  if (!i.cancelled) {
    const move=packets[0][1].move;
    if (move.type==='sever_calc' && !l.chaser && b.unit.gemchan.gauge>=50) b.unit.gemchan.gauge=0;
    if (move.type==='self_destruct') e.hp=0;
    if (move.type==='venoma_bloom' && l.mist>=3) l.mist=1;
    if (move.shield) enemyShield(e,move.shield);
    if (move.reflect) e.reflect=true;
    if (['proto_beam','omega_beam'].includes(a.type) && e.gauge===100) e.gauge=0;
    e.gauge=Math.min(100,e.gauge+(move.bossCalcGain||0));
    if (l.chaser) afterChaserIntent(x.ctx,move);
  }
  if (e.wave) finishWaveTurn(x.ctx);
  if (i.answeredBy || i.cancelled || i.source==='punish') b.pressure=0;
  else if (i.target!=='self') b.pressure=Math.min(2,b.pressure+1);
  for (const u of Object.values(b.unit)) {
    u.shield=Math.floor(u.shield/2);
    if (u.heldFor===i.seq) {u.focusGuard=false;u.heldFor=null;}
    u.legacy.dodgeBP=0;
  }
  b.exposedSeq=b.resistSeq=i.cancelled?i.seq+1:null;
  l.heldAction=null; l.quench=0;
  if (!checkOutcome(s,b)) {
    selectIntent(s,d,b,i.seq+1);
    b.phase='slotEnd';
  }
}

function endRound(s,d,b,preview) {
  const e=b.enemy,f=s.currentFloor,l=b.legacy;
  const core=f==='B10F'?(b.round-1-(l.chaser?.cycleDelay||0))%3+1:0;
  const held=b.heldFieldRound===b.round;
  const lead=s.party.find(m=>m.hp).id;
  const source=effects(s,d,b,s.party[0].hp?'gemchan':lead,preview);
  const rates=enemyDotRates(source.ctx);
  const dots=['poison','burn'].map(k=>Math.round(e[k]*(k==='poison'?4:5)*rates[k]*wavePower(source.combat,'dot')));
  const damage=[];
  for (const m of s.party.filter(m=>m.hp)) {
    const x=effects(s,d,b,m.id,preview), {st,u}=x;
    const fx=u.fx;
    let field=0;
    if (!held && (f==='B2F' || core===1)) addCondition(b,m.id,'poison',s.run.graph.nodes[s.run.current].denseMist?3:2,st);
    if ((f==='B3F' && !(b.round%3)) || core===2) {
      const drain=l.chaser?.held?0:core===2?8:10;
      m.mp=Math.max(0,m.mp-drain);
      if (!held) field=drain;
    }
    if (f==='B4F' && u.legacy.empty>=2) { u.legacy.empty=0;addCondition(b,m.id,'chill',1,st); }
    if (f==='B7F' && !held) addCondition(b,m.id,'burn',1,st);
    const dot=Math.ceil(st.maxHp*15*fx.poison/1000)+Math.ceil(st.maxHp*25*fx.burn/1000);
    damage.push([x,field+(st.plagueFixedDot && fx.poison?1:Math.round(dot*(100-st.dotResistPct)/100))]);
    fx.poison=Math.max(0,fx.poison-1); fx.burn=Math.max(0,fx.burn-2);
    u.threat=Math.floor(u.threat*.75);
  }
  for (const [x,n] of damage) if (n) x.hurt(n,'dot');
  for (const n of dots) if (n && e.hp) source.hit(n,{ignoreShield:true});
  e.poison=Math.max(0,e.poison-1); e.burn=Math.max(0,e.burn-1);
  if (f==='B2F' && !held) l.mist++;
  if (e.passive==='inferno_8turn_race' && !(b.round%2)) {
    e.infernoStacks=Math.min(4,e.infernoStacks+1); e.def=Math.max(0,e.def-6);
  }
  if (e.armorShatteredTurns) e.armorShatteredTurns--;
  if (b.mark?.throughRound<=b.round) b.mark=null;
  if (checkOutcome(s,b)) return;
  if (b.round>=30) {b.outcome='loss';checkOutcome(s,b);return;}
  b.round++; b.phase='roundStart';
}

function slotStart(s,d,b,preview) {
  const slot=b.order[b.cursor];
  b.actor=slot.id;
  if (slot.id==='enemy') {
    slot.status='acting'; b.phase='enemyAct'; return;
  }
  const x=effects(s,d,b,slot.id,preview), {u,m}=x;
  if (!m.hp || u.eligibleRound>b.round) { b.phase='slotEnd';return; }
  if (u.fx.stun) {
    u.fx.stun=0;
    u.fx.stunImmuneThrough=b.round+1;
    Object.assign(slot,{status:'skipped',reason:'stun'});
    b.phase='slotEnd'; return;
  }
  slot.status='acting';
  const l=u.legacy;
  const bonus=Number(!!(l.reservedBonusAp || l.akashicBonusApNextTurn || l.hourglassSavedAp));
  const penalty=(l.apPenaltyNextTurn||0)+Number(!!l.overclockExhaustNextTurn);
  Object.assign(u,{refundCount:0,castCount:0,freeCount:0,itemUsed:false,commandCount:0,ap:Math.max(1,2+bonus-penalty)});
  Object.assign(l,{reservedBonusAp:0,akashicBonusApNextTurn:false,overclockExhaustNextTurn:false,
    apPenaltyNextTurn:0,bladeCritApUsedThisTurn:false,rapierCritApUsedThisTurn:false,magicCastCountThisTurn:0,
    chainFreeReady:false,chainFreeUsedThisTurn:false,paid:false});
  const mp=m.mp;
  x.fire('onTurnStart',{turn:b.round});
  if (b.round===1) m.mp=mp;
  if (slot.spd>b.order.find(entry=>entry.id==='enemy').spd) {
    triggerPartyEngravings(s,d,b,x,'onPartySpeedLead',preview);
  }
  startCoreTurn(s,d,x);
  u.ap=Math.min(3,u.ap);
  b.phase='awaitInput';
}
function slotEnd(s,d,b,preview) {
  const slot=b.order[b.cursor];
  if (slot.status==='acting') {
    if (slot.id!=='enemy') {
      const x=effects(s,d,b,slot.id,preview), {u}=x;
      const l=u.legacy;
      l.empty=u.ap?0:(l.empty||0)+1;
      x.fire('onTurnEnd',{turn:b.round,endingAp:u.ap});
      u.fx.silence=Number(!!l.playerSilenced); l.playerSilenced=false;
      u.fx.disrupted=0; l.frozen=null;
      u.ap=0;
    }
    if (slot.status==='acting') slot.status='done';
  }
  b.actor=null;
  b.phase=++b.cursor===3?'roundEnd':'slotStart';
}
export function advanceUntilInput(s,d,preview=false) {
  const b=s.run.battle;
  while (!checkOutcome(s,b) && b.phase!=='awaitInput') {
    switch (b.phase) {
      case 'roundStart':
        beginRound(s,b,partyStats(s,d));
        if (b.legacy.chaser) beginChaserTurn(effects(s,d,b,'gemchan',preview).combat);
        break;
      case 'slotStart': slotStart(s,d,b,preview); break;
      case 'enemyAct': enemyAct(s,d,b,preview); break;
      case 'slotEnd': slotEnd(s,d,b,preview); break;
      case 'roundEnd': endRound(s,d,b,preview); break;
      default: throw Error('invalid_phase');
    }
  }
  return b;
}
export function nextOrder(s,d) {
  const b=s.run.battle;
  return getOrder(s,b,partyStats(s,d),b.round+1);
}

const confirmations=new WeakMap();
export function cancelConfirmation(s) { confirmations.delete(s); }
export function applyAction(s,d,cmd) {
  const q=quoteAction(s,d,cmd);
  const prior=confirmations.get(s);
  confirmations.delete(s);
  if (!q.ok) return q;
  if (q.confirmationRequired && (prior!==q.confirmKey || cmd.confirmKey!==q.confirmKey)) {
    confirmations.set(s,q.confirmKey);
    return {...fail('confirm_chant'),confirmKey:q.confirmKey};
  }
  const draft=gameSnapshot(s),b=draft.run.battle;
  b.actionSeq++;
  perform(draft,d,b,cmd,q);
  advanceUntilInput(draft,d);
  const result=b.outcome?settleBattle(draft,d):{};
  Object.assign(s,draft);
  return changed(s,{outcome:b.outcome,actionSeq:b.actionSeq,...result});
}

export function preview(s,d,cmd,{details=false}={}) {
  const q=quoteAction(s,d,cmd);
  if (!q.ok) return {valid:false,reason:q.reason};
  const draft=gameSnapshot(s),b=draft.run.battle,i=b.intent;
  const targetBefore=targetsOf(draft,b);
  b.actionSeq++;
  perform(draft,d,b,cmd,q,true);
  const targetAfter=b.enemy.hp && !b.outcome?targetsOf(draft,b):[];
  const incomingByHero={};
  for (const m of draft.party) {
    incomingByHero[m.id]=targetAfter.includes(m.id)?incoming(draft,d,b,m.id):
      {hpBefore:m.hp,hpAfterHit:m.hp,shieldAfter:b.unit[m.id].shield,dodgeBP:0,minLoss:0,maxLoss:0,stunBP:0};
  }
  return {valid:true,reason:null,actor:cmd.actor,target:q.target,cost:q.cost,enemyHpAfter:b.enemy.hp,
    auxHpAfter:b.enemy.wave?.aux??null,postureAfter:b.posture,responds:i.answeredBy===cmd.actor && !s.run.battle.intent.answeredBy,
    cancels:i.cancelled,targetBefore,targetAfter,intentSeq:i.seq,incoming:incomingByHero,nextOrder:nextOrder(draft,d),
    ...(details && {enemyShieldAfter:b.enemy.shield,allies:Object.fromEntries(draft.party.map(m=>{
      const {shield,gauge,threat}=b.unit[m.id];
      return [m.id,{hp:m.hp,mp:m.mp,shield,gauge,threat}];
    }))}),
    confirmationRequired:q.confirmationRequired,includesRoundEnd:false};
}
