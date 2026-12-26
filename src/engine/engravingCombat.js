// The preview uses these exact routines and the same event listeners as live combat.
import { findEquippedEngraving, getAllEquippedEngravings, hasGear, healingMultiplier } from './state.js';
import { benefit, curse } from './engravingEffects.js';
import { getEffectiveStats } from './stats.js';

function lookup(state, data) {
  const instances = new Map();
  for (const e of getAllEquippedEngravings(state)) if (!instances.has(e.id)) instances.set(e.id,e);
  return (id, key) => benefit(data, instances.get(id), key);
}

export function modifyEngravedHit(ctx, st, opts, hit, mult) {
  const {state, combat, data} = ctx;
  const get = lookup(state,data);
  const pct = (id,key) => get(id,key) / 100;
  const bad = (id,key) => curse(state,data,id,key) / 100;
  if (opts.overclock) mult += pct('runaway_chant','overclockDmgPct') + pct('mut_infinite_core','overclockDmgPct');
  if (combat.reservoirFieldActive) mult += st.activeCurses * 0.1;
  if (hit.isSpell) mult += pct('overload','spellDmgPct') + pct('mut_perpetual','spellDmgPct') + pct('ff_crimson_overclock','spellDmgPct');
  mult += st.activeCurses * (pct('taboo_greed','dmgPctPerCurse') + pct('ff_greed_tempo','dmgPctPerCurse'));
  if (hasGear(state,'necklace_taboo')) mult += st.activeCurses * 0.12;
  mult += pct('glass_cannon','allDmgPct');
  if (opts.baseAp >= 2 && !opts.isFollowUp)
    mult += pct('mana_compress','ap2SkillDmgPct') + pct('ff_mana_singularity','ap2SkillDmgPct');
  if (combat.skillsCastThisTurn === 3 && combat.chainFreeUsedThisTurn && !opts.isFollowUp)
    mult += pct('mad_chain','thirdSkillDmgBonusPct');

  const ratio = combat.enemy.hp / combat.enemy.maxHp;
  if (ratio <= 0.4) mult += pct('executioner_verdict','lowHpEnemyDmgPct');
  if (ratio >= 0.8 && bad('executioner_verdict','highHpEnemyDmgPenaltyPct'))
    mult = Math.max(0.4, mult - bad('executioner_verdict','highHpEnemyDmgPenaltyPct'));
  const glass = 'ff_execution_glass';
  if (get(glass,'allDmgPct')) {
    const extra = ratio <= pct(glass,'enemyBelowHpPct') ? pct(glass,'executeBonusDmgPct') : 0;
    mult += Math.min(pct(glass,'additiveCapPct'),pct(glass,'allDmgPct') + extra);
    if (ratio >= bad(glass,'enemyAboveHpPct')) mult -= bad(glass,'openingDmgPenaltyPct');
  }

  if (combat.turn <= 2) mult += Math.max(pct('blitz_tempo','turn1to2DmgPct'),pct('mut_akashic_accel','turn1to2DmgPct'))
    + pct('ff_greed_tempo','turn1to2DmgPct');
  const hp = state.hp / st.maxHp;
  if (get('deaths_edge','thresholdHpPct') && hp <= pct('deaths_edge','thresholdHpPct')) mult *= get('deaths_edge','finalDmgMult');
  mult *= 1 + Math.max(0, 1 - hp) * get('mut_zero_point','perMissingHpPct');
  const debuffs = combat.playerPoison + combat.playerBurn + combat.playerChill;
  if (debuffs > 0) mult += Math.min(pct('status_converter','maxDmgPct'), debuffs * pct('status_converter','dmgPctPerDebuff'));

  if (!opts.isFollowUp) {
    const hitLoss = bad('toxin_inject','directHitPenaltyPct') + bad('ff_plague_pyre','directHitDmgPenaltyPct');
    if (hitLoss) mult = Math.max(0.35, mult - hitLoss);
    if (!hit.isTelegraphed) {
      const normalLoss = bad('weakness_sight','normalTurnDmgPenaltyPct') + bad('ff_abyssal_aegis','normalTurnDmgPenaltyPct');
      if (normalLoss) mult = Math.max(0.4, mult - normalLoss);
    }
  }
  if (hp <= pct('ff_martyr_circuit','thresholdHpPct')) mult *= 1 + pct('ff_martyr_circuit','finalDmgPct');
  const forced = hit.isTelegraphed && (get('weakness_sight','telegraphedCritGuaranteed') || get('ff_abyssal_aegis','telegraphedForcedCrit'));
  return { mult, forced };
}

export function postureBonus(state,data,telegraphed) {
  let bonus = 0;
  for (const eng of getAllEquippedEngravings(state)) {
    bonus += benefit(data,eng,'poiseDmgPct');
    if (telegraphed) bonus += benefit(data,eng,'telegraphedPoiseBonusPct') + benefit(data,eng,'telegraphedPoiseDmgPct');
  }
  return 1 + bonus / 100;
}

export function gainFromShields(state, data, amount) {
  const get = lookup(state,data);
  let n = amount;
  for (const id of ['iron_price','mut_reflect_citadel','ff_frost_iron_vow']) n = Math.round(n * (1 + get(id,'shieldGainPct') / 100));
  const common = getAllEquippedEngravings(state).reduce((v,e) => v + (e.id === 'c_shield_1' ? benefit(data,e,'shieldGainPct') : 0),0);
  return Math.round(n * (1 + common / 100));
}

export function goldFromEngravings(state,data,activeCurses) {
  const get = lookup(state,data);
  const common = getAllEquippedEngravings(state).reduce((v,e) => v + benefit(data,e,'combatGoldPct'),0);
  return 1 + activeCurses * (get('taboo_greed','goldPctPerCurse') + get('ff_greed_tempo','goldPctPerCurse')) / 100 + common / 100;
}

export function enemyDotRates(ctx) {
  const get = lookup(ctx.state,ctx.data);
  const {poison,burn} = ctx.combat.enemy;
  const dual = poison && burn ? get('ff_plague_pyre','dualStatusDotBonusPct') : 0;
  return { poison: 1 + (get('toxin_inject','poisonTickBonusPct') + dual) / 100,
    burn: 1 + (get('flame_engrave','burnTickBonusPct') + dual) / 100 };
}

export function forbiddenFocusDamage(state, data, combat) {
  return combat.guardFocus ? 0 : curse(state,data,'ff_blood_phys_breach','extraDmgWithoutFocusProtect');
}

export function activateIronVow(ctx) {
  const e = findEquippedEngraving(ctx.state,'ff_frost_iron_vow');
  if (!e) return;
  const fx = ctx.data.engravingsById[e.id].effect;
  ctx.combat.vowShield = fx.onHoldNextTurnShield;
  ctx.combat.enemyWeakened = true;
  ctx.combat.weakenPct = Math.max(ctx.combat.weakenPct || 0,fx.onHoldWeakenEnemyAtkPct);
  ctx.combat.vowWeakensUntil = ctx.combat.turn + fx.onHoldWeakenTurns;
  announce(ctx,e.id);
}

function announce(ctx,id) {
  const row = ctx.data.engravingsById[id];
  ctx.addLog(ctx.combat, row.name + ' 발동', 'c-purple');
  if (!ctx.isPreview) ctx.emitGem('overclock',row.gemDialogue.onTrigger);
}

export function registerForbiddenHooks(bus, {applyPlayerDamage,dealEnemyDamage,addPlayerChill,recordPreviewEffect}) {
  const listen = (name, id, callback) => bus.on(name,(payload,meta) => {
    const { ctx } = payload;
    if (!findEquippedEngraving(ctx.state,id)) return;
    const { effect, penalty } = ctx.data.engravingsById[id];
    callback(ctx, effect, penalty, payload, meta.nextDepth);
  },{ id:id+'_'+name,priority:8 });
  function self(ctx,id,pct,depth) {
    if (!(ctx.state.hp > 0)) return;
    const damage = Math.max(1,Math.round(getEffectiveStats(ctx.state,ctx.data).maxHp * pct / 100));
    applyPlayerDamage(ctx,damage,'self_curse',depth,{effectId:id,label:ctx.data.engravingsById[id].name});
  }
  function restore(ctx,mp,calc,id) {
    const st = getEffectiveStats(ctx.state,ctx.data);
    const {state,combat} = ctx;
    const oldGauge = combat.calcGauge;
    state.mp = Math.min(st.maxMp,state.mp+mp);
    combat.calcGauge = Math.min(100,oldGauge+calc);
    if (calc) recordPreviewEffect(ctx,{type:'calc_gain',source:id,appliedGain:combat.calcGauge-oldGauge});
    ctx.addLog(combat,ctx.data.engravingsById[id].name+' · MP +'+mp+' · 연산 +'+calc,'c-cyan');
  }
  function counter(ctx,id,pct,depth) {
    if (ctx.combat.enemy.hp <= 0) return;
    const amount = Math.max(1,Math.round(getEffectiveStats(ctx.state,ctx.data).atk*pct/100));
    dealEnemyDamage(ctx,amount,{kind:'physical',label:ctx.data.engravingsById[id].name,isFollowUp:true,source:id},depth);
  }

  const crimson = 'ff_crimson_overclock', mana = 'ff_mana_singularity', plague = 'ff_plague_pyre';
  const martyr = 'ff_martyr_circuit', phantom = 'ff_phantom_siphon', aegis = 'ff_abyssal_aegis';
  listen('onSkillCast',crimson,(ctx,fx,p,{isOverclock},depth) => {
    if (!isOverclock) return;
    ctx.combat.overclockExhaustNextTurn = Boolean(p.onOverclockNextTurnApPenalty);
    recordPreviewEffect(ctx,{type:'note',text:'금기 탈진 · 다음 턴 AP -1'});
    self(ctx,crimson,p.onOverclockSelfHpPct,depth);
    announce(ctx,crimson);
  });
  listen('onTurnEnd',crimson,(ctx,fx,p,_,depth) => self(ctx,crimson,p.endTurnSelfHpPct,depth));
  listen('onHit',mana,(ctx,fx,p,{isFollowUp,isCrit},depth) => {
    if (isFollowUp) return;
    if (isCrit) return announce(ctx,mana);
    ctx.state.mp = Math.max(0,ctx.state.mp-p.nonCritMpLoss);
    self(ctx,mana,p.nonCritSelfHpPct,depth);
  });
  listen('onHit',plague,(ctx,fx,p,{isFollowUp}) => {
    if (isFollowUp || ctx.combat.enemy.hp <= 0) return;
    ctx.combat.enemy.poison += fx.applyEnemyPoison;
    ctx.combat.enemy.burn += fx.applyEnemyBurn;
    recordPreviewEffect(ctx,{type:'enemy_poison_added',source:plague,stacks:fx.applyEnemyPoison});
    recordPreviewEffect(ctx,{type:'enemy_burn_added',source:plague,stacks:fx.applyEnemyBurn});
    announce(ctx,plague);
  });
  listen('onTurnEnd',plague,(ctx,fx,p) => {
    ctx.combat.playerPoison += p.endTurnSelfPoison;
    ctx.combat.playerBurn += p.endTurnSelfBurn;
  });
  listen('onShieldBreak',aegis,(ctx,fx,p,{target},depth) => {
    if (target !== 'player') return;
    if (p.consumeFocusProtectOnShieldBreak) ctx.combat.guardFocus = false;
    restore(ctx,0,fx.shieldBreakCalcGain,aegis);
    counter(ctx,aegis,fx.shieldBreakCounterAtkPct,depth);
    announce(ctx,aegis);
  });
  listen('onDodge',phantom,(ctx,fx,p,_,depth) => {
    restore(ctx,fx.dodgeMpGain,0,phantom);
    counter(ctx,phantom,fx.dodgeCounterAtkPct,depth);
    announce(ctx,phantom);
  });
  listen('onKill',phantom,(ctx,fx) => {
    const st = getEffectiveStats(ctx.state,ctx.data);
    ctx.state.hp = Math.min(st.maxHp,ctx.state.hp+Math.round(fx.killHpGain*healingMultiplier(ctx.state,ctx.combat)));
    ctx.state.mp = Math.min(st.maxMp,ctx.state.mp+fx.killMpGain);
  });
  listen('onTurnEnd','ff_frost_iron_vow',(ctx,fx,p) => {
    if (ctx.combat.turn%2===0) addPlayerChill(ctx,p.selfChillEvery2Turns);
  });
  listen('onTurnStart','ff_frost_iron_vow',({combat,addLog}) => {
    if (combat.vowShield) {
      combat.shield += combat.vowShield;
      addLog(combat,'동토 철벽 서약 · 보호막 +'+combat.vowShield,'c-cyan');
      combat.vowShield = 0;
    }
    if (combat.vowWeakensUntil && combat.turn >= combat.vowWeakensUntil) {
      combat.enemyWeakened = false;
      combat.weakenPct = 0;
      combat.vowWeakensUntil = 0;
    }
  });
  listen('onTurnStart','ff_greed_tempo',(ctx,fx,p,{turn}) => {
    if (turn === 1) announce(ctx,'ff_greed_tempo');
    ctx.combat.blitzExtraDmgMult += Math.min(p.maxIncomingPct,Math.max(0,turn-3)*p.turn3PlusIncomingPctPerTurn)/100;
  });
  listen('onTurnStart',martyr,(ctx,fx,p,{turn},depth) => {
    if (turn === 1) self(ctx,martyr,p.combatStartSelfHpPct,depth);
  });
  // self_curse emits onTakeDamage followed by onSelfDamage. Count the HP loss only once.
  listen('onTakeDamage',martyr,(ctx,fx,p,{amount}) => {
    if (amount <= 0) return;
    restore(ctx,fx.onDamageMpGain,fx.onDamageCalcGain,martyr);
    announce(ctx,martyr);
  });
  listen('onHit','ff_execution_glass',(ctx,fx,p,{isFollowUp}) => {
    if (!isFollowUp && ctx.combat.enemy.hp*100 <= ctx.combat.enemy.maxHp*fx.enemyBelowHpPct) announce(ctx,'ff_execution_glass');
  });
  listen('onShieldBreak','ff_blood_phys_breach',(ctx,fx,p,{target}) => {
    if (target === 'enemy') announce(ctx,'ff_blood_phys_breach');
  });
}
