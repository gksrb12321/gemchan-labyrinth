// Runs inside the bundled UI. Reuse its slot, filter, detail and training
// renderers for both heroes, including the selected hero's member view.
function rb(root,state,data) {
  const hero=Je(state), view=ye(state,hero);
  const library=S11.getLibrarySnapshot(state,data,hero), stats=C(state,data,hero);
  const tab=state.librarySubView==='decode'?'decode':'loadout';
  const tabs=[['loadout','전투 편성'],['decode',hero==='gptchan'?'스킬북':'해독·스킬북',
    library.skillBooks.length+library.visibleDecode.length]];
  const books=library.skillBooks.map(sk=>`
    <div class="skill-detail ${je(sk.rarity)}">
      <div class="inspect-title">${ze(sk.rarity)}<strong>${sk.name}</strong><span class="s-pill mono">${Ps(sk)}</span></div>
      <div class="inspect-text">${sk.desc}</div>
      <div class="inspect-actions"><button type="button" class="pill-btn accent" data-action="use-skill-book"
        data-skill-id="${sk.id}" ${state.inDungeon?'disabled':''}>${D(hero)}에게 가르치기</button></div>
    </div>`).join('');
  const content=tab==='decode'?books+fb(library,view,stats,data):ub(library,view,stats,data);
  Ae(root,`
    <div class="page library-screen" data-tab="${tab}">
      ${to(`${w('library')} 마법 도서관`)}
      ${kt(state,data)}
      ${Ze(tabs,tab,{action:'facility-sub',key:'sub',label:'도서관'})}
      ${content}
    </div>`);
}

// Four-slot tiles have room for one value. The full formula stays in the detail panel.
function slotPower(skill,scaling) {
  if (!scaling) return '';
  if (scaling.effect==='shield') return `방벽 ${scaling.base}`;
  if (scaling.effect==='utility') return `연산 +${skill.calcGain}`;
  return `기본 ${scaling.base}${scaling.hits>1?'×'+scaling.hits:''}`;
}

export function patchBooks(html) {
  function replace(from,to) {
    if (html.split(from).length!==2) throw Error('Unexpected library binding '+from);
    html=html.replace(from,()=>to);
  }
  function replaceFunction(name,end,fn='') {
    const start='function '+name+'(';
    const i=html.indexOf(start),j=html.indexOf(end,i);
    if (i<0 || j<=i) throw Error('Unexpected library renderer '+name);
    replace(html.slice(i,j),String(fn)+'\n');
  }
  replaceFunction('rb','var Ps=',rb);
  replaceFunction('pb','function fb(',slotPower);
  replace('<span class="loadout-scale"><span class="mono">${Ps(e)}</span> ${s?.shortLabel||""}</span>',
    '<span class="loadout-scale mono">AP${e.ap} · MP${e.mp} · ${slotPower(e,s)}</span>');
  replace('e.visibleDecode.length===0?`<div class="empty-row">${l}</div>`',
    'e.visibleDecode.length===0?(e.skillBooks.length?"":`<div class="empty-row">${l}</div>`)');
  replace('o.skills.every(d=>d.owner==="gptchan"||','o.skills.every(d=>d.owner!==n.memberId||');
  replace('x==="gemchan"?s(Ha(e.state,n,Number(g),y)):s(Cc(e.state,n,x,Number(g),y),`${D(x)} 스킬 순서를 바꿨어.`)',
    's(S11.equipSkill(e.state,n,x,Number(g),y),`${D(x)} ${Number(g)+1}번 슬롯에 ${n.skillsById[y].name} 장착!`)');
  replace('f(Da,g)','f(S11.useSkillBook,g)');
  replace('x=qo(e.state,y);','x=S11.getSkillTrainingQuote(e.state,y);');
  replace('s(Js(e.state,n,y.id,x.xp))','s(S11.trainSkill(e.state,n,y.id,x.xp))');
  replace('s(Qs(e.state,n,g,y))','s(S11.selectSkillBranch(e.state,n,g,y))');
  replace('x.consumedBook&&(e.state.selectedInvItem=null)',
    'x.consumedBook&&Object.assign(e.state,{selectedHero:n.skillsById[y].owner,selectedInvItem:null,selectedLibrarySkillId:y,librarySubView:"loadout"})');

  // Book inventory and the single tracked target are shared, but each hero
  // only sees their own eligible titles when choosing a target.
  replace('t.skills.filter(c=>Ie(n,c)&&','t.skills.filter(c=>c.owner===Je(n)&&S11.missingBook(n,c)&&');
  replace('!ua(n,t),onSelect:()=>o(n.trackedBook','!S11.canBind(n,t),onSelect:()=>o(n.trackedBook');
  replace('let x=Xc(e.state,n,g)','let x=S11.useBookmark(e.state,n,g)');
  replace('i=r?`${o.name} · ${Ou(o,r)}','i=r?`${D(o.owner)} · ${o.name} · ${Ou(o,r)}');
  replace('e.open("스킬북 추적"+(r?', 'e.open(D(Je(n))+" 스킬북 추적"+(r?');
  replace('(e.skillBooks||[]).filter(l=>!e.unlockedSkills.includes(l)).length',
    '(e.skillBooks||[]).filter(l=>n.skillsById[l]?.owner===e.memberId&&!e.unlockedSkills.includes(l)).length');
  replace('g.skillBooks.find(_=>!g.unlockedSkills.includes(_))','S11.getLibrarySnapshot(g,n,Je(g)).skillBooks[0]?.id');
  replace('selectedHero:"gemchan",inventoryTab:"consumables",selectedInvItem:`book:${y}`',
    'selectedHero:n.skillsById[y].owner,inventoryTab:"consumables",selectedInvItem:`book:${y}`');
  replace('let s=e.unlockedSkills.includes(i.id),a=s?', 'let s=ye(e,i.owner).unlockedSkills.includes(i.id),a=s?');
  replace('name:`[${i.name}] 스킬북`,rarity:i.rarity,desc:[`AP ${i.ap}', 'name:`[${i.name}] 스킬북`,rarity:i.rarity,desc:[`${D(i.owner)} 전용 · AP ${i.ap}');
  return html;
}
