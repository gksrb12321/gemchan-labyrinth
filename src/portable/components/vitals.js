import { member } from '../../engine/stage10.js';
import { heroName, heroView } from '../api/heroes.js';

export function partyVitals(state, resolveStats) {
  return `<div class="party-vitals">${state.party
    .map(({ id: heroId }) => {
      const hero = member(state, heroId);
      const stats = resolveStats(heroView(state, heroId), heroId);
      const barWidth = (current, maximum) =>
        `${Math.min(100, Math.max(0, Math.round((current / maximum) * 100)))}%`;
      return `
      <div class="vital-row ${hero.hp > 0 ? '' : 'is-down'}">
        <b>${heroName(heroId)} <small class="mono">Lv.${hero.lv}</small></b>
        <div class="bar-group">
          <div class="bar-meta"><span class="bar-label">${hero.hp > 0 ? 'HP' : '전투불능'}</span><span class="bar-num mono">${hero.hp}/${stats.maxHp}</span></div>
          <div class="bar-track"><div class="bar-fill fill-hp" style="width:${barWidth(hero.hp, stats.maxHp)}"></div></div>
        </div>
        <div class="bar-group">
          <div class="bar-meta"><span class="bar-label">MP</span><span class="bar-num mono num-cyan">${hero.mp}/${stats.maxMp}</span></div>
          <div class="bar-track"><div class="bar-fill fill-mp" style="width:${barWidth(hero.mp, stats.maxMp)}"></div></div>
        </div>
      </div>`;
    })
    .join('')}</div>`;
}
export const percent = (current, maximum) =>
  Math.min(100, Math.max(0, Math.round((current / Math.max(1, maximum)) * 100)));
