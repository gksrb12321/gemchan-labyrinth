/**
 * Shared Equipment Slot Separation UI helpers:
 * - 4-slot Equipped Paperdoll bar (Weapon / Armor / Acc 1 / Acc 2)
 * - Body-slot Filter Tabs (All / Weapon / Armor / Accessory)
 * - Grouped Slot Sections (Weapon, Armor, Accessory)
 */

export const GEAR_SLOTS = Object.freeze([
  { key: 'weapon', icon: '🗡️', label: '무기' },
  { key: 'armor', icon: '🛡️', label: '방어구' },
  { key: 'acc', icon: '💍', label: '장신구' },
]);

export const SLOT_META_BY_KEY = Object.freeze({
  weapon: GEAR_SLOTS[0],
  armor: GEAR_SLOTS[1],
  acc: GEAR_SLOTS[2],
});

export const RARITY_BADGE_CLASS = Object.freeze({
  일반: '',
  고급: 'b-good',
  희귀: 'b-shield',
  영웅: 'b-curse',
  전설: 'b-overclock',
});

export function getRarityBadgeClass(rarity) {
  return RARITY_BADGE_CLASS[rarity] || '';
}

export function renderSocketDotsHtml(used, max) {
  const filled = Math.min(used, max);
  const empty = Math.max(0, max - filled);
  return `<span class="socket-dots" title="각인 슬롯 ${used}/${max}">${'<span class="dot-on">●</span>'.repeat(filled)}${'<span class="dot-off">○</span>'.repeat(empty)}</span>`;
}

export function getEquippedSlotLabel(state, gearUid) {
  const eq = state.equipped || {};
  if (eq.weapon === gearUid) return '장착중(무기)';
  if (eq.armor === gearUid) return '장착중(방어구)';
  if (eq.acc1 === gearUid) return '장신구 1';
  if (eq.acc2 === gearUid) return '장신구 2';
  return null;
}

export function renderEquippedPaperdollHtml(state, data, { filterAction = 'gear-slot-filter', activeFilter = 'all' } = {}) {
  const eq = state.equipped || {};
  const paperdollSlots = [
    { eqKey: 'weapon', filterKey: 'weapon', icon: '🗡️', label: '무기' },
    { eqKey: 'armor', filterKey: 'armor', icon: '🛡️', label: '방어구' },
    { eqKey: 'acc1', filterKey: 'acc', icon: '💍', label: '장신구 1' },
    { eqKey: 'acc2', filterKey: 'acc', icon: '💍', label: '장신구 2' },
  ];

  const cellsHtml = paperdollSlots
    .map((ps) => {
      const uid = eq[ps.eqKey];
      const gear = uid ? state.inventoryGear.find((g) => g.uid === uid) : null;
      const db = gear ? data.gearsById[gear.id] : null;
      const maxSlots = db ? db.slots + (gear.extraSlots || 0) : 0;
      const isFocused = activeFilter === ps.filterKey;
      const rCls = db ? getRarityBadgeClass(db.rarity) : '';

      return `
        <button type="button" class="paperdoll-slot ${db ? 'filled' : 'empty'} ${isFocused ? 'active' : ''}" data-action="${filterAction}" data-slot="${ps.filterKey}">
          <div class="paperdoll-head">
            <span>${ps.icon} ${ps.label}</span>
            ${db ? `<span class="badge ${rCls}" style="padding: 1px 5px; font-size: 9.5px;">${db.rarity}</span>` : '<span class="muted" style="font-size: 10px;">빈칸</span>'}
          </div>
          <div class="paperdoll-name">${db ? db.name : '미장착'}</div>
          <div class="paperdoll-foot">
            ${db ? `${renderSocketDotsHtml((gear.engravings || []).length, maxSlots)} <span class="muted mono">${(gear.engravings || []).length}/${maxSlots}</span>` : '<span class="muted">탭하여 필터</span>'}
          </div>
        </button>
      `;
    })
    .join('');

  return `<div class="equipped-paperdoll" aria-label="장착 장비 슬롯 요약">${cellsHtml}</div>`;
}

export function renderSlotFilterBarHtml(activeSlot, actionName, counts = {}) {
  const total = (counts.weapon || 0) + (counts.armor || 0) + (counts.acc || 0);
  const pills = [
    { key: 'all', label: `전체 (${total})` },
    { key: 'weapon', label: `🗡️ 무기 (${counts.weapon || 0})` },
    { key: 'armor', label: `🛡️ 방어구 (${counts.armor || 0})` },
    { key: 'acc', label: `💍 장신구 (${counts.acc || 0})` },
  ];

  return `
    <div class="filter-chips slot-filter-bar" role="tablist" aria-label="장비 부위 필터">
      ${pills
        .map(
          (p) => `
        <button type="button" class="chip-btn ${activeSlot === p.key ? 'active' : ''}" id="chip-${actionName}-${p.key}" data-action="${actionName}" data-slot="${p.key}">
          ${p.label}
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

export function countItemsBySlot(items, getSlotFn) {
  const counts = { weapon: 0, armor: 0, acc: 0 };
  for (const it of items) {
    const sl = getSlotFn(it);
    if (counts[sl] !== undefined) counts[sl] += 1;
  }
  return counts;
}

export function groupItemsBySlot(items, getSlotFn, activeSlot = 'all') {
  const groups = [];
  for (const meta of GEAR_SLOTS) {
    if (activeSlot !== 'all' && activeSlot !== meta.key) continue;
    const matched = items.filter((it) => getSlotFn(it) === meta.key);
    groups.push({ meta, items: matched });
  }
  return groups;
}
