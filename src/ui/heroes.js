/**
 * Which party member the panels show. state.selectedHero is a UI field: it is stored with the open tabs,
 * never in the save. A state without a party (legacy checks) is its own only member.
 */

import { HEROES, member, memberView } from '../engine/party.js';
import { getEffectiveStats } from '../engine/stats.js';

export { HEROES };

const NAMES = Object.freeze({ gemchan: '젬쨩', gptchan: '지피쨩' });
export const heroName = (id) => NAMES[id] || id;

export function selectedHero(state) {
  return HEROES.includes(state.selectedHero) ? state.selectedHero : HEROES[0];
}

/** The state with level, HP, gear and skills of one member. Shared fields such as gold stay readable. */
export function heroView(state, id = selectedHero(state)) {
  return state.party ? memberView(state, id) : state;
}

/** Adds a sign to a change. The minus is a real minus sign, so it lines up with the plus. */
export const signed = (n) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

/** Text from data files and the save goes through this before it enters a template. */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The [젬쨩 | 지피쨩] switch at the top of every screen that manages one member. */
export function renderHeroSwitchHtml(state, data) {
  if (!state.party) return '';
  const active = selectedHero(state);
  const tabs = HEROES.map((id) => {
    const m = member(state, id);
    const { maxHp, maxMp } = getEffectiveStats(state, data, id);
    const on = id === active;
    return `
      <button type="button" class="hero-tab ${on ? 'active' : ''}" role="tab" aria-selected="${on}" data-action="select-hero" data-hero="${id}">
        <b>${heroName(id)}</b>
        <small class="mono"><span>Lv.${m.lv}</span><span>${m.hp > 0 ? `HP ${m.hp}/${maxHp}` : '전투불능'}</span></small>
        <span class="sr-only">MP ${m.mp}/${maxMp}</span>
      </button>`;
  }).join('');
  return `<div class="seg-tabs hero-switch" role="tablist" aria-label="캐릭터 전환">${tabs}</div>`;
}
