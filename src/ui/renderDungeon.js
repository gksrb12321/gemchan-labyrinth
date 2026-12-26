/**
 * Focused 11-Zone Dungeon Screen (B1F~B10F + EX Eternal Corridor), node-link edition:
 * - Cross-shaped stone rooms with coloured orbs, joined by straight passages
 * - Tap a linked room to move one room, or an entered room to fast-travel (D-pad also works)
 * - Rooms keep `data-action="tap-tile"` + data-x/data-y, so the click handling is unchanged
 */

import {
  FLOOR_IDS,
  getFloorUnlockRequirementText,
  isFloorUnlocked,
} from '../engine/state.js';
import {
  canEnterRoom,
  ensureNodeFloor,
  findPathAStar,
  getFloorExplorationStats,
  getLinkState,
  getRoomOrb,
  getTileChar,
  isRoomEntered,
  isZoneTile,
} from '../engine/dungeon.js';
import { INN_BLESSINGS } from '../engine/workshop.js';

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

function renderFloorSelectionView(container, state, data) {
  const pendingCfg = state.pendingBlessing ? INN_BLESSINGS[state.pendingBlessing] : null;
  const blessingBanner = pendingCfg
    ? `<div class="gimmick-banner theme-tribunal" id="pending-blessing-banner">✨ <strong>출정 축복 예약 중</strong>: ${pendingCfg.name} (${pendingCfg.desc})</div>`
    : '';

  const cardsHtml = FLOOR_TABS.map((ft) => {
    const unlocked = isFloorUnlocked(state, ft.id);
    const cleared = ft.flag ? Boolean(state[ft.flag]) : Boolean(state.exMaxDepth > 1);
    const meta = data.floors?.[ft.id];
    const reqText = unlocked ? '' : getFloorUnlockRequirementText(ft.id);
    const badge = unlocked
      ? cleared
        ? '<span class="badge b-overclock">★ 클리어</span>'
        : '<span class="badge b-good">출정 가능</span>'
      : '<span class="badge b-danger">🔒 잠김</span>';
    return `
      <button type="button" class="floor-select-card theme-${ft.theme} ${unlocked ? '' : 'is-locked'}" id="btn-floor-${ft.id.toLowerCase()}" data-action="switch-floor" data-floor="${ft.id}" ${unlocked ? '' : 'disabled'}>
        <div class="row-between" style="width: 100%;">
          <strong>${ft.short} · ${ft.sub}</strong>
          ${badge}
        </div>
        <div class="muted" style="font-size: 11px;">${unlocked ? meta?.name || ft.id : reqText}</div>
        ${ft.id === 'EX' && unlocked ? `<div class="muted mono" style="font-size: 10.5px;">최고 심도 ${state.exMaxDepth || 1} (심도 3+ 신화 출현)</div>` : ''}
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <section class="card" id="floor-select-screen">
      <div class="card-head">
        <span>🗺️ 출정 층 선택</span>
        <button type="button" class="btn btn-sm" data-action="open-view" data-view="town">🏛️ 도시로</button>
      </div>
      <p class="muted" style="margin: 0 0 8px;">해금된 층 중 도전할 구역을 골라 출정해 줘. 도시로 귀환하면 현재 층 탐사는 초기화되지만 획득한 보상은 모두 유지돼!</p>
      ${blessingBanner}
      <div class="floor-select-grid" role="list" aria-label="출정 가능 층 목록">
        ${cardsHtml}
      </div>
    </section>
  `;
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
      const isFar = !isRoomEntered(state, layout, x, y) && !nearEntered(x, y);
      const canGo = !isPlayer && findPathAStar(state, layout, px, py, x, y) !== null;
      const cls = [
        'map-node',
        `orb-${orb}`,
        isZoneTile(fState, x, y) ? 'is-zone' : '',
        isFar ? 'is-far' : '',
        isPlayer ? 'is-player' : '',
        canGo ? 'can-go' : '',
        !isPlayer && canEnterRoom(state, layout, px, py, x, y) ? 'is-next' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const icon = isPlayer ? '🧙‍♀️' : isFar ? '' : iconMap[ch] || '';
      const label = `${isPlayer ? '현재 위치, ' : ''}${orbNames[orb]} (${x},${y})${canGo ? ', 이동 가능' : ''}`;
      gridHtml += `<button type="button" class="${cls}" style="grid-column:${x * 2 + 1};grid-row:${y * 2 + 1};" data-action="tap-tile" data-x="${x}" data-y="${y}" aria-label="${label}"><span class="node-orb">${icon}</span></button>`;
    }
  }

  const dpadBtn = (id, dx, dy, icon, label) => {
    const canGo = canEnterRoom(state, layout, px, py, px + dx, py + dy);
    return `<button type="button" class="btn btn-sm dpad-btn" id="btn-step-${id}" data-action="step-dir" data-dx="${dx}" data-dy="${dy}" aria-label="${label}" ${canGo ? '' : 'disabled'}>${icon}</button>`;
  };

  const gimmickIcons = {
    B2F: '☠️',
    B3F: '⚡',
    B4F: '❄️',
    B5F: '🪐',
    B6F: '🌊',
    B7F: '🔥',
    B8F: '🔕',
    B9F: '⚖️',
    B10F: '🧬',
    EX: '🌌',
  };

  const gimmickHtml = floorMeta.fieldGimmick
    ? `<div class="gimmick-banner theme-${theme}">
        ${gimmickIcons[floorId] || '✦'}
        <strong>${floorMeta.fieldGimmick.name}</strong>${floorId === 'EX' ? ` (현재 심도 ${exDepth})` : ''}: ${floorMeta.fieldGimmick.desc}
      </div>`
    : '';

  const runBlessingCfg =
    state.runBlessing && state.runBlessing.remaining > 0 ? INN_BLESSINGS[state.runBlessing.id] : null;
  const runBlessingBadge = runBlessingCfg
    ? `<span class="badge b-good" id="ui-run-blessing">✨ ${runBlessingCfg.name} (${state.runBlessing.remaining}전투)</span>`
    : '';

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
        <span>🧙‍♀️젬쨩</span><span>🌀입구</span><span>❓이벤트</span><span>🕹️레버</span><span>🚧잠긴 숏컷</span><span>💧샘</span><span>💜상자</span>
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
        <div style="font-weight: 800; color: var(--gold); margin-bottom: 6px;">🎉 ${floorId} 수문장 격파 완료!</div>
        <div class="row-gap" style="flex-wrap: wrap;">
          ${
            floorId === 'EX'
              ? `<button type="button" class="btn btn-gold" style="flex: 1;" id="btn-descend-floor" data-action="next-ex-depth">⬇️ 다음 층으로 내려가기 (심도 ${exDepth + 1})</button>`
              : nextFloorId
                ? `<button type="button" class="btn btn-gold" style="flex: 1;" id="btn-descend-floor" data-action="descend-next-floor" data-floor="${nextFloorId}">⬇️ 다음 층으로 내려가기 (${nextFloorId})</button>`
                : ''
          }
          <button type="button" class="btn btn-primary" style="flex: 1;" id="btn-boss-return-town" data-action="open-view" data-view="town">🚪 도시로 귀환</button>
        </div>
      </div>`
    : '';

  const exAdvanceBtn =
    floorId === 'EX' && !bossDead
      ? `<button type="button" class="btn btn-sm btn-primary" id="btn-next-ex-depth" data-action="next-ex-depth" disabled>🌌 EX 심도 ${exDepth + 1} (수호자 처치 후)</button>`
      : '';

  const endingBtn = state.endingCleared
    ? `<button type="button" class="btn btn-sm btn-gold" id="btn-open-ending" data-action="open-ending">🏆 엔딩 기록</button>`
    : '';

  container.innerHTML = `
    <section class="card">
      <div class="card-head">
        <span>${floorId}: ${floorMeta.name}</span>
        <div class="row-gap" style="flex-wrap: wrap; justify-content: flex-end;">
          ${runBlessingBadge}
          <span class="badge b-overclock mono" id="ui-floor-exp">탐사 ${expStats.pct}%</span>
          <span class="badge mono">${layout.layoutLabel}</span>
        </div>
      </div>
      ${gimmickHtml}
      ${bossClearHtml}
      <div class="map-wrap">
        <div class="map-grid theme-${theme}" id="dungeon-map-grid" style="--links: ${layout.width - 1};">
          ${gridHtml}
        </div>
      </div>

      <div class="dpad-bar" aria-label="방 이동 조작">
        <span class="muted" style="font-size: 11px;">${isWalking ? '👣 방 이동 중...' : '👣 옆방 이동 / 지나온 방은 빠른 이동'}</span>
        <div class="dpad-btns">
          ${dpadBtn('left', -1, 0, '⬅️', '왼쪽 방')}
          ${dpadBtn('up', 0, -1, '⬆️', '위쪽 방')}
          ${dpadBtn('down', 0, 1, '⬇️', '아래쪽 방')}
          ${dpadBtn('right', 1, 0, '➡️', '오른쪽 방')}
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
        <button type="button" class="btn btn-primary" style="flex: 1;" data-action="open-view" data-view="town">🚪 도시로 귀환</button>
        <button type="button" class="btn" data-action="toggle-legend">${state.showLegend ? '닫기' : '❓ 범례'}</button>
        ${exAdvanceBtn}
        ${endingBtn}
      </div>
      ${legendHtml}
    </section>
  `;
}
