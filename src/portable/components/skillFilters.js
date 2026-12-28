import { RARITY_ORDER } from '../../engine/appraiser.js';
import { ELEMENT_NAMES, skillCombo, skillElement } from '../../engine/elements.js';
const elementName = skill => ELEMENT_NAMES[skillElement(skill)];

const SKILL_ROLES = {
  magic: '마법',
  physical: '물리',
  defense: '방어',
  utility: '보조',
};

const FILTER_FIELDS = {
  elementName: {
    label: '속성',
    choices: Object.values(ELEMENT_NAMES),
  },
  ap: {
    label: 'AP',
    choices: ['1', '2'],
  },
  rarity: {
    label: '등급',
    choices: RARITY_ORDER,
  },
  role: {
    label: '종류',
    choices: [...Object.values(SKILL_ROLES), '미장착', '연계 가능'],
  },
  tag: {
    label: '연계 태그',
    choices: [
      '불씨',
      '점화',
      '서리',
      '연격',
      '전하',
      '회수',
      '포자',
      '위상',
      '수호',
      '파쇄',
      '집중',
      '교란',
      '폭발',
    ],
  },
  sort: {
    label: '정렬',
    choices: ['등급순', '속성순', 'AP순', 'MP순', '이름순', '숙련순', '습득순'],
  },
};

const PRIMARY_FIELDS = ['elementName', 'ap', 'rarity'];

const EXTRA_FIELDS = ['role', 'tag', 'sort'];

function skillFilters(state, tab) {
  const saved = state.libraryFilters?.[tab];
  const filters = {};
  for (const [field, { choices }] of Object.entries(FILTER_FIELDS)) {
    if (choices.includes(saved?.[field])) {
      filters[field] = saved[field];
    }
  }
  return filters;
}

export function setSkillFilter(state, field, value) {
  if (
    !Object.hasOwn(FILTER_FIELDS, field) ||
    (value !== '' && !FILTER_FIELDS[field].choices.includes(value))
  ) {
    return false;
  }
  const tab = state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const filters = skillFilters(state, tab);
  if (value) {
    filters[field] = value;
  } else {
    delete filters[field];
  }
  state.libraryFilters = {
    loadout: skillFilters(state, 'loadout'),
    decode: skillFilters(state, 'decode'),
    [tab]: filters,
  };
  state.selectedLibrarySkillId = null;
  state.librarySkillDetail = false;
  return true;
}

function filterLabel(field, value) {
  return value ? (field === 'ap' ? `${value} AP` : value) : FILTER_FIELDS[field].label;
}

function filterOptions(field, selected, tab) {
  const { choices, label } = FILTER_FIELDS[field];
  const buttons = [
    '',
    ...(tab === 'decode'
      ? choices.filter(option => !['미장착', '숙련순', '습득순'].includes(option))
      : choices),
  ]
    .map(
      option => `<button type="button" class="btn btn-sm" data-action="skill-filter"
      data-field="${field}" data-value="${option}" aria-pressed="${option === selected}">
      ${option ? filterLabel(field, option) : field === 'sort' ? '기본순' : '전체'}</button>`
    )
    .join('');
  return `<div class="skill-choice-group" role="group" aria-label="${label}">
    ${EXTRA_FIELDS.includes(field) ? `<strong>${label}</strong>` : ''}${buttons}
  </div>`;
}

function filterControls(filters, tab, count, total) {
  if (total <= 5 && !Object.keys(filters).length) {
    return '';
  }
  const pickers = PRIMARY_FIELDS.map(field => {
    const selected = filters[field] || '';
    return `<details name="skill-filters" class="list-picker">
      <summary data-skill-filter="${field}" aria-label="${FILTER_FIELDS[field].label} 필터 · ${selected || '전체'}">${filterLabel(field, selected)}</summary>
      <div class="list-choices">${filterOptions(field, selected, tab)}</div>
    </details>`;
  }).join('');
  const extra = EXTRA_FIELDS.filter(field => filters[field]).map(field => filters[field]);
  return `<div class="list-controls skill-filters">
    <strong aria-live="polite">${tab === 'decode' ? '해독' : '보유'} ${count}/${total}</strong>
    ${pickers}
    <details name="skill-filters" class="list-picker">
      <summary data-skill-filter="more" aria-label="종류, 연계 태그, 정렬">기타${extra.length ? ' ' + extra.length : ''}</summary>
      <div class="list-choices">${EXTRA_FIELDS.map(field => filterOptions(field, filters[field] || '', tab)).join('')}</div>
    </details>
    ${extra.length ? `<span class="skill-chosen">${extra.join(' · ')}</span>` : ''}
  </div>`;
}

const SKILL_SORT = {
  등급순: (left, right) => RARITY_ORDER.indexOf(right.rarity) - RARITY_ORDER.indexOf(left.rarity),
  속성순: (left, right) => elementName(left).localeCompare(elementName(right), 'ko'),
  AP순: (left, right) => left.ap - right.ap,
  MP순: (left, right) => left.mp - right.mp,
  이름순: (left, right) => left.name.localeCompare(right.name, 'ko'),
  숙련순: (left, right) => (right.masteryLevel || 0) - (left.masteryLevel || 0),
};

export function filterSkills(view, tab, skills, data) {
  const filters = skillFilters(view, tab);
  const { role, tag, sort } = filters;
  const equipped = view.equippedSkills.map(skillId => data.skillsById[skillId]).filter(Boolean);
  const filtered = skills.filter(skill =>
    PRIMARY_FIELDS.some(
      field =>
        filters[field] &&
        String(field === 'elementName' ? elementName(skill) : skill[field]) !== filters[field]
    ) ||
    (tag && !skill.comboTags?.includes(tag))
      ? false
      : role === '연계 가능'
        ? equipped.some(
            partner =>
              partner.id !== skill.id &&
              (skillCombo(partner, skill) ||
                skillCombo(skill, partner) ||
                partner.comboTags?.includes(skill.combo?.requiresTag) ||
                skill.comboTags?.includes(partner.combo?.requiresTag))
          )
        : role === '미장착'
          ? !view.equippedSkills.includes(skill.id)
          : !role || SKILL_ROLES[skill.kind] === role
  );
  if (sort === '습득순') {
    filtered.sort(
      (left, right) => view.unlockedSkills.indexOf(right.id) - view.unlockedSkills.indexOf(left.id)
    );
  } else if (SKILL_SORT[sort]) {
    filtered.sort(SKILL_SORT[sort]);
  }
  return {
    skills: filtered,
    controls: filterControls(filters, tab, filtered.length, skills.length),
  };
}
