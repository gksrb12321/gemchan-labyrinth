/** Reward cards: what changed between two moments, as rows for showRewardPopup(). */

import { isCommonEngraving } from '../engine/state.js';
import { FLOOR_MATERIALS, ITEM_RARITY, getEngravingRarity } from './gearSlots.js';

const COUNTED = {
  gold: { type: 'gold' }, shards: { type: 'shards' }, catalysts: { type: 'catalysts' },
  potions: { type: 'item', name: '회복 포션', rarity: ITEM_RARITY.potion },
  antidotes: { type: 'item', name: '연금 해독제', rarity: ITEM_RARITY.antidote },
};

export function snapshotRewards(state) {
  return {
    counts: Object.fromEntries(Object.keys(COUNTED).map((key) => [key, state[key] || 0])),
    materials: { ...state.materials },
    relics: (state.unidentifiedRelics || []).length,
    gear: (state.inventoryGear || []).length,
    engravings: (state.engravingsBag || []).length,
    books: (state.skillBooks || []).length,
  };
}

export function gearReward(gear, data) {
  const db = data.gearsById[gear.id];
  return { type: 'gear', name: db?.name || gear.id, rarity: db?.rarity, desc: db?.passive };
}

export function engravingReward(id, data) {
  const db = data.engravingsById[id];
  return { type: 'engraving', name: db?.name || id, rarity: db && getEngravingRarity(db), desc: db?.optDesc };
}

/** Gear, relics, engravings, books and floor materials: the finds that deserve their own card. */
export function diffFinds(before, state, data) {
  const materials = FLOOR_MATERIALS
    .map((m) => ({ type: 'item', name: m.name, rarity: m.rarity, desc: '층별 핵심 소재', amount: (state.materials?.[m.key] || 0) - (before.materials[m.key] || 0) }))
    .filter((item) => item.amount > 0);
  return [
    ...state.unidentifiedRelics.slice(before.relics).map((r) => ({ type: 'relic', name: r.label, rarity: r.rolledRarity, amount: 1 })),
    ...state.inventoryGear.slice(before.gear).map((g) => gearReward(g, data)),
    ...state.engravingsBag.slice(before.engravings).map((e) => engravingReward(e.id, data)),
    ...(state.skillBooks || []).slice(before.books).map((id) => ({
      type: 'skillbook', name: data.skillsById[id]?.name || id, rarity: data.skillsById[id]?.rarity, desc: '도시에서 배낭을 열어 바로 습득',
    })),
    ...materials,
  ];
}

export function diffRewardItems(before, state, data) {
  const counted = Object.entries(COUNTED).map(([key, item]) => ({ ...item, amount: (state[key] || 0) - before.counts[key] }));
  return [...counted.filter((item) => item.amount > 0), ...diffFinds(before, state, data)];
}

export function codexRewards(rewards) {
  if (!rewards) return [];
  return [
    ...['gold', 'shards', 'catalysts'].filter((key) => rewards[key] > 0).map((type) => ({ type, amount: rewards[type] })),
    ...(rewards.relics || []).map((name, i) => ({ type: 'relic', name, rarity: rewards.relicRarities?.[i], amount: 1 })),
  ];
}

/** Rows of a batch appraisal. Only identical rolls share a row. */
export function batchRewards(results, data) {
  const rows = new Map();
  for (const { itemKind, itemId, gearInfo } of results) {
    const key = `${itemKind}:${itemId}:${gearInfo || ''}`;
    const isGear = itemKind === 'gear';
    const db = isGear ? data.gearsById[itemId] : data.engravingsById[itemId];
    const row = rows.get(key) || {
      type: isGear ? 'gear' : 'engraving', name: db.name, desc: gearInfo, rarity: isGear ? db.rarity : isCommonEngraving(db) ? '고급' : '희귀', amount: 0,
    };
    row.amount += 1;
    rows.set(key, row);
  }
  return [...rows.values()].map((row) => ({ ...row, amount: row.amount > 1 ? row.amount : undefined }));
}
