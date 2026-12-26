import { icon } from './icons.js';
import { bookInfo, missingBook } from '../engine/books.js';

export function renderBookTracking(state, data) {
  const sk = data.skillsById[state.trackedBook];
  const info = bookInfo(sk);
  const label = info ? sk.name + ' · ' + info.floor + '+ · ' + (state.bookWins[sk.id] || 0) + '/' + info.wins : '스킬북 추적';
  return `<div class="library-note">${icon('skillbook')} 스킬북은 도시에서 가방 → 소모·재료를 열어 읽어 봐!</div>
    <button type="button" class="btn btn-sm track-button" data-action="book-index">${label} ›</button>`;
}

export function openBookIndex(modal, state, data, update, grade = null) {
  const candidates = data.skills.filter(sk => missingBook(state, sk) && (!grade || sk.rarity === grade));
  const choices = grade ? candidates.map(sk => {
    const info = bookInfo(sk);
    const source = sk.rarity === '신화' ? 'B10F 최종 보스 · EX 3+ 수문장' : info.floor + ' 이상';
    return {
      label: `${sk.name} · ${source} · ${state.bookWins[sk.id] || 0}/${info.wins}${info.guaranteed ? ' · ' + info.guaranteed + ' 첫 보스 확정' : ''}`,
      cls: state.trackedBook === sk.id ? 'btn-gold' : '',
      onSelect: () => update(sk.id),
    };
  }) : [...new Set(candidates.map(sk => sk.rarity))].map(key => ({
    label: key + ' · ' + candidates.filter(sk => sk.rarity === key).length + '권',
    onSelect: () => openBookIndex(modal, state, data, update, key),
  }));
  if (grade) choices.push({ label: '← 등급 선택', onSelect: () => openBookIndex(modal, state, data, update) });
  if (state.trackedBook) choices.push({ label: '추적 해제', onSelect: () => update(null) });
  choices.push({ label: '닫기' });
  modal.open('스킬북 추적' + (grade ? ' · ' + grade : ''),
    candidates.length ? '한 권을 선택해 출정하세요. 해당 층부터 일반 8%, 정예 20%, 보스 35%로 획득합니다. 표시한 승수에서 확정되며 목표를 바꿔도 진도는 남아요. 첫 보스의 지정 책이 먼저 지급됩니다.' : '모든 책을 확보했어!', choices);
}
