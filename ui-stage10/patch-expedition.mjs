import {readFileSync} from 'node:fs';

// These view functions run in the portable module. Its action handlers pass
// the rendered revision, including when the bottom sheet stays open.
function orderStrip(s) {
  const job=S11.jobStatus(s);
  if (!job || s.run.pending) return '';
  const [gem,gpt]=s.party.map(m=>S11.revisitBonusPct(s,m));
  const bonus=gem||gpt?`<div class="order-strip ready"><div>
    <strong>재탐험 피해 · 젬쨩 +${gem}% · 지피쨩 +${gpt}%</strong>
    <small>무기·방어구 강화 1당 공격 스킬 +15% · 최대 90%</small>
  </div></div>`:'';
  const button=(action,label,style='')=>`<button type="button" class="pill-btn ${style}"
    data-action="order" data-order="${action}" data-rev="${s.revision}">${label}</button>`;
  const earned=job.material+' ×'+job.units+' · 분해금속 '+job.metal;
  const line=(title,sub,action,tone='')=>bonus+`<div class="order-strip ${tone}">
    <div><strong>${title}</strong><small>${sub}</small></div>${action}</div>`;
  switch(job.phase) {
    case 'open':return line('원정 의뢰 · '+job.floor,'첫 이동 전 선택 · '+S11.materialName(job.floor)+' 획득',button('pick','의뢰 보기','accent'));
    case 'active':return line(job.name,job.goal,`<span class="s-pill mono">${job.material} ×1</span>`);
    case 'ready':return line(job.name+' 완료',earned,button('bank','받기','accent')+button('double','2배 도전'),'ready');
    case 'staked':return line('수문장 격파 시 2배',earned,`<span class="s-pill warn">귀환 시 포기</span>`,'risk');
    default:return line(job.name+' · '+(job.phase==='double'?'2배 획득':'수령 완료'),earned,
      '<span class="s-pill good">확보</span>','ready');
  }
}
function orderMenu(app,say,{order,rev}) {
  const s=app.state,status=S11.jobStatus(s);
  if (!status || Number(rev)!==s.revision) return;
  const commit=action=>{
    const result=S11.jobAction(s,action,Number(rev));
    if (!result.ok) return;
    const job=result.job;
    const text=action==='stake'?'수문장을 쓰러뜨려야 보상을 받아.':action==='bank'?
      job.material+' +1 · 분해금속 +'+job.metal:job.name+' 수락 · '+job.goal;
    say('system',text);
    app.commit();
  };
  if (order==='pick' && status.phase==='open') {
    const mat=S11.materialName(status.floor);
    return app.modal.open('원정 의뢰 · '+status.floor,
      '한 층에 하나만 선택해. 성공하면 세트 제작 재료를 받거나 수문장 격파에 걸어 두 배를 노릴 수 있어.',
      status.jobs.map(j=>({label:j.name+' · '+j.goal+'\n'+mat+' ×1 · 분해금속 '+j.metal,
        cls:'pack-choice',onSelect:()=>commit(j.id)})),{closable:true});
  }
  if (order==='double' && status.phase==='ready') {
    return app.modal.open('의뢰 보상을 걸까요?',
      '이 층의 수문장을 쓰러뜨리면 '+status.material+' 2개와 분해금속 '+status.metal*2+'개를 받아. 귀환·도주·패배하면 의뢰 보상은 사라져.',
      [{label:'두 배에 도전',cls:'btn-gold',onSelect:()=>commit('stake')},
       {label:'지금 수령',onSelect:()=>commit('bank')}],{closable:true});
  }
  if (order==='bank') commit('bank');
}
function orderWarning(s,returning=false) {
  const job=S11.jobStatus(s);
  if (!['staked','ready'].includes(job?.phase)) return '';
  const reward=job.material+' ×'+job.units+' · 분해금속 '+job.metal;
  if (returning && job.phase==='ready') return ' 완료한 의뢰 보상도 받아. '+reward;
  return ' '+(returning?'귀환하면':'도주하거나 패배하면')+' 의뢰 보상을 잃어. '+reward;
}

function setStatus(s,d,item,slot) {
  const hero=ye(s),db=d.gearsById[item.id],set=d.expeditionSetsById[db.setId];
  const active=S11.activeSets(hero,d);
  const next={...hero.equipped,[slot.eqKey]:item.uid};
  const projected=new Proxy(hero,{get:(o,k)=>k==='equipped'?next:o[k]});
  const after=S11.activeSets(projected,d);
  const lost=active.find(entry=>!after.includes(entry));
  const note=lost?`<div class="num-crimson">해제 · ${lost.name} · ${Xl(lost.bonus)}</div>`:'';
  if (!set) return note;
  const on=after.includes(set),worn=hero.equipped[slot.eqKey]===item.uid;
  return note+`<div class="set-note ${on?'num-emerald':''}">${set.name} · ${on?(worn?'발동 중':'장착 시 발동'):'서로 다른 2종 필요'} · ${Xl(set.bonus)}</div>`;
}
function selectedRecipe(s,d) {
  const floor=s.selectedSetFloor || s.currentFloor;
  const set=d.expeditionSets.find(row=>row.unlockFloor===floor) || d.expeditionSets[0];
  const collection=S11.setCollection(s,d,set.id);
  const gear=collection.pieces.find(row=>row.slot===s.selectedSetSlot) || collection.pieces[0];
  const prefix=S11.forgePrefixes.includes(s.selectedSetPrefix)?s.selectedSetPrefix:'sharp';
  const quote=S11.quoteSetGear(s,d,gear.id,prefix);
  return {set,collection,gear,prefix,quote};
}
function forgedStats(db,quote) {
  return Xl(S11.gearStats(db,{itemLv:quote.itemLv,quality:100,enhance:0}));
}
function setForge(s,d) {
  const {set,collection,gear,prefix,quote:q}=selectedRecipe(s,d);
  const {material,shards,metal}=q.cost;
  const active=S11.activeSets(s,d,Je(s));
  const parts=collection.pieces.map(db=>{
    const has=collection.owned.includes(db.id);
    const slots={weapon:'무기',armor:'방어구',acc:'장신구'};
    return `<button type="button" class="set-piece ${je(db.rarity)}" aria-pressed="${db.id===gear.id}"
      data-action="set-part" data-slot="${db.slot}">
      <span>${slots[db.slot]} ${has?'<b>보유</b>':''}</span>
      <strong>${db.name}</strong>
      <small>${forgedStats(db,q).split(' ').map(v=>`<span>${v}</span>`).join(' ')}</small>
    </button>`;
  }).join('');
  const traits=S11.forgePrefixes.map(id=>`<button type="button" class="pill-btn" data-action="set-prefix"
    data-prefix="${id}" aria-pressed="${id===prefix}">${qe(d,id).desc}</button>`).join('');
  const cost=(label,have,need)=>`<div class="set-cost ${have<need?'short':''}">
    <span>${label}</span><b class="mono">${have} / ${need}</b></div>`;
  const button=q.canCraft?qe(d,prefix).name+' '+gear.name+' 제작':q.lock||'제작 재료 부족';
  const count=collection.owned.length;
  return `<div id="set-forge" class="set-forge">
    <button type="button" class="set-picker" data-action="set-list">
      <span class="s-pill info">${q.floor}</span><strong>${set.name}</strong>
      <span>층 선택 ▾</span>
    </button>
    <div class="set-head"><b>같은 영웅에게 2종 장착</b><strong>${Xl(set.bonus)}</strong></div>
    <div class="set-parts">${parts}</div>
    <div class="set-head"><b>기본 접두어 선택</b>${ze(gear.rarity)}<span>Lv.${q.itemLv} · 각인 ${gear.slots}칸</span></div>
    <div class="set-traits">${traits}</div>
    <small>위 수치는 등급과 제작 레벨을 반영해요. 접두어는 별도이며 같은 종류는 최고 단계만 적용돼요.</small>
    <div class="set-costs">${cost(q.materialName,s.materials?.[q.key]??0,material)}${cost('분해금속',s.metal,metal)}${cost('파편',s.shards,shards)}</div>
    <button type="button" class="cta-btn" data-action="set-make" data-rev="${q.revision}" ${q.canCraft?'':'disabled'}>${button}</button>
    <div class="set-source"><small>${q.floor} 의뢰·고유 사건에서 소재 획득<br>제작 품질 100 · 배낭에서 장착</small>
      ${!s.inDungeon && S11.isFloorUnlocked(s,q.floor) ? `<button type="button" class="pill-btn" data-action="codex-jump-floor" data-floor="${q.floor}">${q.floor} 출정 준비 ›</button>`:''}
    </div>
    <div class="order-strip"><div><strong>세트 수집 · ${count}/3</strong><small>서로 다른 3종 보유 · 촉매 1, 책갈피 2</small></div>
      <button type="button" class="pill-btn accent" data-action="set-prize" data-rev="${s.revision}"
        ${collection.canClaim?'':'disabled'}>${collection.claimed?'수령 완료':'첫 보상'}</button></div>
    ${active.length?`<small>${D(Je(s))} 적용 중 · ${active.map(v=>v.name+' '+Xl(v.bonus)).join(' / ')}</small>`:''}
  </div>`;
}
function setPicker(app,d) {
  const s=app.state;
  app.modal.open('층별 세트 · '+(s.codex.setClaims?.length??0)+'/11','원하는 세트를 선택해요. 각 층의 장비는 유물 감정과 보물상자에서도 나와요.',
    d.expeditionSets.map(set=>{
      const c=S11.setCollection(s,d,set.id);
      const mat=S11.materialName(set.unlockFloor);
      return {label:set.unlockFloor+' · '+set.name+'   '+(c.claimed?'수령 완료':c.owned.length+'/3')+
        '\n'+Xl(set.bonus)+' · '+mat,cls:'pack-choice',onSelect:()=>{
          s.selectedSetFloor=set.unlockFloor;app.commit();
        }};
    }),{closable:true});
}
function forgeAction(app,d,feedback,action,rev) {
  const s=app.state;
  if (Number(rev)!==s.revision) return;
  const {set,gear,prefix,quote}=selectedRecipe(s,d);
  if (action==='claim') {
    const receipt=S11.claimCollection(s,d,set.id,Number(rev));
    feedback(receipt,'세트 수집 완료 · 심연 촉매 +1, 책갈피 +2');
    return;
  }
  if (!quote.canCraft) return;
  const {material,metal,shards}=quote.cost;
  const title=qe(d,prefix).name+' '+gear.name;
  app.modal.open('세트 제작 확인',title+' · Lv.'+quote.itemLv+' · 품질 100\n'+
    forgedStats(gear,quote)+' · 접두어 '+qe(d,prefix).desc+'\n'+
    quote.materialName+' '+material+'개, 분해금속 '+metal+'개, 파편 '+shards+'개를 소모해요.',
    [{label:'제작 확정',cls:'btn-gold',onSelect:()=>{
      const result=S11.craftSetGear(s,d,gear.id,prefix,Number(rev));
      feedback(result,title+' 완성 · 배낭에서 장착해 봐.');
      if (result.ok) yn({title:'세트 장비 완성',items:[{...xs(gear,d),desc:title+' · '+qe(d,prefix).desc}]});
    }},{label:'취소'}],{closable:true});
}

export function patchExpedition(html) {
  const replace=(from,to)=>{
    if (html.split(from).length!==2) throw Error('Missing Stage 12 anchor '+from);
    html=html.replace(from,()=>to);
  };
  const helpers=[orderStrip,orderMenu,orderWarning,setStatus,selectedRecipe,forgedStats,setForge,setPicker,forgeAction].map(f=>f.toString()).join('\n');
  replace('function yp(e){',helpers+'\nfunction yp(e){');
  replace('${Gg(n,o)}','${orderStrip(n)}\n      ${Gg(n,o)}');
  replace('i&&e.denseMist&&(u="짙은 독안개"),','i&&e.denseMist&&(u="짙은 독안개"),i&&n.job?.phase==="active"&&S11.jobStatus({run:n}).phase==="active"&&!i.pursuerId&&({survey:"event",recover:"treasure",hunt:"elite"})[n.job.id]===e.kind&&(u="의뢰 목표"),');
  replace('"run-map-toggle":()=>{','order:g=>orderMenu(e,r,g),"run-map-toggle":()=>{');
  replace('"run-choice":v,',`"run-choice":g=>{
    if (g.choice!=="return"||S11.jobStatus(e.state)?.phase!=="staked") return v(g);
    t.open("수문장 앞에서 귀환할까요?",orderWarning(e.state,true),
      [{label:"의뢰 포기 후 귀환",cls:"btn-danger",onSelect:()=>v(g)},{label:"계속 탐험한다"}]);
  },`);
  replace('"귀환하면 이번 출정의 지도가 사라져. 얻은 보상과 도감의 최고 탐사율은 그대로 남아."',
    '"귀환하면 지도가 사라져. 받은 보상과 최고 탐사율은 남아."+orderWarning(s,true)');
  replace('첫 수문장을 격파하기 전이라 쓰러져도 잃는 건 없어.', '첫 수문장 격파 전에는 패배해도 배낭을 지켜.');
  replace('${Vg(n)}</p>','${Vg(n)}${orderWarning(n)}</p>');
  replace('첫 수문장을 격파하기 전이라 잃는 건 없어.', '첫 수문장 격파 전에는 배낭을 지켜.');
  replace('전투를 포기하고 도시로 돌아가. ${y}', '전투를 포기하고 도시로 돌아가. ${y}${orderWarning(e.state)}');
  replace('supplies:Rl(g),finds:ks(g)', 'unpaid:!!orderWarning(g),supplies:Rl(g),finds:ks(g)');
  replace('if(g.outcome==="flee"){r("gemchan"', 'if(y.unpaid)$.push("미수령 의뢰 보상");if(g.outcome==="flee"){r("gemchan"');
  replace('배낭에서 흘린 것 · ${$.join(", ")}','잃은 것 · ${$.join(", ")}');
  replace('${corePassives(a?.db,o,i)}','${corePassives(a?.db,o,i)}${setStatus(e,n,t,r)}');
  replace('core:{tab:"mutate",render:Ny}', 'core:{tab:"mutate",render:Ny},sets:{tab:"sets",render:setForge}');
  replace('["mutate","합성"]],sf=', '["mutate","합성"],["sets","세트 제작"]],sf=');
  replace('Yl[r],a=i!=="mutate",','Yl[r],a=i!=="mutate"&&i!=="sets",');
  replace('"craft-core":({core:g})=>{',`"set-list":()=>setPicker(e,n),
    "set-part":({slot:g})=>a({selectedSetSlot:g}),"set-prefix":({prefix:g})=>a({selectedSetPrefix:g}),
    "set-prize":({rev:g})=>forgeAction(e,n,s,'claim',g),"set-make":({rev:g})=>forgeAction(e,n,s,'make',g),
    "craft-core":({core:g})=>{`);
  replace('</head>','<style>\n'+readFileSync(new URL('./expedition.css',import.meta.url),'utf8')+'\n</style>\n</head>');
  return html;
}
