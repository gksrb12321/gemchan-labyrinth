import { effects } from './partyEffects.js';
import { mitigate } from './partyEnemy.js';

// A counter covers exactly the announced attack, including multi-hit moves.
// Fully blocked hits count. Cancelled attacks, dodges and knockouts do not.
export function reactToGuard(s,d,b,id,hit,dodged,preview) {
  const u=b.unit[id];
  if (u.legacy.counterSeq!==b.intent.seq) return;
  delete u.legacy.counterSeq;
  if (b.intent.cancelled || !b.enemy.hp || dodged || !hit.hits.some(h=>h.incoming>0)) return;
  const x=effects(s,d,b,id,preview);
  if (!x.m.hp) return;
  const ratio=d.skillsById.gp_counter.counterDefRatio;
  const result=x.hit(mitigate(x.st.def*ratio,b.enemy.def));
  if (!b.enemy.hp) b.legacy.killer=id;
  x.ctx.addLog(x.combat,`반격 태세 · 피해 ${result.dealt} · 방벽 ${result.absorbed}`);
}
