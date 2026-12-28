import { RARITY_ORDER } from '../../engine/appraiser.js';
import {
  WINS_PER_BINDING,
  bookChance,
  canBind,
  getBindingProgress,
  missingBook,
} from '../../engine/books.js';
import { ELEMENT_NAMES, skillElement } from '../../engine/elements.js';
import { practiceFloors, practiceQuote } from '../../engine/practice.js';
import { icon } from '../../ui/icons.js';
import { heroName, selectedHero } from '../api/heroes.js';

function bookSource(skill, progress) {
  return skill.rarity === '신화' ? 'B10F 최종 보스 · EX 3+ 수문장' : progress.floor + ' 이상';
}

function bindingProgress(progress) {
  return `제본 ${progress.earned}/${progress.bindings} · ${progress.partialWins}/${progress.step}승 · 남은 ${progress.remaining}승`;
}

export function bookTools(view, data) {
  const practice = practiceQuote(view);
  const trackedSkill = data.skillsById[view.trackedBook];
  const progress = getBindingProgress(view, trackedSkill);
  const trackingLabel = progress
    ? `${heroName(trackedSkill.owner)} · ${trackedSkill.name} · ${bookSource(trackedSkill, progress)}<br>${bindingProgress(progress)}`
    : '스킬북 추적 · 제본';
  const unreadCount = (view.skillBooks || []).filter(
    skillId => data.skillsById[skillId]?.owner === view.memberId && !view.unlockedSkills.includes(skillId)
  ).length;
  return `${unreadCount ? `<button type="button" class="btn btn-sm library-note" data-action="read-books">${icon('skillbook')} 배낭 → 소모·재료 · 스킬북 ${unreadCount}권 무료 습득 ›</button>` : `<div class="library-note">${icon('skillbook')} 스킬북은 도시에서 배낭 → 소모·재료를 열어 무료로 읽어 봐!</div>`}
    <div class="book-tools">
      <button type="button" class="btn btn-sm track-button" data-action="book-index">${trackingLabel} ›</button>
      <button type="button" class="btn btn-sm" data-action="glossary">전투 용어</button>
      ${practice.cost ? `<button type="button" class="btn btn-sm" data-action="practice-arena">모의전 · ◆${practice.cost}</button>` : ''}
    </div>`;
}

export function openBookIndex(modal, state, data, onSelect, rarity = null) {
  const missing = data.skills.filter(
    skill =>
      skill.owner === selectedHero(state) &&
      missingBook(state, skill) &&
      (!rarity || skill.rarity === rarity)
  );
  const choices = rarity
    ? missing.map(skill => {
        const progress = getBindingProgress(state, skill);
        const guaranteed =
          progress.guaranteed && !state[progress.guaranteed.toLowerCase() + 'Cleared']
            ? ' · ' + progress.guaranteed + ' 첫 수문장 확정'
            : '';
        const tracked = state.trackedBook === skill.id ? ' · ✓ 추적 중' : '';
        return {
          label: `${skill.name} · ${ELEMENT_NAMES[skillElement(skill)]} · AP${skill.ap} MP${skill.mp}${tracked}
${skill.desc}
${bookSource(skill, progress)}${guaranteed} · ${bindingProgress(progress)}`,
          cls: 'pack-choice',
          onSelect: () => onSelect(skill.id),
        };
      })
    : RARITY_ORDER.filter(grade => missing.some(skill => skill.rarity === grade)).map(grade => ({
        label: grade + ' · ' + missing.filter(skill => skill.rarity === grade).length + '권',
        onSelect: () => openBookIndex(modal, state, data, onSelect, grade),
      }));
  if (!rarity && state.bookmarks > 0) {
    choices.push(
      {
        label: '책갈피 ' + state.bookmarks + '개 · 추적 제본 +1승 (해금 층 · 신화 제외)',
        disabled: !canBind(state, data),
        onSelect: () => onSelect(state.trackedBook, 'bind'),
      },
      {
        label: '책갈피 1개 → 파편 4개',
        onSelect: () => onSelect(null, 'exchange'),
      }
    );
  }
  const chancePct = tier => Number((100 * bookChance(state, tier)).toFixed(2));
  const winsPerStep = getBindingProgress(state, data.skillsById.purge_veil)?.step || 3;
  if (rarity) {
    choices.push({
      label: '← 등급 선택',
      onSelect: () => openBookIndex(modal, state, data, onSelect),
    });
  }
  if (state.trackedBook) {
    choices.push({
      label: '추적 해제',
      onSelect: () => onSelect(null),
    });
  }
  choices.push({
    label: '닫기',
  });
  modal.open(
    heroName(selectedHero(state)) + ' 스킬북 추적' + (rarity ? ' · ' + rarity : ''),
    missing.length
      ? `한 권을 추적하면 표시한 곳에서 일반 ${chancePct('일반')}%, 정예 ${chancePct('정예')}%, 보스 ${chancePct('수문장')}%로 얻어요. 첫 수문장 지정 책이 우선이에요. 일반·정예 ${winsPerStep}승 또는 보스 ${WINS_PER_BINDING}승마다 제본 1회, 제본 완료 시 확정 지급! 목표를 바꿔도 진도는 남아요.`
      : '모든 책을 확보했어!',
    choices
  );
}

export function openPracticeArena(modal, state, data, onStart, floorId = null) {
  const quote = practiceQuote(state);
  if (!quote.ok) {
    const reason =
      quote.reason === 'insufficient_shards'
        ? `입장에 파편 ${quote.cost}개가 필요해. 지금은 ${state.shards}개 있어.`
        : '도서관 Lv.5부터 도시에서 모의전을 할 수 있어.';
    return modal.open('모의전실', reason, [
      {
        label: '닫기',
      },
    ]);
  }
  const selectFloor = id => openPracticeArena(modal, state, data, onStart, id);
  const floors = practiceFloors(state, data);
  if (!floorId || !floors.includes(floorId)) {
    const choices = floors.map(id => ({
      label: id + ' · ' + data.floors[id].name.replace(/^(?:B\d+F|EX)\s*/, ''),
      onSelect: () => selectFloor(id),
    }));
    modal.open(
      '모의전실 · 층 선택',
      `입장료 ◆${quote.cost} · 보유 ◆${state.shards}
장비, HP, MP와 소지품을 복사해 싸워. 전리품, 숙련, 도감 기록은 남지 않아.`,
      [
        ...choices,
        {
          label: '닫기',
        },
      ]
    );
    return;
  }
  const opponents = data.floors[floorId].monsters.map(monster => ({
    label: `${monster.name} · ${monster.tier}
HP ${monster.maxHp} · DEF ${monster.def}`,
    cls: 'pack-choice',
    onSelect: () =>
      modal.open(
        '모의전실 · ' + monster.name,
        `${floorId} · ${monster.tier}
현재 HP ${state.hp} · MP ${state.mp}
전투를 시작하면 파편 ${quote.cost}개가 차감돼. 중도 종료해도 입장료는 돌려받을 수 없어.`,
        [
          {
            label: '모의전 시작 · ◆' + quote.cost,
            cls: 'btn-primary',
            onSelect: () => onStart(monster.id),
          },
          {
            label: '← 상대 선택',
            onSelect: () => selectFloor(floorId),
          },
          {
            label: '닫기',
          },
        ]
      ),
  }));
  modal.open('모의전실 · ' + floorId, '연습 상대를 골라 봐. 층별 환경 효과도 적용돼.', [
    ...opponents,
    {
      label: '← 층 선택',
      onSelect: () => selectFloor(null),
    },
    {
      label: '닫기',
    },
  ]);
}
