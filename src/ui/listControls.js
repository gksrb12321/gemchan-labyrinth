/** Shared sorting and filtering for the four bag grids. Never reorder the underlying game arrays. */
import { TOWN_RESOURCES } from '../engine/town.js';
import { RARITY_ORDER } from '../engine/appraiser.js';
import { INVENTORY_LISTS, normalizeInventoryLists } from '../engine/inventory.js';
import { FLOOR_IDS, isCommonEngraving } from '../engine/state.js';
import { GEAR_SLOTS } from './gearSlots.js';

const SLOTS = GEAR_SLOTS.map((slot) => slot.key);
const NAMES = new Intl.Collator('ko', { numeric: true });
const LABELS = { gear: '보유품', engravings: '각인', relics: '유물', consumables: '소모·재료' };
const SORT = {
  default: '기본 순서', recent: '최근 입수순', rarity: '높은 등급순', level: '높은 레벨순',
  quality: '높은 품질순', enhance: '높은 강화순', name: '이름순', floor: '깊은 층순', count: '많은 수량순',
};
const FILTER = {
  all: '전체 보기', locked: '잠금', unlocked: '잠금 해제', fractured: '균열', enhanced: '강화됨', affix: '수식어 있음',
  common: '기초', active: '저주', overcome: '극복', purified: '정화', mutated: '변이 완성',
  gear: '장비', engraving: '각인 결정', relic_box: '유물 보따리',
  usable: '소모품', material: '재료', book: '스킬북',
};

function matches(item, tab, filter, data) {
  if (filter === 'all') return true;
  if (tab === 'gear') {
    if (filter === 'locked') return item.locked === true;
    if (filter === 'unlocked') return !item.locked;
    if (filter === 'fractured') return item.fractured;
    if (filter === 'enhanced') return item.enhance > 0;
    if (filter === 'affix') return Boolean(item.affixes || item.affixId || item.inscription || data.gearsById[item.id]?.affixIds?.length);
    return data.gearsById[item.id].rarity === filter;
  }
  if (tab === 'engravings') {
    const db = data.engravingsById[item.id];
    if (db.mutated) return filter === 'mutated';
    if (isCommonEngraving(db)) return filter === 'common';
    return item.state === filter;
  }
  if (tab === 'relics') return item.kind === filter || item.rolledRarity === filter;
  if (item.key.startsWith('book:')) return filter === 'book';
  return item.floorId || ['catalyst','metal','stones',...TOWN_RESOURCES].includes(item.id) ? filter === 'material' : filter === 'usable';
}

/** Rows are appended on acquisition. Sort ties keep that order, even for two copies of the same item. */
export function applyListControls(items, tab, settings, data) {
  const { sort = 'default', filter = 'all' } = settings || {};
  const rows = items.filter((item) => matches(item, tab, filter, data));
  if (sort === 'recent') return rows.reverse();
  const meta = (item) => tab === 'gear' ? data.gearsById[item.id]
    : tab === 'engravings' ? data.engravingsById[item.id] : item;
  if (sort === 'default' && tab === 'gear') {
    return rows.sort((a, b) => SLOTS.indexOf(meta(a).slot) - SLOTS.indexOf(meta(b).slot));
  }
  if (sort === 'name') return rows.sort((a, b) => NAMES.compare(meta(a).name, meta(b).name));
  if (sort === 'rarity') {
    const rank = (it) => RARITY_ORDER.indexOf(tab === 'relics' ? it.rolledRarity : meta(it).rarity);
    return rows.sort((a, b) => rank(b) - rank(a));
  }
  if (sort === 'floor') return rows.sort((a, b) => FLOOR_IDS.indexOf(b.floorId) - FLOOR_IDS.indexOf(a.floorId));
  if (['level', 'quality', 'enhance', 'count'].includes(sort)) {
    const fallback = sort === 'level' ? 1 : 0;
    return rows.sort((a, b) => (b[sort] ?? fallback) - (a[sort] ?? fallback));
  }
  return rows;
}

export function renderListControlsHtml(tab, settings, shown, total) {
  const picker = (field, label, names) => {
    const values = INVENTORY_LISTS[tab][field];
    const selected = values.includes(settings?.[field]) ? settings[field] : values[0];
    const name = (key) => tab === 'gear' && key === 'default' ? '부위순' : names[key] || key;
    const buttons = values.map((key) => `
      <button type="button" class="btn btn-sm" data-action="list-control" data-field="${field}" data-value="${key}" aria-pressed="${selected === key}">${name(key)}</button>
    `).join('');
    return `
      <details name="bag-controls" class="list-picker">
        <summary data-list-control="${field}" aria-label="${LABELS[tab]} ${label} ${name(selected)}">${name(selected)}</summary>
        <div class="list-choices" role="group" aria-label="${label}">${buttons}</div>
      </details>
    `;
  };
  return `
    <div class="list-controls">
      <strong aria-live="polite">${LABELS[tab]} <span>${shown === total ? total : `${shown}/${total}`}</span></strong>
      ${picker('filter', '필터', FILTER)}
      ${picker('sort', '정렬', SORT)}
    </div>
  `;
}

export function setListControl(state, field, value) {
  const tab = state.inventoryTab;
  if (!Object.hasOwn(INVENTORY_LISTS, tab) || !['sort', 'filter'].includes(field) ||
      !INVENTORY_LISTS[tab][field].includes(value)) return false;
  state.inventoryLists = normalizeInventoryLists({
    ...state.inventoryLists,
    [tab]: { ...state.inventoryLists?.[tab], [field]: value },
  });
  state.inspectTab = 'summary';
  if (field === 'filter') state.selectedInvItem = null;
  return true;
}
