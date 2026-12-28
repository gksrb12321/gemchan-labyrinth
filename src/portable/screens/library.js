import { ELEMENT_NAMES, skillCombo, skillElement } from '../../engine/elements.js';
import { resolveSkill } from '../../engine/skillMastery.js';
import {
  getEffectiveStats,
  getLibrarySnapshot,
  getSkillMastery,
  getSkillTrainingQuote,
} from '../../engine/stage10.js';
import { describeSkillStatScaling } from '../../engine/stats.js';
import { icon } from '../../ui/icons.js';
import { heroName, heroView, selectedHero } from '../api/heroes.js';
import { facilityHeading, renderKeepingScroll, subTabs } from '../components/markup.js';
import { rarityClass, rarityTag } from '../components/rarity.js';
import { filterSkills } from '../components/skillFilters.js';
import { heroTabs } from '../components/slots.js';
import { bookTools } from './bookTracking.js';

const NO_SKILLS = '<div class="empty-row">맞는 술식이 없어. 필터를 열어 전체를 선택해 봐.</div>';

const LIBRARY_KINDS = {
  magic: '마법',
  physical: '물리',
  defense: '방어',
  utility: '보조',
};

export function renderLibrary(root, state, data) {
  const hero = selectedHero(state);
  const view = heroView(state, hero);
  const library = getLibrarySnapshot(state, data, hero);
  const stats = getEffectiveStats(state, data, hero);
  const tab = state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const tabs = [
    ['loadout', '전투 편성'],
    [
      'decode',
      hero === 'gptchan' ? '스킬북' : '해독·스킬북',
      library.skillBooks.length + library.visibleDecode.length,
    ],
  ];
  const books = library.skillBooks
    .map(
      skill => `
    <div class="skill-detail ${rarityClass(skill.rarity)}">
      <div class="inspect-title">${rarityTag(skill.rarity)}<strong>${skill.name}</strong><span class="s-pill mono">${skillCost(skill)}</span></div>
      <div class="inspect-text">${skill.desc}</div>
      <div class="inspect-actions"><button type="button" class="pill-btn accent" data-action="use-skill-book"
        data-skill-id="${skill.id}" ${state.inDungeon ? 'disabled' : ''}>${heroName(hero)}에게 가르치기</button></div>
    </div>`
    )
    .join('');
  const content =
    tab === 'decode' ? books + decodeList(library, view, stats, data) : loadout(library, view, stats, data);
  renderKeepingScroll(
    root,
    `
    <div class="page library-screen" data-tab="${tab}">
      ${facilityHeading(`${icon('library')} 마법 도서관`)}
      ${heroTabs(state, data)}
      ${subTabs(tabs, tab, {
        action: 'facility-sub',
        key: 'sub',
        label: '도서관',
      })}
      ${content}
    </div>`
  );
}
const skillCost = skill => `AP ${skill.ap} · MP ${skill.mp}`;

function skillRow(skill, { open, badge = '', extraClass = '' }) {
  const mastery = skill.masteryLevel
    ? `<span class="tile-mastery">숙련 ${skill.masteryLevel}${skill.masteryLevel >= skill.mastery.branchLevel && !skill.masteryBranch ? ' · 분기' : ''}</span>`
    : '';
  return `
    <button type="button" class="skill-tile ${rarityClass(skill.rarity)} ${extraClass} ${open ? 'is-open' : ''}" data-action="select-library-skill" data-skill-id="${skill.id}" aria-expanded="${open}">
      <span class="skill-tile-name">${skill.name}</span>
      <span class="skill-tile-meta"><span>${LIBRARY_KINDS[skill.kind] || skill.kind}</span><span class="mono">${skillCost(skill)}</span></span>
      ${mastery || badge ? `<span class="skill-tile-meta">${mastery}${badge}</span>` : ''}
    </button>`;
}

function scalingText(scaling) {
  return scaling.effect === 'shield'
    ? `보호막 ${scaling.base}`
    : scaling.effect === 'damage'
      ? `기본 피해 ${scaling.base}${scaling.hits > 1 ? ` × ${scaling.hits}타` : ''}`
      : '';
}

const BRANCH_EFFECTS = {
  atkRatio: '타격 계수',
  calcGain: '연산',
  mp: 'MP 소모',
  mpRestore: 'MP 회수',
  shieldAtkRatio: '보호막 출력 계수',
  shieldDefRatio: '보호막 내구 계수',
  barrierMult: '결계 배율',
  cleansePoison: '독 정화',
  cleanseChill: '해동',
  nextCritBonus: '다음 치명타율',
  drainEnemyCalc: '적 연산 감소량',
  nextMagicBonus: '다음 마법',
  calcScaleBonus: '연산 계수',
  overclockBonusCalcSplash: '오버클럭 계수',
  shieldDamageRatio: '보호막 계수',
  detonateEnemyPoisonRatio: '독 계수',
};

function branchEffects(bonuses) {
  return Object.entries(bonuses)
    .map(([key, value]) => {
      const suffix = key === 'nextCritBonus' ? '%p' : key === 'nextMagicBonus' ? '%' : '';
      const amount = suffix ? Number((value * 100).toFixed(3)) : value;
      return `${BRANCH_EFFECTS[key]} ${amount > 0 ? '+' : ''}${amount}${suffix}`;
    })
    .join(' · ');
}

function masteryPanel(skill, view, data, expanded) {
  const mastery = getSkillMastery(view, skill);
  if (!mastery) {
    return '';
  }
  const { xp, current, next, branch, canChoose } = mastery;
  const config = skill.mastery;
  const training = expanded && getSkillTrainingQuote(view, skill);
  const trainButton = training
    ? `<button type="button" class="pill-btn accent mastery-train"
      data-action="train-skill" data-skill="${skill.id}" ${training.canPay ? '' : 'disabled'}>
      Lv.${training.nextLevel}까지 ${training.nextXp - xp} XP 채우기 · ◆${training.cost}
    </button>`
    : '';
  const starters = data.skills.filter(candidate => candidate.comboTags?.includes(skill.combo?.requiresTag));
  const partner =
    starters.find(candidate => view.equippedSkills.includes(candidate.id)) ||
    starters.find(candidate => view.unlockedSkills.includes(candidate.id)) ||
    starters[0];
  const orderHint = partner ? `<div>추천 순서 · ${partner.name} → ${skill.name}</div>` : '';
  const learned = data.skills.filter(
    candidate => candidate.id !== skill.id && view.unlockedSkills.includes(candidate.id)
  );
  const combos = new Map();
  for (const other of [
    ...learned.filter(candidate => view.equippedSkills.includes(candidate.id)),
    ...learned,
  ]) {
    for (const [first, second] of [
      [other, skill],
      [skill, other],
    ]) {
      const combo = skillCombo(first, second);
      if (combo && !combos.has(combo.id)) {
        combos.set(
          combo.id,
          `<div><b>${combo.name}</b> · ${first.name} → ${second.name}${expanded ? ' · ' + combo.desc : ''}</div>`
        );
      }
    }
  }
  const branchStatus = canChoose ? branch?.name || '분기 선택 가능' : `Lv.${config.branchLevel} 분기 개방`;
  const choices = config.branches
    .map(option => {
      const selected = option.id === branch?.id;
      return `<button type="button" aria-pressed="${selected}" data-action="skill-branch"
        data-skill="${skill.id}" data-branch="${option.id}" ${!canChoose || selected ? 'disabled' : ''}>
        <strong>${option.id} · ${selected ? '✓ ' : ''}${option.name}</strong>
        ${canChoose && next ? `<span>현재 · ${branchEffects(current.branches[option.id])}</span>` : ''}
        <span>${next ? '최대 · ' : ''}${option.desc}</span>
      </button>`;
    })
    .join('');
  return `<div class="mastery-panel">
    <div class="mastery-heading">
      <strong>숙련 Lv.${current.level}</strong>
      <span>${next ? `${(xp * 100 + mastery.credit) / 100}/${next.xp} XP` : '최고 단계'}</span>
      <b>${branchStatus}</b>
    </div>
    ${
      expanded
        ? `
      <div>출정 중 시전당 ${config.xpPerCast} XP · 분기는 도시에서 자유롭게 변경</div>
      ${training?.skillMasteryXpBonusPct ? `<div>도서관 · 전투 종료 시 숙련 XP +${training.skillMasteryXpBonusPct}% · 훈련 파편 −${training.skillMasteryShardDiscountPct}%</div>` : ''}
      ${trainButton}
      <div class="mastery-choices">${choices}</div>`
        : ''
    }
    ${skill.combo ? `<div>태그 연계 · ${skill.combo.desc}</div>${orderHint}` : ''}
    ${[...combos.values()].slice(0, expanded ? combos.size : 1).join('')}
  </div>`;
}

function skillDetails(skill, view, stats, data, action) {
  const scaling = describeSkillStatScaling(skill, stats, data);
  const expanded = !!view.librarySkillDetail;
  const power = scaling && scalingText(scaling);
  return `
    <div class="inspect-card skill-detail ${rarityClass(skill.rarity)}" id="library-skill-detail">
      <div class="inspect-title">
        ${rarityTag(skill.rarity)}<strong>${skill.name}</strong><span class="s-pill">${LIBRARY_KINDS[skill.kind]}</span><span class="s-pill mono">${skillCost(skill)}</span>
      </div>
      <div class="inspect-body">
        <div class="skill-keywords">${ELEMENT_NAMES[skillElement(skill)]} ${expanded ? '' : skill.comboTags?.map(tag => `#${tag}`).join(' ') || ''}</div>
        <div class="inspect-text">${skill.masteryLevel > 1 ? '기본 효과 · ' : ''}${skill.desc}</div>
        ${scaling ? `<div class="skill-ratio">${power ? `<b>${power}</b> ` : ''}<span>${scaling.shortLabel}</span></div>` : ''}
        ${masteryPanel(skill, view, data, expanded)}
        ${expanded && scaling ? `<ul class="skill-lines">${scaling.detailLines.map(line => `<li>${line}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="inspect-actions has-more">
        <button type="button" class="pill-btn" data-action="toggle-skill-detail" aria-expanded="${expanded}">${expanded ? '접기 ▴' : skill.mastery ? '숙련 · 계산식 ▾' : '계산식 ▾'}</button>
        ${action}
      </div>
    </div>`;
}

function skillSlot(view, maxSlots) {
  const selected = view.selectedSkillSlot;
  return Number.isInteger(selected) && selected >= 0 && selected < maxSlots ? selected : 0;
}

function equippedSkill(skill, index, { selected, stats, data }) {
  const attributes = `data-action="select-library-slot" data-slot-index="${index}" aria-pressed="${selected}"`;
  if (!skill) {
    return `<button type="button" class="loadout-slot is-empty ${selected ? 'is-selected' : ''}" ${attributes}><span class="loadout-top"><span class="slot-num mono">${index + 1}</span><strong>빈 슬롯</strong></span></button>`;
  }
  const scaling = describeSkillStatScaling(skill, stats, data);
  return `
    <button type="button" class="loadout-slot ${rarityClass(skill.rarity)} ${selected ? 'is-selected' : ''}" ${attributes}>
      <span class="loadout-top"><span class="slot-num mono">${index + 1}</span><strong>${skill.name}</strong></span>
      <span class="loadout-scale mono">AP${skill.ap} · MP${skill.mp} · ${slotPower(skill, scaling)}</span>
    </button>`;
}

function equipLabel(skill, selected, equipped) {
  const slotNumber = selected + 1;
  const currentIndex = equipped.indexOf(skill.id);
  if (currentIndex === selected) {
    return `<button type="button" class="pill-btn accent" disabled>✓ ${slotNumber}번 슬롯에 장착 중</button>`;
  }
  const label =
    currentIndex !== -1
      ? `${currentIndex + 1}번 ↔ ${slotNumber}번 자리 교체`
      : `선택 슬롯(${slotNumber}번)에 ${equipped[selected] ? '교체' : '장착'}`;
  return `<button type="button" class="pill-btn accent" data-action="quick-equip-skill" data-slot-index="${selected}" data-skill-id="${skill.id}">${label}</button>`;
}

function loadout(library, view, stats, data) {
  const selected = skillSlot(view, library.maxSlots);
  const equipped = view.equippedSkills;
  const { skills, controls } = filterSkills(
    view,
    'loadout',
    data.skills
      .filter(skill => view.unlockedSkills.includes(skill.id))
      .map(skill => resolveSkill(view, skill)),
    data
  );
  const slots = Array.from(
    {
      length: library.maxSlots,
    },
    (unused, index) =>
      equippedSkill(resolveSkill(view, data.skillsById[equipped[index]]), index, {
        selected: index === selected,
        stats,
        data,
      })
  ).join('');
  const tiles = skills
    .map(skill => {
      const slotIndex = equipped.indexOf(skill.id);
      const open = skill.id === view.selectedLibrarySkillId;
      return (
        skillRow(skill, {
          open,
          badge: slotIndex === -1 ? '' : `<span class="tile-slot">${slotIndex + 1}번 장착</span>`,
          extraClass: slotIndex === -1 ? '' : 'is-equipped',
        }) + (open ? skillDetails(skill, view, stats, data, equipLabel(skill, selected, equipped)) : '')
      );
    })
    .join('');
  return `
    <div class="loadout-grid" role="group" aria-label="전투 4슬롯">${slots}</div>
    ${controls || `<div class="section-head"><b class="section-title">보유 술식 ${skills.length}종</b><span class="muted">칸을 고르고 술식을 눌러 봐~</span></div>`}
    ${skills.length ? `<div class="skill-tiles" role="group" aria-label="보유 술식">${tiles}</div>` : NO_SKILLS}`;
}

function slotPower(skill, scaling) {
  if (!scaling) {
    return '';
  }
  if (scaling.effect === 'shield') {
    return `방벽 ${scaling.base}`;
  }
  if (scaling.effect === 'utility') {
    return `연산 +${skill.calcGain}`;
  }
  return `기본 ${scaling.base}${scaling.hits > 1 ? '×' + scaling.hits : ''}`;
}

function decodeList(library, view, stats, data) {
  const { skills, controls } = filterSkills(view, 'decode', library.visibleDecode, data);
  const byId = new Map(library.lockedDetails.map(detail => [detail.skill.id, detail]));
  const tiles = skills
    .map(skill => {
      const { cost, canLearn } = byId.get(skill.id);
      const open = skill.id === view.selectedLibrarySkillId;
      const button = `<button type="button" class="pill-btn accent" data-action="learn-skill" data-skill-id="${skill.id}" ${canLearn ? '' : 'disabled'}>${canLearn ? `◆${cost}로 해독하기` : `파편 부족 · ◆${view.shards || 0}/${cost}`}</button>`;
      return (
        skillRow(skill, {
          open,
          badge: `<span class="tile-cost mono ${canLearn ? 'num-cyan' : 'num-crimson'}">◆${cost}</span>`,
        }) + (open ? skillDetails(skill, view, stats, data, button) : '')
      );
    })
    .join('');
  const emptyText = data.skills.every(
    skill => skill.owner !== view.memberId || view.unlockedSkills.includes(skill.id)
  )
    ? '모든 술식을 익혔어! 전투 편성에서 숙련도를 올려 봐.'
    : library.nextUnlockLv === null
      ? '남은 스킬은 스킬북으로 익혀 봐!'
      : '스킬북은 레벨 제한 없이 무료로 익힐 수 있어!';
  return `
    ${
      library.visibleDecode.length === 0
        ? library.skillBooks.length
          ? ''
          : `<div class="empty-row">${emptyText}</div>`
        : `${controls || `<div class="section-head"><b class="section-title">해독 가능 ${skills.length}종</b><span class="muted">일반 4종만 유료 해독</span></div>`}
       ${skills.length ? `<div class="skill-tiles" role="group" aria-label="해독 가능한 서적">${tiles}</div>` : NO_SKILLS}`
    }
    <div class="library-notes">
      ${library.nextUnlockLv === null ? '' : `<div class="notice">${icon('lock')}<span>Lv.${library.nextUnlockLv} 달성 시 일반 4종 해독 가능</span></div>`}
      ${bookTools(view, data)}
    </div>`;
}
