import {benchQuotes,applyBench,fusionQuotes, applyFusion, protectedMaterial, singleGearAction, promotionModifiers} from '../engine/fusion.js';
import {getGearInfo, affixEffect, affixLabel, affixSlots} from '../engine/gear.js';

export function openFusion(modal, state, data, done, craft) {
  const close = {label:'닫기',tone:'modal-nav'};
  const db = g => data.gearsById[g.id];
  const title = g => '[' + db(g).rarity + '] ' + db(g).name + ' +' + g.enhance;
  const summary = g => title(g) + ' · ' + getGearInfo(g, data);
  const gearCard = (g, extra = '') => ({label: title(g) + '\n' + getGearInfo(g, data) + extra, cls: 'pack-choice', tone: 'gear-choice'});
  const choices = state.inventoryGear.filter(g => db(g) && !g.fractured);
  const materials = main => choices.filter(g => g !== main && db(main).slot === db(g).slot && !protectedMaterial(state, g));
  const price = q => q.gold + 'G · ◆' + q.shards + (q.metal ? ' · 금속 ' + q.metal : '');
  function pickMain() {
    modal.open('장비 가공 · 남길 본체', '같은 부위의 여분 장비를 재료로 써. 잠금·착용·프리셋·균열 장비는 재료로 쓸 수 없어.\n승급은 같은 등급 2개와 분해금속 4개로 도면 2종 중 하나를 골라. 일반부터 희귀까지 가능해.', [
      ...choices.map(g => ({...gearCard(g, ' · 재료 ' + materials(g).length + '개'),
        disabled: !materials(g).length && !g.freeReforge && !affixSlots(g,data).reserve, onSelect: () => pickDonor(g)})),
      {label:'부위 저격 유물 연성 · 분해금속 '+(state.metal||0)+'개',onSelect:craft},
      {label:'가루 세공 · 수식어 추출 및 부여  ›  가루 '+(state.affixDust || 0)+'개',onSelect:pickBench},close,
    ]);
  }
  function pickBench() {
    const bank=(state.extractedAffixes || []).map(m=>affixLabel(m,data));
    modal.open('수식어 세공대 · 가루 '+(state.affixDust||0)+'개','추출한 수식어는 원본에서 빠져. 강화 단계는 유지돼. 잠금·장착·프리셋 장비는 추출할 수 없어.\n보관 중 · '+(bank.join(', ')||'없음'),[
      ...choices.map(g=>({...gearCard(g),onSelect:()=>edit(g)})),{label:'← 장비 가공',tone:'modal-nav',onSelect:pickMain},close]);
  }
  function edit(g) {
    const list=benchQuotes(state,data,g.uid);
    modal.open('세공 · '+db(g).name,summary(g)+'\n가능한 작업을 누르면 바로 적용돼. 같은 수식어는 중복 부여할 수 없어.',[
      ...list.map(q=>({label:q.label+' · '+price(q),disabled:!q.affordable,onSelect:()=>{
        const result=applyBench(state,data,q);
        done(result,result);
      }})),{label:'← 세공대',tone:'modal-nav',onSelect:pickBench},close]);
  }
  function single(g,op) {
    const preview = singleGearAction(structuredClone(state),data,g.uid,op);
    if (!preview.ok) return {disabled:true,label:'무상 재단조 · 레벨을 올리거나 다음 층을 열어 줘'};
    return {label:(op==='free'?'무상 재단조 1회 사용':'예비와 교체')+' → '+preview.description,
      onSelect:()=>done(singleGearAction(state,data,g.uid,op),preview)};
  }
  function pickDonor(main) {
    modal.open('소모할 재료 선택', '남길 본체 · ' + summary(main) + '\n재료에 장착한 각인은 보관함으로 돌아가. 무상 재단조와 예비 교체에는 재료가 필요 없어.', [
      ...(main.freeReforge ? [single(main,'free')] : []),
      ...(affixSlots(main,data).reserve ? [single(main,'swap')] : []),
      ...materials(main).map(g => ({...gearCard(g), onSelect: () => pickRecipe(main, g)})),
      {label:'← 본체 선택', tone:'modal-nav', onSelect: pickMain}, close,
    ]);
  }
  function pickRecipe(main, donor) {
    const list = fusionQuotes(state, data, main.uid, donor.uid);
    const info = ['본체 · ' + summary(main), '재료 · ' + summary(donor),
      '보유 ' + state.gold + 'G · 파편 ' + state.shards + ' · 분해금속 ' + state.metal,
      '이식은 같은 위치를 교체해. 같은 이름과 단계가 만나면 최대 III까지 올라가.',
      list.some(q=>q.metal) ? '승급 도면 두 개 중 하나를 골라.' :
        '승급하려면 같은 등급과 부위, 해금된 상위 도면 2종이 필요해. 착용 중에는 요구 레벨도 확인해 줘.',
      !list.length && '작업 불가 · 품질 최대 120, 레벨은 내 레벨까지, 강화는 높은 단계만 계승해.'].filter(Boolean).join('\n');
    modal.open('가공 방법 선택', info, [
      ...list.map(q => ({ label: q.title + ' · ' + price(q),
        disabled: !q.affordable, onSelect: () => confirm(main, donor, q) })),
      {label:'← 재료 선택', tone:'modal-nav', onSelect: () => pickDonor(main)}, close,
    ]);
  }
  function confirm(main, donor, q) {
    const changed = q.patch.inscription;
    const slot = Object.values(q.patch.affixes || {}).find(m=>m.id===changed);
    const info = ['본체 · ' + summary(main), '결과 · ' + q.description,
      slot && '이식 효과 · '+affixEffect(slot,data),
      '소모 · ' + summary(donor), '재료의 각인 ' + donor.engravings.length + '개는 돌려받고 나머지 속성과 확장 칸은 사라져.',
      q.metal && '승급하면 원본 고유 효과가 사라지고 초과 각인은 반환돼. 보존할 수식어 1개로 도면의 같은 위치를 교체할 수 있어.',
      '비용 · ' + price(q)].filter(Boolean).join('\n');
    modal.open(q.title, info, [
      ...promotionModifiers(state,data,q).map(mod=>({label:affixLabel(mod,data)+' ('+affixEffect(mod,data)+') 보존 후 승급',
        onSelect:()=>done(applyFusion(state,data,q,mod.id),{...q,description:summary(main)})})),
      {label:q.metal?'도면 그대로 승급':'재료를 소모하고 가공', cls:'btn-gold', onSelect: () => done(applyFusion(state, data, q), q)},
      {label:'← 가공 방법 선택', tone:'modal-nav', onSelect: () => pickRecipe(main, donor)}, close,
    ]);
  }
  pickMain();
}
