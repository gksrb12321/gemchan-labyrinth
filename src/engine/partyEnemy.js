import { scheduleSpeedEffect } from './turnOrder.js';
import { responseForMove } from './tactics.js';
import { getAxiomPhase, getOmegaPhase } from './combat.js';
import { waveAttacks, waveIntent, CORE } from './waves.js';
import { chaserIntent, chaserIncoming } from './chasers.js';
import { hasGear } from './state.js';
import { member, memberView } from './party.js';
import { getEffectiveStats } from './stats.js';

export const statuses=()=>({poison:0,burn:0,chill:0,stun:0,stunImmuneThrough:0,
  silence:0,disrupted:0,nextSlow:false,nextHaste:false});
export const partyStats=(s,d)=>Object.fromEntries(s.party.map(m=>[m.id,getEffectiveStats(s,d,m.id)]));
export const mitigate=(raw,def)=>raw<=0?0:Math.max(1,Math.round(raw*100/(100+2*Math.max(-40,def))));
const kinds={'정예':'elite','수문장':'boss','최종 보스':'final','추격자':'pursuer'};
const pct=(n,bp)=>Math.round(n*bp/10000);
// Stage 10's two heroes can survive a solo detonation and win by doing
// nothing. Keep the warning and response type, but discharge the core in place.
// Work on copies only. Reactions may also contain a copied countdown attack.
function tuneMove(source,minPower,charging=false) {
  const move={...source};
  if (!minPower) return move;
  move.label=move.label.replace(/\s*(?:（[^）]*）|\([^)]*\)|\[[^\]]*\])/g,'').trim();
  if (move.type==='self_destruct') {
    move.type='heavy';
    move.label=source.label.includes('코어')?'코어 방전':'심지 폭발';
  }
  if (move.dmg || charging) {
    if (!move.dmg) move.label+=' · 타격';
    move.dmg=Math.max(move.dmg||0,minPower);
  }
  return move;
}
export function scaleEnemy(data,mobId,floorId,{kind,depth=1,contracts=[]}={}) {
  const mob=data.monstersById[mobId]??data.chasersById[mobId];
  const i=data.floorOrder.indexOf(floorId);
  if (!mob?.pattern || i<0) throw Error('invalid_enemy');
  const promoted=kind==='elite' && mob.tier==='일반';
  const lesser=kind==='battle' && floorId==='EX' && mobId==='ex_rift_stalker';
  const tier=kind==='pursuer'?'pursuer':promoted?'elite':lesser?'normal':kinds[mob.tier]??'normal';
  const rules=data.enemyRules;
  const t=rules.tiers[tier],band=rules.bands[Math.floor(i/3)];
  // Local modifiers keep EX, pursuers and later floors on their original curves.
  const group=rules.encounters?.[floorId]?.[tier];
  const tuning={...group,...group?.variants?.[mobId]};
  const ex=floorId==='EX'?100+18*(depth-1):100;
  const base=Math.round(mob.maxHp*(promoted?1.75:lesser ? 0.65:1));
  const maxHp=Math.round(base*((tuning.hpBP??10000)/10000)*t.hp*band.hp*ex*(contracts.includes('fortified')?125:100)/1e12);
  const reward=n=>Math.round((n??0)*(promoted?1.5:lesser ? 0.6:1));
  const atkFactor=(tuning.atkBP??10000)/10000*t.atk*band.atk*ex*(contracts.includes('fury')?115:100)/1e12*(promoted?1.15:lesser ? 0.8:1);
  const pattern=mob.pattern.map(m=>tuneMove(m,tuning.minPower,true));
  return {id:mobId,mobId,name:mob.name,tier,sourceTier:promoted?'정예':lesser?'일반':mob.tier,
    maxHp,hp:maxHp,def:mob.def+(promoted?4:0),agi:rules.agi[i]+t.agi,shield:0,gauge:0,
    flatSPD:tuning.spd??0,atkFactor,shieldBP:t.shield,period:t.period,band:{...band},threshold:Math.max(t.poise,Math.round((mob.poise??0)*1.4))+band.poise+(tuning.poise??0),
    exp:reward(mob.exp),gold:reward(mob.gold),shards:reward(mob.shards),
    minPower:tuning.minPower??0,pattern,patternCursor:0,reactionReady:{},wave:null,fx:statuses(),
    passive:mob.passive??null,reflect:false,iceShell:mob.shellHits??0,poison:0,burn:0,chill:0,infernoStacks:0};
}

function reactionIndex(s,d,b,seq,reactions) {
  const {enemy:e,unit,legacy:l}=b;
  const gem=s.party[0];
  const conditions={
    low_hp:e.hp*100<=40*e.maxHp,low_mp:gem.hp && gem.mp*4<=getEffectiveStats(s,d,'gemchan').maxMp,
    high_calc:gem.hp && unit.gemchan.gauge>=70,poisoned:s.party.some(m=>m.hp && unit[m.id].fx.poison),
    repeat:l.repeat>=2,unguarded:l.unguarded>=2,turtling:l.defended>=2,
    magic_last:l.lastKind==='magic',physical_last:l.lastKind==='physical',after_break:b.exposedSeq===seq,
  };
  return reactions.findIndex((r,i)=>conditions[r.when] && seq>=(e.reactionReady[i]??1));
}
export function selectIntent(s,d,b,seq) {
  const e=b.enemy,l=b.legacy;
  if (seq>1) {
    l.defended=l.guarded?l.defended+1:0;
    l.unguarded=l.guarded?0:l.unguarded+1;
  }
  const reactions=d.monstersById[e.id]?.reactions??[];
  const reaction=reactionIndex(s,d,b,seq,reactions);
  let source,moveId,move;
  if (b.pressure===2) {
    const max=Math.max(...e.pattern.map(m=>m.dmg||0)) || 15+3*(1+d.floorOrder.indexOf(s.currentFloor));
    move={type:'punish',label:'붕괴 처형',dmg:max*1.6,answer:'defense'};
    source='punish'; moveId=e.id+'/punish';
  } else if (reaction>=0) {
    const r=reactions[reaction];
    move=tuneMove(r.intent,e.minPower); source='reaction'; moveId=e.id+'/reaction/'+reaction;
    e.reactionReady[reaction]=seq+r.cooldown+1;
  } else {
    const i=e.patternCursor++%e.pattern.length;
    move=e.pattern[i]; source='pattern'; moveId=e.id+'/pattern/'+i;
  }
  l.guarded=false; l.lastKind=null; l.repeat=0; l.lastAttack=null;
  const attack=move.dmg>0 || move.perPoisonDmg>0;
  const boosted=source!=='punish' && attack && seq%e.period===0;
  const area=boosted && e.tier!=='normal' && seq%(2*e.period)===0;
  const heavy=!!(boosted || move.type==='heavy' || move.dmg>=35);
  const pierceBP=source==='punish'?5000:move.pierceShield?10000:boosted?2500:0;
  b.intent={seq,source,moveId,answer:responseForMove(move,e.reflect || move.reflect),
    target:area?'all':attack?'threat':'self',speedMod:source==='punish'?-8:boosted?-6:heavy?-4:0,
    heavy,answeredBy:null,cancelled:false,tauntBy:null,heldBy:[],
    snapshot:{...move,boosted,pierceBP,displayName:move.label.replace(/\s*[（(][^）)]*[）)]/g,'').trim()}};
}
export function targetsOf(s,b) {
  const {intent:i}=b;
  const live=s.party.filter(m=>m.hp).map(m=>m.id);
  if (i.target==='all') return live;
  if (i.target==='self' || !live.length) return [];
  if (live.includes(i.tauntBy)) return [i.tauntBy];
  return [live.reduce((a,v)=>b.unit[a].threat>b.unit[v].threat?a:v)];
}
export function splitHit(hp,shield,incoming,pierceBP) {
  const bypass=Math.floor(incoming*pierceBP/10000);
  const absorbed=Math.min(shield,incoming-bypass);
  return {incoming,bypass,absorbed,hpLoss:Math.min(hp,incoming-absorbed),shieldAfter:shield-absorbed};
}
export function waveView(b) {
  return {wave:b.enemy.wave,enemy:b.enemy,turn:b.round,heldAction:b.legacy.heldAction,
    chaser:b.legacy.chaser,calcGauge:b.unit.gemchan.gauge};
}

export function incoming(s,d,b,id,crit=false) {
  const e=b.enemy,i=b.intent,unit=b.unit[id],m=member(s,id);
  const st=getEffectiveStats(s,d,id),c=waveView(b);
  const a=chaserIntent(c,waveIntent(c,i.snapshot));
  const {type}=a;
  let raw=a.dmg||0;
  if (type==='poison_detonate') raw+=unit.fx.poison*(a.perPoisonDmg||6);
  if (type==='venoma_bloom' && b.legacy.mist>=3) raw=a.bloomDmg||78;
  if (['proto_beam','omega_beam'].includes(type) && e.gauge===100) raw=a.overclockDmg||68;
  if (c.chaser) raw=chaserIncoming(m,{...c,playerPoison:unit.fx.poison},a,raw);
  else if (type==='copy_counter') raw+=10*(b.legacy.lastAP||1);
  else if (type==='sever_calc' && c.calcGauge>=50) raw+=Math.round(c.calcGauge/2);
  let pierceBP=i.snapshot.pierceBP;
  if (type==='gravity_strike' && b.round%2 || type==='axiom_judgment' && getAxiomPhase(e)===2 || a.pierceShield) pierceBP=10000;
  if (i.source==='punish' && i.answeredBy) pierceBP=0;
  if (c.heldAction==='deflect') pierceBP=Math.floor(pierceBP/2);
  let enrage=1+Math.min(1,.15*Math.max(0,b.round-e.band.enrage+1));
  if (e.passive==='inferno_8turn_race' && b.round>=11) {raw=120; enrage=1;}
  else raw*=1+e.infernoStacks*.15;
  if (getOmegaPhase(e)===3) raw*=1+st.activeCurses*.15;
  if (s.currentFloor==='B6F') raw*=1+st.activeCurses*.1;
  if (e.passive==='curse_scaling_atk') raw*=1+st.activeCurses*.2;
  if (e.passive==='overseer_surge' && e.shield) raw*=1.3;
  if (e.passive==='chimera_berserk' && e.hp<=e.maxHp*.4) raw*=1.75;
  const ratio=e.atkFactor*enrage*(a.boosted?1.25:1)*(i.target==='all' ? 0.7:1)*
    (i.answeredBy ? 0.6:1)*(i.tauntBy===id && i.target==='threat' ? 0.75:1)*(1-(b.legacy.quench||0))*(crit?1.5:1);
  const packets=waveAttacks(c,i.cancelled?0:raw,[]);
  const noDodge=type==='gravity_strike' && !(b.round%2) || e.wave?.id===CORE && e.wave.countdown===1;
  const dodgeBP=noDodge?0:Math.min(4500,(st.dodgeBP+(unit.legacy.dodgeBP||0))*(s.currentFloor==='B5F' && b.round%2===0?2:1));
  const cap=hasGear(memberView(s,id),'robe_scales')?Math.round(st.maxHp*.35):Infinity;
  let hp=m.hp,shield=unit.shield;
  const hits=[];
  for (const packet of packets) {
    if (!hp) break;
    const taken=st.dmgTakenMult+(b.legacy.axiom==='transparent_guard' && !shield ? 0.15:0)+(unit.legacy.cursed ? 0.2:0);
    const damage=Math.min(cap,mitigate(packet*ratio*taken,st.def));
    const hit=splitHit(hp,shield,damage,pierceBP);
    hp-=hit.hpLoss; shield=hit.shieldAfter; hits.push(hit);
  }
  const immune=e.band.status==='chill' && st.cryoImmune || e.band.status==='silence' && st.silenceImmune;
  const statusBP=i.heavy && !i.cancelled && hp<m.hp && !immune?
    Math.max(0,e.band.statusBP-(unit.legacy.statusResistBP||0)-(i.answeredBy?2000:0)):0;
  return {hits,move:a,hpBefore:m.hp,hpAfterHit:hp,shieldAfter:shield,dodgeBP,pierceBP,
    statusBP,stunBP:e.band.status==='chill' && unit.fx.chill>=2?statusBP:0,
    minLoss:dodgeBP?0:m.hp-hp,maxLoss:m.hp-hp};
}

export function addCondition(b,id,key,n,st) {
  const fx=b.unit[id].fx;
  if (key==='chill' && !st.cryoImmune) {
    scheduleSpeedEffect(b,id,'slow'); fx.chill+=n;
    if (fx.chill>=3) {fx.chill=0; addCondition(b,id,'stun',1,st);}
  }
  if (key==='stun' && b.round>fx.stunImmuneThrough) fx.stun=1;
  if (key==='silence' && !st.silenceImmune) fx.silence=1;
  if (key==='poison' || key==='burn') fx[key]=Math.min(key==='poison'?8:6,fx[key]+n);
}

export function enemyShield(e,n) { e.shield+=pct(n,e.shieldBP); }
