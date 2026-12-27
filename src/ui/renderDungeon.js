/**
 * The 탐험 tab. In town it is the sortie screen: pick a floor (state.sortieFloorId), read its briefing, add up
 * to two risk contracts (state.sortieContracts) and confirm. Nothing is entered before the confirm button.
 * During a run it is the node map, see renderRun.js.
 */

import {
  APPRAISAL_TABLES,
  BUCKET_TO_RARITY,
  RARITY_ORDER,
  getAppraisalDistribution,
  getAppraisalPoolForBucket,
} from '../engine/appraiser.js';
import { materialHint, protectionLimit } from '../engine/expeditionRisk.js';
import { getFloorUnlockRequirementText, isFloorUnlocked, validateContracts } from '../engine/state.js';
import { getEffectiveStats } from '../engine/stats.js';
import { innMenu } from '../engine/workshop.js';
import { FLOOR_MATERIALS, rTag, renderKeepingScroll } from './gearSlots.js';
import { icon } from './icons.js';
import { renderPartyVitalsHtml } from './renderHeader.js';
import { renderRunView } from './renderRun.js';

/** `level` is the reference level that the balance simulation uses for the floor. */
export const FLOOR_TABS = Object.freeze([
  { id: 'B1F', sub: '외곽 회랑', flag: 'b1fCleared', level: 1 },
  { id: 'B2F', sub: '연금 온실', flag: 'b2fCleared', level: 4 },
  { id: 'B3F', sub: '마력 기관', flag: 'b3fCleared', level: 7 },
  { id: 'B4F', sub: '영창 서고', flag: 'b4fCleared', level: 10 },
  { id: 'B5F', sub: '중력 관측', flag: 'b5fCleared', level: 13 },
  { id: 'B6F', sub: '기억 수조', flag: 'b6fCleared', level: 16 },
  { id: 'B7F', sub: '소각 폐기', flag: 'b7fCleared', level: 20 },
  { id: 'B8F', sub: '무음 회랑', flag: 'b8fCleared', level: 24 },
  { id: 'B9F', sub: '황금 심판', flag: 'b9fCleared', level: 28 },
  { id: 'B10F', sub: '디버그 코어', flag: 'b10fCleared', level: 33 },
  { id: 'EX', sub: '영원 균열', flag: null, level: 36 },
]);

/** Field gimmick of each floor in one line. The battle's enemy sheet shows the full text from the floor data. */
const GIMMICK_LINES = Object.freeze({
  B1F: '특수 기믹 없음 · 거울 적의 마법 반사 주의',
  B2F: '독안개가 매 턴 독 +2, 짙은 칸은 +3',
  B3F: '3턴마다 MP −10, 과전류 피해 10',
  B4F: '2턴 연속 AP를 다 쓰면 냉기, 3중첩 동결',
  B5F: '홀수 턴 보호막 −50%, 짝수 턴 회피 2배',
  B6F: '활성 저주 1개당 주고받는 피해 +10%',
  B7F: '전투 중 회복 −40%, 매 턴 화상 +1',
  B8F: '짝수 턴 마법 피해 −50%, 물리는 그대로',
  B9F: '전투마다 3대 공리 중 하나 적용',
  B10F: '독안개·MP 증발·마법 감쇄가 매 턴 순환',
  EX: '심도만큼 적 강화, 시작 연산 +25',
});

/** Ids and effects belong to src/engine/state.js and combat.js. */
export const CONTRACTS = Object.freeze([
  { id: 'fortified', icon: icon('shield'), name: '철벽', effect: '적 HP +25%' },
  { id: 'famine', icon: icon('famine'), name: '기근', effect: '회복 −25%' },
  { id: 'fury', icon: icon('burn'), name: '격노', effect: '적 피해 +15%' },
  { id: 'fatigue', icon: icon('spark'), name: '식지 않는 손', effect: '연속 동일 공격 위력 60% · 골드·파편 +18%' },
]);
const MAX_CONTRACTS = 2;
const CONTRACT_BONUS = 15;

/** Best rarity any drop table can give on this floor, including mobs that unlock their own tier. */
export function getFloorTopRarity(floorId, data) {
  const mobIds = data.floors[floorId].monsters.map((m) => m.id);
  let best = 0;
  for (const key of Object.keys(APPRAISAL_TABLES)) {
    const [source, kind] = key.split(':');
    if (source === 'codex' || source === 'legacy') continue;
    for (const mobId of mobIds) {
      const { weights } = getAppraisalDistribution(source, kind, floorId, { mobId, dropDepth: 3 });
      for (const [bucket, weight] of Object.entries(weights)) {
        if (weight > 0 && getAppraisalPoolForBucket(bucket, floorId, data).length > 0) {
          best = Math.max(best, RARITY_ORDER.indexOf(BUCKET_TO_RARITY[bucket]));
        }
      }
    }
  }
  return RARITY_ORDER[best];
}

/** The floor the sortie button leads to: the picked one, or the deepest open floor. */
export function getSortieFloor(state) {
  const open = FLOOR_TABS.filter((ft) => isFloorUnlocked(state, ft.id));
  return open.find((ft) => ft.id === state.sortieFloorId) || open.at(-1);
}

/** Contracts that are still allowed on this floor. A pick from another floor never blocks the sortie. */
export function getSortieContracts(state, floorId) {
  const picked = state.sortieContracts || [];
  return validateContracts(state, floorId, picked) ? [] : picked;
}

export function renderBlessingNotice(state) {
  const menu = innMenu(state);
  const booked = [state.pendingBlessing, state.extraBooking].map((id) => menu[id]).filter(Boolean);
  if (booked.length === 0) return '';
  return `<div class="notice good" id="pending-blessing-banner"><span>${icon('sparkle')} 출정 축복 · ${booked.map((b) => `<b>${b.name}</b> (${b.desc})`).join(' ')}</span></div>`;
}

function renderMonsterNames(monsters) {
  return [...new Set(monsters.map((m) => m.tier))].map((tier) => {
    const names = monsters.filter((m) => m.tier === tier).map((m) => m.name.replace(/\s*\(.*\)$/, ''));
    return `<span class="brief-mob"><i>${tier}</i> ${names.join(', ')}</span>`;
  }).join('');
}

function renderContractPicker(state, floorId, picked) {
  if (validateContracts(state, floorId, [CONTRACTS[0].id])) {
    return `<div class="notice brief-locked"><span>${icon('contract')} 이 층을 클리어하면 리스크 계약을 걸 수 있어~</span></div>`;
  }
  const dropBonus = picked.filter((id) => id !== 'fatigue').length * CONTRACT_BONUS;
  const bonus = picked.includes('fatigue')
    ? `골드·파편 +${dropBonus + 18}%${dropBonus ? ` · 유물 드롭률 +${dropBonus}%` : ''}`
    : `골드·파편·유물 드롭률 +${dropBonus || CONTRACT_BONUS}%`;
  const chips = CONTRACTS.map((c) => {
    const on = picked.includes(c.id);
    return `
      <button type="button" class="contract-chip ${on ? 'is-on' : ''}" data-action="toggle-risk-contract" data-contract="${c.id}" aria-pressed="${on}" ${!on && picked.length >= MAX_CONTRACTS ? 'disabled' : ''}>
        <strong>${c.icon} ${c.name}</strong><small>${c.effect}</small>
      </button>`;
  }).join('');
  return `
    <div class="section-head"><b class="section-title">${icon('contract')} 리스크 계약 ${picked.length}/${MAX_CONTRACTS}</b><span class="card-text">${picked.length ? `<b class="num-amber">${bonus}</b>` : `기본 계약 · ${bonus}`}</span></div>
    <div class="contract-row">${chips}</div>`;
}

function renderBriefing(state, data, floor) {
  const meta = data.floors[floor.id];
  const material = FLOOR_MATERIALS.find((m) => m.floorId === floor.id);
  const rarity = getFloorTopRarity(floor.id, data);
  const contracts = getSortieContracts(state, floor.id);
  const loss = state.b1fCleared
    ? `배낭 잔액 30%와 최근 위험 유물 1개 손실. 배낭에서 유물 ${protectionLimit(state)}개 보호 가능`
    : 'B1F 첫 격파 전까지 손실 면제';
  const tracked = state.trackedBook && data.skillsById[state.trackedBook];
  return `
    <section class="card sortie-brief" id="sortie-brief">
      <div class="section-head"><b class="card-title">${floor.id} ${meta.name.replace(/^EX /, '')}</b><span class="s-pill mono">권장 Lv.${floor.level}</span></div>
      <dl class="brief-list">
        <dt>몬스터</dt><dd>${renderMonsterNames(meta.monsters)}</dd>
        <dt>기믹</dt><dd>${GIMMICK_LINES[floor.id]}</dd>
        <dt>드랍</dt><dd>${material ? `${icon('shard')} ${material.short} <small>(획득 즉시 보호)</small>` : '핵심 소재 없음'} <span class="brief-top">최고 ${rTag(rarity)}${floor.id === 'EX' ? ' <small>심도 3+</small>' : ''}</span></dd>
        <dt>소재</dt><dd>${materialHint(state, floor.id, false)}<br>${materialHint(state, floor.id, true)}</dd>
        <dt>패배</dt><dd>${loss}</dd>
        <dt>소음</dt><dd>욕심 선택·도주 시 +1. 3이 되면 다음 전투 칸에서 추격전. 승리하면 욕심 선택 봉쇄</dd>
      </dl>
      ${tracked ? `<small class="muted track-note">추적 중 · ${tracked.name}</small>` : ''}
      ${renderContractPicker(state, floor.id, contracts)}
      <button type="button" class="cta-btn" id="btn-sortie" data-action="confirm-sortie" data-floor="${floor.id}">${icon('sword')} ${floor.id}로 출정${contracts.length > 0 ? ` · 계약 ${contracts.length}` : ''}</button>
    </section>`;
}

function renderSortieView(container, state, data) {
  const picked = getSortieFloor(state);
  const nextLocked = FLOOR_TABS.find((ft) => !isFloorUnlocked(state, ft.id));
  const tiles = FLOOR_TABS.map((ft) => {
    const unlocked = isFloorUnlocked(state, ft.id);
    const cleared = ft.flag ? Boolean(state[ft.flag]) : state.exMaxDepth > 1;
    const mark = !unlocked ? icon('lock') : ft.id === 'EX' ? `심도 ${state.exMaxDepth || 1}` : cleared ? icon('star') : '';
    const status = !unlocked ? getFloorUnlockRequirementText(ft.id) : cleared ? '클리어' : '출정 가능';
    const on = ft === picked;
    return `
      <button type="button" class="floor-tile ${on ? 'active' : ''} ${cleared ? 'is-cleared' : ''}" id="btn-floor-${ft.id.toLowerCase()}" data-action="select-sortie-floor" data-floor="${ft.id}" aria-pressed="${on}" aria-label="${ft.id} ${ft.sub}, ${status}" ${unlocked ? '' : 'disabled'}>
        <span class="floor-top"><b class="mono">${ft.id}</b><i>${mark}</i></span>
        <span class="floor-sub">${ft.sub}</span>
      </button>`;
  }).join('');

  renderKeepingScroll(container, `
    <div class="page sortie-screen" id="floor-select-screen">
      <div class="section-head"><span class="section-title">출정 층 선택</span><button type="button" class="pill-btn" data-action="guide">길잡이</button></div>
      ${renderBlessingNotice(state)}
      ${state.party ? renderPartyVitalsHtml(state, (_view, id) => getEffectiveStats(state, data, id)) : ''}
      <div class="floor-grid" role="group" aria-label="출정 가능 층 목록">${tiles}</div>
      ${nextLocked ? `<p class="muted">${icon('lock')} ${nextLocked.id}: ${getFloorUnlockRequirementText(nextLocked.id)}</p>` : ''}
      ${renderBriefing(state, data, picked)}
      ${state.endingCleared ? `<button type="button" class="pill-btn" id="btn-open-ending" data-action="open-ending">${icon('victory')} 엔딩 기록</button>` : ''}
    </div>`);
}

/** `ui` holds the open parts of the run screen, see renderRun.js. */
export function renderDungeonView(container, state, data, ui = {}) {
  if (state.run) renderRunView(container, state, data, ui, { contracts: CONTRACTS, gimmick: GIMMICK_LINES[state.currentFloor] });
  else renderSortieView(container, state, data);
}
