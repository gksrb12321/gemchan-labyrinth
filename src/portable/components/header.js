import { icon, mountIcons } from '../../ui/icons.js';
import { turnQueue } from './initiative.js';
const floorLabel = state =>
  state.currentFloor === 'EX' ? `EX${state.run?.graph.depth ?? state.exDepth ?? 1}` : state.currentFloor;

function roundHeader(state) {
  const { battle } = state.run;
  return `
    <div class="round-chip mono"><b>${floorLabel(state)}</b><small>${battle.practice ? '모의 ' : ''}R${String(battle.round).padStart(2, '0')}</small></div>
    <button type="button" class="turn-open" data-action="battle-order" aria-label="턴 순서 자세히">${turnQueue(battle)}</button>
    <button type="button" class="pill-btn danger" data-action="battle-flee">${battle.practice ? '종료' : '도주'}</button>`;
}

const VIEW_TITLES = {
  town: '미궁도시',
  workshop: '공방 · 정비',
  inventory: '배낭 · 도감',
  stats: '능력치',
  system: '시스템',
};

const FACILITY_TITLES = {
  hub: '허브',
  workshop: '공방',
  appraiser: '감정소',
  library: '도서관',
  codex: '서고',
  shop: '상점',
};

function viewTitle(state) {
  return state.view === 'dungeon'
    ? state.run
      ? `미궁 탐험 · ${floorLabel(state)}`
      : '출정 준비'
    : state.view === 'town'
      ? `미궁도시 · ${FACILITY_TITLES[state.townFacility] || '허브'}`
      : VIEW_TITLES[state.view] || '미궁도시';
}

function pageHeader(state) {
  return `
    <div class="topbar-left"><h1 class="topbar-title">${viewTitle(state)}</h1></div>
    <div class="topbar-right">
      <span class="pill-chip mono num-amber" title="골드">${icon('gold')}<span id="ui-gold">${state.gold.toLocaleString()}</span></span>
      <span class="pill-chip mono num-cyan" title="마력 파편">${icon('shard')}<span id="ui-shards">${state.shards.toLocaleString()}</span></span>
      <button type="button" class="pill-btn is-icon" data-action="open-view" data-view="system" aria-label="시스템 · 저장">${icon('system')}</button>
    </div>`;
}

export function renderHeader(state, session, inBattle) {
  mountIcons(document);
  const topbar = document.getElementById('topbar');
  if (topbar) {
    topbar.innerHTML = inBattle ? roundHeader(session) : pageHeader(state);
  }
  const relicCount = (state.unidentifiedRelics || []).length;
  const inventoryBadge = document.getElementById('badge-inventory');
  if (inventoryBadge) {
    inventoryBadge.textContent = String(relicCount);
    inventoryBadge.hidden = relicCount === 0;
  }
  const activeView = state.view === 'town' && state.townFacility === 'workshop' ? 'workshop' : state.view;
  for (const viewId of ['town', 'dungeon', 'workshop', 'inventory', 'stats']) {
    document.getElementById(`nav-${viewId}`)?.classList.toggle('active', activeView === viewId);
  }
}
