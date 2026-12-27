import {readFileSync} from 'node:fs';

// Each enemy uses a slice of the shared HP pool. Match damageTarget's integer
// breakpoints. The three cards share one intent and one target in the engine.
export function swarmRow(enemy, forecastHp) {
  const {wave,maxHp,hp}=enemy;
  const {unitDropHpThresholdsPct:cuts,initialUnits}=wave.config.mechanics;
  const units=cuts.map((pct,i)=>{
    const low=Math.floor(maxHp*pct/100);
    const high=i ? Math.floor(maxHp*cuts[i-1]/100) : maxHp;
    const cap=high-low;
    const amount=value=>Math.min(cap,Math.max(0,value-low));
    const current=amount(hp), future=amount(forecastHp);
    const active=i>=initialUnits-wave.units;
    const status=active ? (i===initialUnits-wave.units?'피격':'생존') : '격파';
    const percent=n=>Math.round(100*n/cap);
    return `<span class="swarm-unit" data-active="${active}" data-hp="${current}" data-max="${cap}">
      <span class="swarm-label"><b>개체 ${i+1}</b><span>${status}</span></span>
      <span class="swarm-track"><span style="width:${percent(current)}%"></span><b style="width:${percent(future)}%"></b></span>
      <span class="swarm-hp mono">${current} / ${cap}</span></span>`;
  });
  return `<span class="swarm-row" role="group" aria-label="군집 ${wave.units}체 생존, HP 공유">${units.join('')}</span>`;
}

export function patchUI(html) {
  const css=readFileSync(new URL('./qa.css',import.meta.url),'utf8');
  const replace=(a,b)=>{
    if(html.split(a).length!==2) throw Error('Unexpected UI template: '+a);
    html=html.replace(a,()=>b);
  };
  replace('</head>', '<style>\n'+css+'\n</style>\n</head>');
  // Use the source bundle's single shared HP / posture and intent display.
  replace('function gg(e,n,t){',swarmRow.toString()+'\nfunction gg(e,n,t){');
  replace('f=hg(r,t),m=d.wave?.aux>0','f=d.wave?.units?"":hg(r,t),m=d.wave?.aux>0');
  replace('${mg(r,t)}','${mg(r,t)}${d.wave?.units?swarmRow(d,t.hp):""}');
  // Net shield gain uses the same tier multiplier as enemyShield().
  replace('r.shield?`+${r.shield}`:"강화"', 'r.shield?`+${Math.round(r.shield*t.enemy.shieldBP/1e4)}`:"강화"');
  replace('s.shield?N(`보호막 ${s.shield}`,"info"):""',
    's.shield?N(`보호막 ${s.shield}`,"info"):"",!n.cancelled&&n.target!=="self"&&t.shield?N(`적 방어막 +${Math.round(t.shield*s.shieldBP/1e4)}`,"info"):""');
  return html;
}
