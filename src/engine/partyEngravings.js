import { memberView } from './party.js';
import { effects, shield, posture, addThreat } from './partyEffects.js';
import { partyEngravingHooks, progressEngraving } from './engravingHooks.js';
import { waveBreak } from './waves.js';

// The caster and the wearer can differ. Resolve each socket against its own
// stats, curse seal and progress. Follow-up hits never emit a second cast.
export function triggerPartyEngravings(s,d,b,caster,hook,preview=false) {
  for (const member of s.party) {
    const self=member.id===caster.m.id;
    if (!member.hp || (!self && hook==='onPartySpeedLead')) continue;
    const view=self?caster.ctx.state:memberView(s,member.id);
    const entries=partyEngravingHooks(view,d,hook);
    if (!entries.length) continue;
    const {ctx,u,m,st,hit}=self?caster:effects(s,d,b,member.id,preview);
    for (const {piece,db,bonus,cost} of entries) {
      const changes=[];
      const before={mp:m.mp,shield:u.shield,threat:u.threat,posture:b.posture};
      if (bonus.shield) shield(u,st,bonus.shield);
      if (bonus.mp) m.mp=Math.min(st.maxMp,m.mp+bonus.mp);
      if (bonus.posture && !b.intent.cancelled) {
        posture(b,bonus.posture);
        if (b.intent.cancelled && b.enemy.wave) waveBreak(ctx);
      }
      if (bonus.damage && b.enemy.hp) {
        const enemy=b.enemy;
        const amount=enemy.iceShell>0 || enemy.passive==='gold_slime_fixed1'?1:bonus.damage;
        if (enemy.iceShell>0) enemy.iceShell--;
        const {dealt,absorbed}=hit(amount);
        changes.push('추가타 '+dealt);
        if (absorbed) changes.push('적 방벽 −'+absorbed);
        if (!enemy.hp) b.legacy.killer=m.id;
      }
      if (cost.mpDrain) m.mp=Math.max(0,m.mp-cost.mpDrain);
      if (cost.shieldDrain) u.shield=Math.max(0,u.shield-cost.shieldDrain);
      if (cost.threat) addThreat(u,cost.threat);
      for (const [label,n] of [['MP',m.mp-before.mp],['방벽',u.shield-before.shield],
        ['위협도',u.threat-before.threat],['적 자세',b.posture-before.posture]]) {
        if (n) changes.push(label+(n>0?' +':' ')+n);
      }
      ctx.addLog(ctx.combat,`[${db.name}] ${d.heroes[m.id].name} ${changes.join(' · ') || '변화 없음'}`);
      if (piece.state==='active') progressEngraving({...ctx,isPreview:preview},piece.id,1,piece.uid);
    }
  }
}

// Sample successful casts only. A second hit from the same character, a
// multi-hit skill, or two attacks in separate rounds cannot create a link.
export function onPartyStrike(s,d,b,x,previousMark,preview) {
  const other=b.unit[x.m.id==='gemchan'?'gptchan':'gemchan'];
  if (previousMark==='arcane' && b.mark?.kind==='breach') {
    triggerPartyEngravings(s,d,b,x,'onPartyBreach',preview);
  }
  if (x.u.legacy.partyHitRound===b.round) return;
  x.u.legacy.partyHitRound=b.round;
  if (other.legacy.partyHitRound===b.round) triggerPartyEngravings(s,d,b,x,'onPartyLink',preview);
}
