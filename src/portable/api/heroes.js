import { HEROES, memberView } from '../../engine/party.js';

const HERO_NAMES = Object.freeze({
  gemchan: '젬쨩',
  gptchan: '지피쨩',
});
export const heroName = heroId => HERO_NAMES[heroId] || heroId;

export function selectedHero(state) {
  return HEROES.includes(state.selectedHero) ? state.selectedHero : HEROES[0];
}

export function heroView(state, heroId = selectedHero(state)) {
  return state.party ? memberView(state, heroId) : state;
}
