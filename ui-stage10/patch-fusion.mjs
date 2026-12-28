import { readFileSync } from 'node:fs';

// These functions run in the supplied Stage 10 module. Reuse its eligibility,
// quotes, pricing and final transactions rather than maintaining another ruleset.
function fusionTools(modal, state) {
  const units = {gold:'G',shards:'파편',metal:'분해금속',catalysts:'촉매',dust:'가루'};
  const price = (cost,missing=false) => Object.entries(units).flatMap(([key,label]) => {
    const amount = (cost[key] || 0) - (missing ? state[key==='dust'?'affixDust':key] || 0 : 0);
    return amount>0 ? [key==='gold'?amount+'G':label+' '+amount] : [];
  }).join(' · ');
  const payment = cost => price(cost,true) ? '부족 '+price(cost,true) : price(cost)||'추가 비용 없음';
  const row = (label, value, tone='') => value ? `<div class="fxn-row ${tone}"><span>${re(label)}</span><b>${re(value)}</b></div>` : '';
  const note = (text, tone='') => text ? `<div class="fxn-note ${tone}">${re(text)}</div>` : '';
  const bill = cost => row('비용',price(cost)||'재화 소모 없음') + row('부족',price(cost,true),'loss');
  const pick = (title, detail, apply, disabled=false, tone='') =>
    ({label:[title,detail].filter(Boolean).join('\n'),cls:'pack-choice',tone:'fxn-choice '+tone,disabled,onSelect:apply});
  const confirm = (label, apply, disabled=false) =>
    ({label:disabled?'재료 또는 비용 부족':label,cls:'btn-gold',tone:'fxn-confirm',disabled,onSelect:apply});
  const sheet = (title, body, buttons, back) => modal.open(title,{html:`<div class="fxn-sheet">${body}</div>`},
    [...buttons,...(back ? [{label:'이전 단계',onSelect:back,tone:'modal-nav'}] : [])],{closable:true});
  return {price,payment,row,note,bill,pick,confirm,sheet};
}

function fusionGears(state,data) {
  return state.inventoryGear.filter(item=>data.gearsById[item.id] && !data.gearsById[item.id].partyOnly && !Qt(state,item));
}

function fusionBook(state,data) {
  const pieces = qt(state).sort((a,b)=>Ce(a)-Ce(b));
  const matching = id => pieces.filter(piece=>piece.id===id);
  function promote(base) {
    const step = ft(data,base);
    if (!step) return null;
    const pool = matching(base.id).filter(piece=>piece!==base);
    const req = step.materialRequirement;
    const ready = [req,req.altMaterial].some(rule=>rule && pool.filter(p=>Ce(p)>=rule.minRank).length>=rule.count);
    return {base,step,pool,ready,cost:zt(state,step.cost)};
  }
  const promotions = pieces.map(promote).filter(Boolean);
  const list = forbidden => (forbidden ? data.forbiddenFusions.recipes : data.mutationRecipes).map((recipe,index)=>{
    const ids = forbidden ? recipe.ingredients : [recipe.a,recipe.b];
    const result = data.engravingsById[forbidden ? recipe.id : recipe.result];
    const missing = ids.filter(id=>!matching(id).length);
    const cost = forbidden ? zt(state,recipe.cost) : Ge(state,recipe.cost?.gold||0,recipe.cost?.shards||0,'mutation');
    return {recipe,index,ids,result,missing,cost,forbidden};
  });
  return {matching,promotions,list};
}

// Counts describe available ingredients. Currency shortfalls appear per quote.
function zy(state,data) {
  const items = fusionGears(state,data);
  const book = fusionBook(state,data);
  const pairs = items.filter(a=>items.some(b=>b!==a && data.gearsById[a.id].slot===data.gearsById[b.id].slot));
  const ready = forbidden => book.list(forbidden).filter(recipe=>!recipe.missing.length).length;
  const count = n=>n ? '재료 충족 '+n+'종' : '재료 확인';
  const card = (action,title,desc,badge,tone='')=>`<button type="button" class="fxn-card ${tone}" data-action="${action}">
    <strong>${title}</strong><span>${desc}</span><b>${badge} ›</b></button>`;
  return `<div class="fxn-home">
    <div class="section-head"><span class="section-title">장비</span><span class="muted">파티 공용</span></div>
    ${card('open-fusion','장비 합성','같은 부위 2개로 하나를 개선해요.',pairs.length?'본체 후보 '+pairs.length+'개':'조건 보기')}
    <div class="section-head"><span class="section-title">각인</span><span class="muted">보관함에서 선택</span></div>
    ${card('promote-eng','각인 승급','같은 각인으로 단계를 올려요.',count(new Set(book.promotions.filter(p=>p.ready).map(p=>p.base.id)).size))}
    ${card('synthesize-mut','변이 합성','서로 다른 각인 2개로 새 효과를 얻어요.',count(ready(false)))}
    ${card('fuse-forbidden','금기 융합','각인 2개를 합쳐요. 장착 시 저주 2개.',count(ready(true)),'loss')}
    <div class="fxn-note">마지막 확인 전에는 재료와 재화가 소모되지 않아요.</div>
  </div>`;
}

function ju(modal,state,data,finish,openRelic) {
  const {row,note,bill,payment,pick,confirm,sheet} = fusionTools(modal,state);
  const items = fusionGears(state,data);
  const db = item => data.gearsById[item.id];
  const name = item => `[${db(item).rarity}] ${db(item).name} +${$e(item)}`;
  const ident = item => name(item)+'  #'+item.uid;
  const choose = (item,detail,fn,disabled=false)=>pick(ident(item),[ue(item,data),detail].filter(Boolean).join('\n'),fn,disabled,je(db(item).rarity));
  const operation = quote => quote.title.replace('본체 합성 · 품질','품질').replace('재단조 · 장비 Lv.','장비 Lv.');
  const donors = base=>items.filter(other=>other!==base && db(other).slot===db(base).slot);
  const guard = '착용·잠금·프리셋을 해제하고 균열을 수리해 주세요. 코어는 사용할 수 없어요.';
  function start() {
    const options = items.filter(item=>donors(item).length || item.freeReforge || Ee(item,data).reserve);
    sheet('1 / 3　남길 장비',note(options.length?'같은 부위의 다른 장비 1개를 소모해요.':'같은 부위의 여분 장비 2개가 필요해요.','focus')+
      note(guard),[
      ...options.map(base=>choose(base,'같은 부위 재료 '+donors(base).length+'개',()=>materials(base))),
      pick('수식어 세공대','장비 하나로 품질을 올리거나 수식어를 추출·부여해요.',bench),
      pick('부위 지정 유물 연성','장비 대신 재화를 사용해요.',openRelic)
    ]);
  }

  function materials(base) {
    const singles = [base.freeReforge&&'free',Ee(base,data).reserve&&'swap'].filter(Boolean).map(op=>{
      const preview = sl(structuredClone(state),data,base.uid,op);
      const label = op==='free' ? '무상 재단조 1회' : '예비 수식어와 교체';
      return pick(label,preview.ok?'재료 소모 없음':'레벨을 올리거나 다음 층을 열어 주세요.',()=>
        sheet(label,row('본체',ident(base))+row('결과',preview.description,'gain')+note('재료 장비는 사용하지 않아요.'),
          [confirm(label+' 확정',()=>finish(sl(state,data,base.uid,op),preview))],()=>materials(base)),!preview.ok);
    });
    const options = donors(base).map(donor=>{
      const quotes = rl(state,data,base.uid,donor.uid);
      return choose(donor,quotes.length ? [...new Set(quotes.map(q=>q.op==='quality'?'품질 향상':q.title.split(' · ')[0]))].join(' / ') : '두 장비로 바꿀 수 있는 속성이 없어요.',
        ()=>methods(base,donor,quotes),!quotes.length);
    });
    sheet('2 / 3　소모할 장비',row('남김',ident(base),'gain')+note('선택한 장비는 사라지고 그 안의 각인은 돌아와요.','loss'),
      [...options,...singles],start);
  }

  function methods(base,donor,quotes) {
    const hint = quotes.some(q=>q.metal) ? '승급은 새 장비로 바뀌어요. 도면을 고르면 결과를 미리 볼 수 있어요.'
      : '승급은 같은 등급의 장비 2개와 해금한 상위 도면 2종이 필요해요.';
    sheet('3 / 3　변경할 항목',row('남김',ident(base),'gain')+row('소모',ident(donor),'loss')+
      note('한 가지 작업만 적용돼요. 비용이 부족해도 미리 볼 수 있어요.')+note(hint),
      quotes.map(q=>pick(operation(q),payment(q),()=>{
        const mods = il(state,data,q);
        const back = ()=>methods(base,donor,quotes);
        if (!mods.length) return review(base,donor,q,null,back);
        const preserve = ()=>sheet('승급 시 남길 수식어',row('도면',q.title)+note('기본 도면의 같은 위치에 수식어 1개를 덮어쓸 수 있어요.'),
          [...mods.map(m=>pick(tn(m,data),Do(m,data),()=>review(base,donor,q,m,preserve))),
            pick('기본 도면 사용','기존 수식어를 옮기지 않아요.',()=>review(base,donor,q,null,preserve))],back);
        preserve();
      },false,q.affordable?'':'is-short')),()=>materials(base));
  }

  function review(base,donor,q,mod,back) {
    // Resolve promotion overrides and excess sockets on a copy even if short
    // on funds. The real transaction still revalidates identity and price.
    const sim = structuredClone(state);
    for (const key of ['gold','shards','metal']) sim[key]=Math.max(sim[key]||0,q[key]||0);
    const applied = al(sim,data,q,mod?.id);
    if (!applied.ok) return sheet('다시 선택해 주세요',note('재료나 비용이 바뀌었어요.'),[],start);
    const result = sim.inventoryGear.find(x=>x.uid===base.uid);
    function direct(item) {
      const gear = db(item), stats = S11.gearStats(gear,item), extra = jr(gear.slot,item,data).affix;
      return zu.map(([key])=>(stats[key]||0)+(extra[key]||0));
    }
    const before=direct(base),after=direct(result);
    const changes = zu.map(([,label],i)=>before[i]===after[i]?'':row(label,before[i]+' → '+after[i],before[i]<after[i]?'gain':'loss')).join('');
    sheet('장비 합성 확인',row('작업',operation(q))+row('결과',name(result),'gain')+note(ue(result,data))+
      (changes?note('장비 자체 수치 · 각인과 착용 효과 제외')+changes:note('장비 자체 수치는 그대로예요.'))+
      row('본체',ident(base))+row('소모',ident(donor),'loss')+
      row('반환',applied.returned?'각인 '+applied.returned+'개 → 보관함':'')+
      note(q.metal?'본체의 고유 효과도 새 도면으로 교체돼요.':'재료에서 옮기지 않은 속성과 확장 칸은 사라져요.')+
      bill(q),[confirm('장비 1개 소모 · 합성 확정',()=>finish(al(state,data,q,mod?.id),{...q,description:name(result)+' · '+ue(result,data)}),!q.affordable)],back);
  }

  function bench() {
    const bank = (state.extractedAffixes||[]).map(x=>tn(x,data));
    sheet('수식어 세공대',row('보관',bank.join(', ')||'없음')+note(guard),items.map(item=>{
      const jobs=ll(state,data,item.uid);
      const chooseJob = ()=>sheet('세공할 항목',row('장비',ident(item)),jobs.map(job=>pick(job.label,payment(job),()=>{
        const caution = job.action==='extract'?'추출한 수식어는 장비에서 빠져요.':job.action==='insert'?'보관한 수식어 1개를 사용해요.':'장비는 그대로 남아요.';
        sheet('세공 확인',row('장비',ident(item))+row('작업',job.label)+note(caution)+bill(job),
          [confirm('세공 확정',()=>{const result=Hu(state,data,job);finish(result,result);},!job.affordable)],chooseJob);
      })),bench);
      return choose(item,jobs.length?'':'가능한 작업 없음',chooseJob,!jobs.length);
    }),start);
  }
  start();
}

function engravingFlow(modal,state,data,action,dataset,finish) {
  const {price,payment,row,note,bill,pick,confirm,sheet} = fusionTools(modal,state);
  const {matching,promotions,list} = fusionBook(state,data);
  const describe = piece => {
    const db=we(data,piece);
    return db.tier==='common' || db.mutated ? db.name+' · #'+piece.uid : Yt(data,piece);
  };
  const effect = piece => we(data,piece).optDesc;
  const unavailable = '장착·잠금·프리셋에 든 각인은 제외돼요.';
  const forbiddenRisk = '장착 시 저주 2개 · 파티 최대 2개 장착\n정화·극복·승급·봉인 불가';
  const sortReady = (a,b)=>Number(b.ready)-Number(a.ready);
  const xp = amount => row('연금 숙련','+'+amount);
  function promoteList() {
    const options = promotions.sort(sortReady).map(p=>{
      const {base,step,cost,ready}=p;
      const need = step.toRank===2 ? '같은 각인 I 이상 1개 필요' : '같은 각인 II 이상 1개 또는 I 이상 2개 필요';
      return pick(describe(base),ready ? step.label+' · '+payment(cost) : need,
        ()=>material(p),!ready);
    });
    sheet('1 / 2　남길 각인',note('본체의 단계만 올려요. 정화 상태와 극복 진행도는 유지돼요.','focus')+
      note('I → II　같은 각인 I 이상 1개 소모\nII → III　같은 각인 II 이상 1개 또는 I 이상 2개 소모')+
      note(unavailable)+note(!options.length && '승급할 수 있는 각인이 없어요.','loss'),options);
  }

  function material(p,first=null) {
    const {base,step,pool,cost}=p;
    const target={...base,rank:step.toRank};
    const detail = first?'두 번째 재료를 골라 주세요.':step.toRank===3?'II 이상 1개 또는 I 이상 2개를 골라 주세요.':'I 이상 1개를 골라 주세요.';
    const choices = pool.filter(piece=>piece!==first).map(piece=>{
      const needSecond=!first && Ce(piece)<step.materialRequirement.minRank;
      return pick(describe(piece),needSecond?'같은 각인 1개 추가 필요':effect(piece),()=>{
        if (needSecond) return material(p,piece);
        const parts = [base,first,piece].filter(Boolean);
        const quote=pr(state,data,{type:'promote',uids:parts.map(x=>x.uid)});
        if (!quote.ok) return finish(quote);
        const db=we(data,target);
        const risk=base.state==='active'&&db.curseDesc;
        sheet('각인 승급 확인',row('결과',db.name,'gain')+row('현재',effect(base))+row('승급 후',effect(target),'gain')+
          note(base.state==='purified'?'정화 유지 · 위 수치 효과의 50% 적용':risk?'저주 유지 · '+risk+'\n'+db.overcomeDesc+' ('+(base.progress||0)+'/'+db.target+')':'본체 상태와 진행도 유지')+
          row('본체',describe(base))+parts.slice(1).map(x=>row('소모',describe(x),'loss')).join('')+xp(quote.xp)+bill(quote.cost),
          [confirm('재료 '+(parts.length-1)+'개 소모 · 승급 확정',()=>finish(Li(state,data,quote)),!quote.canPay)],()=>material(p,first));
      },needSecond && pool.length<2);
    });
    sheet('2 / 2　소모할 각인',row('본체',describe(base))+row('승급 후',effect(target),'gain')+bill(cost)+
      row('첫 재료',first&&describe(first),'loss')+note(detail)+note(!p.ready&&'보관함에 사용 가능한 재료가 부족해요.','loss'),
      choices,first?()=>material(p):promoteList);
  }

  const forbidden = action==='fuse-forbidden';
  const recipes = list(forbidden);
  const ingredientName = id=>data.engravingsById[id].name;
  function recipeList() {
    const options = recipes.slice().sort((a,b)=>a.missing.length-b.missing.length).map(entry=>{
      const {ids,result,missing,cost}=entry;
      const items = ids.map(id=>(missing.includes(id)?'필요 ':'보유 ')+ingredientName(id)).join(' + ');
      return pick(result.name,items+'\n'+(missing.length?'재료 '+(2-missing.length)+'/2':payment(cost)),
        ()=>select(entry),false,missing.length?'is-short':'');
    });
    sheet(forbidden?'금기 융합':'변이 합성',note('서로 다른 각인 2개를 소모해요. 승급 단계는 옮겨지지 않아요.')+
      (forbidden?note(forbiddenRisk+' · 현재 '+Fn(state)+'개','loss'):note('결과는 변이 각인 I로 보관함에 들어가요.'))+note(unavailable),options);
  }
  function select(entry,chosen=[]) {
    const {ids,result,missing,cost}=entry;
    const header=row('결과',forbidden?result.name:we(data,{id:result.id,rank:1}).name,'gain')+note(result.optDesc,'focus')+
      (forbidden?row('저주',result.curseDesc,'loss')+note(forbiddenRisk,'loss'):'');
    if (missing.length) return sheet('재료 확인',header+row('필요',missing.map(ingredientName).join(' + '),'loss')+note(unavailable)+bill(cost),[],recipeList);
    // When only one copy exists its name, rank, state and UID remain visible
    // in the confirmation. Never silently choose between different copies.
    const selected=chosen.slice();
    while (selected.length<ids.length && matching(ids[selected.length]).length===1) selected.push(matching(ids[selected.length])[0]);
    const back=chosen.length?()=>select(entry,chosen.slice(0,-1)):recipeList;
    const consumed=selected.map(piece=>row('소모',describe(piece),'loss')).join('');
    if (selected.length<ids.length) {
      const next=ids[selected.length];
      return sheet('소모할 '+ingredientName(next),header+consumed+note('승급 단계와 진행도는 사라져요.'),
        matching(next).map(piece=>pick(describe(piece),effect(piece),()=>select(entry,[...selected,piece]))),back);
    }
    const uids=selected.map(x=>x.uid);
    const quote=forbidden ? pr(state,data,{type:'forbidden',recipeId:entry.recipe.id,uids}) : null;
    if (quote&&!quote.ok) return finish(quote);
    const title=forbidden?'금기 융합':'변이 합성';
    sheet(title+' 확인',header+consumed+note('두 재료의 승급 단계와 진행도는 사라져요.')+
      xp(quote?.xp??Qo(state,10))+bill(cost),
      [confirm('각인 2개 소모 · '+title+' 확정',()=>finish(forbidden?Li(state,data,quote):eu(state,data,entry.index,uids)),
        quote ? !quote.canPay : !!price(cost,true))],back);
  }
  if (action==='promote-eng') {
    const current = promotions.find(p=>p.base.uid===dataset.engUid);
    return current?material(current):promoteList();
  }
  const entry = recipes[Number(dataset.recipeIdx)];
  return entry?select(entry):recipeList();
}

export function patchFusion(html) {
  const css=readFileSync(new URL('./fusion.css',import.meta.url),'utf8');
  function replace(start,stop,body) {
    const from=html.indexOf(start),end=html.indexOf(stop,from);
    if(from<0 || end<0 || html.lastIndexOf(start)!==from) throw Error('Missing Stage 10 fusion anchor '+start);
    html=html.slice(0,from)+body+html.slice(end);
  }
  const helpers=[fusionTools,fusionGears,fusionBook,engravingFlow].map(fn=>fn.toString()).join('\n');
  // Retain the original lock handler, modal and event dispatch.
  replace('function Gu(e,n,t,o,r,i){','if(o==="lock-eng"){',helpers+
    '\nfunction Gu(e,n,t,o,r,i){if(n.inDungeon)return;if(o!=="lock-eng")return engravingFlow(e,n,t,o,r,i);');
  replace('function ju(e,n,t,o,r){','var Eh=',ju.toString()+'\n');
  replace('function zy(e,n){','var Wl=',zy.toString()+'\n');
  replace('return e==="mutate"&&t.unshift(', '`<div class="filter-chips">${t.join("")}</div>`','return ');
  replace('mutate:[["mutate","각인 연금술"]','["craft","유물 연성"]','mutate:[["mutate","장비·각인"],');
  replace('</head>','</head>','<style>\n'+css+'\n</style>\n');
  return html;
}
