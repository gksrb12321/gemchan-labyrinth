/**
 * The fixed frame around every screen: top bar, 34px dialogue strip and bottom tabs.
 * In combat the top bar turns into floor and round, the SPD turn order and the flee button, and the tabs hide.
 */

import { member } from '../engine/party.js';
import { escapeHtml, heroName, heroView } from './heroes.js';
import { icon, mountIcons } from './icons.js';

/** EXP progress toward the next level (`exp` = EXP earned within the current level). */
export function getExpProgress(state) {
  const exp = Math.max(0, Number(state.exp) || 0);
  const next = (state.lv || 1) * 50;
  const pct = next ? Math.min(100, (exp / next) * 100) : 0;
  return { exp, next, pct };
}

/* ---------- Dialogue strip ---------- */

const MAX_LINES = 60;
const SPEAKERS = { gemchan: '젬쨩', gptchan: '지피쨩', system: '전황' };
const lines = [];

/** Shows one line in the strip and keeps it for the log. The strip never grows: a long line is cut with an ellipsis. */
export function say(speaker, text) {
  if (!text) return;
  const last = lines.at(-1);
  if (last?.speaker !== speaker || last.text !== text) lines.push({ speaker, text });
  if (lines.length > MAX_LINES) lines.shift();
  const tag = document.getElementById('dialogue-tag');
  const speech = document.getElementById('gem-speech');
  if (tag) {
    tag.textContent = SPEAKERS[speaker];
    tag.className = `dialogue-tag is-${speaker}`;
  }
  if (speech) speech.textContent = text;
}

/** Newest line first, because that is the one the player opened the log for. */
export function renderDialogueLogHtml() {
  if (lines.length === 0) return '<div class="empty-row">아직 나눈 대화가 없어.</div>';
  return `<ol class="log-list">${lines.toReversed().map((line) =>
    `<li class="log-line is-${line.speaker}"><b>${SPEAKERS[line.speaker]}</b>${escapeHtml(line.text)}</li>`).join('')}</ol>`;
}

/* ---------- SPD turn order ---------- */

const ORDER_STATUS = { waiting: '대기', acting: '행동 중', done: '✓ 완료', down: '전투불능' };
const SKIP_REASON = { stun: '기절', break: '붕괴', revived: '구조됨', resolved: '종료' };

export function orderStatusText(entry) {
  return entry.status === 'skipped' ? `취소 · ${SKIP_REASON[entry.reason] || '행동 불가'}` : ORDER_STATUS[entry.status];
}

export function orderName(battle, id) {
  return id === 'enemy' ? battle.enemy.name : heroName(id);
}

/** One chip per actor, left to right in the order they act this round. The acting one is outlined and says so. */
export function renderTurnLineHtml(battle) {
  const slots = battle.order.map((entry) => {
    const acting = entry.id === battle.actor;
    const cls = [
      entry.id === 'enemy' ? 'is-enemy' : 'is-ally',
      acting ? 'is-acting' : ['done', 'skipped'].includes(entry.status) ? 'is-done' : entry.status === 'down' ? 'is-down' : '',
    ].join(' ');
    return `
      <li class="turn-slot ${cls}" ${acting ? 'aria-current="step"' : ''}>
        <b>${escapeHtml(orderName(battle, entry.id))}</b>
        <small class="mono">${entry.spd} ${orderStatusText(entry)}</small>
      </li>`;
  });
  return `<ol class="turn-line" aria-label="속도 턴 순서">${slots.join('')}</ol>`;
}

const floorLabel = (state) => (state.currentFloor === 'EX' ? `EX${state.run?.graph.depth ?? state.exDepth ?? 1}` : state.currentFloor);

function renderCombatTopbar(session) {
  const { battle } = session.run;
  return `
    <div class="round-chip mono"><b>${floorLabel(session)}</b><small>${battle.practice ? '모의 ' : ''}R${String(battle.round).padStart(2, '0')}</small></div>
    <button type="button" class="turn-open" data-action="battle-order" aria-label="턴 순서 자세히">${renderTurnLineHtml(battle)}</button>
    <button type="button" class="pill-btn danger" data-action="battle-flee">${battle.practice ? '종료' : '도주'}</button>`;
}

const VIEW_TITLES = { town: '미궁도시', workshop: '공방 · 정비', inventory: '배낭 · 도감', stats: '능력치', system: '시스템' };
const FACILITY_TITLES = { hub: '허브', workshop: '공방', appraiser: '감정소', library: '도서관', codex: '서고', shop: '상점' };

function getTitle(state) {
  if (state.view === 'dungeon') return state.run ? `미궁 탐험 · ${floorLabel(state)}` : '출정 준비';
  if (state.view === 'town') return `미궁도시 · ${FACILITY_TITLES[state.townFacility] || '허브'}`;
  return VIEW_TITLES[state.view] || '미궁도시';
}

function renderTopbar(state) {
  return `
    <div class="topbar-left"><h1 class="topbar-title">${getTitle(state)}</h1></div>
    <div class="topbar-right">
      <span class="pill-chip mono num-amber" title="골드">${icon('gold')}<span id="ui-gold">${state.gold.toLocaleString()}</span></span>
      <span class="pill-chip mono num-cyan" title="마력 파편">${icon('shard')}<span id="ui-shards">${state.shards.toLocaleString()}</span></span>
      <button type="button" class="pill-btn is-icon" data-action="open-view" data-view="system" aria-label="시스템 · 저장">${icon('system')}</button>
    </div>`;
}

/** `session` is the state that is being played: the save itself, or a practice copy while a mock battle runs. */
export function updateHeaderView(state, session, inCombat) {
  mountIcons(document);
  const bar = document.getElementById('topbar');
  if (bar) bar.innerHTML = inCombat ? renderCombatTopbar(session) : renderTopbar(state);

  const relicCount = (state.unidentifiedRelics || []).length;
  const invBadge = document.getElementById('badge-inventory');
  if (invBadge) {
    invBadge.textContent = String(relicCount);
    invBadge.hidden = relicCount === 0;
  }
  const active = state.view === 'town' && state.townFacility === 'workshop' ? 'workshop' : state.view;
  for (const viewId of ['town', 'dungeon', 'workshop', 'inventory', 'stats']) {
    const el = document.getElementById(`nav-${viewId}`);
    el?.classList.toggle('active', active === viewId);
  }
}

/** HP and MP of both members in one card. Used on the city, sortie and explore screens. */
export function renderPartyVitalsHtml(state, getStats) {
  const rows = state.party.map(({ id }) => {
    const m = member(state, id);
    const st = getStats(heroView(state, id), id);
    const pct = (value, max) => `${Math.min(100, Math.max(0, Math.round((value / max) * 100)))}%`;
    return `
      <div class="vital-row ${m.hp > 0 ? '' : 'is-down'}">
        <b>${heroName(id)} <small class="mono">Lv.${m.lv}</small></b>
        <div class="bar-group">
          <div class="bar-meta"><span class="bar-label">${m.hp > 0 ? 'HP' : '전투불능'}</span><span class="bar-num mono">${m.hp}/${st.maxHp}</span></div>
          <div class="bar-track"><div class="bar-fill fill-hp" style="width:${pct(m.hp, st.maxHp)}"></div></div>
        </div>
        <div class="bar-group">
          <div class="bar-meta"><span class="bar-label">MP</span><span class="bar-num mono num-cyan">${m.mp}/${st.maxMp}</span></div>
          <div class="bar-track"><div class="bar-fill fill-mp" style="width:${pct(m.mp, st.maxMp)}"></div></div>
        </div>
      </div>`;
  });
  return `<div class="party-vitals">${rows.join('')}</div>`;
}
