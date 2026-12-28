import {
  APPRAISAL_TABLES,
  BUCKET_TO_RARITY,
  RARITY_ORDER,
  getAppraisalDistribution,
  getAppraisalPoolForBucket,
} from '../../engine/appraiser.js';
import { materialHint, protectionLimit } from '../../engine/expeditionRisk.js';
import { getEffectiveStats, isFloorUnlocked } from '../../engine/stage10.js';
import { getFloorUnlockRequirementText, validateContracts } from '../../engine/state.js';
import { innMenu } from '../../engine/workshop.js';
import { icon } from '../../ui/icons.js';
import { renderKeepingScroll } from '../components/markup.js';
import { FLOOR_MATERIALS, rarityTag } from '../components/rarity.js';
import { partyVitals } from '../components/vitals.js';
import { renderMap } from './map.js';

export const FLOORS = Object.freeze([
  {
    id: 'B1F',
    sub: '외곽 회랑',
    flag: 'b1fCleared',
    level: 1,
  },
  {
    id: 'B2F',
    sub: '연금 온실',
    flag: 'b2fCleared',
    level: 4,
  },
  {
    id: 'B3F',
    sub: '마력 기관',
    flag: 'b3fCleared',
    level: 7,
  },
  {
    id: 'B4F',
    sub: '영창 서고',
    flag: 'b4fCleared',
    level: 10,
  },
  {
    id: 'B5F',
    sub: '중력 관측',
    flag: 'b5fCleared',
    level: 13,
  },
  {
    id: 'B6F',
    sub: '기억 수조',
    flag: 'b6fCleared',
    level: 16,
  },
  {
    id: 'B7F',
    sub: '소각 폐기',
    flag: 'b7fCleared',
    level: 20,
  },
  {
    id: 'B8F',
    sub: '무음 회랑',
    flag: 'b8fCleared',
    level: 24,
  },
  {
    id: 'B9F',
    sub: '황금 심판',
    flag: 'b9fCleared',
    level: 28,
  },
  {
    id: 'B10F',
    sub: '디버그 코어',
    flag: 'b10fCleared',
    level: 33,
  },
  {
    id: 'EX',
    sub: '영원 균열',
    flag: null,
    level: 36,
  },
]);

const GIMMICKS = Object.freeze({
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

const CONTRACTS = Object.freeze([
  {
    id: 'fortified',
    icon: icon('shield'),
    name: '철벽',
    effect: '적 HP +25%',
  },
  {
    id: 'famine',
    icon: icon('famine'),
    name: '기근',
    effect: '회복 −25%',
  },
  {
    id: 'fury',
    icon: icon('burn'),
    name: '격노',
    effect: '적 피해 +15%',
  },
  {
    id: 'fatigue',
    icon: icon('spark'),
    name: '식지 않는 손',
    effect: '연속 동일 공격 위력 60% · 골드·파편 +18%',
  },
]);

const CONTRACT_LIMIT = 2;

const CONTRACT_BONUS = 15;

function floorTopRarity(floorId, data) {
  const mobIds = data.floors[floorId].monsters.map(monster => monster.id);
  let highestIndex = 0;
  for (const tableKey of Object.keys(APPRAISAL_TABLES)) {
    const [source, kind] = tableKey.split(':');
    if (!(source === 'codex' || source === 'legacy')) {
      for (const mobId of mobIds) {
        const { weights } = getAppraisalDistribution(source, kind, floorId, {
          mobId,
          dropDepth: 3,
        });
        for (const [bucket, weight] of Object.entries(weights)) {
          if (weight > 0 && getAppraisalPoolForBucket(bucket, floorId, data).length > 0) {
            highestIndex = Math.max(highestIndex, RARITY_ORDER.indexOf(BUCKET_TO_RARITY[bucket]));
          }
        }
      }
    }
  }
  return RARITY_ORDER[highestIndex];
}

export function sortieFloor(state) {
  const unlocked = FLOORS.filter(floor => isFloorUnlocked(state, floor.id));
  return unlocked.find(floor => floor.id === state.sortieFloorId) || unlocked.at(-1);
}

export function sortieContracts(state, floorId) {
  const selected = state.sortieContracts || [];
  return validateContracts(state, floorId, selected) ? [] : selected;
}

export function blessingBanner(state) {
  const menu = innMenu(state);
  const blessings = [state.pendingBlessing, state.extraBooking].map(id => menu[id]).filter(Boolean);
  return blessings.length === 0
    ? ''
    : `<div class="notice good" id="pending-blessing-banner"><span>${icon('sparkle')} 출정 축복 · ${blessings.map(blessing => `<b>${blessing.name}</b> (${blessing.desc})`).join(' ')}</span></div>`;
}

function enemyList(monsters) {
  return [...new Set(monsters.map(monster => monster.tier))]
    .map(tier => {
      const names = monsters
        .filter(monster => monster.tier === tier)
        .map(monster => monster.name.replace(/\s*\(.*\)$/, ''));
      return `<span class="brief-mob"><i>${tier}</i> ${names.join(', ')}</span>`;
    })
    .join('');
}

function contractOptions(state, floorId, selected) {
  if (validateContracts(state, floorId, [CONTRACTS[0].id])) {
    return `<div class="notice brief-locked"><span>${icon('contract')} 이 층을 클리어하면 리스크 계약을 걸 수 있어~</span></div>`;
  }
  const bonusPct = selected.filter(contractId => contractId !== 'fatigue').length * CONTRACT_BONUS;
  const reward = selected.includes('fatigue')
    ? `골드·파편 +${bonusPct + 18}%${bonusPct ? ` · 유물 드롭률 +${bonusPct}%` : ''}`
    : `골드·파편·유물 드롭률 +${bonusPct || CONTRACT_BONUS}%`;
  const buttons = CONTRACTS.map(contract => {
    const active = selected.includes(contract.id);
    return `
      <button type="button" class="contract-chip ${active ? 'is-on' : ''}" data-action="toggle-risk-contract" data-contract="${contract.id}" aria-pressed="${active}" ${!active && selected.length >= CONTRACT_LIMIT ? 'disabled' : ''}>
        <strong>${contract.icon} ${contract.name}</strong><small>${contract.effect}</small>
      </button>`;
  }).join('');
  return `
    <div class="section-head"><b class="section-title">${icon('contract')} 리스크 계약 ${selected.length}/${CONTRACT_LIMIT}</b><span class="card-text">${selected.length ? `<b class="num-amber">${reward}</b>` : `기본 계약 · ${reward}`}</span></div>
    <div class="contract-row">${buttons}</div>`;
}

function floorBriefing(state, data, selected) {
  const floor = data.floors[selected.id];
  const material = FLOOR_MATERIALS.find(item => item.floorId === selected.id);
  const topRarity = floorTopRarity(selected.id, data);
  const contracts = sortieContracts(state, selected.id);
  const penalty = state.b1fCleared
    ? `배낭 잔액 30%와 최근 위험 유물 1개 손실. 배낭에서 유물 ${protectionLimit(state)}개 보호 가능`
    : 'B1F 첫 격파 전까지 손실 면제';
  const trackedSkill = state.trackedBook && data.skillsById[state.trackedBook];
  return `
    <section class="card sortie-brief" id="sortie-brief">
      <div class="section-head"><b class="card-title">${selected.id} ${floor.name.replace(/^EX /, '')}</b><span class="s-pill mono">권장 Lv.${selected.level}</span></div>
      <dl class="brief-list">
        <dt>몬스터</dt><dd>${enemyList(floor.monsters)}</dd>
        <dt>기믹</dt><dd>${GIMMICKS[selected.id]}</dd>
        <dt>드랍</dt><dd>${material ? `${icon('shard')} ${material.short} <small>(획득 즉시 보호)</small>` : '핵심 소재 없음'} <span class="brief-top">최고 ${rarityTag(topRarity)}${selected.id === 'EX' ? ' <small>심도 3+</small>' : ''}</span></dd>
        <dt>소재</dt><dd>${materialHint(state, selected.id, false)}<br>${materialHint(state, selected.id, true)}</dd>
        <dt>패배</dt><dd>${penalty}</dd>
        <dt>소음</dt><dd>욕심 선택·도주 시 +1. 3이 되면 다음 전투 칸에서 추격전. 승리하면 욕심 선택 봉쇄</dd>
      </dl>
      ${trackedSkill ? `<small class="muted track-note">추적 중 · ${trackedSkill.name}</small>` : ''}
      ${contractOptions(state, selected.id, contracts)}
      <button type="button" class="cta-btn" id="btn-sortie" data-action="confirm-sortie" data-floor="${selected.id}">${icon('sword')} ${selected.id}로 출정${contracts.length > 0 ? ` · 계약 ${contracts.length}` : ''}</button>
    </section>`;
}

function renderSortie(root, state, data) {
  const selected = sortieFloor(state);
  const firstLocked = FLOORS.find(floor => !isFloorUnlocked(state, floor.id));
  const tiles = FLOORS.map(floor => {
    const unlocked = isFloorUnlocked(state, floor.id);
    const cleared = floor.flag ? !!state[floor.flag] : state.exMaxDepth > 1;
    const badge = unlocked
      ? floor.id === 'EX'
        ? `심도 ${state.exMaxDepth || 1}`
        : cleared
          ? icon('star')
          : ''
      : icon('lock');
    const status = unlocked ? (cleared ? '클리어' : '출정 가능') : getFloorUnlockRequirementText(floor.id);
    const active = floor === selected;
    return `
      <button type="button" class="floor-tile ${active ? 'active' : ''} ${cleared ? 'is-cleared' : ''}" id="btn-floor-${floor.id.toLowerCase()}" data-action="select-sortie-floor" data-floor="${floor.id}" aria-pressed="${active}" aria-label="${floor.id} ${floor.sub}, ${status}" ${unlocked ? '' : 'disabled'}>
        <span class="floor-top"><b class="mono">${floor.id}</b><i>${badge}</i></span>
        <span class="floor-sub">${floor.sub}</span>
      </button>`;
  }).join('');
  renderKeepingScroll(
    root,
    `
    <div class="page sortie-screen" id="floor-select-screen">
      <div class="section-head"><span class="section-title">출정 층 선택</span><button type="button" class="pill-btn" data-action="guide">길잡이</button></div>
      ${blessingBanner(state)}
      ${state.party ? partyVitals(state, (view, heroId) => getEffectiveStats(state, data, heroId)) : ''}
      <div class="floor-grid" role="group" aria-label="출정 가능 층 목록">${tiles}</div>
      ${firstLocked ? `<p class="muted">${icon('lock')} ${firstLocked.id}: ${getFloorUnlockRequirementText(firstLocked.id)}</p>` : ''}
      ${floorBriefing(state, data, selected)}
      ${state.endingCleared ? `<button type="button" class="pill-btn" id="btn-open-ending" data-action="open-ending">${icon('victory')} 엔딩 기록</button>` : ''}
    </div>`
  );
}

export function renderDungeon(root, state, data, ui = {}) {
  if (state.run) {
    renderMap(root, state, data, ui, {
      contracts: CONTRACTS,
      gimmick: GIMMICKS[state.currentFloor],
    });
  } else {
    renderSortie(root, state, data);
  }
}
