/**
 * Updates sticky HUD header (location badge, currencies, HP/MP bars, Lv/EXP mini bar), Gem-chan strip,
 * and active state on the fixed bottom mobile navigation bar.
 */

import { clampVitals } from '../engine/stats.js';
import { renderGemAvatar } from './assets.js';
import { mountIcons } from './icons.js';

/**
 * Reads EXP progress toward the next level (`exp` = EXP earned within the current level).
 * If the project stores the requirement under another name or computes it with a function,
 * change only the `next` line below. An unknown requirement returns next = null.
 */
export function getExpProgress(state, st = {}) {
  const exp = Math.max(0, Number(state.exp) || 0);
  const next = (state.lv || 1) * 50;
  const pct = next ? Math.min(100, (exp / next) * 100) : 0;
  return { exp, next, pct };
}

function updateExpRow(state, st) {
  const lvEl = document.getElementById('ui-lv');
  const expEl = document.getElementById('ui-exp');
  const barEl = document.getElementById('bar-exp');
  const trackEl = document.getElementById('ui-exp-track');
  if (!lvEl || !expEl || !barEl || !trackEl) return;

  const { exp, next, pct } = getExpProgress(state, st);
  lvEl.textContent = `Lv.${state.lv ?? 1}`;
  expEl.textContent = next ? `${exp}/${next}` : `EXP ${exp}`;
  barEl.style.width = `${pct}%`;
  trackEl.setAttribute('aria-valuenow', String(Math.round(pct)));
}

/** In combat the speech is cut to one line. Tapping the strip shows the whole line. */
function bindGemStrip() {
  const strip = document.querySelector('.gem-strip');
  if (!strip || strip.dataset.bound) return;
  strip.dataset.bound = '1';
  strip.addEventListener('click', () => {
    if (document.getElementById('app')?.classList.contains('in-combat')) {
      strip.classList.toggle('is-open');
    }
  });
}

export function updateHeaderView(state, data, isCombat) {
  mountIcons(document);
  bindGemStrip();
  if (!isCombat) {
    document.querySelector('.gem-strip')?.classList.remove('is-open');
  }
  const st = clampVitals(state, data);
  document.getElementById('ui-gold').textContent = state.gold;
  document.getElementById('ui-shards').textContent = state.shards;
  document.getElementById('ui-cat').textContent = state.catalysts;
  document.getElementById('ui-hp').textContent = `${state.hp}/${st.maxHp}`;
  document.getElementById('ui-mp').textContent = `${state.mp}/${st.maxMp}`;
  document.getElementById('bar-hp').style.width = `${Math.max(0, (state.hp / st.maxHp) * 100)}%`;
  document.getElementById('bar-mp').style.width = `${Math.max(0, (state.mp / st.maxMp) * 100)}%`;
  updateExpRow(state, st);

  const locEl = document.getElementById('ui-loc-badge');
  if (locEl) {
    const fLabel =
      state.currentFloor === 'EX' ? `EX·심도${state.exDepth || 1}` : state.currentFloor || 'B1F';
    if (isCombat) locEl.textContent = `${fLabel} 전투`;
    else if (state.view === 'town') locEl.textContent = '미궁도시';
    else if (state.view === 'inventory') locEl.textContent = '가방';
    else if (state.view === 'stats') locEl.textContent = `Lv.${state.lv}`;
    else if (state.view === 'system') locEl.textContent = '시스템';
    else if (!state.inDungeon) locEl.textContent = '출정 선택';
    else locEl.textContent = fLabel;
  }

  const relicCount = (state.unidentifiedRelics || []).length;
  const invBadge = document.getElementById('badge-inventory');
  if (invBadge) {
    invBadge.textContent = String(relicCount);
    invBadge.hidden = relicCount === 0;
  }

  for (const viewId of ['dungeon', 'inventory', 'stats', 'town', 'system']) {
    const el = document.getElementById(`nav-${viewId}`);
    if (el) el.classList.toggle('active', state.view === viewId && !isCombat);
  }
}

export function updateGemSpeech(mood, text) {
  const avatar = document.getElementById('gem-avatar');
  if (avatar) renderGemAvatar(avatar, mood);
  const speech = document.getElementById('gem-speech');
  if (speech) {
    speech.textContent = text;
    speech.closest('.gem-strip')?.classList.remove('is-open');
  }
}
