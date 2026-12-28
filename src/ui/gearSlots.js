import { describeEngraving } from '../engine/engravingEffects.js';
/**
 * Shared Equipment Slot Separation UI helpers:
 * - 6-tier rarity colours (same values as --rarity-* in styles/tokens.css)
 * - 4-slot Equipped Paperdoll bar (Weapon / Armor / Acc 1 / Acc 2) in one row
 * - Square RPG grid cell + the single inspect panel shared by every bag tab
 * - Gear inspect card: final bonuses, engravings, and comparison with the gear it would replace
 * - Body-slot Filter Tabs (All / Weapon / Armor / Accessory)
 * - Grouped Slot Sections (Weapon, Armor, Accessory)
 */

import { isActiveCurse, isCommonEngraving, isCursePenaltyActive } from '../engine/state.js';
import { CRIT_CAP, DODGE_CAP, getEffectiveStats, getEnhanceBonus } from '../engine/stats.js';
import { activeAffixes, affixLabel, affixEffect, canWear, bestAffixes, getEnhanceLevel, getGearInfo, getGearTraitBonuses } from '../engine/gear.js';
import { icon } from './icons.js';

export const GEAR_SLOTS = Object.freeze([
  { key: 'weapon', icon: icon('weapon'), label: '무기' },
  { key: 'armor', icon: icon('armor'), label: '방어구' },
  { key: 'acc', icon: icon('acc'), label: '장신구' },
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

/** Core material of each floor from B2F. Elites and guardians drop one each. */
export const FLOOR_MATERIALS = Object.freeze([
  { floorId: 'B1F', key: 'outer_rivet', icon: icon('shield'), name: 'B1F 외곽 회랑의 황동 리벳', short: '황동 리벳', tone: 'tone-emerald' },
  { floorId: 'B2F', key: 'spore_core', icon: icon('antidote'), name: 'B2F 부식 포자핵', short: '부식 포자핵', tone: 'tone-emerald' },
  { floorId: 'B3F', key: 'power_coil', icon: icon('spark'), name: 'B3F 폭주 동력 코일', short: '동력 코일', tone: 'tone-gold' },
  { floorId: 'B4F', key: 'frost_prism', icon: icon('chill'), name: 'B4F 영구동토 프리즘', short: '동토 프리즘', tone: 'tone-teal' },
  { floorId: 'B5F', key: 'gravity_lens', icon: icon('gravity'), name: 'B5F 뒤틀린 중력 렌즈', short: '중력 렌즈', tone: 'tone-curse' },
  { floorId: 'B6F', key: 'memory_drop', icon: icon('mana'), name: 'B6F 침수 기억의 물방울', short: '기억의 물방울', tone: 'tone-teal' },
  { floorId: 'B7F', key: 'ash_ember', icon: icon('burn'), name: 'B7F 소각로 잔불핵', short: '잔불핵', tone: 'tone-gold' },
  { floorId: 'B8F', key: 'silent_chime', icon: icon('silence'), name: 'B8F 무음의 결계 종편', short: '결계 종편', tone: 'tone-gold' },
  { floorId: 'B9F', key: 'golden_scale', icon: icon('scale'), name: 'B9F 황금 심판 천칭', short: '심판 천칭', tone: 'tone-gold' },
  { floorId: 'B10F', key: 'debug_fragment', icon: icon('gene'), name: 'B10F 디버그 코어 조각', short: '코어 조각', tone: 'tone-curse' },
  { floorId: 'EX', key: 'eternal_shard', icon: icon('rift'), name: 'EX 영원 균열 파편', short: '균열 파편', tone: 'tone-teal' },
]);

export function getRarityBadgeClass(rarity) {
  return RARITY_BADGE_CLASS[rarity] || '';
}

/** For templates whose own `icon` parameter hides the icon() function. */
const LOCK_ICON = icon('lock');

export function formatGearTitleHtml(db, gear, data) {
  const enh = getEnhanceLevel(gear);
  const enhBadge = enh > 0 ? ` <span class="badge b-overclock mono">+${enh}</span>` : '';
  const fracBadge = gear?.fractured ? ` <span class="badge b-danger">${icon('fracture')} 균열</span>` : '';
  return `<strong class="rarity-name ${getRarityBadgeClass(db?.rarity)}">${db?.name || gear?.id || ''}</strong>${enhBadge}${fracBadge} <small class="muted">${getGearInfo(gear,data)}</small>`;
}

export function renderSocketDotsHtml(used, max) {
  const filled = Math.min(used, max);
  const empty = Math.max(0, max - filled);
  return `<span class="socket-dots" title="각인 슬롯 ${used}/${max}">${'<span class="dot-on">●</span>'.repeat(filled)}${'<span class="dot-off">○</span>'.repeat(empty)}</span>`;
}

/**
 * Name for a cell: a quoted nickname if there is one, otherwise leading words are dropped until it fits.
 * 12 characters fill the two lines of a grid cell, 8 fill the one line of an equipped slot.
 * The inspect panel always shows the full name.
 */
export function getShortName(name = '', max = 12) {
  const nickname = name.match(/['‘]([^'’]+)['’]/)?.[1];
  if (nickname) return nickname;
  let words = name.replace(/^★\s*/, '').split(' ');
  // "기초 출력 각인" → "기초 출력", so that basic and refined engravings stay distinguishable
  if (words.length > 2 && words.at(-1) === '각인') words = words.slice(0, -1);
  while (words.length > 1 && words.join(' ').length > max) words = words.slice(1);
  return words.join(' ');
}

/** Icon, colour and status word for an engraving cell. Shared by the bag and the workshop storage. */
export function getEngravingLook(eng, db) {
  if (db.forbidden) return { icon:'◆',tone:'rarity-mythic is-glyph',status:'금기 · 저주 2',count:'금기' };
  if (db.mutated) return { icon: '★', tone: 'rarity-legendary is-glyph', status: '변이 완성' };
  if (isCommonEngraving(db)) return { icon: icon('sparkle'), tone: 'rarity-uncommon', status: '기초' };
  if (eng.state === 'overcome') return { icon: icon('overcome'), tone: 'tone-gold', status: '극복' };
  if (eng.state === 'purified') return { icon: icon('mana'), tone: 'tone-teal', status: '정화' };
  return { icon: icon('engrave'), tone: 'tone-curse', status: '저주', count: `${eng.progress || 0}/${db.target}` };
}

/**
 * Replaces the screen without losing scroll positions: every tap re-renders, so a long list would jump
 * back to its start. Scrollers are matched by data-scroll-key, then the open item is brought into view.
 */
export function renderKeepingScroll(container, html) {
  const scrollers = () => [...(container.querySelectorAll?.('[data-scroll-key]') || [])];
  const old = new Map(scrollers().map((el) => [el.dataset.scrollKey, [el.scrollLeft, el.scrollTop]]));
  container.innerHTML = html;
  for (const el of scrollers()) {
    [el.scrollLeft, el.scrollTop] = old.get(el.dataset.scrollKey) || [0, 0];
    el.querySelector('.is-open')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

/**
 * One square grid cell. `tone` is a rarity-* or tone-* class that sets the border and glow colour.
 * Corners: `mark` top left, `badge` top right, `locked` bottom left, `count` bottom right.
 * `target` is the action a tap sends; the default opens the bag's inspect panel for `key`.
 */
export function renderGridCellHtml({
  key,
  icon,
  name,
  label = name,
  tone = '',
  mark = '',
  badge = '',
  count = '',
  foot = '',
  locked = false,
  open = false,
  extraClass = '',
  target = `data-action="inspect-item" data-item-key="${key}"`,
}) {
  return `
    <button type="button" class="inv-cell ${tone} ${extraClass} ${open ? 'is-open' : ''}" ${target} aria-label="${label}" aria-expanded="${open}">
      ${mark ? `<span class="cell-mark">${mark}</span>` : ''}
      ${badge ? `<span class="cell-badge">${badge}</span>` : ''}
      <span class="cell-ico" aria-hidden="true">${icon}</span>
      <span class="cell-name">${name}</span>
      ${foot ? `<span class="cell-foot">${foot}</span>` : ''}
      ${locked ? `<span class="cell-lock" aria-hidden="true">${LOCK_ICON}</span>` : ''}
      ${count ? `<span class="cell-count">${count}</span>` : ''}
    </button>
  `;
}

const GRID_COLUMNS = 4;

/** 4-column grid. Empty cells complete the last row, with at least two rows, so it always reads as a bag. */
export function renderInvGridHtml(cells, label) {
  const total = Math.max(GRID_COLUMNS * 2, Math.ceil(cells.length / GRID_COLUMNS) * GRID_COLUMNS);
  const voids = '<span class="inv-cell is-void" aria-hidden="true"></span>'.repeat(total - cells.length);
  return `<div class="inv-grid" role="group" aria-label="${label}">${cells.join('')}${voids}</div>`;
}

/** The one inspect panel: fixed title and buttons, only the middle scrolls when it is long. */
export function renderInspectPanelHtml({ id = 'item-inspect', tone = '', title, body, actions = '' }) {
  return `
    <div class="inspect-card ${tone}" id="${id}">
      <div class="inspect-title">
        ${title}
        <button type="button" class="inspect-close" data-action="close-inspect" aria-label="상세 닫기">✕</button>
      </div>
      <div class="inspect-body">${body}</div>
      ${actions ? `<div class="inspect-actions">${actions}</div>` : ''}
    </div>
  `;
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
  if (db.forbidden) return '<span class="badge b-curse">금기 · 저주 2</span>';
  if (db.mutated) return '<span class="badge b-overclock">★변이완성</span>';
  if (isCommonEngraving(db)) return `<span class="badge b-good">${icon('sparkle')}기초</span>`;
  if (eng.state === 'overcome') return `<span class="badge b-overclock">${icon('overcome')}극복(100%)</span>`;
  if (eng.state === 'purified') return `<span class="badge b-shield">${icon('mana')}정화(50%)</span>`;
  if (sealed) return `<span class="badge b-shield">${icon('lock')}저주 봉인됨</span>`;
  return `<span class="badge b-curse">${icon('engrave')}저주(${eng.progress || 0}/${db.target})</span>`;
}

/** Left-edge colour of an engraving card. Basic engravings are stored as "active" but are not curses. */
export function getEngravingStateClass(eng, data) {
  const db = describeEngraving(data,eng);
  if (db.mutated || eng.state === 'overcome') return 'state-overcome';
  if (eng.state === 'purified') return 'state-purified';
  return isActiveCurse(eng, data) ? 'state-active' : '';
}

const PAPERDOLL_SLOTS = Object.freeze([
  { eqKey: 'weapon', filterKey: 'weapon', icon: icon('weapon'), label: '무기' },
  { eqKey: 'armor', filterKey: 'armor', icon: icon('armor'), label: '방어구' },
  { eqKey: 'acc1', filterKey: 'acc', icon: icon('acc'), label: '장신구 1' },
  { eqKey: 'acc2', filterKey: 'acc', icon: icon('acc'), label: '장신구 2' },
]);

export function getEquippedSlotKey(state, gearUid) {
  return PAPERDOLL_SLOTS.find((ps) => state.equipped?.[ps.eqKey] === gearUid)?.eqKey || null;
}

function getEquippedGear(state, data, eqKey) {
  const uid = state.equipped?.[eqKey];
  const gear = uid ? state.inventoryGear.find((g) => g.uid === uid) : null;
  const db = gear ? data.gearsById[gear.id] : null;
  return db ? { gear, db } : null;
}

export function renderEquippedPaperdollHtml(
  state,
  data,
  { slotAction = 'inspect-equipped', inspectedSlot = null, targetSlot = null } = {}
) {
  const cellsHtml = PAPERDOLL_SLOTS.map((ps) => {
    const found = getEquippedGear(state, data, ps.eqKey);
    const isOpen = inspectedSlot === ps.eqKey;
    const stateCls = isOpen ? 'active' : targetSlot === ps.eqKey ? 'is-target' : '';
    const common = `data-action="${slotAction}" data-eq-slot="${ps.eqKey}" data-slot="${ps.filterKey}" aria-expanded="${isOpen}"`;
    if (!found) {
      return `
        <button type="button" class="paperdoll-slot empty ${stateCls}" ${common} aria-label="${ps.label} 빈 슬롯">
          <span class="paperdoll-label">${ps.label}</span>
          <span class="paperdoll-ico" aria-hidden="true">${ps.icon}</span>
          <span class="paperdoll-name">빈 슬롯</span>
        </button>
      `;
    }

    const { gear, db } = found;
    const engCount = (gear.engravings || []).length;
    const maxSlots = db.slots + (gear.extraSlots || 0);
    const enh = getEnhanceLevel(gear);
    return `
      <button type="button" class="paperdoll-slot filled rarity-card ${getRarityBadgeClass(db.rarity)} ${stateCls}" ${common} aria-label="${ps.label} ${db.name} +${enh} ${getGearInfo(gear, data)}${gear.locked ? ' 잠김' : ''}${gear.fractured ? ' 균열' : ''}">
        <span class="paperdoll-label">${ps.label}</span>
        ${enh > 0 ? `<span class="cell-badge">+${enh}</span>` : ''}
        <span class="paperdoll-ico" aria-hidden="true">${ps.icon}${gear.fractured ? `<i class="cell-crack">${icon('fracture')}</i>` : ''}</span>
        <span class="paperdoll-name">${getShortName(db.name, 8)}</span>
        ${renderSocketDotsHtml(engCount, maxSlots)}
        ${gear.locked ? `<span class="cell-lock" aria-hidden="true">${LOCK_ICON}</span>` : ''}
      </button>
    `;
  }).join('');

  return `<div class="equipped-paperdoll" role="group" aria-label="장착 장비 4슬롯">${cellsHtml}</div>`;
}

const INSPECT_STATS = Object.freeze([
  ['atk', '출력'],
  ['calc', '연산'],
  ['agi', '민첩'],
  ['def', '내구'],
  ['maxHp', 'HP'],
  ['maxMp', 'MP'],
]);

/** Rates that a stat feeds. The stat's share must read as part of the total, not as a second bonus. */
const INSPECT_RATES = Object.freeze([
  { key: 'critChance', label: '치명타율', stat: 'calc', statLabel: '연산', perStat: 'critPerCalc', cap: CRIT_CAP },
  { key: 'dodgeChance', label: '회피율', stat: 'agi', statLabel: '민첩', perStat: 'dodgePerAgi', cap: DODGE_CAP },
]);

function signed(n) {
  return n < 0 ? `−${Math.abs(n)}` : `+${n}`;
}

function statsWithSlot(state, data, eqKey, gearUid) {
  return getEffectiveStats({ ...state, ...state.party?.[0], equipped: { ...state.equipped, [eqKey]: gearUid } }, data);
}

const toPercent = (ratio) => Math.round(ratio * 1000) / 10;

/** Total change of each rate, split into the part a stat change already explains and everything else. */
function getRateChanges(data, before, after) {
  return INSPECT_RATES.map(({ key, label, stat, statLabel, perStat, cap }) => {
    const total = toPercent(after[key] - before[key]);
    const statDiff = after[stat] - before[stat];
    const fromStat = toPercent(statDiff * data.statsConfig.combatConstants[perStat]);
    if (after[key] >= cap || before[key] >= cap) {
      return { label, total, statLabel: null, sources: [`상한 ${toPercent(cap)}% 적용`] };
    }
    const direct = toPercent((total - fromStat) / 100);
    const shares = [
      { name: `${statLabel} ${signed(statDiff)} 효과`, value: fromStat },
      { name: '각인·패시브', value: direct },
    ].filter((s) => s.value !== 0);
    // A lone source is the total itself: a second number would look like another bonus
    const sources = shares.map((s) => (shares.length === 1 ? s.name : `${s.name} ${signed(s.value)}%`));
    // statLabel is set when that stat alone explains the whole change
    return { label, total, statLabel: direct === 0 ? statLabel : null, sources };
  }).filter((r) => r.total !== 0);
}

/** One line per rate: the total once, then where it comes from. */
function renderRateChangesHtml(rates) {
  if (rates.length === 0) return '';
  const rows = rates
    .map(
      ({ label, total, sources }) => `
        <div class="rate-row">
          <span>${label} 총</span><strong class="${total < 0 ? 'is-minus' : ''}">${signed(total)}%</strong>
          <small>${sources.join(' · ')}</small>
        </div>
      `
    )
    .join('');
  return `<div class="rate-rows">${rows}</div>`;
}

/**
 * What this gear really adds in this slot: final stats with it, minus final stats with the slot empty.
 * Enhancement, engravings, passives, curses and fractures are therefore all included.
 */
function getGearContribution(state, data, eqKey, gear, db) {
  const now = statsWithSlot(state, data, eqKey, gear.uid);
  const without = statsWithSlot(state, data, eqKey, null);
  const enhance = getEnhanceBonus(db, gear);
  const loadout = Object.values({...state.equipped, [eqKey]:gear.uid}).map(id => state.inventoryGear.find(g=>g.uid===id)).filter(Boolean);
  const traits = getGearTraitBonuses(db.slot, gear, data, bestAffixes(loadout,data));

  const stats = INSPECT_STATS.map(([key, label]) => {
    const total = now[key] - without[key];
    const base = (db.baseStats || db.stats)?.[key] || 0;
    const enh = enhance[key] || 0;
    const fracture = gear.fractured && key === 'def' ? -3 : 0;
    const level = traits.level[key] || 0;
    const grade = traits.rarity[key] || 0;
    const quality = traits.quality[key] || 0;
    const affix = traits.affix[key] || 0;
    const other = total - base - grade - level - quality - affix - enh - fracture;
    const parts = [
      base && `기본 ${signed(base)}`,
      grade && `등급 ${signed(grade)}`,
      level && `장비 레벨 ${signed(level)}`,
      quality && `품질 ${signed(quality)}`,
      affix && `수식어 ${signed(affix)}`,
      enh && `강화 ${signed(enh)}`,
      fracture && `균열 ${signed(fracture)}`,
      other && `세트·각인·패시브 ${signed(other)}`,
    ].filter(Boolean);
    return { label, total, text: signed(total), parts };
  }).filter((s) => s.total !== 0 || s.parts.length > 0);

  return { stats, rates: getRateChanges(data, without, now) };
}

/** Final stat and rate changes if this gear replaced whatever is in the slot now. */
function getSwapDiff(state, data, eqKey, gear) {
  const now = getEffectiveStats(state, data);
  const next = statsWithSlot(state, data, eqKey, gear.uid);
  const stats = INSPECT_STATS.map(([key, label]) => ({ label, total: next[key] - now[key] }));
  return { stats, rates: getRateChanges(data, now, next) };
}

/** Totals only. A rate that comes from one stat sits inside that stat's chip, so it is never read as a second bonus. */
function renderChangeChipsHtml({ stats, rates }, format) {
  const chip = (label, total, unit = '', inner = '') =>
    `<span class="diff-chip ${total > 0 ? 'is-up' : 'is-down'}">${label} ${format(total)}${unit}${inner}</span>`;
  const chips = stats
    .filter((s) => s.total !== 0)
    .map((s) => {
      const rate = rates.find((r) => r.statLabel === s.label);
      return chip(s.label, s.total, '', rate ? `<small>→ ${rate.label} ${format(rate.total)}%</small>` : '');
    });
  const mixed = rates.filter((r) => !r.statLabel).map((r) => chip(`${r.label} 총`, r.total, '%'));
  return `<div class="diff-row">${[...chips, ...mixed].join('') || '<span class="muted">능력치 변화 없음</span>'}</div>`;
}

const arrow = (n) => `${n > 0 ? '▲' : '▼'}${Math.abs(n)}`;

/** What the player needs right after a tap: is it better, and what is special about it. */
function renderGearSummaryHtml(state, data, gear, db, slot, isEquipped) {
  const current = getEquippedGear(state, data, slot.eqKey);
  return `
    <div class="inspect-label">${isEquipped ? '이 장비로 오르는 능력치' : `지금 낀 ${current ? getShortName(current.db.name) : '빈 슬롯'}에서 바꾸면`}</div>
    ${
      isEquipped
        ? renderChangeChipsHtml(getGearContribution(state, data, slot.eqKey, gear, db), signed)
        : renderChangeChipsHtml(getSwapDiff(state, data, slot.eqKey, gear), arrow)
    }
    ${activeAffixes(gear,data).map(a=>`<div class="inspect-passive">${affixLabel(a,data)} · ${affixEffect(a,data)}</div>`).join('')}
    ${gear.affixes ? '<div class="inspect-passive">같은 수식어는 전신에서 최고 단계만 적용돼. 예비는 공방에서 교체해.</div>' : ''}
    ${db.passive ? `<div class="inspect-passive">✦ ${db.passive}</div>` : ''}
  `;
}

function renderGearStatsHtml(state, data, gear, db, slot) {
  const { stats, rates } = getGearContribution(state, data, slot.eqKey, gear, db);
  const statsHtml = stats
    .map(
      (s) => `
        <div class="inspect-stat">
          <span>${s.label}</span><strong class="${s.total < 0 ? 'is-minus' : ''}">${s.text}</strong>
          ${s.parts.length > 0 ? `<small>${s.parts.join(' · ')}</small>` : ''}
        </div>
      `
    )
    .join('');
  return statsHtml || rates.length > 0
    ? `<div class="inspect-stats">${statsHtml}</div>${renderRateChangesHtml(rates)}`
    : '<div class="muted">상승 스탯 없음</div>';
}

/** One line per engraving, one of them open at a time. <details> needs no state for this. */
function renderGearEngravingsHtml(state, data, gear, maxSlots) {
  const empty = maxSlots - gear.engravings.length;
  const known = gear.engravings.filter((eng) => data.engravingsById[eng.id]);
  return `
    ${known
      .map((eng, i) => {
        const edb = describeEngraving(data,eng);
        const look = getEngravingLook(eng, edb);
        return `
          <details class="socket-more" name="gear-engraving" ${i === 0 ? 'open' : ''}>
            <summary class="socket-row ${look.tone}"><span aria-hidden="true">${look.icon}</span><strong>${edb.name}</strong><span class="socket-opt">${edb.optDesc}</span></summary>
            <div class="socket-detail">${renderEngravingDetailHtml(state, data, eng)}</div>
          </details>
        `;
      })
      .join('')}
    ${empty > 0 ? `<div class="muted inspect-empty">빈 슬롯 ${empty}칸 · 공방에서 전승해 봐~</div>` : ''}
  `;
}

const INSPECT_TABS = Object.freeze(['summary', 'stats', 'engravings']);

/** Which part of the gear card is open. The bag hides its grid for every part except the summary. */
export function getInspectTab(state) {
  return INSPECT_TABS.includes(state.inspectTab) ? state.inspectTab : 'summary';
}

/** Engraving name, state, bonus, and (for a live curse) its penalty and overcome progress. */
export function renderEngravingDetailHtml(state, data, eng) {
  const edb = describeEngraving(data,eng);
  if (!edb) return '';
  const isCurse = isActiveCurse(eng, data);
  const sealed = isCurse && !isCursePenaltyActive(state, data, eng);
  return `
    <div class="eng-slot-card ${getEngravingStateClass(eng, data)}">
      <div class="row-between"><strong>${edb.name}</strong>${renderEngravingStateBadgeHtml(eng, edb, { sealed })}</div>
      <div class="muted">강화: ${edb.optDesc}${eng.state === 'purified' ? ' (정화 · 수치 효과 50%)' : ''}</div>
      ${
        isCurse
          ? `<div class="muted">저주: ${sealed ? `<s>${edb.curseDesc}</s> (인장 반지로 봉인)` : edb.curseDesc}</div>
             <div class="muted">${edb.forbidden ? '정화·극복·승급·봉인 불가 · 동시 2개까지' : `극복: ${edb.overcomeDesc} (${eng.progress || 0}/${edb.target})`}</div>`
          : `<div class="muted">${edb.mutated && edb.curseDesc ? edb.curseDesc : '저주 페널티 없음'}</div>`
      }
    </div>
  `;
}

/** The slot `equipGear` will use: same rule as src/engine/workshop.js. */
function getTargetSlot(state, db, preferredSlot) {
  if (db.slot !== 'acc') return PAPERDOLL_SLOTS.find((ps) => ps.eqKey === db.slot);
  const key = ['acc1', 'acc2'].includes(preferredSlot)
    ? preferredSlot
    : state.equipped?.acc1
      ? 'acc2'
      : 'acc1';
  return PAPERDOLL_SLOTS.find((ps) => ps.eqKey === key);
}

/** One card, three parts: summary first, the stat sources and the engravings only when asked for. */
function renderGearInspectHtml(state, data, gear, db, slot, isEquipped) {
  const rCls = getRarityBadgeClass(db.rarity);
  const maxSlots = db.slots + (gear.extraSlots || 0);
  const enh = getEnhanceLevel(gear);
  const tab = getInspectTab(state);
  const tabs = [
    ['summary', '요약'],
    ['stats', '능력치 내역'],
    ['engravings', maxSlots > 0 ? `각인 ${gear.engravings.length}/${maxSlots}` : '각인 슬롯 없음'],
  ];
  const body =
    tab === 'stats'
      ? renderGearStatsHtml(state, data, gear, db, slot)
      : tab === 'engravings'
        ? renderGearEngravingsHtml(state, data, gear, maxSlots)
        : renderGearSummaryHtml(state, data, gear, db, slot, isEquipped);

  const equipBtn = isEquipped
    ? `<button type="button" class="btn btn-sm" data-action="unequip-gear" data-eq-slot="${slot.eqKey}">장착 해제</button>`
    : `<button type="button" class="btn btn-sm btn-primary" data-action="equip-gear" ${canWear(state,gear) ? '' : 'disabled'} data-gear-uid="${gear.uid}">${db.slot === 'acc' ? `${slot.label}에 장착` : '장착'}</button>`;
  const lockBtn = `<button type="button" class="btn btn-sm lock-btn ${gear.locked ? 'is-locked' : ''}" data-action="toggle-gear-lock" data-gear-uid="${gear.uid}" aria-label="${gear.locked ? '분해 잠금 해제' : '분해되지 않게 잠금'}">${gear.locked ? `${icon('unlock')} 해제` : `${icon('lock')} 잠금`}</button>`;
  const workshopBtn = (sub, label, cls = '') =>
    `<button type="button" class="btn btn-sm ${cls}" data-action="open-facility" data-facility="workshop" data-sub="${sub}" data-slot="${slot.filterKey}" data-gear-uid="${gear.uid}">${label}</button>`;

  return renderInspectPanelHtml({
    id: isEquipped ? 'equip-inspect' : 'item-inspect',
    tone: `rarity-card ${rCls}`,
    title: `
      <strong class="rarity-name ${rCls}">${db.name}</strong>
      ${enh > 0 ? `<span class="badge b-overclock mono">+${enh}</span>` : ''}
      ${isEquipped ? '<span class="badge">장착중</span>' : ''}
      ${gear.fractured ? `<span class="badge b-danger">${icon('fracture')} 균열</span>` : ''}
    `,
    body: `
      <div class="inspect-top">
        <div class="inspect-tabs" role="tablist">
          ${tabs
            .map(
              ([key, label]) =>
                `<button type="button" role="tab" class="${key === tab ? 'active' : ''}" aria-selected="${key === tab}" data-action="inspect-tab" data-inspect-tab="${key}" ${key === 'engravings' && maxSlots === 0 ? 'disabled' : ''}>${label}</button>`
            )
            .join('')}
        </div>
        ${lockBtn}
      </div>
      <div class="muted">${getGearInfo(gear, data)}</div>
      ${body}
    `,
    actions: `
      ${equipBtn}
      ${workshopBtn('enhance', `${icon('enhance')} 강화`, 'btn-gold')}
      ${maxSlots > 0 ? workshopBtn('engrave', `${icon('engrave')} 각인`) : ''}
    `,
  });
}

/** Detail card for one equipped slot. Returns '' when no slot is open. */
export function renderEquippedInspectHtml(state, data, eqKey) {
  const slot = PAPERDOLL_SLOTS.find((ps) => ps.eqKey === eqKey);
  if (!slot) return '';
  const found = getEquippedGear(state, data, eqKey);
  if (!found) {
    return `<div class="inspect-card is-empty" id="equip-inspect">${slot.icon} ${slot.label} 비어 있음 · 가방 칸에서 골라 봐~</div>`;
  }
  return renderGearInspectHtml(state, data, found.gear, found.db, slot, true);
}

/** Detail card for any gear in the bag. Gear that is not equipped is compared with the slot it would go to. */
export function renderBagGearInspectHtml(state, data, gear, preferredSlot = null) {
  const db = data.gearsById[gear.id];
  const eqKey = getEquippedSlotKey(state, gear.uid);
  if (eqKey) return renderEquippedInspectHtml(state, data, eqKey);
  return renderGearInspectHtml(state, data, gear, db, getTargetSlot(state, db, preferredSlot), false);
}

/** The slot that a tapped, unequipped gear would replace. Highlighted in the paperdoll row. */
export function getGearTargetSlotKey(state, data, gear, preferredSlot = null) {
  return getTargetSlot(state, data.gearsById[gear.id], preferredSlot).eqKey;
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
    { key: 'weapon', label: `${icon('weapon')} 무기 (${counts.weapon || 0})` },
    { key: 'armor', label: `${icon('armor')} 방어구 (${counts.armor || 0})` },
    { key: 'acc', label: `${icon('acc')} 장신구 (${counts.acc || 0})` },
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
