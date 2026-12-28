import { RARITY_ORDER } from '../../engine/appraiser.js';
import { INVENTORY_LISTS, normalizeInventoryLists } from '../../engine/inventory.js';
import { FLOOR_IDS } from '../../engine/stage10.js';
import { isCommonEngraving } from '../../engine/state.js';
import { TOWN_RESOURCES } from '../../engine/town.js';
import { SLOT_TYPES } from './slots.js';

const SLOT_ORDER = SLOT_TYPES.map(slot => slot.key);
const nameCollator = new Intl.Collator('ko', {
  numeric: true,
});

const LIST_LABELS = {
  gear: '보유품',
  engravings: '각인',
  relics: '유물',
  consumables: '소모·재료',
};

const SORT_LABELS = {
  default: '기본 순서',
  recent: '최근 입수순',
  rarity: '높은 등급순',
  level: '높은 레벨순',
  quality: '높은 품질순',
  enhance: '높은 강화순',
  name: '이름순',
  floor: '깊은 층순',
  count: '많은 수량순',
};

const FILTER_LABELS = {
  all: '전체 보기',
  locked: '잠금',
  unlocked: '잠금 해제',
  fractured: '균열',
  enhanced: '강화됨',
  affix: '수식어 있음',
  common: '기초',
  active: '저주',
  overcome: '극복',
  purified: '정화',
  mutated: '변이 완성',
  gear: '장비',
  engraving: '각인 결정',
  relic_box: '유물 보따리',
  usable: '소모품',
  material: '재료',
  book: '스킬북',
};

function matchesFilter(item, tab, filter, data) {
  if (filter === 'all') {
    return true;
  }
  if (tab === 'gear') {
    return filter === 'locked'
      ? item.locked === true
      : filter === 'unlocked'
        ? !item.locked
        : filter === 'fractured'
          ? item.fractured
          : filter === 'enhanced'
            ? item.enhance > 0
            : filter === 'affix'
              ? !!(
                  item.affixes ||
                  item.affixId ||
                  item.inscription ||
                  data.gearsById[item.id]?.affixIds?.length
                )
              : data.gearsById[item.id].rarity === filter;
  }
  if (tab === 'engravings') {
    const definition = data.engravingsById[item.id];
    return definition.mutated
      ? filter === 'mutated'
      : isCommonEngraving(definition)
        ? filter === 'common'
        : item.state === filter;
  }
  return tab === 'relics'
    ? item.kind === filter || item.rolledRarity === filter
    : item.key.startsWith('book:')
      ? filter === 'book'
      : item.floorId || ['catalyst', 'metal', 'stones', ...TOWN_RESOURCES].includes(item.id)
        ? filter === 'material'
        : filter === 'usable';
}

export function applyListControls(items, tab, options, data) {
  const { sort = 'default', filter = 'all' } = options || {};
  const filtered = items.filter(item => matchesFilter(item, tab, filter, data));
  if (sort === 'recent') {
    return filtered.reverse();
  }
  const definition = item =>
    tab === 'gear' ? data.gearsById[item.id] : tab === 'engravings' ? data.engravingsById[item.id] : item;
  if (sort === 'default' && tab === 'gear') {
    return filtered.sort(
      (left, right) => SLOT_ORDER.indexOf(definition(left).slot) - SLOT_ORDER.indexOf(definition(right).slot)
    );
  }
  if (sort === 'name') {
    return filtered.sort((left, right) =>
      nameCollator.compare(definition(left).name, definition(right).name)
    );
  }
  if (sort === 'rarity') {
    const rarityRank = item =>
      RARITY_ORDER.indexOf(tab === 'relics' ? item.rolledRarity : definition(item).rarity);
    return filtered.sort((left, right) => rarityRank(right) - rarityRank(left));
  }
  if (sort === 'floor') {
    return filtered.sort(
      (left, right) => FLOOR_IDS.indexOf(right.floorId) - FLOOR_IDS.indexOf(left.floorId)
    );
  }
  if (['level', 'quality', 'enhance', 'count'].includes(sort)) {
    const fallback = sort === 'level' ? 1 : 0;
    return filtered.sort((left, right) => (right[sort] ?? fallback) - (left[sort] ?? fallback));
  }
  return filtered;
}

export function listControls(tab, options, count, total) {
  const renderPicker = (field, label, labels) => {
    const values = INVENTORY_LISTS[tab][field];
    const selected = values.includes(options?.[field]) ? options[field] : values[0];
    const display = value => (tab === 'gear' && value === 'default' ? '부위순' : labels[value] || value);
    const buttons = values
      .map(
        value => `
      <button type="button" class="btn btn-sm" data-action="list-control" data-field="${field}" data-value="${value}" aria-pressed="${selected === value}">${display(value)}</button>
    `
      )
      .join('');
    return `
      <details name="bag-controls" class="list-picker">
        <summary data-list-control="${field}" aria-label="${LIST_LABELS[tab]} ${label} ${display(selected)}">${display(selected)}</summary>
        <div class="list-choices" role="group" aria-label="${label}">${buttons}</div>
      </details>
    `;
  };
  return `
    <div class="list-controls">
      <strong aria-live="polite">${LIST_LABELS[tab]} <span>${count === total ? total : `${count}/${total}`}</span></strong>
      ${renderPicker('filter', '필터', FILTER_LABELS)}
      ${renderPicker('sort', '정렬', SORT_LABELS)}
    </div>
  `;
}

export function setListControl(state, field, value) {
  const tab = state.inventoryTab;
  if (
    !Object.hasOwn(INVENTORY_LISTS, tab) ||
    !['sort', 'filter'].includes(field) ||
    !INVENTORY_LISTS[tab][field].includes(value)
  ) {
    return false;
  }
  state.inventoryLists = normalizeInventoryLists({
    ...state.inventoryLists,
    [tab]: {
      ...state.inventoryLists?.[tab],
      [field]: value,
    },
  });
  state.inspectTab = 'summary';
  if (field === 'filter') {
    state.selectedInvItem = null;
  }
  return true;
}
