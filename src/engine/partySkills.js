import { memberView, member, fail, HEROES } from './party.js';
import { getEffectiveStats } from './stats.js';
import { resolveSkill, gainSkillMastery } from './skillMastery.js';
import { hasGear, hasActiveCursePenalty, healingMultiplier } from './state.js';
import { getEffectiveSkillCost } from './combat.js';
import { bloodChantQuote } from './bloodChant.js';
import { planElementCombo } from './elements.js';
import { convertsMagic, recoveryRate, curse } from './engravingEffects.js';
import { gainFromShields, modifyEngravedHit, postureBonus } from './engravingCombat.js';
import { wavePower, prepareWave, waveHold, waveBreak } from './waves.js';
import { chaserDefense, chaserPower, chaserHold, holdOffChaser } from './chasers.js';
import { effects, roll, shield, posture, addThreat, gain } from './partyEffects.js';
import { scheduleSpeedEffect } from './turnOrder.js';
import { mitigate } from './partyEnemy.js';
import { triggerPartyEngravings, onPartyStrike } from './partyEngravings.js';
import { revisitBonusPct } from './partyGear.js';

export const ITEMS={potion:'potions',mana_potion:'manaPotions',ether_ampoule:'etherAmpoules',
  antidote:'antidotes',chant_elixir:'chantElixirs',unstable_mana_drink:'unstableManaDrinks'};
const attack=sk=>['magic','physical'].includes(sk.kind);
export function commandFor(s,kind,id,target,chant=false) {
  const b=s.run.battle;
  return {battleId:b.id,actor:b.actor,expectedRevision:s.revision,actionSeq:b.actionSeq,kind,id,target,chant};
}
export function quoteAction(s,d,cmd) {
  const b=s.run?.battle;
  if (!b || b.id!==cmd?.battleId || b.actionSeq!==cmd.actionSeq || cmd.expectedRevision!==s.revision) return fail('stale_action');
  const {actor,kind,id,chant}=cmd;
  const m=member(s,actor),u=b.unit[actor];
  if (!m?.hp || b.phase!=='awaitInput' || b.actor!==actor || !u.ap) return fail('wrong_actor');
  const view=memberView(s,actor);
  const cost={ap:0,mp:0,hp:0};
  let target=cmd.target??null, skill=null,confirmKey=null;
  if (chant && (kind!=='cast' || actor!=='gemchan')) return fail('chant_skill');
  switch (kind) {
    case 'cast': {
      const base=d.skillsById[id];
      if (!m.equippedSkills.includes(id) || base?.owner!==actor) return fail('invalid_skill');
      if (u.readyAt[id]>b.round) return fail('cooldown');
      if (u.fx.silence && (chant || base.kind==='magic')) return fail('silenced');
      if (u.legacy.frozen===id) return fail('frozen');
      if ((id==='gp_call' || base.taunt) && (b.intent.cancelled || b.intent.target!=='threat')) return fail('cannot_taunt');
      if (base.target==='ally') {
        if (!member(s,target)?.hp) return fail('invalid_target');
      } else {
        const required=attack(base)?'enemy':actor;
        if (target && target!==required) return fail('invalid_target');
        target=required;
      }
      const c={turn:b.round,enemy:b.enemy,skillsCastThisTurn:u.castCount,chainFreeReady:u.legacy.chainFreeReady,
        lastSkillId:u.lastSkill,b9fAxiom:{id:b.legacy.axiom},bloodChantUses:+u.chantUsed};
      skill=resolveSkill(view,base,c,d);
      const price=getEffectiveSkillCost(view,c,base,d);
      cost.ap=price.ap; cost.mp=price.mp;
      if (!cost.ap && u.freeCount>=2) return fail('free_limit');
      if (chant) {
        const q=bloodChantQuote(view,c,d,base);
        if (!q || q.reason) return fail(q?.reason??'chant_skill');
        cost.mp=0; cost.hp=q.hp;
        if (q.needsConfirmation) confirmKey=[b.id,s.revision,actor,b.actionSeq,id,target,m.hp,q.hp].join('|');
      }
      break;
    }
    case 'item':
      target??=actor;
      if (!member(s,target)?.hp || !Object.hasOwn(ITEMS,id)) return fail('invalid_target');
      if (u.itemUsed || !(s[ITEMS[id]]>0)) return fail('unavailable_item');
      cost.ap=hasGear(view,'flask_alchemist') || id==='unstable_mana_drink'?0:1;
      break;
    case 'rescue':
      if (b.rescueUsed || s.potions<1 || member(s,target)?.life!=='down') return fail('cannot_rescue');
      cost.ap=2;
      break;
    case 'flee':
      if (!b.practice && (b.after?.noFlee || HEROES.some(h=>{
        const v=memberView(s,h);
        return hasActiveCursePenalty(v,d,'taboo_greed') || curse(v,d,'ff_greed_tempo','fleeBlocked');
      }))) return fail('flee_blocked');
      break;
    case 'hold': case 'end': break;
    default: return fail('unknown_command');
  }
  if (cost.ap>u.ap || cost.mp>m.mp) return fail('cost');
  return {ok:true,cost,skill,target,confirmKey,confirmationRequired:!!confirmKey};
}

// Apply each recovery once per cast, independently of the hit count. The same
// helpers run in the draft used by the combat forecast and never revive a KO.
function restoreMana(s,d,ctx,m,amount) {
  if (!m?.hp) return;
  const restored=Math.min(amount,getEffectiveStats(s,d,m.id).maxMp-m.mp);
  m.mp+=restored;
  if (restored) ctx.addLog(ctx.combat,d.heroes[m.id].name+' MP +'+restored);
}

function recoverHp(s,d,ctx,u,m,base) {
  const mult=recoveryRate(memberView(s,m.id),d)*healingMultiplier(s)*(s.currentFloor==='B7F' ? 0.6:1);
  const restored=Math.min(getEffectiveStats(s,d,m.id).maxHp-m.hp,Math.round(base*mult));
  m.hp+=restored;
  addThreat(u,restored/3);
  if (restored) ctx.addLog(ctx.combat,d.heroes[m.id].name+' HP +'+restored);
}

function strike(s,d,b,q,x,combo,clock,preview) {
  const {ctx,combat,st,m,u,fire,hit,hurt}=x, e=b.enemy,sk=q.skill;
  const kind=sk.kind==='magic' && convertsMagic(ctx.state)?'physical':sk.kind;
  const spell=kind==='magic', chant=q.cost.hp>0;
  const mark=b.mark?.kind;
  const breach=(['burst','singularity'].includes(sk.id) || sk.breachMp) && mark==='breach';
  const arcane=(['gp_bash','gp_finish','gp_quake','gp_crush'].includes(sk.id) || sk.convertMark) && mark==='arcane';
  const opts={baseAp:sk.ap,overclock:clock,element:sk.element};
  const bonus=modifyEngravedHit(ctx,st,opts,{isSpell:spell,isTelegraphed:b.intent.heavy},1);
  let base=st.atk*sk.atkRatio+st.def*(sk.defRatio||0);
  base*=1+(sk.calcScaleBonus||0)*u.gauge/100;
  if (sk.partnerShieldRatio && s.party[1].hp) base+=b.unit.gptchan.shield*sk.partnerShieldRatio;
  if (sk.lowHpPct && m.hp*100<=st.maxHp*sk.lowHpPct) base*=1+sk.lowHpBonus;
  const enemySlot=b.order.find(entry=>entry.id==='enemy');
  if (sk.pursuitBonus && (enemySlot.index<b.cursor || b.intent.cancelled)) base*=1+sk.pursuitBonus;
  const gaugeMult=clock?st.overclockMultiplier:spell && u.gauge>=50?1.2:1;
  let mult=bonus.mult*Math.min(2.25,gaugeMult*(chant?1.35:1))*(1+(clock?sk.overclockBonusCalcSplash||0:0));
  if (arcane && sk.id==='gp_finish') mult*=1.4;
  mult*=1+revisitBonusPct(s,m)/100;
  if (s.activeContracts.includes('fatigue')) mult*=d.tacticalRules.repeatPower[Math.min(b.legacy.repeat,d.tacticalRules.repeatPower.length)-1];
  if (b.exposedSeq===b.intent.seq) mult*=e.tier==='pursuer'?1.35:1.5;
  if (spell) {
    mult*=1+(u.legacy.nextMagic||0);
    u.legacy.nextMagic=0;
    if ((s.currentFloor==='B8F' && b.round%2===0) || (s.currentFloor==='B10F' && b.round%3===0)) mult*=.5;
  }
  mult*=wavePower(combat,kind,sk.hits)*chaserPower(combat,opts,kind)*(combo.power||1);
  const critBP=Math.min(9500,st.critBP+Math.round(10000*((combo.crit||0)+(u.legacy.nextCrit||0))));
  u.legacy.nextCrit=0;
  const defense=e.armorShatteredTurns?0:combat.chaser?chaserDefense(combat):e.def;
  const def=Math.round(defense*Math.max(0,1-(breach ? 0.35:0)-(combo.pierce||0)));
  const dodge=e.passive==='even_turn_evasion' && !(b.round%2)?5000:0;
  let landed=false,amount=0,broken=false;
  for (let i=0;i<(sk.hits||1) && e.hp && m.hp;i++) {
    if (spell && e.reflect) { hurt(Math.ceil(base*.5)); break; }
    if (roll(b,'hit',combo.cannotMiss?0:dodge,preview)) continue;
    const critical=bonus.forced || roll(b,'crit',critBP,preview);
    const axiom=b.legacy.axiom==='crit_focus';
    const critMult=critical?st.critMultiplier+(axiom ? 0.3:0):axiom ? 0.8:1;
    const extra=landed?0:(combo.extra||0)+e.poison*(sk.detonateEnemyPoisonRatio||0)*st.atk+u.shield*(sk.shieldDamageRatio||0);
    let damage=mitigate((base+extra)*mult*critMult,def);
    if (e.iceShell>0) {e.iceShell--; damage=1;}
    if (e.passive==='gold_slime_fixed1') damage=1;
    const result=hit(damage,{barrier:sk.barrierMult||1});
    amount+=result.dealt+result.absorbed;
    broken ||= result.broken;
    if (!landed) {
      e.gauge=Math.max(0,e.gauge-(sk.drainEnemyCalc||0));
      e.poison=Math.max(0,e.poison-(combo.consumePoison||0))+Math.round((sk.applyEnemyPoison||0)+(combo.poison||0));
      e.burn+=sk.applyEnemyBurn||0;
      if (combo.consumeChill) e.chill=0;
      if (combo.quench) b.legacy.quench=combo.quench;
    }
    landed=true;
    const event={dealt:result.dealt,isCrit:critical,kind,isFollowUp:false,hitIndex:i,
      isTelegraphed:b.intent.heavy,appliedPoison:sk.applyEnemyPoison||0,critRefundAp:sk.critRefundAp||0};
    fire('onHit',event);
    if (critical) fire('onCrit',event);
  }
  if (!landed) return {landed:false,extra:0};
  b.legacy.lastKind=kind;
  b.legacy.killer=m.id;
  if (m.hp) addThreat(u,amount/4);
  if (combat.chaser) {
    combat.chaser.totals[kind]+=amount;
    combat.chaser.lastPower=amount;
    combat.chaser.strikes++;
  }
  if (arcane || breach) b.mark=null;
  if (sk.id==='blade' && broken) scheduleSpeedEffect(b,'enemy','slow');
  if (sk.id==='gp_bash') {
    if (arcane) scheduleSpeedEffect(b,'enemy','slow');
    m.mp=Math.min(st.maxMp,m.mp+3);
  }
  if (arcane && sk.id==='gp_finish' && s.party[0].hp) gain(b.unit.gemchan,15);
  if (sk.partnerMp && m.hp) restoreMana(s,d,ctx,s.party.find(ally=>ally!==m),sk.partnerMp);
  if (breach && sk.breachMp) for (const ally of s.party) restoreMana(s,d,ctx,ally,sk.breachMp);
  if (sk.threatOnHit && m.hp) addThreat(u,sk.threatOnHit);
  if (sk.id==='gp_quake' || sk.slowOnHit) scheduleSpeedEffect(b,'enemy','slow');
  if (['bolt','chain_mark'].includes(sk.id) || sk.markOnHit) b.mark={kind:sk.markOnHit||'arcane',throughRound:b.round+1};
  if (sk.id==='gp_bash' || (arcane && (['gp_quake','gp_crush'].includes(sk.id) || sk.convertMark))) {
    b.mark={kind:'breach',throughRound:b.round+1};
  }
  if (sk.openingPoise && b.cursor<enemySlot.index) return {landed,extra:sk.openingPoise};
  if (arcane && sk.id==='gp_crush') return {landed,extra:14};
  return {landed,extra:breach?12:arcane && sk.id==='gp_bash'?10:0};
}

function cast(s,d,b,q,x,preview) {
  const {ctx,combat,m,u,fire,hurt,st}=x,sk=q.skill;
  const l=b.legacy,i=b.intent, chant=!!q.cost.hp, clock=u.gauge===100 && sk.canOverclock;
  const combo=m.id==='gptchan'?{}:planElementCombo(combat,d,sk,st,chant?d.stage9Pack.bloodChant.amplification:null)??{};
  m.mp-=q.cost.mp;
  u.castCount++;
  if (sk.cd) u.readyAt[sk.id]=b.round+1+sk.cd;
  Object.assign(u.legacy,{paid:!!q.cost.ap && !chant,refunded:false,currentCastId:b.actionSeq});
  if (!q.cost.ap) {u.freeCount++;u.legacy.chainFreeReady=false;u.legacy.chainFreeUsedThisTurn=true;}
  if (chant) {u.chantUsed=true;hurt(q.cost.hp,'self_curse');}
  fire('onSkillCast',{skill:sk,mpSpent:q.cost.mp,apPaid:q.cost.ap,isOverclock:clock});
  if (!m.hp) return;
  const previousMark=b.mark?.kind;
  let landed=true,extra=0;
  const role=sk.kind==='magic' && sk.ap>=2?'burst':sk.kind;
  const token=m.id+'/'+sk.id;
  l.repeat=attack(sk)?(l.lastAttack===token?l.repeat+1:1):0;
  l.lastAttack=attack(sk)?token:null;
  l.lastAP=sk.ap;
  if (attack(sk)) ({landed,extra}=strike(s,d,b,q,x,combo,clock,preview));
  if (sk.kind==='defense') {
    l.guarded=true;
    const partner=b.unit[m.id==='gemchan'?'gptchan':'gemchan'];
    const oldShield=partner.shield,oldTaunt=i.tauntBy;
    const target=b.unit[q.target];
    const raw=(st.atk*sk.shieldAtkRatio+st.def*sk.shieldDefRatio)*(combo.shield||1)*(l.axiom==='transparent_guard'?1.25:1);
    const charged=sk.id==='charged_veil' && u.gauge>=50;
    const points=gainFromShields(ctx.state,d,Math.round(raw*(charged?1.5:1)));
    const recipient=member(s,q.target),targetStats=getEffectiveStats(s,d,q.target);
    const ward=(ally,stats)=>shield(b.unit[ally.id],stats,
      sk.lowHpPct && ally.hp*100<=stats.maxHp*sk.lowHpPct ? points*(1+sk.lowHpBonus) : points);
    let total=ward(recipient,targetStats);
    if (sk.partyWard) for (const ally of s.party) {
      if (ally.hp && ally!==recipient) total+=ward(ally,getEffectiveStats(s,d,ally.id));
    }
    if (sk.healPct && (!sk.healBelowPct || recipient.hp*100<=targetStats.maxHp*sk.healBelowPct)) {
      recoverHp(s,d,ctx,u,recipient,targetStats.maxHp*sk.healPct/100);
    }
    if (sk.partnerMp && recipient!==m) restoreMana(s,d,ctx,recipient,sk.partnerMp);
    for (const status of sk.cleanse??[]) target.fx[status]=0;
    if (sk.heavyPoise && i.heavy) extra=sk.heavyPoise;
    if (sk.id==='gp_wall' && m.id!==q.target) total+=shield(u,st,points*.4);
    if (sk.id==='gp_call' || sk.taunt) {addThreat(u,60); i.tauntBy=m.id;}
    if (sk.counterDefRatio) u.legacy.counterSeq=i.seq;
    if (sk.id==='gp_absorb') {
      recipient.mp=Math.min(targetStats.maxMp,recipient.mp+Math.min(5,Math.floor(total/5)));
    }
    if (sk.id==='gp_regroup') {
      for (const unit of Object.values(b.unit)) Object.assign(unit.fx,{poison:0,burn:0});
    }
    if (sk.id==='gp_link' && member(s,'gemchan').hp) {
      total+=shield(b.unit.gemchan,getEffectiveStats(s,d,'gemchan'),points*.7);
    }
    if (sk.id==='haste_formula') scheduleSpeedEffect(b,q.target,'haste');
    if (sk.id==='charged_veil') u.focusGuard=true;
    if (sk.guardFocus) target.focusGuard=true;
    addThreat(u,total/5);
    if (partner.shield>oldShield) triggerPartyEngravings(s,d,b,x,'onPartyBarrier',preview);
    if (!oldTaunt && i.tauntBy===m.id && !i.cancelled && i.target==='threat') {
      triggerPartyEngravings(s,d,b,x,'onPartyTaunt',preview);
    }
  }
  const reply=landed && !i.cancelled && !i.answeredBy && role===i.answer;
  if (reply) i.answeredBy=m.id;
  if (landed) {
    const points=(attack(sk)?5*sk.ap:0)+(sk.extraPoise||0)+extra+(reply?27:0);
    posture(b,Math.round(points*(combo.posture||1)*(chant?1.3:1)*postureBonus(ctx.state,d,i.heavy)));
    if (i.cancelled && b.enemy.wave) waveBreak(ctx);
  }
  if (m.hp) {
    if (sk.nextCritBonus) u.legacy.nextCrit=sk.nextCritBonus;
    if (sk.nextMagicBonus) u.legacy.nextMagic=sk.nextMagicBonus;
    if (sk.nextTurnBonusAp) u.legacy.reservedBonusAp=1;
    if (sk.cleansePoison) u.fx.poison=0;
    if (sk.cleanseChill) u.fx.chill=0;
    if (combo.nextDodge) u.legacy.dodgeBP=Math.round(10000*combo.nextDodge);
    m.mp=Math.min(st.maxMp,m.mp+(sk.mpRestore||0));
    if (m.id==='gemchan') {
      if (clock) u.gauge=0;
      else gain(u,Math.floor(sk.calcGain/(u.fx.disrupted?2:1)));
      gain(u,(chant?15:0)+(combo.calc||0));
    }
    u.lastSkill=sk.id;
    combat.lastComboId=combo.id??null;
  }
  if (landed && attack(sk)) onPartyStrike(s,d,b,x,previousMark,preview);
  gainSkillMastery(ctx.state,sk,combat);
}

function hold(s,b,x) {
  const {u,m,combat,ctx,st}=x;
  u.focusGuard=true; u.heldFor=b.intent.seq;
  b.intent.heldBy.push(m.id);
  if (s.currentFloor==='B8F' && u.gauge>=20 && b.intent.snapshot.type==='sever_calc') {
    u.gauge-=20; shield(u,st,20);
  }
  if (b.teamHoldSeq===b.intent.seq) return;
  b.teamHoldSeq=b.intent.seq; b.heldFieldRound=b.round;
  if (combat.chaser) {
    const a=chaserHold(combat);
    combat.heldAction=a.id; holdOffChaser(combat,a);
  } else if (combat.wave && waveHold(combat)) {
    const a=waveHold(combat);
    combat.heldAction=a.id; prepareWave(ctx,a);
  } else combat.heldAction=({B4F:'thaw',B5F:'deflect',B7F:'exhaust'})[s.currentFloor]??'focus';
  if (s.currentFloor==='B7F') b.enemy.infernoStacks=Math.max(0,b.enemy.infernoStacks-1);
}

export function perform(s,d,b,cmd,q,preview=false) {
  const x=effects(s,d,b,cmd.actor,preview),u=x.u;
  u.commandCount++;
  u.ap-=q.cost.ap;
  if (cmd.kind==='cast') cast(s,d,b,q,x,preview);
  else if (cmd.kind==='hold') hold(s,b,x);
  else if (cmd.kind==='flee') b.outcome='flee';
  else if (cmd.kind==='rescue' || cmd.kind==='item') {
    const t=effects(s,d,b,q.target,preview),m=t.m;
    if (cmd.kind==='rescue') {
      s.potions--; b.rescueUsed=true;
      m.life='up'; m.hp=Math.ceil(t.st.maxHp/4); t.u.eligibleRound=b.round+1;
      Object.assign(b.order.find(e=>e.id===m.id),{status:'skipped',reason:'revived'});
    } else {
      u.itemUsed=true; s[ITEMS[cmd.id]]--;
      if (cmd.id==='potion') {
        const mult=recoveryRate(t.ctx.state,d)*healingMultiplier(s)*(s.currentFloor==='B7F' ? 0.6:1);
        const n=Math.min(t.st.maxHp-m.hp,Math.round(35*mult));
        m.hp+=n; addThreat(u,n/3);
      }
      const mp={mana_potion:20,ether_ampoule:38,unstable_mana_drink:30}[cmd.id];
      if (mp) m.mp=Math.min(t.st.maxMp,m.mp+mp);
      if (cmd.id==='antidote') Object.assign(t.u.fx,{poison:0,burn:0,chill:0,stun:0,silence:0});
      if (cmd.id==='chant_elixir') t.u.legacy.chantElixirTurns=(t.u.legacy.chantElixirTurns||0)+3;
      if (cmd.id==='unstable_mana_drink') {
        if (m.id==='gemchan') gain(t.u,20);
        t.hurt(6,'self_curse');
      }
    }
  }
  if (['hold','end','rescue'].includes(cmd.kind) || !u.ap || u.commandCount>=8) b.phase='slotEnd';
}
