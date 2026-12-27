/** Adapters for R1 equipment, engraving and wave effects. Only JSON values survive a command. */
import { EventBus, MAX_TRIGGER_DEPTH } from './eventBus.js';
import { registerCombatHooks } from './engravingHooks.js';
import { damageTarget, waveBreak, NEXT } from './waves.js';
import { member, memberView } from './party.js';
import { stream } from './nodeGraph.js';
import { statuses, mitigate, addCondition, selectIntent } from './partyEnemy.js';
import { getEffectiveStats } from './stats.js';

export function battleRng(b,kind) {
  const rng=stream(b.seed,'battle',b.id,kind);
  const used=b.randomIndex[kind]??0;
  for (let n=0;n<used;n++) rng();
  return ()=>{b.randomIndex[kind]=(b.randomIndex[kind]??0)+1;return rng();};
}
export function roll(b,kind,bp,preview) {
  return preview ? bp>=10000 : Math.floor(battleRng(b,kind)()*10000)<bp;
}
export function shield(u,st,n) {
  const before=u.shield;
  u.shield=Math.min(Math.floor(st.maxHp*.6),before+Math.round(n));
  return u.shield-before;
}
export const addThreat=(u,n)=>{u.threat=Math.min(999,u.threat+Math.ceil(n));};
export const gain=(u,n)=>{u.gauge=Math.max(0,Math.min(100,u.gauge+n));};

export function down(s,b,id) {
  const m=member(s,id),u=b.unit[id];
  if (m.hp>0 || m.life==='down') return;
  m.life='down';
  Object.assign(u,{ap:0,shield:0,gauge:0,threat:0,fx:statuses(),focusGuard:false,heldFor:null,legacy:{}});
  if (b.intent.tauntBy===id) b.intent.tauntBy=null;
  const slot=b.order.find(e=>e.id===id);
  if (slot) Object.assign(slot,{status:'down',reason:'ko'});
}
export function posture(b,n) {
  if (b.intent.cancelled) return;
  const cap=b.threshold-Number(b.resistSeq===b.intent.seq);
  b.posture=Math.min(cap,b.posture+n);
  if (b.posture>=b.threshold) b.intent.cancelled=true;
}
function bind(obj,key,target,field) {
  Object.defineProperty(obj,key,{get:()=>target[field],set:v=>{target[field]=v;}});
}
// The combat facade never owns another HP, gauge or shield balance.
export function effects(s,d,b,id,preview=false) {
  const m=member(s,id), u=b.unit[id], e=b.enemy, l=b.legacy;
  const st=getEffectiveStats(s,d,id);
  const state=memberView(s,id);
  const bus=new EventBus();
  const enemy=new Proxy(e,{
    get:(o,k)=>k==='calcGauge'?o.gauge:o[k],
    set(o,k,v) {o[k==='calcGauge'?'gauge':k]=v; return true;},
  });
  const tactics={threshold:b.threshold,move:b.intent?.snapshot,exposed:b.exposedSeq===b.intent?.seq};
  Object.defineProperty(tactics,'posture',{get:()=>b.posture,set:n=>posture(b,n-b.posture)});
  const c={enemy,tactics,turn:b.round,mobId:e.id,floorId:s.currentFloor,contracts:s.activeContracts,
    chaser:l.chaser,b9fAxiom:{id:l.axiom},reservoirFieldActive:s.currentFloor==='B6F',
    furnaceFieldActive:s.currentFloor==='B7F',practice:!!b.practice};
  for (const [k,v] of Object.entries({shield:'shield',ap:'ap',guardFocus:'focusGuard',
    charmReviveUsed:'charmUsed',skillsCastThisTurn:'castCount',lastSkillId:'lastSkill'})) bind(c,k,u,v);
  for (const [k,v] of Object.entries({playerPoison:'poison',playerBurn:'burn',playerChill:'chill'})) bind(c,k,u.fx,v);
  bind(c,'wave',e,'wave');
  bind(c,'heldAction',l,'heldAction');
  bind(c,'calcGauge',u,'gauge');
  const combat=new Proxy(c,{
    get:(o,k)=>k in o?o[k]:u.legacy[k],
    set(o,k,v) {if (k in o) o[k]=v; else u.legacy[k]=v; return true;},
  });
  const ctx={state,data:d,combat,bus,emitGem(){},addLog(_,msg){
    b.log.push(msg);
    if (b.log.length>40) b.log.shift();
  },rng:()=>preview ? 0.999999:battleRng(b,'proc')()};
  const fire=(name,fields={},depth=0)=>{
    bus.emit(name,{ctx,...fields},depth);
    if (id==='gptchan') u.gauge=0;
    u.shield=Math.min(u.shield,Math.floor(.6*st.maxHp));
    u.fx.poison=Math.min(8,u.fx.poison);
    u.fx.burn=Math.min(6,u.fx.burn);
  };
  function hurt(amount,source='external_attack',blocked=0,depth=0) {
    if (!m.hp || depth>MAX_TRIGGER_DEPTH) return 0;
    const loss=Math.min(m.hp,amount);
    m.hp-=loss;
    fire('onTakeDamage',{amount:loss,blocked,sourceType:source},depth+1);
    if (source==='self_curse') fire('onSelfDamage',{amount:loss,sourceType:source},depth+1);
    down(s,b,id);
    return loss;
  }
  function hit(amount,{barrier=1,ignoreShield=false}={}) {
    const before=e.shield, stage=e.wave?.stage;
    const absorbed=ignoreShield || e.wave?.aux?0:Math.min(e.shield,Math.round(amount*barrier));
    e.shield-=absorbed;
    const dealt=damageTarget(ctx,Math.max(0,amount-Math.ceil(absorbed/barrier)));
    if (e.wave?.stage!==stage) {
      b.mark=null;
      if (e.wave.id===NEXT) {
        e.patternCursor=0;
        selectIntent(s,d,b,b.intent.seq);
      }
    }
    if (before && !e.shield) fire('onShieldBreak',{target:'enemy',amount:absorbed});
    if (b.intent.cancelled && e.wave) waveBreak(ctx);
    return {dealt,absorbed,broken:before>0 && !e.shield};
  }
  registerCombatHooks(bus,{
    applyPlayerDamage(_,raw,source,depth) {
      const amount=source==='external_attack'?mitigate(raw*st.dmgTakenMult,st.def):raw;
      const block=source==='external_attack'?Math.min(amount,u.shield):0;
      u.shield-=block;
      return hurt(amount-block,source,block,depth);
    },
    dealEnemyDamage(_,raw,opts={},depth=0) {
      if (depth>MAX_TRIGGER_DEPTH || !e.hp) return 0;
      return hit(opts.ignoreDef?raw:mitigate(raw,e.def)).dealt;
    },
    grantBonusAp() {
      if (u.legacy.paid && !u.legacy.refunded && u.refundCount<2 && u.ap<3 && m.hp) {
        u.refundCount++; u.ap++; u.legacy.refunded=true;
        return 1;
      }
      return 0;
    },
    addPlayerChill:(_,n)=>addCondition(b,id,'chill',n,st),recordPreviewEffect(){},
  });
  return {ctx,st,m,u,combat,fire,hurt,hit};
}
