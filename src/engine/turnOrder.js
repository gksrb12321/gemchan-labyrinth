const priority = ['gptchan','gemchan','enemy'];
const clamp = (lo,hi,n) => Math.max(lo,Math.min(hi,n));
export function speed(agi,{flatSPD=0,haste=0,slow=0,intentSPD=0}={}) {
  return clamp(1,300,20+Math.floor(1.5*Math.max(0,Math.floor(agi)))+flatSPD+haste-slow+intentSPD);
}
export function dodgeBP(agi,bonus=0,accuracy=0) {
  return clamp(0,4500,50*Math.max(0,Math.floor(agi))+bonus-accuracy);
}
export function initiative(entries) {
  return entries.map(({id,agi,down,...mods})=>({
    id,agi,spd:speed(agi,mods),status:down?'down':'waiting',reason:down?'ko':null,
  })).sort((a,b)=>b.spd-a.spd || b.agi-a.agi || priority.indexOf(a.id)-priority.indexOf(b.id))
    .map((e,index)=>({...e,index}));
}
// Effects schedule only the next snapshot. Reapplying the same effect cannot stack.
export function scheduleSpeedEffect(b,id,effect) {
  const unit=id==='enemy'?b.enemy:b.unit[id];
  if (!unit?.fx || !['haste','slow'].includes(effect)) throw Error('invalid_speed_effect');
  unit.fx[effect==='haste'?'nextHaste':'nextSlow']=true;
}
export function getOrder(s,b,stats,round=b.round) {
  return initiative(priority.map(id=>{
    const u=id==='enemy'?b.enemy:b.unit[id];
    const m=s.party.find(m=>m.id===id);
    return {id,agi:m?stats[id].agi:u.agi,down:m?.hp===0,flatSPD:u.flatSPD??0,
      haste:u.fx.nextHaste?10:0,slow:u.fx.nextSlow?12:0,
      intentSPD:m?0:b.intent.speedMod+(round===1?b.openerSPD-8:0)};
  }));
}
export function beginRound(s,b,stats) {
  b.order=getOrder(s,b,stats);
  for (const u of [b.enemy,...Object.values(b.unit)]) u.fx.nextSlow=u.fx.nextHaste=false;
  b.cursor=0;
  b.phase='slotStart';
}
