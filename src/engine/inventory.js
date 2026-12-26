/** The only list preferences a save may carry. Each tab starts in its original display order. */
import { RARITY_ORDER } from './appraiser.js';

export const INVENTORY_LISTS = Object.freeze({
  gear: {
    sort: ['default', 'recent', 'rarity', 'level', 'quality', 'enhance', 'name'],
    filter: ['all', 'locked', 'unlocked', 'fractured', 'enhanced', 'affix', ...RARITY_ORDER],
  },
  engravings: {
    sort: ['default', 'recent', 'name'],
    filter: ['all', 'common', 'active', 'overcome', 'purified', 'mutated'],
  },
  relics: {
    sort: ['default', 'recent', 'rarity', 'floor'],
    filter: ['all', 'gear', 'engraving', 'relic_box', ...RARITY_ORDER],
  },
  consumables: {
    sort: ['default', 'count', 'name'],
    filter: ['all', 'usable', 'material', 'book'],
  },
});

/** Keep only non-default values. Missing, invalid or obsolete options fall back independently. */
export function normalizeInventoryLists(raw) {
  const lists = {};
  for (const [tab, options] of Object.entries(INVENTORY_LISTS)) {
    const sort = raw?.[tab]?.sort;
    const filter = raw?.[tab]?.filter;
    if (options.sort.includes(sort) && sort !== 'default') lists[tab] = { sort };
    if (options.filter.includes(filter) && filter !== 'all') (lists[tab] ??= {}).filter = filter;
  }
  return lists;
}
