import { bestAffixes, getGearTraitBonuses } from '../../engine/gear.js';
import { getEffectiveStats } from '../../engine/stage10.js';
import { getEnhanceBonus } from '../../engine/stats.js';
import { signed } from '../components/markup.js';
import { EQUIPMENT_SLOTS } from '../components/slots.js';
import { heroView } from './heroes.js';

export const GEAR_STATS = Object.freeze([
  ['atk', '출력'],
  ['calc', '연산'],
  ['agi', '민첩'],
  ['def', '내구'],
  ['maxHp', 'HP'],
  ['maxMp', 'MP'],
]);

function statsWithSlot(view, data, slotKey, uid) {
  const equipped = {
    ...view.equipped,
    [slotKey]: uid,
  };
  return getEffectiveStats(
    new Proxy(view, {
      get: (target, key) => (key === 'equipped' ? equipped : target[key]),
    }),
    data
  );
}

export function gearContribution(view, data, slotKey, item, definition) {
  const equipped = statsWithSlot(view, data, slotKey, item.uid);
  const empty = statsWithSlot(view, data, slotKey, null);
  const enhanceBonus = getEnhanceBonus(definition, item);
  const equippedItems = Object.values({
    ...view.equipped,
    [slotKey]: item.uid,
  })
    .map(uid => view.inventoryGear.find(gear => gear.uid === uid))
    .filter(Boolean);
  const traits = getGearTraitBonuses(definition.slot, item, data, bestAffixes(equippedItems, data));
  return {
    stats: GEAR_STATS.map(([key, label]) => {
      const total = equipped[key] - empty[key];
      const base = (definition.baseStats || definition.stats)?.[key] || 0;
      const enhanceValue = enhanceBonus[key] || 0;
      const fracture = item.fractured && key === 'def' ? -3 : 0;
      const level = traits.level[key] || 0;
      const quality = traits.quality[key] || 0;
      const affix = traits.affix[key] || 0;
      const grade = traits.rarity[key] || 0;
      const other = total - base - level - quality - affix - enhanceValue - fracture - grade;
      const parts = [
        base && `기본 ${signed(base)}`,
        grade && `등급 ${signed(grade)}`,
        level && `장비 레벨 ${signed(level)}`,
        quality && `품질 ${signed(quality)}`,
        affix && `수식어 ${signed(affix)}`,
        enhanceValue && `강화 ${signed(enhanceValue)}`,
        fracture && `균열 ${signed(fracture)}`,
        other && `세트·각인·패시브 ${signed(other)}`,
      ].filter(Boolean);
      return {
        label,
        total,
        text: signed(total),
        parts,
      };
    }).filter(row => row.total !== 0 || row.parts.length > 0),
    empty,
    equipped,
  };
}

export function replacementDelta(view, data, slotKey, uid) {
  const before = getEffectiveStats(view, data);
  const after = statsWithSlot(view, data, slotKey, uid);
  const stats = GEAR_STATS.map(([key, label]) => ({
    label,
    total: after[key] - before[key],
  }));
  return {
    stats,
  };
}

export function resolveSlot(state, definition, preferredSlot) {
  if (definition.slot !== 'acc') {
    return EQUIPMENT_SLOTS.find(slot => slot.eqKey === definition.slot);
  }
  const slotKey = ['acc1', 'acc2'].includes(preferredSlot)
    ? preferredSlot
    : heroView(state).equipped?.acc1
      ? 'acc2'
      : 'acc1';
  return EQUIPMENT_SLOTS.find(slot => slot.eqKey === slotKey);
}

export function comparisonSlot(state, data, item, preferredSlot = null) {
  return resolveSlot(state, data.gearsById[item.id], preferredSlot).eqKey;
}
