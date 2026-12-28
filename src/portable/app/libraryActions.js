import { useBookmark } from '../../engine/books.js';
import { startPractice } from '../../engine/practice.js';
import {
  equipSkill,
  getLibrarySnapshot,
  getSkillTrainingQuote,
  learnSkill,
  selectSkillBranch,
  trainSkill,
  useSkillBook,
} from '../../engine/stage10.js';
import { heroName, selectedHero } from '../api/heroes.js';
import { setListControl } from '../components/inventoryFilters.js';
import { showRewards } from '../components/rewards.js';
import { setSkillFilter } from '../components/skillFilters.js';
import { openBookIndex, openPracticeArena } from '../screens/bookTracking.js';

export function libraryActions(app, { finish, updateSelection, toggle }) {
  const { data, modal, say } = app;

  const library = {
    'select-library-slot': ({ slotIndex }) =>
      updateSelection({
        selectedSkillSlot: Number(slotIndex),
      }),
    'select-library-skill': ({ skillId }) =>
      updateSelection({
        selectedLibrarySkillId: toggle('selectedLibrarySkillId', skillId),
        librarySkillDetail: false,
      }),
    'toggle-skill-detail': () =>
      updateSelection({
        librarySkillDetail: !app.state.librarySkillDetail,
      }),
    'skill-filter': ({ field, value }) => {
      if (setSkillFilter(app.state, field, value)) {
        app.commit();
      }
    },
    'quick-equip-skill': ({ slotIndex, skillId }) => {
      const heroId = selectedHero(app.state);
      app.state.librarySkillDetail = false;
      finish(
        equipSkill(app.state, data, heroId, Number(slotIndex), skillId),
        `${heroName(heroId)} ${Number(slotIndex) + 1}번 슬롯에 ${data.skillsById[skillId].name} 장착!`
      );
    },
    'learn-skill': ({ skillId }) => learn(learnSkill, skillId),
    'use-skill-book': ({ skillId }) => learn(useSkillBook, skillId),
    'train-skill': ({ skill: skillId }) => {
      const skill = data.skillsById[skillId];
      const quote = getSkillTrainingQuote(app.state, skill);
      if (quote?.canPay) {
        modal.open(
          `[${skill.name}] 숙련 Lv.${quote.nextLevel}`,
          `남은 ${quote.nextXp - quote.xp} XP를 마력 파편 ${quote.cost}개로 채울까? 전투에서 시전해도 숙련도가 올라가.`,
          [
            {
              label: `◆${quote.cost} 사용`,
              cls: 'btn-gold',
              onSelect: () => finish(trainSkill(app.state, data, skill.id, quote.xp)),
            },
            {
              label: '취소',
            },
          ]
        );
      }
    },
    'skill-branch': ({ skill, branch }) => finish(selectSkillBranch(app.state, data, skill, branch)),
    'read-books': () => {
      const { state } = app;
      const skillId = getLibrarySnapshot(state, data, selectedHero(state)).skillBooks[0]?.id;
      if (!skillId) {
        return;
      }
      Object.assign(state, {
        selectedHero: data.skillsById[skillId].owner,
        inventoryTab: 'consumables',
        selectedInvItem: `book:${skillId}`,
      });
      const filter = state.inventoryLists?.consumables?.filter;
      if (filter && filter !== 'book') {
        setListControl(state, 'filter', 'all');
      }
      app.openView('inventory');
    },
    'book-index': () =>
      openBookIndex(modal, app.state, data, (skillId, spendBookmark) => {
        if (spendBookmark) {
          const message = useBookmark(app.state, data, skillId);
          if (message) {
            finish({
              gem: {
                text: message,
              },
            });
          }
          return;
        }
        app.state.trackedBook = skillId;
        say(
          'gemchan',
          skillId
            ? `[${data.skillsById[skillId].name}] 추적 시작! 찾은 책은 배낭에서 읽으면 돼~`
            : '추적 해제! 지금까지 모은 기록은 남겨 뒀어.'
        );
        app.commit();
      }),
    'practice-arena': () =>
      openPracticeArena(modal, app.state, data, mobId => {
        const result = startPractice(app.state, data, mobId);
        if (!result.ok) {
          say('gemchan', '지금은 입장할 수 없어. 파편과 도서관 단계를 확인해 봐.');
          return;
        }
        if (result.session) {
          app.beginPractice(result.session);
        }
        app.commit();
      }),
  };

  function learn(operation, skillId) {
    const result = operation(app.state, data, skillId);
    if (result.consumedBook) {
      Object.assign(app.state, {
        selectedHero: data.skillsById[skillId].owner,
        selectedInvItem: null,
        selectedLibrarySkillId: skillId,
        librarySubView: 'loadout',
      });
    }
    app.state.librarySkillDetail = false;
    finish(result);
    if (!result.consumedBook) {
      return;
    }
    const skill = data.skillsById[result.skillId];
    showRewards({
      title: '새 술식 습득!',
      items: [
        {
          type: 'skillbook',
          name: skill.name,
          rarity: skill.rarity,
          desc: skill.desc,
        },
      ],
      gemLine: result.gem?.text,
    });
  }
  return library;
}
