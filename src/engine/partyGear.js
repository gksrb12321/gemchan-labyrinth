// Core bonuses are read from the equipped instance, never copied into a save.
import { getEffectiveStats } from './stats.js';
import { shield } from './partyEffects.js';
import { getEnhanceLevel } from './gear.js';

// Only the wearer's direct skill hits benefit. Check progress at use time so
// old saves, swaps on the map and previews all read the same equipment.
export function revisitBonusPct(s,m) {
  const floor=s.currentFloor;
  if (!floor || floor==='EX' || !s[floor.toLowerCase()+'Cleared']) return 0;
  const rank=slot=>getEnhanceLevel(s.inventoryGear.find(g=>g.uid===m.equipped[slot]));
  return Math.min(90,15*(rank('weapon')+rank('armor')));
}

function equippedCore(s,d,m) {
  const uid=m.equipped.core;
  if (!uid) return;
  const gear=s.inventoryGear.find(g=>g.uid===uid);
  return d.gearsById[gear?.id];
}

export function enterCore(s,d,b,m,st) {
  const fx=equippedCore(s,d,m)?.coreEffect;
  if (!fx) return;
  if (fx.entryShield) shield(b.unit[m.id],st,fx.entryShield);
  if (fx.entryPair && s.party.every(ally=>ally.hp)) {
    for (const ally of s.party) shield(b.unit[ally.id],getEffectiveStats(s,d,ally.id),fx.entryPair);
  }
}

function restoreMp(x,core,m,maxMp,amount) {
  const gain=Math.min(maxMp-m.mp,amount);
  if (gain>0) {
    m.mp+=gain;
    x.ctx.addLog(x.combat,`[${core.name}] ${x.ctx.data.heroes[m.id].name} MP +${gain}`);
  }
}

export function startCoreTurn(s,d,x) {
  const core=equippedCore(s,d,x.m),fx=core?.coreEffect;
  if (!fx) return;
  if (fx.turnMp) restoreMp(x,core,x.m,x.st.maxMp,fx.turnMp);
  if (!fx.pairMp && !fx.allyMp) return;
  const ally=s.party.find(m=>m.id!==x.m.id && m.hp);
  if (!ally) return;
  if (fx.pairMp) restoreMp(x,core,x.m,x.st.maxMp,fx.pairMp);
  restoreMp(x,core,ally,getEffectiveStats(s,d,ally.id).maxMp,fx.pairMp||fx.allyMp);
}

// Called once after all hits on a living target, only for actual shield absorption.
export function absorbWithCore(s,d,b,x) {
  const core=equippedCore(s,d,x.m),fx=core?.coreEffect;
  if (!fx) return;
  if (fx.blockMp) restoreMp(x,core,x.m,x.st.maxMp,fx.blockMp);
  if (!fx.reflect || !b.enemy.hp) return;
  const bonus=b.intent.tauntBy===x.m.id ? fx.tauntReflect||0 : 0;
  const {dealt,absorbed}=x.hit(fx.reflect+bonus);
  if (!b.enemy.hp) b.legacy.killer=x.m.id;
  x.ctx.addLog(x.combat,`[${core.name}] 반사 ${dealt}${absorbed?' · 적 방벽 −'+absorbed:''}`);
}
