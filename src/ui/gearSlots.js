/**
 * Shared Equipment Slot Separation UI helpers:
 * - 6-tier rarity colours (same values as --rarity-* in styles/tokens.css)
 * - 4-slot Equipped Paperdoll bar (Weapon / Armor / Acc 1 / Acc 2) + tap-to-open inspect card
 * - Body-slot Filter Tabs (All / Weapon / Armor / Accessory)
 * - Grouped Slot Sections (Weapon, Armor, Accessory)
 */

import { isActiveCurse, isCommonEngraving, isCursePenaltyActive } from '../engine/state.js';
import { getEffectiveStats, getEnhanceBonus } from '../engine/stats.js';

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

export const RARITY_META = Object.freeze({
  일반: { key: 'common', color: '#f1f3f5', cls: 'rarity-common' },
  고급: { key: 'uncommon', color: '#52cf8e', cls: 'rarity-uncommon' },
  희귀: { key: 'rare', color: '#4da6ff', cls: 'rarity-rare' },
  영웅: { key: 'epic', color: '#b97aff', cls: 'rarity-epic' },
  전설: { key: 'legendary', color: '#ff922b', cls: 'rarity-legendary' },
  신화: { key: 'mythic', color: '#ff4757', cls: 'rarity-mythic' },
});

export const RARITY_BADGE_CLASS = Object.freeze({
  일반: 'rarity-common',
  고급: 'rarity-uncommon',
  희귀: 'rarity-rare',
  영웅: 'rarity-epic',
  전설: 'rarity-legendary',
  신화: 'rarity-mythic',
});

export function getRarityBadgeClass(rarity) {
  return RARITY_BADGE_CLASS[rarity] || '';
}

function getEnhanceLevel(gear) {
  return Math.max(0, Math.trunc(Number(gear?.enhance) || 0));
}

export function formatGearTitleHtml(db, gear) {
  const enh = getEnhanceLevel(gear);
  const enhBadge = enh > 0 ? ` <span class="badge b-overclock mono">+${enh}</span>` : '';
  const fracBadge = gear?.fractured ? ' <span class="badge b-danger">⚠️ 균열</span>' : '';
  return `<strong class="rarity-name ${getRarityBadgeClass(db?.rarity)}">${db?.name || gear?.id || ''}</strong>${enhBadge}${fracBadge}`;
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

/** Status badge for an engraving: mutated / common / overcome / purified / sealed / active curse. */
export function renderEngravingStateBadgeHtml(eng, db, { sealed = false } = {}) {
  if (db.mutated) return '<span class="badge b-overclock">★변이완성</span>';
  if (isCommonEngraving(db)) return '<span class="badge b-good">✨기초</span>';
  if (eng.state === 'overcome') return '<span class="badge b-overclock">🌟극복(100%)</span>';
  if (eng.state === 'purified') return '<span class="badge b-shield">💧정화(50%)</span>';
  if (sealed) return '<span class="badge b-shield">🔒저주 봉인됨</span>';
  return `<span class="badge b-curse">💜저주(${eng.progress || 0}/${db.target})</span>`;
}

const PAPERDOLL_SLOTS = Object.freeze([
  { eqKey: 'weapon', filterKey: 'weapon', icon: '🗡️', label: '무기' },
  { eqKey: 'armor', filterKey: 'armor', icon: '🛡️', label: '방어구' },
  { eqKey: 'acc1', filterKey: 'acc', icon: '💍', label: '장신구 1' },
  { eqKey: 'acc2', filterKey: 'acc', icon: '💍', label: '장신구 2' },
]);

function getEquippedGear(state, data, eqKey) {
  const uid = state.equipped?.[eqKey];
  const gear = uid ? state.inventoryGear.find((g) => g.uid === uid) : null;
  const db = gear ? data.gearsById[gear.id] : null;
  return db ? { gear, db } : null;
}

export function renderEquippedPaperdollHtml(
  state,
  data,
  { slotAction = 'inspect-equipped', inspectedSlot = null } = {}
) {
  const cellsHtml = PAPERDOLL_SLOTS.map((ps) => {
    const found = getEquippedGear(state, data, ps.eqKey);
    const isOpen = inspectedSlot === ps.eqKey;
    const common = `data-action="${slotAction}" data-eq-slot="${ps.eqKey}" data-slot="${ps.filterKey}" aria-expanded="${isOpen}"`;
    if (!found) {
      return `
        <button type="button" class="paperdoll-slot empty ${isOpen ? 'active' : ''}" ${common}>
          <div class="paperdoll-head">
            <span>${ps.icon} ${ps.label}</span>
            <span class="muted" style="font-size: 10px;">빈칸</span>
          </div>
          <div class="paperdoll-name">미장착</div>
          <div class="paperdoll-foot"><span class="muted">탭하여 고르기</span></div>
        </button>
      `;
    }

    const { gear, db } = found;
    const engCount = (gear.engravings || []).length;
    const maxSlots = db.slots + (gear.extraSlots || 0);
    const rCls = getRarityBadgeClass(db.rarity);
    const enh = getEnhanceLevel(gear);
    return `
      <button type="button" class="paperdoll-slot filled rarity-card ${rCls} ${isOpen ? 'active' : ''}" ${common}>
        <div class="paperdoll-head">
          <span>${ps.icon} ${ps.label}</span>
          <span class="badge ${rCls}" style="padding: 1px 5px; font-size: 9.5px;">${db.rarity}</span>
        </div>
        <div class="paperdoll-name">${enh > 0 ? `+${enh} ` : ''}${db.name}${gear.fractured ? ' <span class="c-red">⚠️</span>' : ''}</div>
        <div class="paperdoll-foot">
          ${renderSocketDotsHtml(engCount, maxSlots)} <span class="muted mono">${engCount}/${maxSlots}</span>
          <span class="muted" style="margin-left: auto;">${isOpen ? '접기 ▲' : '상세 ▼'}</span>
        </div>
      </button>
    `;
  }).join('');

  return `<div class="equipped-paperdoll" aria-label="장착 장비 슬롯 요약">${cellsHtml}</div>`;
}

const INSPECT_STATS = Object.freeze([
  ['atk', '출력'],
  ['calc', '연산'],
  ['agi', '민첩'],
  ['def', '내구'],
  ['maxHp', 'HP'],
  ['maxMp', 'MP'],
]);

const INSPECT_RATES = Object.freeze([
  ['critChance', '치명타율'],
  ['dodgeChance', '회피율'],
]);

function signed(n) {
  return n < 0 ? `−${Math.abs(n)}` : `+${n}`;
}

/**
 * What this slot really adds to the character: final stats now, minus final stats with the slot empty.
 * Enhancement, engravings, passives, curses and fractures are therefore all included.
 */
function getEquippedContribution(state, data, eqKey, gear, db) {
  const now = getEffectiveStats(state, data);
  const without = getEffectiveStats(
    { ...state, equipped: { ...state.equipped, [eqKey]: null } },
    data
  );
  const enhance = getEnhanceBonus(db.slot, gear);

  const stats = INSPECT_STATS.map(([key, label]) => {
    const total = now[key] - without[key];
    const base = db.stats?.[key] || 0;
    const enh = enhance[key] || 0;
    const fracture = gear.fractured && key === 'def' ? -3 : 0;
    const other = total - base - enh - fracture;
    const parts = [
      base && `기본 ${signed(base)}`,
      enh && `강화 ${signed(enh)}`,
      fracture && `균열 ${signed(fracture)}`,
      other && `각인·패시브 ${signed(other)}`,
    ].filter(Boolean);
    return { label, total, text: signed(total), parts };
  }).filter((s) => s.total !== 0 || s.parts.length > 0);

  const rates = INSPECT_RATES.map(([key, label]) => {
    const total = Math.round((now[key] - without[key]) * 1000) / 10;
    return { label, total, text: `${signed(total)}%`, parts: [] };
  }).filter((s) => s.total !== 0);

  return [...stats, ...rates];
}

/** Detail card for one equipped slot. Returns '' when no slot is open. */
export function renderEquippedInspectHtml(state, data, eqKey) {
  const slot = PAPERDOLL_SLOTS.find((ps) => ps.eqKey === eqKey);
  if (!slot) return '';

  const found = getEquippedGear(state, data, eqKey);
  if (!found) {
    return `<div class="inspect-card is-empty" id="equip-inspect">${slot.icon} ${slot.label} 비어 있음 · 아래 목록에서 골라 봐~</div>`;
  }

  const { gear, db } = found;
  const rCls = getRarityBadgeClass(db.rarity);
  const engravings = gear.engravings || [];
  const maxSlots = db.slots + (gear.extraSlots || 0);

  const statsHtml = getEquippedContribution(state, data, eqKey, gear, db)
    .map(
      (s) => `
        <div class="inspect-stat">
          <span>${s.label}</span><strong class="${s.total < 0 ? 'is-minus' : ''}">${s.text}</strong>
          ${s.parts.length > 0 ? `<small>${s.parts.join(' · ')}</small>` : ''}
        </div>
      `
    )
    .join('');

  const engsHtml = engravings
    .map((eng) => {
      const edb = data.engravingsById[eng.id];
      if (!edb) return '';
      const isCurse = isActiveCurse(eng, data);
      const sealed = isCurse && !isCursePenaltyActive(state, data, eng);
      return `
        <div class="eng-slot-card state-${eng.state}">
          <div class="row-between"><strong>${edb.name}</strong>${renderEngravingStateBadgeHtml(eng, edb, { sealed })}</div>
          <div class="muted" style="margin-top: 2px;">강화: ${edb.optDesc}</div>
          ${
            isCurse
              ? `<div class="muted">저주: ${sealed ? `<s>${edb.curseDesc}</s> (인장 반지로 봉인)` : edb.curseDesc}</div>
                 <div class="muted">극복: ${edb.overcomeDesc} (${eng.progress || 0}/${edb.target})</div>`
              : '<div class="muted">저주 페널티 없음</div>'
          }
        </div>
      `;
    })
    .join('');

  return `
    <div class="inspect-card rarity-card ${rCls}" id="equip-inspect">
      <div class="inspect-title">
        <strong class="rarity-name ${rCls}">${db.name}</strong>
        <span class="badge b-overclock mono">+${getEnhanceLevel(gear)}</span>
        <span class="badge ${rCls}">${db.rarity}</span>
        ${gear.fractured ? '<span class="badge b-danger">⚠️ 균열</span>' : ''}
      </div>

      <div class="inspect-label">최종 상승 스탯</div>
      ${statsHtml ? `<div class="inspect-stats">${statsHtml}</div>` : '<div class="muted">상승 스탯 없음</div>'}

      <div class="inspect-label">고유 패시브</div>
      <div style="font-size: 12.5px;">${db.passive || '<span class="muted">없음</span>'}</div>

      <div class="inspect-label">장착 각인 ${engravings.length}/${maxSlots}</div>
      ${engsHtml || `<div class="muted">${maxSlots > 0 ? '비어 있어. 공방에서 전승해 봐~' : '각인 슬롯이 없는 장비야.'}</div>`}

      <div class="inspect-actions">
        <button type="button" class="btn btn-sm" data-action="unequip-gear" data-eq-slot="${eqKey}">해제</button>
        <button type="button" class="btn btn-sm btn-gold" data-action="open-facility" data-facility="workshop" data-sub="enhance" data-slot="${slot.filterKey}">🔨 강화</button>
        <button type="button" class="btn btn-sm btn-primary" data-action="open-facility" data-facility="workshop" data-sub="engrave" data-slot="${slot.filterKey}">💜 각인 공방</button>
      </div>
    </div>
  `;
}

/** Relic card body: tinted "?" tile, name and badge, all in the pre-rolled rarity colour. */
export function renderRelicMainHtml(relic, subText) {
  const rCls = getRarityBadgeClass(relic.rolledRarity);
  const badge = rCls
    ? `<span class="badge ${rCls}">${relic.rolledRarity}</span>`
    : '<span class="badge b-danger">손상</span>';
  return `
    <div class="relic-main">
      <span class="relic-ico ${rCls}" aria-hidden="true">?</span>
      <div>
        <strong class="rarity-name ${rCls}">${relic.label}</strong> ${badge}
        <div class="muted">${subText}</div>
      </div>
    </div>
  `;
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
