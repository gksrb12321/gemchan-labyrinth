import { exchangeShards, investTown, investmentQuote } from '../engine/town.js';

const cost = row => row.cost.gold+'G · ◆'+row.cost.shards;
export function openTownInvestment(modal,state,data,done) {
  const balance=()=>state.gold+'G · ◆'+state.shards;
  function list() {
    const facilities=Object.keys(data.stage9Pack.townUpgrades.facilities).map(id=>{
      const q=investmentQuote(state,data,id);
      const status=({max:'✓ 완료',floor:q.row?.unlockFloor+' 해금 필요',funds:'재화 부족'})[q.reason] || '투자 가능';
      return {
        label:q.facility.name+'\n'+(q.row?'다음 Lv.'+q.row.lv+' · '+cost(q.row):'모든 혜택 적용 중')+'\nLv.'+q.lv+' / 5\n'+status,
        cls:'pack-choice',tone:'invest-choice'+(q.ok || !q.row?'':' is-short'),onSelect:()=>detail(id)
      };
    });
    modal.open('도시 투자 · '+balance(),'각 시설을 누르면 단계별 혜택과 비용을 볼 수 있어. 한 번 투자하면 혜택이 영구히 유지돼.',[...facilities,{label:'파편 교환 · 2G → ◆1',tone:'exchange-entry',onSelect:exchange},{label:'닫기',tone:'modal-nav'}]);
  }
  function exchange() {
    modal.open('파편 교환 · '+balance(),'남는 골드를 파편으로 바꿔. 교환한 파편은 골드로 되돌릴 수 없어.',[
      ...[10,50,250,1000].map(n=>({label:n*2+'G → ◆'+n,tone:'choice-half',disabled:state.gold<2*n,onSelect:()=>{
        if(exchangeShards(state,n)) done({mood:'happy',text:'파편 '+n+'개를 받았어!'});
        exchange();
      }})),{label:'← 시설 목록',tone:'modal-nav',onSelect:list},{label:'닫기',tone:'modal-nav'}
    ]);
  }
  function detail(id) {
    const q=investmentQuote(state,data,id);
    const levels=q.facility.levels.map(row=>({
      state:row.lv<=q.lv?'is-done':row===q.row?'is-next':'is-later',
      head:(row.lv<=q.lv?'✓ ':row===q.row?'▶ ':'')+'Lv.'+row.lv,
      price:row.lv<=q.lv?'적용 중':row.unlockFloor+' · '+cost(row),text:row.summary
    }));
    const warning=({max:'최고 단계',floor:q.row?.unlockFloor+' 해금 필요',funds:'재화 부족'})[q.reason];
    modal.open(q.facility.name+' Lv.'+q.lv+' · '+balance(),{levels},[
      {label:warning || 'Lv.'+q.row?.lv+' 영구 투자 · '+(q.row&&cost(q.row)),disabled:!q.ok, cls:'btn-gold',
        onSelect:()=>{
          const result=investTown(state,data,id,q.lv);
          if(result.ok) done(result.gem);
          detail(id);
        }},
      {label:'← 시설 목록',tone:'modal-nav',onSelect:list},{label:'닫기',tone:'modal-nav'}
    ]);
  }
  list();
}
