import { signed } from '../components/markup.js';
import { heroName } from './heroes.js';

const RUN_RESOURCES = {
  gold: '골드',
  shards: '파편',
  stones: '강화석',
  potions: '회복 포션',
  antidotes: '해독제',
  manaPotions: '마력 포션',
  etherAmpoules: '에테르 앰플',
  chantElixirs: '엘릭서',
  bookmarks: '책갈피',
  catalysts: '심연 촉매',
  suppressants: '억제제',
};

export function runSnapshot(state) {
  return {
    counts: Object.fromEntries(Object.keys(RUN_RESOURCES).map(key => [key, state[key] || 0])),
    relics: (state.unidentifiedRelics || []).length,
    gear: state.inventoryGear.map(gear => gear.uid),
    books: [...state.skillBooks],
    materials: {
      ...state.materials,
    },
    noise: state.expedition?.noise || 0,
    party: Object.fromEntries(
      state.party.map(hero => [
        hero.id,
        {
          hp: hero.hp,
          mp: hero.mp,
          lv: hero.lv,
        },
      ])
    ),
  };
}

export function runChanges(before, state, data) {
  const after = runSnapshot(state);
  const changes = [];
  for (const [heroId, hero] of Object.entries(after.party)) {
    const previous = before.party[heroId];
    if (hero.lv > previous.lv) {
      changes.push(`${heroName(heroId)} Lv.${hero.lv}`);
    }
    if (hero.hp !== previous.hp) {
      changes.push(`${heroName(heroId)} HP ${signed(hero.hp - previous.hp)}`);
    }
    if (hero.mp !== previous.mp) {
      changes.push(`${heroName(heroId)} MP ${signed(hero.mp - previous.mp)}`);
    }
  }
  for (const [key, label] of Object.entries(RUN_RESOURCES)) {
    const delta = after.counts[key] - before.counts[key];
    if (delta) {
      changes.push(`${label} ${signed(delta)}`);
    }
  }
  if (after.relics > before.relics) {
    changes.push(`미감정 유물 +${after.relics - before.relics}`);
  }
  for (const gear of state.inventoryGear) {
    if (!before.gear.includes(gear.uid)) {
      changes.push(`${data.gearsById[gear.id]?.name ?? '장비'} 획득`);
    }
  }
  for (const skillId of after.books) {
    if (!before.books.includes(skillId)) {
      changes.push(`스킬북 ${data.skillsById[skillId]?.name ?? skillId}`);
    }
  }
  const materialGain = Object.entries(after.materials).reduce(
    (total, [key, count]) => total + count - (before.materials[key] || 0),
    0
  );
  if (materialGain > 0) {
    changes.push(`핵심 소재 +${materialGain}`);
  }
  if (after.noise > before.noise) {
    changes.push(`소음 +${after.noise - before.noise}`);
  }
  return changes;
}
