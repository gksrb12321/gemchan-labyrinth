import { fusionQuotes, applyFusion, protectedMaterial } from '../engine/fusion.js';
import { getGearInfo } from '../engine/gear.js';

export function openFusion(modal, state, data, done) {
  const close = {label:'닫기'};
  const db = g => data.gearsById[g.id];
  const summary = g => '[' + db(g).rarity + '] ' + db(g).name + ' +' + g.enhance + ' · ' + getGearInfo(g, data);
  const choices = state.inventoryGear.filter(g => db(g) && !g.fractured);
  const materials = main => choices.filter(g => g !== main && db(main).slot === db(g).slot && !protectedMaterial(state, g));
  function pickMain() {
    modal.open('장비 가공 · 남길 본체', '본체는 강화와 각인을 유지해. 같은 부위의 여분 장비 하나가 필요해. 잠금·착용·프리셋·균열 장비는 재료로 쓸 수 없어.', [
      ...choices.map(g => ({label: summary(g) + ' · 재료 ' + materials(g).length + '개',
        disabled: !materials(g).length, onSelect: () => pickDonor(g)})), close,
    ]);
  }
  function pickDonor(main) {
    modal.open('소모할 재료 선택', '남길 본체 · ' + summary(main) + '\n재료에 장착한 각인은 보관함으로 돌아가.', [
      ...materials(main).map(g => ({label: summary(g), onSelect: () => pickRecipe(main, g)})),
      {label:'← 본체 선택', onSelect: pickMain}, close,
    ]);
  }
  function pickRecipe(main, donor) {
    const list = fusionQuotes(state, data, main.uid, donor.uid);
    const info = ['본체 · ' + summary(main), '재료 · ' + summary(donor),
      '보유 ' + state.gold + 'G · 파편 ' + state.shards,
      list.length ? '이식은 본체의 개별 수식어 하나를 교체해. 이름에 붙은 고정 효과는 유지돼.' :
        '적용 가능한 작업이 없어. 품질은 최대 100, 재단조는 내 레벨까지야. 강화는 더 높은 단계만 계승할 수 있어.'].join('\n');
    modal.open('가공 방법 선택', info, [
      ...list.map(q => ({ label: q.title + ' · ' + q.gold + 'G · ◆' + q.shards,
        disabled: !q.affordable, onSelect: () => confirm(main, donor, q) })),
      {label:'← 재료 선택', onSelect: () => pickDonor(main)}, close,
    ]);
  }
  function confirm(main, donor, q) {
    const info = ['본체 · ' + summary(main), '결과 · ' + q.description,
      '소모 · ' + summary(donor), '재료의 각인 ' + donor.engravings.length + '개는 돌려받고 나머지 속성과 확장 칸은 사라져.',
      '비용 · ' + q.gold + 'G · 파편 ' + q.shards].join('\n');
    modal.open(q.title, info, [
      {label:'재료를 소모하고 가공', cls:'btn-gold', onSelect: () => done(applyFusion(state, data, q), q)},
      {label:'← 가공 방법 선택', onSelect: () => pickRecipe(main, donor)}, close,
    ]);
  }
  pickMain();
}
