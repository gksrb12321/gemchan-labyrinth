import { applyEngravingCraft, engravingPrice, promotionStep, quoteEngravingCraft, usableEngravings } from '../engine/engravingCraft.js';
import { describeEngraving, forbiddenCount, isForbidden, rankOf } from '../engine/engravingEffects.js';
import { synthesizeMutation } from '../engine/workshop.js';
import { alchemyXp } from '../engine/town.js';

const price = c => c.gold + 'G · 파편 ' + c.shards + (c.catalysts ? ' · 촉매 ' + c.catalysts : '');
const rule = '금기 1개당 저주 2개 · 최대 2개 장착\n정화·극복·승급·봉인 불가';
const tile = (label,onSelect,disabled = false,tone = '') => ({label,cls:'pack-choice',tone,onSelect,disabled});
function pieceName(data,e) {
  const db = describeEngraving(data,e);
  const status = db.mutated ? '변이' : db.tier === 'common' ? '기초' :
    e.state === 'purified' ? '정화' : e.state === 'overcome' ? '극복' : '저주 ' + (e.progress||0) + '/' + db.target;
  return db.name + ' · ' + status + ' · #' + e.uid;
}

export function openEngravingAlchemy(modal,state,data,action,dataset,finish) {
  if (state.inDungeon) return;
  const show = (title,body,choices,back) => {
    if (back) choices.push({label:'이전',tone:'modal-nav',onSelect:back});
    choices.push({label:'닫기',tone:'modal-nav'});
    modal.open(title,body,choices);
  };
  const bag = usableEngravings(state).sort((a,b)=>rankOf(a)-rankOf(b));
  const stock = '보유 ' + price({...state,catalysts: state.catalysts || 0});
  const same = id => bag.filter(e => e.id === id);
  const materials = (list,pick,disabled=()=>false) => list.map(e => tile(pieceName(data,e)+'\n'+
    describeEngraving(data,e).optDesc,()=>pick(e),disabled(e)));
  const summary = (req,back) => {
    const q = quoteEngravingCraft(state,data,req);
    if (!q.ok) return finish(q);
    const ingredients = q.uids.map(uid=>bag.find(e=>e.uid===uid));
    const base = ingredients[0];
    const promoting = q.type === 'promote';
    const result = describeEngraving(data,{id:q.resultId,rank:q.rank});
    const details = promoting
      ? [pieceName(data,base) + ' → ' + result.name, describeEngraving(data,base).optDesc + ' → ' + result.optDesc,
         base.state === 'purified' && '정화 상태 유지 · 수치 효과 50%',
         base.state === 'active' && result.curseDesc && '저주 유지 · '+result.curseDesc+'\n'+result.overcomeDesc+' ('+(base.progress||0)+'/'+result.target+')',
         '본체 상태와 진행도 유지']
      : [result.optDesc, result.curseDesc, rule];
    const consume = ingredients.slice(promoting ? 1 : 0).map(e=>pieceName(data,e));
    const body = [...details,'소모할 각인\n'+consume.join('\n'),'비용 '+price(q.cost)+' · 연금 +'+q.xp,stock].filter(Boolean).join('\n');
    show(promoting ? result.name+' 승급 확인' : result.name,body,[
      {label:q.canPay ? '재료 소모 · '+(promoting ? '승급' : '금기 융합')+' 확정' : '재화 부족',
       cls:'btn-gold',disabled:!q.canPay,onSelect:()=>finish(applyEngravingCraft(state,data,q))},
    ],back);
  };

  function promoteList() {
    const bases = bag.filter(e=>promotionStep(data,e));
    const options = bases.map(base=>{
      const step = promotionStep(data,base);
      const donors = same(base.id).filter(e=>e!==base);
      const ready = donors.some(e=>rankOf(e)>=step.materialRequirement.minRank) || donors.length >= 2;
      const result = describeEngraving(data,{...base,rank:step.toRank});
      return {ready,button:tile([pieceName(data,base)+' → '+result.label, result.optDesc,
        price(engravingPrice(state,step.cost)) + (ready ? '' : ' · 재료 부족')].join('\n'),()=>chooseDonor(base),false,ready ? '' : 'is-short')};
    });
    show('각인 승급 · 본체 선택',
      '같은 각인 I 이상 1개로 II 승급\nII 이상 1개 또는 I 이상 2개로 III 승급\n장착·잠금·프리셋 재료 제외 · 상태와 진행도 유지\n'+
      (options.length ? stock : '보관함에 승급할 수 있는 각인이 없어.'),
      options.sort((a,b)=>b.ready-a.ready).map(x=>x.button));
  }

  function chooseDonor(base,first) {
    const step = promotionStep(data,base);
    const donors = same(base.id).filter(e=>e!==base && e!==first);
    const preview = describeEngraving(data,{...base,rank:step.toRank});
    const current = ()=>chooseDonor(base,first);
    const pick = e => {
      if (!first && rankOf(e)<step.materialRequirement.minRank) return chooseDonor(base,e);
      summary({type:'promote',uids:[base,first,e].filter(Boolean).map(p=>p.uid)},current);
    };
    show(step.label+' · '+(first ? '두 번째 재료' : '재료 선택'),[
      '본체 '+pieceName(data,base), preview.optDesc,
      base.state==='active' && preview.curseDesc && '저주 · '+preview.curseDesc+'\n'+preview.overcomeDesc,
      price(engravingPrice(state,step.cost)),
      first ? '첫 재료 '+pieceName(data,first) : step.toRank===3 ? 'II 이상 1개 또는 I 이상 2개 필요' : 'I 이상 1개 필요',
      !donors.length && '보관함에 같은 각인이 없어.'
    ].filter(Boolean).join('\n'),materials(donors,pick,e=>!first && donors.length<2 && rankOf(e)<step.materialRequirement.minRank),
    first ? ()=>chooseDonor(base) : promoteList);
  }

  function forbiddenList() {
    const choices = data.forbiddenFusions.recipes.map(r=>{
      const names = r.ingredients.map(id=>(same(id).length ? '✓ ' : '✗ ')+data.engravingsById[id].name);
      return tile([r.name,names.join(' + '),price(engravingPrice(state,r.cost))].join('\n'),()=>selectPair(r),false,r.ingredients.every(id=>same(id).length) ? '' : 'is-short is-missing');
    });
    show('금기 융합 · 10종',rule+' · 현재 '+forbiddenCount(state)+'개 장착\n'+stock,choices);
  }

  function selectPair(recipe,selected=[]) {
    const forbidden = isForbidden(recipe);
    const ids = forbidden ? recipe.ingredients : [recipe.a,recipe.b];
    const db = data.engravingsById[forbidden ? recipe.id : recipe.result];
    const back = selected.length ? ()=>selectPair(recipe,selected.slice(0,-1)) : forbidden ? forbiddenList : undefined;
    const current = ()=>selectPair(recipe,selected);
    const details = [db.optDesc, db.curseDesc, forbidden && rule,
      forbidden ? price(engravingPrice(state,recipe.cost)) : '연금 +'+alchemyXp(state,10),
      '소모할 재료 · 승급 단계는 계승되지 않아.',
      ...ids.map((id,i)=>selected[i] ? '✓ '+pieceName(data,selected[i]) : data.engravingsById[id].name+' · 사용 가능 '+same(id).length+'개')];
    const pick = e => {
      const pair = [...selected,e];
      if (forbidden && pair.length===2) return summary({type:'forbidden',recipeId:recipe.id,uids:pair.map(p=>p.uid)},current);
      selectPair(recipe,pair);
    };
    const next = ids[selected.length];
    if (next) details.push(data.engravingsById[next].name+' 선택');
    const choices = next ? materials(same(next),pick) : [
      {label:'재료 소모 · 변이 합성 확정',cls:'btn-gold',onSelect:()=>finish(synthesizeMutation(state,data,Number(dataset.recipeIdx),selected.map(e=>e.uid)))}
    ];
    show(db.name,details.filter(Boolean).join('\n'),choices,back);
  }

  if (action==='promote-eng') {
    const base = bag.find(e=>e.uid===dataset.engUid);
    return base && promotionStep(data,base) ? chooseDonor(base) : promoteList();
  }
  if (action==='fuse-forbidden') return forbiddenList();
  if (action==='synthesize-mut') {
    const recipe = data.mutationRecipes[Number(dataset.recipeIdx)];
    if (recipe) selectPair(recipe);
    return;
  }
  if (action==='lock-eng') {
    const e = state.engravingsBag.find(e=>e.uid===dataset.engUid);
    if (!e || isForbidden(e)) return;
    e.locked = !e.locked;
    finish({ok:true,gem:{mood:'happy',text:e.locked ? '합성 재료로 쓰지 않도록 잠갔어.' : '각인 잠금을 풀었어.'}});
  }
}
