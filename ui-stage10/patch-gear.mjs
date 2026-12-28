// Reuse the Stage 10 item row, rarity, tabs and stat formatters. The engine
// is authoritative for price, unlocks and equipment changes.
function partyStockPill(state,id) {
  const count=state.inventoryGear.filter(g=>g.id===id).length;
  return count ? `<span class="s-pill good mono">보유 ${count}</span>` : '';
}

function Ny(state,data) {
  const rows=data.gears.filter(g=>g.slot==='core').map(core=>{
    const {metal,shards}=core.craftCost??Ao;
    const enough=state.metal>=metal && state.shards>=shards;
    const need=(name,cost,owned)=>`<span class="s-pill mono ${owned<cost?'bad':''}">${name} ${cost}</span>`;
    return ie({
      rarity:core.rarity,name:core.name,pills:partyStockPill(state,core.id),
      sub:Xl(core.stats),
      extra:`${core.passive?`<span class="item-sub">${core.passive}</span>`:''}
        <span class="work-costs">${need('금속',metal,state.metal)}${need('파편',shards,state.shards)}</span>`,
      side:`<button type="button" class="pill-btn accent" data-action="craft-core"
        data-core="${core.id}" ${enough && !state.inDungeon?'':'disabled'}>제작</button>`
    });
  });
  return `<div class="notice"><span>두 사람 모두 코어를 하나씩 착용할 수 있어. 능력치는 고정이야.</span></div>
    <div class="section-head"><span class="section-title">보유 재료</span>
      <span class="mono">분해금속 ${state.metal} · 파편 ${state.shards}</span></div>
    <div class="list-col">${rows.join('')}</div>`;
}

function ob(root,state,data) {
  const supplies=data.shopItems.filter(it=>!['gear','engraving'].includes(it.kind));
  const stock={
    potions:supplies.filter(it=>Jl[it.kind]),
    tools:supplies.filter(it=>!Jl[it.kind]),
    gear:data.shopItems.filter(it=>it.kind==='gear')
  };
  const tab=Object.hasOwn(stock,state.shopSubView)?state.shopSubView:'potions';
  const tabs=[['potions','물약'],['tools','부적·재료'],['gear','장비']].map(([key,label])=>[key,label,stock[key].length]);
  const rows=stock[tab].map(item=>{
    if (tab!=='gear') return tb(item,state);
    const gear=data.gearsById[item.targetId], unlocked=S11.isFloorUnlocked(state,item.unlockFloor);
    const stats=S11.gearStats(gear,{itemLv:1,quality:100,enhance:0});
    return ie({
      rarity:gear.rarity,name:gear.name,pills:partyStockPill(state,gear.id),
      sub:`${En[gear.slot].label} · ${Xl(stats)}${gear.passive?' · '+gear.passive:''}`,
      extra:unlocked?'':`<span class="item-sub">${item.unlockFloor} 개방 후 구매</span>`,
      side:`<button type="button" class="pill-btn accent mono" data-action="buy-shop" data-shop-id="${item.id}"
        ${unlocked && !state.inDungeon && state.gold>=item.cost?'':'disabled'}>${item.cost}G</button>`
    });
  });
  Ae(root,`<div class="page shop-screen">
    ${to(`${w('shop')} 원정 보급상점`)}
    ${Ze(tabs,tab,{action:'facility-sub',key:'sub',label:'상점 품목'})}
    ${tab==='gear'?`<div class="notice"><span>전열 장비 · 두 사람 모두 착용 가능<br>판매품은 장비 Lv.1, 품질 100으로 고정돼.</span></div>`:''}
    <div class="list-col">${rows.join('')}</div>
    <section class="card" id="shop-farming-notice">
      <b class="card-title">장비와 각인 수집</b>
      <p class="card-text">전투 후 얻은 유물을 감정하거나 보물상자를 열어 봐. 장비 레벨과 품질, 수식어가 달라져.</p>
      <div class="cta-row">
        <button type="button" class="pill-btn" data-action="town-facility" data-facility="appraiser">${w('appraiser')} 감정소로</button>
        <button type="button" class="pill-btn" data-action="town-facility" data-facility="codex">${w('codex')} 도감 보상</button>
      </div>
    </section>
  </div>`);
}

function corePassives(current,next,worn) {
  if (next.slot!=='core') return next.passive?`<div class="inspect-passive">${next.passive}</div>`:'';
  const loses=!worn && current?.id!==next.id && current?.passive;
  return `${loses?`<div class="muted">해제 · ${current.passive}</div>`:''}
    ${next.passive?`<div class="inspect-passive">${worn?'착용 중':'장착 시'} · ${next.passive}</div>`:''}`;
}

export function patchGear(html) {
  function replace(from,to) {
    if (html.split(from).length!==2) throw Error('Unexpected party gear binding '+from);
    html=html.replace(from,()=>to);
  }
  function renderer(from,until,fn) {
    const start=html.indexOf(from),end=html.indexOf(until,start);
    if (start<0 || end<=start) throw Error('Missing party gear renderer '+from);
    replace(html.slice(start,end),String(fn)+'\n');
  }
  replace('desc:"물약 · 부적 · 강화 재료"','desc:"물약 · 재료 · 전열 장비"');
  renderer('function Ny(e,n){','var Yl=',Ny);
  renderer('function ob(e,n,t){','function rb(',ob);
  replace('function Ah(e,n,t,o,r,i){',String(corePassives)+'\n'+String(partyStockPill)+'\nfunction Ah(e,n,t,o,r,i){');
  replace('${o.passive?`<div class="inspect-passive">✦ ${o.passive}</div>`:""}','${corePassives(a?.db,o,i)}');
  replace('extra:Uu(e,n,t,c),target:ql(', 'extra:(r.coreEffect?`<span class="item-sub">${r.passive}</span>`:"")+Uu(e,n,t,c),target:ql(');
  replace('코어는 능력치가 고정이라 강화·각인·확장을 할 수 없어.','코어는 강화·각인·확장을 할 수 없어.');
  replace('${Ay(r,e,n)}','${Ay(r,e,n)}${i.slot==="core"?`<div class="inspect-text">${Xl(i.stats)}${i.passive?" · "+i.passive:""}</div>`:""}');
  return html;
}
