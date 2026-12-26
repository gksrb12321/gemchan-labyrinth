import { getFloorSurvey } from '../engine/exploration.js';
/**
 * Sortie screen: pick a floor (state.sortieFloorId), read its briefing, add up to two risk contracts
 * (state.sortieContracts) and confirm. Nothing is entered before the confirm button.
 *
 * Focused 11-Zone Dungeon Screen (B1F~B10F + EX Eternal Corridor), node-link edition:
 * - Cross-shaped stone rooms with coloured orbs, joined by straight passages
 * - Tap a linked room to move one room, or an entered room to fast-travel (D-pad also works)
 * - Rooms keep `data-action="tap-tile"` + data-x/data-y, so the click handling is unchanged
 */

import {
  APPRAISAL_TABLES,
  BUCKET_TO_RARITY,
  RARITY_ORDER,
  getAppraisalDistribution,
  getAppraisalPoolForBucket,
} from '../engine/appraiser.js';
import {
  FLOOR_IDS,
  getFloorUnlockRequirementText,
  isFloorUnlocked,
  validateContracts,
} from '../engine/state.js';
import {
  canEnterRoom,
  ensureNodeFloor,
  findPathAStar,
  getFloorExplorationStats,
  getLinkState,
  getRoomOrb,
  getTileChar,
  isRoomEntered, pursuitTile,
  isZoneTile,
} from '../engine/dungeon.js';
import { backpack, materialHint, pursuer, protectionLimit } from '../engine/expeditionRisk.js';
import { chestRarity } from '../engine/gradedChest.js';
import { innMenu } from '../engine/workshop.js';
import { FLOOR_MATERIALS, getRarityBadgeClass, renderKeepingScroll } from './gearSlots.js';
import { icon } from './icons.js';

const FLOOR_TABS = [
  { id: 'B1F', short: 'B1F', sub: '외곽 회랑', theme: 'ruins', flag: 'b1fCleared' },
  { id: 'B2F', short: 'B2F', sub: '연금 온실', theme: 'greenhouse', flag: 'b2fCleared' },
  { id: 'B3F', short: 'B3F', sub: '마력 기관', theme: 'reactor', flag: 'b3fCleared' },
  { id: 'B4F', short: 'B4F', sub: '영창 서고', theme: 'cryo', flag: 'b4fCleared' },
  { id: 'B5F', short: 'B5F', sub: '중력 관측', theme: 'gravity', flag: 'b5fCleared' },
  { id: 'B6F', short: 'B6F', sub: '기억 수조', theme: 'reservoir', flag: 'b6fCleared' },
  { id: 'B7F', short: 'B7F', sub: '소각 폐기', theme: 'furnace', flag: 'b7fCleared' },
  { id: 'B8F', short: 'B8F', sub: '무음 회랑', theme: 'silence', flag: 'b8fCleared' },
  { id: 'B9F', short: 'B9F', sub: '황금 심판', theme: 'tribunal', flag: 'b9fCleared' },
  { id: 'B10F', short: 'B10F', sub: '디버그코어', theme: 'core', flag: 'b10fCleared' },
  { id: 'EX', short: 'EX', sub: '영원 균열', theme: 'eternal', flag: null },
];

/** Field gimmick of each floor in one line. The dungeon screen shows the full text from the floor data. */
const GIMMICK_LINES = Object.freeze({
  B1F: '특수 기믹 없음 · 거울 적의 마법 반사 주의',
  B2F: '독안개 방에서 싸우면 매 턴 독 +2',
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

function renderMonsterNames(monsters) {
  const tiers = [...new Set(monsters.map((m) => m.tier))];
  return tiers
    .map((tier) => {
      const names = monsters.filter((m) => m.tier === tier).map((m) => m.name.replace(/\s*\(.*\)$/, ''));
      return `<span class="brief-mob"><i>${tier}</i> ${names.join(', ')}</span>`;
    })
    .join('');
}

function renderContractPicker(state, floorId, picked) {
  if (validateContracts(state, floorId, [CONTRACTS[0].id])) {
    return `<div class="brief-locked">${icon('contract')} 이 층을 클리어하면 리스크 계약을 걸 수 있어~</div>`;
  }
  const dropBonus = picked.filter(id => id !== 'fatigue').length * CONTRACT_BONUS;
  const bonus = picked.includes('fatigue')
    ? `골드·파편 +${dropBonus + 18}%${dropBonus ? ' · 유물 드롭률 +' + dropBonus + '%' : ''}`
    : `골드·파편·유물 드롭률 +${dropBonus || CONTRACT_BONUS}%`;
  const chips = CONTRACTS.map((c) => {
    const on = picked.includes(c.id);
    return `
      <button type="button" class="contract-chip ${on ? 'is-on' : ''}" data-action="toggle-risk-contract" data-contract="${c.id}" aria-pressed="${on}" ${!on && picked.length >= MAX_CONTRACTS ? 'disabled' : ''}>
        <strong>${c.icon} ${c.name}</strong><small>${c.effect}</small>
      </button>
    `;
  }).join('');
  return `
    <div class="section-line"><strong>${icon('contract')} 리스크 계약 ${picked.length}/${MAX_CONTRACTS}</strong><span>${picked.length ? `<b>${bonus}</b>` : `기본 계약 · ${bonus}`}</span></div>
    <div class="contract-row">${chips}</div>
  `;
}

function renderBriefing(state, data, floor) {
  const meta = data.floors[floor.id];
  const material = FLOOR_MATERIALS.find((m) => m.floorId === floor.id);
  const rarity = getFloorTopRarity(floor.id, data);
  const picked = state.sortieContracts || [];
  const contracts = validateContracts(state, floor.id, picked) ? [] : picked;
  return `
    <div class="inspect-card sortie-brief" id="sortie-brief">
      <div class="inspect-title">
        <strong>${floor.short} ${meta.name.replace(/^EX /, '')}</strong>
        <button type="button" class="inspect-close" data-action="select-sortie-floor" data-floor="" aria-label="브리핑 닫기">✕</button>
      </div>
      <div class="inspect-body" data-scroll-key="brief-${floor.id}">
        <dl class="brief-list">
          <dt>몬스터</dt><dd>${renderMonsterNames(meta.monsters)}</dd>
          <dt>기믹</dt><dd>${GIMMICK_LINES[floor.id]}</dd>
          <dt>드랍</dt>
          <dd>
            ${material ? `${material.icon} ${material.short} <small>(획득 즉시 보호)</small>` : '핵심 소재 없음'}
            <span class="brief-top">최고 <span class="badge ${getRarityBadgeClass(rarity)}">${rarity}</span>${floor.id === 'EX' ? ' <small>심도 3+</small>' : ''}</span>
          </dd>
          <dt>소재</dt><dd>${materialHint(state, floor.id, false)}<br>${materialHint(state, floor.id, true)}</dd>
          <dt>패배</dt><dd>${state.b1fCleared ? '배낭 잔액 30%와 최근 위험 유물 1개 손실. 가방에서 유물 ' + protectionLimit(state) + '개 보호 가능' : 'B1F 첫 격파 전까지 손실 면제'}</dd>
          <dt>소음</dt><dd>욕심 선택·도주 시 +1. ${floor.id === 'EX' ? '3이면 추격전' : '3이 되면 다음 미방문 일반 칸에서 추격전. 승리하면 욕심 선택 봉쇄'}</dd>
        </dl>
      </div>
      ${state.trackedBook && data.skillsById[state.trackedBook] ? `<small class="track-note">추적 중 · ${data.skillsById[state.trackedBook].name}</small>` : ''}
      ${renderContractPicker(state, floor.id, contracts)}
      <div class="inspect-actions">
        <button type="button" class="btn btn-gold" id="btn-sortie" data-action="confirm-sortie" data-floor="${floor.id}">${icon('sword')} 이 층으로 출정${contracts.length > 0 ? ` · 계약 ${contracts.length}` : ''}</button>
      </div>
    </div>
  `;
}

function renderFloorSelectionView(container, state, data) {
  const menu = innMenu(state);
  const pendingCfg = state.pendingBlessing ? menu[state.pendingBlessing] : null;
  const picked = FLOOR_TABS.find((ft) => ft.id === state.sortieFloorId && isFloorUnlocked(state, ft.id)) || null;
  const nextLocked = FLOOR_TABS.find((ft) => !isFloorUnlocked(state, ft.id));

  const cardsHtml = FLOOR_TABS.map((ft) => {
    const unlocked = isFloorUnlocked(state, ft.id);
    const cleared = ft.flag ? Boolean(state[ft.flag]) : Boolean(state.exMaxDepth > 1);
    const mark = !unlocked ? icon('lock') : ft.id === 'EX' ? `심도 ${state.exMaxDepth || 1}` : cleared ? icon('star') : '';
    const status = !unlocked ? getFloorUnlockRequirementText(ft.id) : cleared ? '클리어' : '출정 가능';
    const open = ft === picked;
    return `
      <button type="button" class="floor-select-card ${unlocked ? '' : 'is-locked'} ${cleared ? 'is-cleared' : ''} ${open ? 'is-open' : ''}" id="btn-floor-${ft.id.toLowerCase()}" data-action="select-sortie-floor" data-floor="${ft.id}" aria-expanded="${open}" aria-label="${ft.short} ${ft.sub}, ${status}" ${unlocked ? '' : 'disabled'}>
        <span class="floor-top"><strong>${ft.short}</strong><i>${mark}</i></span>
        <span class="floor-sub">${ft.sub}</span>
      </button>
    `;
  }).join('');

  renderKeepingScroll(
    container,
    `
    <div class="one-screen sortie-screen" id="floor-select-screen">
      <div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="open-view" data-view="town">← 도시 광장</button>
        <strong>${icon('map')} 출정 층 선택</strong>
        <button type="button" class="btn btn-sm" data-action="guide">길잡이</button>
      </div>
      ${pendingCfg ? `<div class="gimmick-banner theme-tribunal" id="pending-blessing-banner">${icon('sparkle')} 출정 축복: <strong>${pendingCfg.name}</strong> (${pendingCfg.desc}) ${menu[state.extraBooking]?.desc || ''}</div>` : ''}
      <div class="inv-scroll" data-scroll-key="floors">
        <div class="floor-select-grid" role="group" aria-label="출정 가능 층 목록">${cardsHtml}</div>
      </div>
      ${
        picked
          ? renderBriefing(state, data, picked)
          : `<div class="pick-hint">${!state.b1fCleared && !pendingCfg ? '처음엔 여관의 특식 정찬을 추천해! 보호막을 받고 B1F로 들어가 봐.' : '층을 누르면 브리핑이 나와~ 귀환해도 보상과 도감 최고 탐사율은 남아!'}</div>
             ${nextLocked ? `<div class="library-note is-locked">${icon('lock')} ${nextLocked.short}: ${getFloorUnlockRequirementText(nextLocked.id)}</div>` : ''}`
      }
    </div>
  `
  );
}

export function renderDungeonView(container, state, data, { isWalking = false } = {}) {
  if (!state.inDungeon) {
    renderFloorSelectionView(container, state, data);
    return;
  }

  const floorId = state.currentFloor || 'B1F';
  const floorMeta = data.floors[floorId];
  const fState = ensureNodeFloor(state, floorId);
  const layout = fState.layout;
  const theme = floorMeta.theme || 'ruins';
  const survey = getFloorSurvey(state,floorId);
  const expStats = getFloorExplorationStats(state, floorId);
  const exDepth = state.exDepth || 1;
  const floorIdx = FLOOR_IDS.indexOf(floorId);
  const nextFloorId = floorIdx >= 0 && floorIdx < FLOOR_IDS.length - 1 ? FLOOR_IDS[floorIdx + 1] : null;
  const bossDead = Boolean(fState.flags?.bossDead);

  const eliteIcons = {
    B1F: '👹',
    B2F: '🧬',
    B3F: '🤖',
    B4F: '🧊',
    B5F: '👁️',
    B6F: '👯',
    B7F: '🛡️',
    B8F: '✂️',
    B9F: '🤖',
    B10F: '👾',
    EX: '🌌',
  };
  const bossIcons = {
    B1F: '👑',
    B2F: '🌺',
    B3F: '⚙️',
    B4F: '❄️',
    B5F: '🪐',
    B6F: '🌊',
    B7F: '🌋',
    B8F: '⚖️',
    B9F: '⚖️',
    B10F: '🧬',
    EX: '🏛️',
  };

  const iconMap = {
    W: '🌀',
    N: '⚡',
    L: '🕹️',
    C: '🧱',
    D: '🎰',
    A: '🤕',
    T: '💠',
    H: '💧',
    E: eliteIcons[floorId] || '👹',
    P: '💜',
    B: bossIcons[floorId] || '👑',
    '?': '❓',
    m: '👺',
    s: '🟢',
    v: '🌿',
    h: '🧪',
    l: '🦑',
    d: '💣',
    f: '💀',
    g: '👁️',
    r: '🐺',
    w: '👻',
    i: '🪞',
    p: '🔥',
    k: '🔔',
    q: '✂️',
    n: '⚖️',
    b: '👾',
    x: '🌌',
  };

  const { x: px, y: py } = fState.playerPos;
  const orbNames = {
    normal: '일반 방',
    danger: '위험한 방',
    reward: '보물 방',
    event: '이벤트 방',
    safe: '안전한 방',
    cleared: '정리된 방',
  };

  // Rooms sit on odd grid tracks, links on the even tracks between them
  let gridHtml = '';
  for (const link of layout.links) {
    const [ax, ay] = link.a.split(',').map(Number);
    const [bx, by] = link.b.split(',').map(Number);
    const isLocked = getLinkState(state, layout, ax, ay, bx, by) === 'locked';
    const isLit = isRoomEntered(state, layout, ax, ay) || isRoomEntered(state, layout, bx, by);
    const cls = `${ay === by ? 'link-h' : 'link-v'}${isLocked ? ' is-locked' : ''}${isLit ? ' is-lit' : ''}`;
    gridHtml += `<div class="map-link ${cls}" style="grid-column:${ax + bx + 1};grid-row:${ay + by + 1};" aria-hidden="true">${isLocked ? '🚧' : ''}</div>`;
  }

  const nearEntered = (x, y) =>
    [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].some(
      ([dx, dy]) =>
        getLinkState(state, layout, x, y, x + dx, y + dy) === 'open' &&
        isRoomEntered(state, layout, x + dx, y + dy)
    );

  for (let y = 0; y < layout.height; y += 1) {
    for (let x = 0; x < layout.width; x += 1) {
      const ch = getTileChar(state, layout, x, y);
      if (ch === '#') continue;
      const isPlayer = px === x && py === y;
      const orb = getRoomOrb(state, layout, x, y);
      const grade = ch === '?' && chestRarity(layout.packedMap?.[`${x},${y}`]);
      const dense = fState.flags.ventilation?.dense?.includes(`${x},${y}`);
      const isFar = !isRoomEntered(state, layout, x, y) && !nearEntered(x, y);
      const canGo = !isPlayer && findPathAStar(state, layout, px, py, x, y) !== null;
      const hunt = !isFar && canGo && pursuitTile(state, x, y);
      const cls = [
        'map-node',
        `orb-${orb}`,
        isZoneTile(fState, x, y) ? 'is-zone' : '',
        dense ? 'dense-mist' : '',
        grade ? 'graded-chest ' + getRarityBadgeClass(grade) : '',
        isFar ? 'is-far' : '',
        isPlayer ? 'is-player' : '',
        canGo ? 'can-go' : '',
        !isPlayer && canEnterRoom(state, layout, px, py, x, y) ? 'is-next' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const orbIcon = isPlayer ? '🧙‍♀️' : isFar ? '' : hunt ? '⚠️' : grade ? '▣' : iconMap[ch] || '';
      const label = `${isPlayer ? '현재 위치, ' : ''}${hunt ? '추격 예정 일반 칸' : grade ? grade + ' 등급 상자' : orbNames[orb]}${dense ? ', 짙은 독안개' : ''} (${x},${y})${canGo ? ', 이동 가능' : ''}`;
      gridHtml += `<button type="button" class="${cls}" style="grid-column:${x * 2 + 1};grid-row:${y * 2 + 1};" data-action="tap-tile" data-x="${x}" data-y="${y}" aria-label="${label}"><span class="node-orb">${orbIcon}</span></button>`;
    }
  }

  const dpadBtn = (id, dx, dy, label) => {
    const canGo = canEnterRoom(state, layout, px, py, px + dx, py + dy);
    return `<button type="button" class="btn btn-sm dpad-btn" id="btn-step-${id}" data-action="step-dir" data-dx="${dx}" data-dy="${dy}" aria-label="${label}" ${canGo ? '' : 'disabled'}>${icon(id)}</button>`;
  };

  const gimmickIcons = {
    B2F: 'poison',
    B3F: 'spark',
    B4F: 'chill',
    B5F: 'gravity',
    B6F: 'mana',
    B7F: 'burn',
    B8F: 'silence',
    B9F: 'scale',
    B10F: 'gene',
    EX: 'rift',
  };

  const gimmickHtml = floorMeta.fieldGimmick
    ? `<div class="gimmick-banner theme-${theme}">
        ${icon(gimmickIcons[floorId])}
        <strong>${floorMeta.fieldGimmick.name}</strong>${floorId === 'EX' ? ` (현재 심도 ${exDepth})` : ''}: ${floorMeta.fieldGimmick.desc}
      </div>`
    : '';

  const INN_BLESSINGS=innMenu(state);
  const runBlessingCfg =
    state.runBlessing && state.runBlessing.remaining > 0 ? INN_BLESSINGS[state.runBlessing.id] : null;
  const runBlessingBadge = runBlessingCfg
    ? `<span class="badge b-good" id="ui-run-blessing">${icon('sparkle')} ${runBlessingCfg.name} (${state.runBlessing.remaining}전투)</span>`
    : '';

  const activeContracts = CONTRACTS.filter((c) => state.activeContracts?.includes(c.id));
  const contractBadge =
    activeContracts.length > 0
      ? `<span class="badge b-danger" id="ui-run-contracts" aria-label="리스크 계약 ${activeContracts.map((c) => c.name).join(', ')}">${icon('contract')} ${activeContracts.map((c) => c.icon).join('')}</span>`
      : '';

  const bag = backpack(state);
  const hunter = pursuer(state);
  const trip = state.expedition;
  const expeditionHtml = trip ? `
    <div class="section-line" style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:6px; font-size:12px">
      <button type="button" class="btn btn-sm" style="padding-inline:6px" data-action="expedition-pack" aria-label="배낭 유물 보호">
        배낭 ${bag.gold}G · ◆${bag.shards} · <b class="${bag.risky.length ? 'pack-risk' : ''}">위험 ${bag.risky.length}</b> · <b class="${bag.protectedRelics.length ? 'pack-safe' : ''}">보호 ${bag.protectedRelics.length}</b>
      </button>
      <span class="badge ${trip.noise >= 2 && !trip.pursuerDefeated ? 'b-danger' : 'b-good'}">${trip.pursuerDefeated ? '추격자 격파' : '소음 ' + trip.noise + '/3'}</span>
      <span class="muted" style="flex-basis:100%">${bag.exempt ? '첫 수문장 격파 전 패배 손실 면제' :
        '패배 시 −' + bag.lost.gold + 'G · 파편 −' + bag.lost.shards + (bag.lost.relic ? ' · 최근 위험 유물 −1' : '')}
        ${trip.noise && !trip.pursuerDefeated ? ' · ' + hunter.name + (trip.noise === 3 ? ' 추격 중' : ' 접근 중') : ''}
        ${hunter.weaknesses && trip.noise >= 2 && !trip.pursuerDefeated ?
          '<br>⚠️ 소음 3에 첫 미방문 일반 칸에서 조우 · 약점 ' + hunter.weaknesses.join('·') + ' · ' + hunter.pattern[0].label : ''}
      </span>
    </div>` : '';

  const floorSpecificLegend = {
    B1F: '<span>👺고블린</span><span>🟢거울슬라임</span><span>👹파수병(정예)</span><span>👑파수꾼(보스)</span>',
    B2F: '<span>🟩독안개 방</span><span>🌿포자덩굴</span><span>🧪호문쿨루스</span><span>🧬키메라(정예)</span><span>🌺베노마(보스)</span>',
    B3F: '<span>🟧과전류 방</span><span>🦑마력거머리</span><span>💣톱니드론</span><span>🤖감독관(정예)</span><span>⚙️프로토03(보스)</span>',
    B4F: '<span>🟦혹한 방</span><span>💀서리해골</span><span>🧊얼음골렘(정예)</span><span>❄️글라시아(보스)</span>',
    B5F: '<span>🟪중력궤도 방</span><span>👁️중력눈알</span><span>🐺차원사냥개</span><span>🪐그라비온(보스)</span>',
    B6F: '<span>🟦기억수로 방</span><span>👻저주망령</span><span>🪞수면거울</span><span>👯도플갱어(정예)</span><span>🌊미라주(보스)</span>',
    B7F: '<span>🟥용광로 방</span><span>🔥방화마</span><span>🛡️용광로수호병(정예)</span><span>🌋인페르노(보스)</span>',
    B8F: '<span>⬜무음결계 방</span><span>🔔침묵종지기</span><span>✂️술식절단자</span><span>⚖️대심문관(보스)</span>',
    B9F: '<span>🟨황금공리 방</span><span>⚖️천칭기사</span><span>🤖황금자동인형(정예)</span><span>⚖️액시엄(보스)</span>',
    B10F: '<span>🟪코어 방</span><span>👾결함의사도</span><span>🧬오메가버그(최종보스)</span>',
    EX: '<span>🌌영원균열</span><span>🌌균열추적자(정예)</span><span>🏛️파수기둥(심도보스)</span>',
  }[floorId];

  const legendHtml = state.showLegend
    ? `<div class="legend-panel">
        <span class="legend-orb orb-normal">일반·전투</span><span class="legend-orb orb-danger">정예·보스</span><span class="legend-orb orb-reward">보물</span><span class="legend-orb orb-event">이벤트·레버</span><span class="legend-orb orb-safe">회복·안전</span><span class="legend-orb orb-cleared">정리 완료</span>
        <span>🧙‍♀️젬쨩</span><span>🌀입구</span><span>❓이벤트</span><span>🕹️레버</span><span>🚧잠긴 숏컷</span><span>💧샘</span><span>💜봉인 상자</span><span>▣ 등급 상자</span>
        ${floorSpecificLegend || ''}
      </div>`
    : '';

  const feedEntries = (state.stepFeed || []).slice(0, 4);
  const stepFeedHtml =
    feedEntries.length === 0
      ? `<div class="step-feed-item muted">👣 빛나는 테두리의 방을 누르거나 방향 버튼으로 이동해 봐! 새 방에 들어갈 때마다 사건이 기록돼♡</div>`
      : feedEntries
          .map(
            (ev, idx) => `
          <div class="step-feed-item kind-${ev.kind || 'ambient'} ${idx === 0 ? 'latest' : ''}">
            <span class="step-feed-ico">${ev.icon || '👣'}</span>
            <span class="step-feed-txt">${ev.text}</span>
            <span class="step-feed-coord mono">${ev.floorId} (${ev.x},${ev.y})</span>
          </div>
        `
          )
          .join('');

  const bossClearHtml = bossDead
    ? `<div class="boss-clear-banner" id="boss-clear-panel">
        <div style="font-weight: 800; color: var(--gold); margin-bottom: 6px;">${icon('victory')} ${floorId} 수문장 격파 완료!</div>
        <div class="row-gap" style="flex-wrap: wrap;">
          ${
            floorId === 'EX'
              ? `<button type="button" class="btn btn-gold" style="flex: 1;" id="btn-descend-floor" data-action="next-ex-depth">${icon('descend')} 다음 층으로 내려가기 (심도 ${exDepth + 1})</button>`
              : nextFloorId
                ? `<button type="button" class="btn btn-gold" style="flex: 1;" id="btn-descend-floor" data-action="descend-next-floor" data-floor="${nextFloorId}">${icon('descend')} 다음 층으로 내려가기 (${nextFloorId})</button>`
                : ''
          }
          <button type="button" class="btn btn-primary" style="flex: 1;" id="btn-boss-return-town" data-action="open-view" data-view="town">${icon('town')} 도시로 귀환</button>
        </div>
      </div>`
    : '';

  const exAdvanceBtn =
    floorId === 'EX' && !bossDead
      ? `<button type="button" class="btn btn-sm btn-primary" id="btn-next-ex-depth" data-action="next-ex-depth" disabled>${icon('rift')} EX 심도 ${exDepth + 1} (수호자 처치 후)</button>`
      : '';

  const endingBtn = state.endingCleared
    ? `<button type="button" class="btn btn-sm btn-gold" id="btn-open-ending" data-action="open-ending">${icon('victory')} 엔딩 기록</button>`
    : '';

  container.innerHTML = `
    <section class="card">
      <div class="card-head survey-head">
        <span>${floorId} · ${floorMeta.name}</span>
        <div class="row-gap" style="flex-wrap: wrap; justify-content: flex-end;">
          ${runBlessingBadge}
          ${state.extraBlessing ? `<span class="badge b-good">${INN_BLESSINGS[state.extraBlessing.id]?.name} (${state.extraBlessing.remaining}전투)</span>` : ''}
          ${contractBadge}
          ${state.carryEnemyShield ? `<span class="badge b-danger">다음 적 보호막 +${state.carryEnemyShield}</span>` : ''}
          ${state.carryShield ? `<span class="badge b-good">내 보호막 +${state.carryShield}</span>` : ''}
          ${state.carryCalcGauge ? `<span class="badge b-good">시작 연산 +${state.carryCalcGauge}</span>` : ''}
          <span class="badge b-overclock mono" id="ui-floor-exp">현재 지도 ${expStats.pct}% · 역대 최고 ${survey.bestPct}% · 조사 ${survey.surveyPct}%</span>
          <span class="badge mono">${layout.layoutLabel}</span>
        </div>
      </div>
      ${expeditionHtml}
      ${gimmickHtml}
      ${fState.flags.ventilation ? '<div class="gimmick-banner theme-greenhouse">환풍 중 · 초록 점선 방은 매 턴 독 3중첩 · 보스방은 변화 없음</div>' : ''}
      ${bossClearHtml}
      <div class="map-wrap">
        <div class="map-grid theme-${theme}" id="dungeon-map-grid" style="--links: ${layout.width - 1};">
          ${gridHtml}
        </div>
      </div>

      <div class="dpad-bar" aria-label="방 이동 조작">
        <span class="muted" style="font-size: 11px;">${icon('explore')} ${isWalking ? '방 이동 중...' : '옆방 이동 / 지나온 방은 빠른 이동'}</span>
        <div class="dpad-btns">
          ${dpadBtn('left', -1, 0, '왼쪽 방')}
          ${dpadBtn('up', 0, -1, '위쪽 방')}
          ${dpadBtn('down', 0, 1, '아래쪽 방')}
          ${dpadBtn('right', 1, 0, '오른쪽 방')}
        </div>
      </div>

      <div class="step-feed" id="step-feed" aria-label="탐사 현장 피드">
        <div class="step-feed-head">
          <span>📜 탐사 현장 피드</span>
          <span class="muted mono">위치 (${fState.playerPos.x},${fState.playerPos.y})</span>
        </div>
        ${stepFeedHtml}
      </div>

      <div class="row-gap" style="margin-top: 9px; flex-wrap: wrap;">
        <button type="button" class="btn btn-primary" style="flex: 1;" data-action="open-view" data-view="town">${icon('town')} 도시로 귀환</button>
        <button type="button" class="btn" data-action="toggle-legend">${state.showLegend ? '닫기' : `${icon('help')} 범례`}</button>
        ${exAdvanceBtn}
        ${endingBtn}
      </div>
      ${legendHtml}
    </section>
  `;
}
