// Keep cost and chance in the right column. The left column can wrap for
// support, fallback rewards and combat outcomes without narrowing the button.
export function patchEvents(html) {
  function replace(from,to) {
    if (html.split(from).length!==2) throw Error('Missing event renderer '+from);
    html=html.replace(from,()=>to);
  }
  replace('e.effects.map(i=>i.op==="give"?',
    'e.effects.map(i=>i.op==="award"||i.op==="salvage"?re(S11.awardLabel(n,t,i)):i.op==="give"?');
  replace('r.filter(Boolean).join(", ")}var Pl=',
    'e.fight?.win.length&&r.push("승리 시 "+Op({effects:e.fight.win},n,t)),r.filter(Boolean).join(", ")}var Pl=');
  replace('return b(t.label,{})}',`if(Z.includes(t.actor)&&t.check){
    const other=Z.find(id=>id!==t.actor);
    const helper=m.check?.assist>0?D(other)+" "+Rg[t.check.assist]+" 보조 +"+m.check.assist:"";
    const cost=m.ok?"":Pl(Object.fromEntries(t.costs.map(({key,n})=>[key,n])));
    const preview=m.ok?u:"성공 "+Op(t.success,e,n)+" / 실패 "+Op(t.failure,e,n);
    return b(D(t.actor)+" · "+t.label,{},[cost,helper,preview].filter(Boolean).map(line=>"<small>"+line+"</small>").join(""));
  }
  return b(t.label,{})}`);
  return html;
}
