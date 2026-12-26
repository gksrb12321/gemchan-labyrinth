import { RARITY_ORDER } from '../engine/appraiser.js';

import { ELEMENT_NAMES, skillElement, skillCombo } from '../engine/elements.js';

const elementLabel = sk => ELEMENT_NAMES[skillElement(sk)];
const TYPES = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };
const FILTERS = {
  elementName: { label: '속성', choices: Object.values(ELEMENT_NAMES) },
  ap: { label: 'AP', choices: ['1', '2'] },
  rarity: { label: '등급', choices: RARITY_ORDER },
  role: { label: '종류', choices: [...Object.values(TYPES), '미장착', '연계 가능'] },
  tag: { label: '연계 태그', choices: ['불씨', '점화', '서리', '연격', '전하', '회수', '포자', '위상', '수호', '파쇄', '집중', '교란', '폭발'] },
  sort: { label: '정렬', choices: ['등급순', '속성순', 'AP순', 'MP순', '이름순', '숙련순', '습득순'] },
};
const BASIC = ['elementName', 'ap', 'rarity'];
const MORE = ['role', 'tag', 'sort'];

function settingsFor(state, tab) {
  const saved = state.libraryFilters?.[tab];
  const settings = {};
  for (const [key, { choices }] of Object.entries(FILTERS)) {
    if (choices.includes(saved?.[key])) settings[key] = saved[key];
  }
  return settings;
}

export function setSkillFilter(state, field, value) {
  if (!Object.hasOwn(FILTERS, field) || (value !== '' && !FILTERS[field].choices.includes(value))) return false;
  const tab = state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const next = settingsFor(state, tab);
  if (value) next[field] = value;
  else delete next[field];
  state.libraryFilters = {
    loadout: settingsFor(state, 'loadout'),
    decode: settingsFor(state, 'decode'),
    [tab]: next,
  };
  state.selectedLibrarySkillId = null;
  state.librarySkillDetail = false;
  return true;
}

function labelFor(key, value) {
  if (!value) return FILTERS[key].label;
  return key === 'ap' ? `${value} AP` : value;
}

function renderChoices(key, current, tab) {
  const { choices, label } = FILTERS[key];
  const options = tab === 'decode'
    ? choices.filter((v) => !['미장착', '숙련순', '습득순'].includes(v))
    : choices;
  const buttons = ['', ...options].map((value) =>
    `<button type="button" class="btn btn-sm" data-action="skill-filter"
      data-field="${key}" data-value="${value}" aria-pressed="${value === current}">
      ${value ? labelFor(key, value) : key === 'sort' ? '기본순' : '전체'}</button>`
  ).join('');
  return `<div class="skill-choice-group" role="group" aria-label="${label}">
    ${MORE.includes(key) ? `<strong>${label}</strong>` : ''}${buttons}
  </div>`;
}

function renderControls(settings, tab, count, total) {
  if (total <= 5 && !Object.keys(settings).length) return '';
  const menus = BASIC.map((key) => {
    const current = settings[key] || '';
    return `<details name="skill-filters" class="list-picker">
      <summary data-skill-filter="${key}" aria-label="${FILTERS[key].label} 필터 · ${current || '전체'}">${labelFor(key, current)}</summary>
      <div class="list-choices">${renderChoices(key, current, tab)}</div>
    </details>`;
  }).join('');
  const extra = MORE.filter((key) => settings[key]).map((key) => settings[key]);
  return `<div class="list-controls skill-filters">
    <strong aria-live="polite">${tab === 'decode' ? '해독' : '보유'} ${count}/${total}</strong>
    ${menus}
    <details name="skill-filters" class="list-picker">
      <summary data-skill-filter="more" aria-label="종류, 연계 태그, 정렬">기타${extra.length ? ' ' + extra.length : ''}</summary>
      <div class="list-choices">${MORE.map((key) => renderChoices(key, settings[key] || '', tab)).join('')}</div>
    </details>
    ${extra.length ? `<span class="skill-chosen">${extra.join(' · ')}</span>` : ''}
  </div>`;
}

const ORDER = {
  등급순: (a, b) => RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity),
  속성순: (a, b) => elementLabel(a).localeCompare(elementLabel(b), 'ko'),
  AP순: (a, b) => a.ap - b.ap,
  MP순: (a, b) => a.mp - b.mp,
  이름순: (a, b) => a.name.localeCompare(b.name, 'ko'),
  숙련순: (a, b) => (b.masteryLevel || 0) - (a.masteryLevel || 0),
};

export function filterSkills(state, tab, all, data) {
  const settings = settingsFor(state, tab);
  const { role, tag, sort } = settings;
  const equipped = state.equippedSkills.map((id) => data.skillsById[id]).filter(Boolean);
  const skills = all.filter((sk) => {
    if (BASIC.some((key) => settings[key] && String(key === 'elementName' ? elementLabel(sk) : sk[key]) !== settings[key])) return false;
    if (tag && !sk.comboTags?.includes(tag)) return false;
    if (role === '연계 가능') {
      return equipped.some((other) => other.id !== sk.id &&
        (skillCombo(other, sk) || skillCombo(sk, other) ||
         other.comboTags?.includes(sk.combo?.requiresTag) || sk.comboTags?.includes(other.combo?.requiresTag)));
    }
    if (role === '미장착') return !state.equippedSkills.includes(sk.id);
    return !role || TYPES[sk.kind] === role;
  });
  if (sort === '습득순') {
    skills.sort((a, b) => state.unlockedSkills.indexOf(b.id) - state.unlockedSkills.indexOf(a.id));
  } else if (ORDER[sort]) skills.sort(ORDER[sort]);
  return { skills, controls: renderControls(settings, tab, skills.length, all.length) };
}
