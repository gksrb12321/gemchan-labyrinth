import { isCommonEngraving } from '../../engine/state.js';
import { FLOOR_MATERIALS, ITEM_RARITIES, engravingRarity } from '../components/rarity.js';

const RESOURCE_TYPES = {
  gold: {
    type: 'gold',
  },
  shards: {
    type: 'shards',
  },
  catalysts: {
    type: 'catalysts',
  },
  potions: {
    type: 'item',
    name: '회복 포션',
    rarity: ITEM_RARITIES.potion,
  },
  antidotes: {
    type: 'item',
    name: '연금 해독제',
    rarity: ITEM_RARITIES.antidote,
  },
};

export function rewardSnapshot(state) {
  return {
    counts: Object.fromEntries(Object.keys(RESOURCE_TYPES).map(key => [key, state[key] || 0])),
    materials: {
      ...state.materials,
    },
    relics: (state.unidentifiedRelics || []).length,
    gear: (state.inventoryGear || []).length,
    engravings: (state.engravingsBag || []).length,
    books: (state.skillBooks || []).length,
  };
}

export function gearReward(item, data) {
  const definition = data.gearsById[item.id];
  return {
    type: 'gear',
    name: definition?.name || item.id,
    rarity: definition?.rarity,
    desc: definition?.passive,
  };
}

export function engravingReward(id, data) {
  const definition = data.engravingsById[id];
  return {
    type: 'engraving',
    name: definition?.name || id,
    rarity: definition && engravingRarity(definition),
    desc: definition?.optDesc,
  };
}

export function gainedItems(before, state, data) {
  const materials = FLOOR_MATERIALS.map(material => ({
    type: 'item',
    name: material.name,
    rarity: material.rarity,
    desc: '층별 핵심 소재',
    amount: (state.materials?.[material.key] || 0) - (before.materials[material.key] || 0),
  })).filter(item => item.amount > 0);
  return [
    ...state.unidentifiedRelics.slice(before.relics).map(relic => ({
      type: 'relic',
      name: relic.label,
      rarity: relic.rolledRarity,
      amount: 1,
    })),
    ...state.inventoryGear.slice(before.gear).map(item => gearReward(item, data)),
    ...state.engravingsBag.slice(before.engravings).map(engraving => engravingReward(engraving.id, data)),
    ...(state.skillBooks || []).slice(before.books).map(skillId => ({
      type: 'skillbook',
      name: data.skillsById[skillId]?.name || skillId,
      rarity: data.skillsById[skillId]?.rarity,
      desc: '도시에서 배낭을 열어 바로 습득',
    })),
    ...materials,
  ];
}

export function codexRewards(rewards) {
  return rewards
    ? [
        ...['gold', 'shards', 'catalysts']
          .filter(key => rewards[key] > 0)
          .map(key => ({
            type: key,
            amount: rewards[key],
          })),
        ...(rewards.relics || []).map((name, index) => ({
          type: 'relic',
          name,
          rarity: rewards.relicRarities?.[index],
          amount: 1,
        })),
      ]
    : [];
}

export function appraisalRewards(results, data) {
  const groups = new Map();
  for (const { itemKind, itemId, gearInfo } of results) {
    const key = `${itemKind}:${itemId}:${gearInfo || ''}`;
    const isGear = itemKind === 'gear';
    const definition = isGear ? data.gearsById[itemId] : data.engravingsById[itemId];
    const reward = groups.get(key) || {
      type: isGear ? 'gear' : 'engraving',
      name: definition.name,
      desc: gearInfo,
      rarity: isGear ? definition.rarity : isCommonEngraving(definition) ? '고급' : '희귀',
      amount: 0,
    };
    reward.amount += 1;
    groups.set(key, reward);
  }
  return [...groups.values()].map(reward => ({
    ...reward,
    amount: reward.amount > 1 ? reward.amount : undefined,
  }));
}
