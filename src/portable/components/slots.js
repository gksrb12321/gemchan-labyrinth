import { getEnhanceLevel } from '../../engine/gear.js';
import { HEROES } from '../../engine/party.js';
import { getEffectiveStats, member, ownerOf } from '../../engine/stage10.js';
import { icon } from '../../ui/icons.js';
import { heroName, heroView, selectedHero } from '../api/heroes.js';
import { rarityClass, shortName } from './rarity.js';

export function heroTabs(state, data) {
  if (!state.party) {
    return '';
  }
  const selected = selectedHero(state);
  return `<div class="seg-tabs hero-switch" role="tablist" aria-label="캐릭터 전환">${HEROES.map(heroId => {
    const hero = member(state, heroId);
    const { maxHp, maxMp } = getEffectiveStats(state, data, heroId);
    const active = heroId === selected;
    return `
      <button type="button" class="hero-tab ${active ? 'active' : ''}" role="tab" aria-selected="${active}" data-action="select-hero" data-hero="${heroId}">
        <b>${heroName(heroId)}</b>
        <small class="mono"><span>Lv.${hero.lv}</span><span>${hero.hp > 0 ? `HP ${hero.hp}/${maxHp}` : '전투불능'}</span></small>
        <span class="sr-only">MP ${hero.mp}/${maxMp}</span>
      </button>`;
  }).join('')}</div>`;
}

export const SLOT_TYPES = Object.freeze([
  {
    key: 'weapon',
    icon: icon('weapon'),
    label: '무기',
  },
  {
    key: 'armor',
    icon: icon('armor'),
    label: '방어구',
  },
  {
    key: 'acc',
    icon: icon('acc'),
    label: '장신구',
  },
  {
    key: 'core',
    icon: icon('ether'),
    label: '코어',
  },
]);

export const SLOT_META = Object.freeze(Object.fromEntries(SLOT_TYPES.map(slot => [slot.key, slot])));

export const EQUIPMENT_SLOTS = Object.freeze([
  {
    eqKey: 'weapon',
    filterKey: 'weapon',
    icon: icon('weapon'),
    label: '무기',
  },
  {
    eqKey: 'armor',
    filterKey: 'armor',
    icon: icon('armor'),
    label: '방어구',
  },
  {
    eqKey: 'acc1',
    filterKey: 'acc',
    icon: icon('acc'),
    label: '장신구 1',
  },
  {
    eqKey: 'acc2',
    filterKey: 'acc',
    icon: icon('acc'),
    label: '장신구 2',
  },
  {
    eqKey: 'core',
    filterKey: 'core',
    icon: icon('ether'),
    label: '코어',
  },
]);

export function equippedSlot(state, uid) {
  const { equipped } = heroView(state);
  return EQUIPMENT_SLOTS.find(slot => equipped?.[slot.eqKey] === uid)?.eqKey || null;
}

export function otherOwner(state, uid) {
  if (!state.party) {
    return null;
  }
  const owner = ownerOf(state, uid);
  return owner && owner.hero !== selectedHero(state) ? owner : null;
}

export function slotItem(state, data, slotKey) {
  const uid = heroView(state).equipped?.[slotKey];
  const gear = uid ? state.inventoryGear.find(item => item.uid === uid) : null;
  const definition = gear ? data.gearsById[gear.id] : null;
  return definition
    ? {
        gear,
        db: definition,
      }
    : null;
}

export function slotStrip(
  state,
  data,
  { action = 'inspect-equipped', activeUid = null, activeSlot = null, targetSlot = null } = {}
) {
  return `<div class="slot-strip" role="group" aria-label="장착 장비 5슬롯">${EQUIPMENT_SLOTS.map(slot => {
    const equipped = slotItem(state, data, slot.eqKey);
    const active = activeSlot === slot.eqKey || !!(equipped && activeUid && equipped.gear.uid === activeUid);
    const status = active ? 'active' : targetSlot === slot.eqKey ? 'is-target' : '';
    const attributes = `data-action="${action}" data-eq-slot="${slot.eqKey}" data-slot="${slot.filterKey}" aria-expanded="${active}"`;
    if (!equipped) {
      return `
        <button type="button" class="slot-tile is-empty ${status}" ${attributes} ${action === 'inspect-equipped' ? '' : 'disabled'} aria-label="${slot.label} 빈 슬롯">
          <span class="slot-name">${slot.label}</span><span class="slot-plus mono">—</span><span class="slot-item">비어 있음</span>
        </button>`;
    }
    const { gear, db: definition } = equipped;
    return `
      <button type="button" class="slot-tile ${rarityClass(definition.rarity)} ${status}" ${attributes} data-gear-uid="${gear.uid}" aria-label="${slot.label} ${definition.rarity} ${definition.name} +${getEnhanceLevel(gear)}${gear.locked ? ' 잠김' : ''}${gear.fractured ? ' 균열' : ''}">
        ${gear.fractured ? '<i class="crack-dot"></i>' : ''}
        <span class="slot-name">${slot.label}</span>
        <span class="slot-plus mono">+${getEnhanceLevel(gear)}</span>
        <span class="slot-item">${shortName(definition.name, 7)}</span>
      </button>`;
  }).join('')}</div>`;
}

export function partyStockPill(state, id) {
  const count = state.inventoryGear.filter(item => item.id === id).length;
  return count ? `<span class="s-pill good mono">보유 ${count}</span>` : '';
}

export function slotFilters(activeSlot, action, counts = {}) {
  return `
    <div class="filter-chips slot-filter-bar" role="tablist" aria-label="장비 부위 필터">
      ${[
        {
          key: 'all',
          label: '전체',
          count: SLOT_TYPES.reduce((total, slot) => total + (counts[slot.key] || 0), 0),
        },
        ...SLOT_TYPES.map(slot => ({
          ...slot,
          count: counts[slot.key] || 0,
        })),
      ]
        .filter(slot => slot.key !== 'core' || slot.count > 0)
        .map(
          slot => `
        <button type="button" class="chip-btn ${activeSlot === slot.key ? 'active' : ''}" id="chip-${action}-${slot.key}" data-action="${action}" data-slot="${slot.key}" role="tab" aria-selected="${activeSlot === slot.key}">${slot.label} <span class="mono">${slot.count}</span></button>`
        )
        .join('')}
    </div>`;
}

export function slotCounts(items, getSlot) {
  const counts = Object.fromEntries(SLOT_TYPES.map(slot => [slot.key, 0]));
  for (const item of items) {
    const key = getSlot(item);
    if (counts[key] !== undefined) {
      counts[key] += 1;
    }
  }
  return counts;
}

export function groupBySlot(items, getSlot, filter = 'all') {
  const groups = [];
  for (const slot of SLOT_TYPES) {
    if (!(filter !== 'all' && filter !== slot.key)) {
      groups.push({
        meta: slot,
        items: items.filter(item => getSlot(item) === slot.key),
      });
    }
  }
  return groups;
}
