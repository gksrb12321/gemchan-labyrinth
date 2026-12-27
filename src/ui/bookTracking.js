import { practiceQuote, practiceFloors } from '../engine/practice.js';
import { icon } from './icons.js';
import { ELEMENT_NAMES, skillElement } from '../engine/elements.js';
import { bookChance, canBind, getBindingProgress, missingBook, WINS_PER_BINDING } from '../engine/books.js';
import { RARITY_ORDER } from '../engine/appraiser.js';

function source(sk, info) {
  return sk.rarity === '신화' ? 'B10F 최종 보스 · EX 3+ 수문장' : info.floor + ' 이상';
}

function progress(info) {
  return `제본 ${info.earned}/${info.bindings} · ${info.partialWins}/${info.step}승 · 남은 ${info.remaining}승`;
}

export function renderBookTracking(state, data) {
  const practice = practiceQuote(state);
  const sk = data.skillsById[state.trackedBook];
  const info = getBindingProgress(state, sk);
  const label = info ? `${sk.name} · ${source(sk, info)}<br>${progress(info)}` : '스킬북 추적 · 제본';
  const count = (state.skillBooks || []).filter(id => !state.unlockedSkills.includes(id)).length;
  const notice = count
    ? `<button type="button" class="btn btn-sm library-note" data-action="read-books">${icon('skillbook')} 배낭 → 소모·재료 · 스킬북 ${count}권 무료 습득 ›</button>`
    : `<div class="library-note">${icon('skillbook')} 스킬북은 도시에서 배낭 → 소모·재료를 열어 무료로 읽어 봐!</div>`;
  return `${notice}
    <div class="book-tools">
      <button type="button" class="btn btn-sm track-button" data-action="book-index">${label} ›</button>
      <button type="button" class="btn btn-sm" data-action="glossary">전투 용어</button>
      ${practice.cost ? `<button type="button" class="btn btn-sm" data-action="practice-arena">모의전 · ◆${practice.cost}</button>` : ''}
    </div>`;
}

export function openBookIndex(modal, state, data, update, grade = null) {
  const candidates = data.skills.filter(sk => missingBook(state, sk) && (!grade || sk.rarity === grade));
  const choices = grade ? candidates.map(sk => {
    const info = getBindingProgress(state, sk);
    const fixed = info.guaranteed && !state[info.guaranteed.toLowerCase() + 'Cleared']
      ? ' · ' + info.guaranteed + ' 첫 수문장 확정' : '';
    const selected = state.trackedBook === sk.id ? ' · ✓ 추적 중' : '';
    return {
      label: `${sk.name} · ${ELEMENT_NAMES[skillElement(sk)]} · AP${sk.ap} MP${sk.mp}${selected}\n${sk.desc}\n${source(sk, info)}${fixed} · ${progress(info)}`,
      cls: 'pack-choice',
      onSelect: () => update(sk.id),
    };
  }) : RARITY_ORDER.filter(key => candidates.some(sk => sk.rarity === key)).map(key => ({
    label: key + ' · ' + candidates.filter(sk => sk.rarity === key).length + '권',
    onSelect: () => openBookIndex(modal, state, data, update, key),
  }));
  if(!grade && state.bookmarks>0) {
    choices.push({label:'책갈피 '+state.bookmarks+'개 · 추적 제본 +1승 (해금 층 · 신화 제외)',disabled:!canBind(state,data),onSelect:()=>update(state.trackedBook,'bind')},
      {label:'책갈피 1개 → 파편 4개',onSelect:()=>update(null,'exchange')});
  }
  const odds=tier=>Number((100*bookChance(state,tier)).toFixed(2));
  const step=getBindingProgress(state,data.skillsById.purge_veil)?.step || 3;
  if (grade) choices.push({ label: '← 등급 선택', onSelect: () => openBookIndex(modal, state, data, update) });
  if (state.trackedBook) choices.push({ label: '추적 해제', onSelect: () => update(null) });
  choices.push({ label: '닫기' });
  modal.open('스킬북 추적' + (grade ? ' · ' + grade : ''),
    candidates.length ? `한 권을 추적하면 표시한 곳에서 일반 ${odds('일반')}%, 정예 ${odds('정예')}%, 보스 ${odds('수문장')}%로 얻어요. 첫 수문장 지정 책이 우선이에요. 일반·정예 ${step}승 또는 보스 ${WINS_PER_BINDING}승마다 제본 1회, 제본 완료 시 확정 지급! 목표를 바꿔도 진도는 남아요.` : '모든 책을 확보했어!', choices);
}

// Charge only after showing a specific opponent and the irreversible fee.
export function openPracticeArena(modal, state, data, start, floorId = null) {
  const quote = practiceQuote(state);
  if (!quote.ok) {
    const reason = quote.reason === 'insufficient_shards'
      ? `입장에 파편 ${quote.cost}개가 필요해. 지금은 ${state.shards}개 있어.`
      : '도서관 Lv.5부터 도시에서 모의전을 할 수 있어.';
    return modal.open('모의전실', reason, [{ label:'닫기' }]);
  }
  const choose = id => openPracticeArena(modal, state, data, start, id);
  const floors = practiceFloors(state, data);
  if (!floorId || !floors.includes(floorId)) {
    const choices = floors.map(id => ({
      label: id + ' · ' + data.floors[id].name.replace(/^(?:B\d+F|EX)\s*/, ''),
      onSelect: () => choose(id),
    }));
    modal.open('모의전실 · 층 선택', `입장료 ◆${quote.cost} · 보유 ◆${state.shards}\n장비, HP, MP와 소지품을 복사해 싸워. 전리품, 숙련, 도감 기록은 남지 않아.`,
      [...choices, { label: '닫기' }]);
    return;
  }
  const choices = data.floors[floorId].monsters.map(mob => ({
    label: `${mob.name} · ${mob.tier}\nHP ${mob.maxHp} · DEF ${mob.def}`,
    cls:'pack-choice',
    onSelect: () => modal.open('모의전실 · ' + mob.name,
      `${floorId} · ${mob.tier}\n현재 HP ${state.hp} · MP ${state.mp}\n전투를 시작하면 파편 ${quote.cost}개가 차감돼. 중도 종료해도 입장료는 돌려받을 수 없어.`,
      [
        { label:'모의전 시작 · ◆' + quote.cost, cls:'btn-primary', onSelect: () => start(mob.id) },
        { label:'← 상대 선택', onSelect: () => choose(floorId) },
        { label:'닫기' },
      ]),
  }));
  modal.open('모의전실 · ' + floorId, '연습 상대를 골라 봐. 층별 환경 효과도 적용돼.',
    [...choices, { label:'← 층 선택', onSelect: () => choose(null) }, { label:'닫기' }]);
}
