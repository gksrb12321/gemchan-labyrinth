import { getClaimableCodexRewards } from '../../engine/codex.js';
import {
  EQUIP_SLOT_ORDER,
  canClaimSurvey,
  getCodexExplorationSummary,
  getEffectiveStats,
  isFloorUnlocked,
} from '../../engine/stage10.js';
import { presetCount, townEffects } from '../../engine/town.js';
import { getRestCost, innMenu } from '../../engine/workshop.js';
import { icon } from '../../ui/icons.js';
import { escapeHtml, renderKeepingScroll } from '../components/markup.js';
import { partyVitals } from '../components/vitals.js';
import { previewDismantle, renderAppraiser } from './appraiser.js';
import { renderCodex } from './codex.js';
import { renderLibrary } from './library.js';
import { renderShop } from './shop.js';
import { FLOORS, sortieContracts, blessingBanner, sortieFloor } from './sortie.js';
import { renderWorkshop } from './workshop.js';

function matchesPreset(state, preset) {
  return preset.members
    ? state.party.every(hero => matchesPreset(hero, preset.members[hero.id]))
    : EQUIP_SLOT_ORDER.every(slot => (preset.equipped[slot] ?? null) === (state.equipped[slot] ?? null)) &&
        preset.equippedSkills.every((skillId, index) => skillId === state.equippedSkills[index]);
}

function presets(state) {
  return `<div class="preset-strip" role="group" aria-label="장비·스킬 프리셋">${Array.from(
    {
      length: presetCount(state),
    },
    (unused, index) => {
      const preset = state.presets?.[index] || null;
      const worn = !!preset && matchesPreset(state, preset);
      return `
      <div class="preset-cell ${worn ? 'is-worn' : ''} ${preset ? '' : 'is-empty'}">
        <button type="button" class="preset-apply" data-action="apply-preset" data-preset-index="${index}" aria-pressed="${worn}" ${preset ? '' : 'disabled'}>
          <small>프리셋 ${index + 1}${worn ? ' ✓' : ''}</small>
          <strong>${preset ? escapeHtml(preset.name) : '비어 있음'}</strong>
        </button>
        <button type="button" class="preset-save" data-action="save-preset" data-preset-index="${index}" aria-label="프리셋 ${index + 1}에 두 사람의 장비와 스킬 저장" ${worn ? 'disabled' : ''}>저장</button>
      </div>`;
    }
  ).join('')}</div>`;
}

function partyHealth(state, data) {
  const ratios = (state.party || [state]).map(hero => {
    const stats = getEffectiveStats(state, data, hero.id);
    return {
      hp: hero.hp / stats.maxHp,
      mp: hero.mp / stats.maxMp,
    };
  });
  return {
    full: ratios.every(ratio => ratio.hp >= 1 && ratio.mp >= 1),
    low: ratios.some(ratio => ratio.hp < 0.75),
  };
}

function sortieCard(state, data, rest) {
  const selected = sortieFloor(state);
  const contracts = sortieContracts(state, selected.id);
  const buttons = FLOORS.map(
    floor =>
      `<button type="button" class="floor-pill ${floor === selected ? 'active' : ''}" data-action="select-sortie-floor" data-floor="${floor.id}" aria-pressed="${floor === selected}" ${isFloorUnlocked(state, floor.id) ? '' : 'disabled'}>${floor.id}</button>`
  ).join('');
  return `
    <section class="hero-expedition" id="expedition-card">
      <div class="section-head">
        <div><b class="card-title">미궁 출정 · ${selected.sub}</b><p class="muted">층을 고르고 바로 노드 맵으로 들어가</p></div>
        <span class="pill-chip mono num-cyan">권장 Lv.${selected.level}</span>
      </div>
      ${partyVitals(state, (unused, heroId) => getEffectiveStats(state, data, heroId))}
      <div class="floor-pills" role="group" aria-label="출정 층">${buttons}</div>
      ${blessingBanner(state)}
      <div class="cta-row">
        <button type="button" class="cta-btn" id="btn-hub-sortie" data-action="confirm-sortie" data-floor="${selected.id}">${icon('sword')} 미궁 출정 · ${selected.id}</button>
        ${rest.show ? `<button type="button" class="cta-btn secondary is-rest" data-action="rest-town" ${rest.can ? '' : 'disabled'}>휴식 ${rest.label}</button>` : ''}
      </div>
      <button type="button" class="pill-btn" data-action="open-view" data-view="dungeon">${selected.id} 브리핑 · 리스크 계약 ${contracts.length}/2 ›</button>
    </section>`;
}

function facilityCard({ id, name, desc, pill, action = 'town-facility', wide = false }) {
  return `
    <button type="button" class="facility-card ${wide ? 'is-wide' : ''}" id="fac-${id}" data-action="${action}" ${action === 'town-facility' ? `data-facility="${id}"` : ''}>
      <span class="fac-top"><span class="fac-name">${icon(name[0])} ${name[1]}</span>${pill}</span>
      <span class="fac-desc">${desc}</span>
    </button>`;
}

function innMenuCard(state, rest) {
  const booked = [state.pendingBlessing, state.extraBooking].filter(Boolean);
  const limit = townEffects(state, 'inn').maxBookedBlessings || 1;
  const buttons = Object.values(innMenu(state))
    .map(blessing => {
      const selected = booked.includes(blessing.id);
      const disabled = selected || booked.length >= limit || (state.gold || 0) < blessing.cost;
      const effect = blessing.focusProtect
        ? '집중 보호 1회'
        : blessing.shield > 0
          ? `시작 보호막 +${blessing.shield}`
          : `시작 연산 +${blessing.calc}`;
      return `
      <button type="button" class="contract-chip ${selected ? 'is-on' : ''}" id="btn-blessing-${blessing.id}" data-action="buy-blessing" data-blessing-id="${blessing.id}" ${disabled ? 'disabled' : ''}>
        <strong>${selected ? `✓ ${blessing.name}` : `${icon(blessing.id === 'meal' ? 'meal' : 'burn')} ${blessing.name}`} <span class="mono num-amber">${blessing.cost}G</span></strong>
        <small>${effect} · ${blessing.uses}전투</small>
      </button>`;
    })
    .join('');
  return `
    <section class="card is-wide inn-card" id="fac-inn">
      <div class="section-head"><b class="card-title">${icon('inn')} 여관</b><span class="s-pill">축복 ${booked.length}/${limit}</span></div>
      <button type="button" class="cta-btn secondary" id="btn-rest-town" data-action="rest-town" ${rest.can ? '' : 'disabled'}>
        ${rest.full ? '두 사람 모두 HP·MP가 가득 찼어' : `휴식 (${rest.label}) · 두 사람 HP·MP 전부 회복`}
      </button>
      <div class="contract-row">${buttons}</div>
    </section>`;
}

function townHub(root, state, data) {
  const relicCount = (state.unidentifiedRelics || []).length;
  const salvageCount = previewDismantle(state, data).count || 0;
  const monsterRewards = getClaimableCodexRewards(state, data).length;
  const { floors, mainTasks, exTasks } = getCodexExplorationSummary(state);
  const surveyRewards = floors.filter(survey => canClaimSurvey(state, survey.fId)).length;
  const fractureCount = state.inventoryGear.filter(item => item.fractured).length;
  const vitals = partyHealth(state, data);
  const restCost = getRestCost(state);
  const rest = {
    full: vitals.full,
    show: vitals.low,
    can: !vitals.full && state.gold >= restCost,
    label: restCost === 0 ? '무료' : `${restCost}G`,
  };
  const facilities = [
    {
      id: 'workshop',
      name: ['workshop', '공방'],
      desc: '강화 · 각인 · 합성',
      pill: fractureCount
        ? `<span class="s-pill bad">균열 ${fractureCount}</span>`
        : '<span class="s-pill good">정상</span>',
    },
    {
      id: 'appraiser',
      name: ['appraiser', '감정소'],
      desc: '유물 감정 · 장비 분해',
      pill: relicCount
        ? `<span class="s-pill warn">미감정 ${relicCount}</span>`
        : salvageCount
          ? `<span class="s-pill">분해 ${salvageCount}</span>`
          : '<span class="s-pill">대기 없음</span>',
    },
    {
      id: 'codex',
      name: ['codex', '서고'],
      desc: `층 과제 ${mainTasks}/100 · EX ${exTasks}/10`,
      pill:
        surveyRewards + monsterRewards
          ? `<span class="s-pill warn">보상 ${surveyRewards + monsterRewards}</span>`
          : '<span class="s-pill info">도감·과제</span>',
    },
    {
      id: 'library',
      name: ['library', '도서관'],
      desc: '스킬 편성 · 해독 · 숙련',
      pill: `<span class="s-pill">${state.unlockedSkills.length}/${data.skills.filter(skill => skill.owner !== 'gptchan').length}</span>`,
    },
    {
      id: 'shop',
      name: ['shop', '상점'],
      desc: '물약 · 재료 · 전열 장비',
      pill: '<span class="s-pill">원정 보급</span>',
    },
    {
      id: 'invest',
      name: ['town', '도시 투자'],
      desc: '시설 단계 · 파편 교환',
      pill: '<span class="s-pill">영구 혜택</span>',
      action: 'town-invest',
    },
  ];
  renderKeepingScroll(
    root,
    `
    <div class="page town-screen">
      ${sortieCard(state, data, rest)}
      <div class="section-head"><span class="section-title">도시 시설</span><span class="muted mono">${facilities.length + 1}개 구역</span></div>
      <div class="facility-grid">
        ${facilities.map(facilityCard).join('')}
        ${innMenuCard(state, rest)}
      </div>
      <div class="section-head"><span class="section-title">장비·스킬 프리셋</span><span class="muted">두 사람 세팅을 함께 저장</span></div>
      ${presets(state)}
    </div>`
  );
}

export function renderTown(root, state, data, options = {}) {
  switch (state.townFacility) {
    case 'workshop':
      renderWorkshop(root, state, data, {
        showBackBar: true,
        stabilizerChoices: options.stabilizerChoices || {},
      });
      return;
    case 'appraiser':
      renderAppraiser(root, state, data);
      return;
    case 'codex':
      renderCodex(root, state, data);
      return;
    case 'library':
      renderLibrary(root, state, data);
      return;
    case 'shop':
      renderShop(root, state, data);
      return;
    default:
      townHub(root, state, data);
  }
}
