/**
 * Equipment and rarity helpers shared by the bag, workshop, appraiser and stats screens:
 * - the rarity ladder: one frame class (`r-epic`) and one tag (`.r-tag.epic`) for everything that has a grade
 * - the five worn slots of the selected party member
 * - one row markup for gear, engravings, relics, books and items
 * - the gear detail card: change against the worn piece, stat sources, engravings
 */

import { CRIT_CAP, DODGE_CAP, getEffectiveStats, getEnhanceBonus } from '../engine/stats.js';
import { describeEngraving } from '../engine/engravingEffects.js';
import {
  activeAffixes, affixEffect, affixLabel, bestAffixes, canWear, getEnhanceLevel, getGearInfo, getGearTraitBonuses,
} from '../engine/gear.js';
import { ownerOf } from '../engine/party.js';
import { isActiveCurse, isCommonEngraving, isCursePenaltyActive } from '../engine/state.js';
import { heroName, heroView, selectedHero, signed } from './heroes.js';
import { icon } from './icons.js';

export const GEAR_SLOTS = Object.freeze([
  { key: 'weapon', icon: icon('weapon'), label: '무기' },
  { key: 'armor', icon: icon('armor'), label: '방어구' },
  { key: 'acc', icon: icon('acc'), label: '장신구' },
  { key: 'core', icon: icon('ether'), label: '코어' },
]);

export const SLOT_META_BY_KEY = Object.freeze(Object.fromEntries(GEAR_SLOTS.map((slot) => [slot.key, slot])));

/** The five slots one member wears. filterKey is the body slot that fits. */
export const EQUIP_SLOTS = Object.freeze([
  { eqKey: 'weapon', filterKey: 'weapon', icon: icon('weapon'), label: '무기' },
  { eqKey: 'armor', filterKey: 'armor', icon: icon('armor'), label: '방어구' },
  { eqKey: 'acc1', filterKey: 'acc', icon: icon('acc'), label: '장신구 1' },
  { eqKey: 'acc2', filterKey: 'acc', icon: icon('acc'), label: '장신구 2' },
  { eqKey: 'core', filterKey: 'core', icon: icon('ether'), label: '코어' },
]);

/** key = the suffix of the tag class and of the --r-* tokens, cls = the frame class. */
export const RARITY_META = Object.freeze({
  일반: { key: 'common', cls: 'r-common' },
  고급: { key: 'uncommon', cls: 'r-uncommon' },
  희귀: { key: 'rare', cls: 'r-rare' },
  영웅: { key: 'epic', cls: 'r-epic' },
  전설: { key: 'legend', cls: 'r-legend' },
  신화: { key: 'mythic', cls: 'r-mythic' },
});

export const RARITY_BADGE_CLASS = Object.freeze(
  Object.fromEntries(Object.entries(RARITY_META).map(([label, { cls }]) => [label, cls]))
);

export function getRarityBadgeClass(rarity) {
  return RARITY_BADGE_CLASS[rarity] || '';
}

/** `<span class="r-tag epic">영웅</span>`, or '' for something without a grade. */
export function rTag(rarity) {
  const meta = RARITY_META[rarity];
  return meta ? `<span class="r-tag ${meta.key}">${rarity}</span>` : '';
}

/** Display grade of things the game data does not grade. It changes nothing but the frame and the tag. */
export const ITEM_RARITY = Object.freeze({
  potion: '일반', antidote: '일반', mana_potion: '일반', stones: '일반', metal: '일반',
  mana_capsule: '고급', ward_charm: '고급', ether_ampoule: '고급', unstable_mana_drink: '고급',
  suppressant: '고급', affixDust: '고급', bookmarks: '고급',
  chant_elixir: '희귀', stabilizer: '희귀', slotVouchers: '희귀', poisonVouchers: '희귀',
  catalyst: '영웅', upgradeVouchers: '영웅',
});

/** Core material of each floor from B2F. Elites and guardians drop one each. */
export const FLOOR_MATERIALS = Object.freeze([
  { floorId: 'B1F', key: 'outer_rivet', icon: icon('shield'), name: 'B1F 외곽 회랑의 황동 리벳', short: '황동 리벳', rarity: '고급' },
  { floorId: 'B2F', key: 'spore_core', icon: icon('antidote'), name: 'B2F 부식 포자핵', short: '부식 포자핵', rarity: '고급' },
  { floorId: 'B3F', key: 'power_coil', icon: icon('spark'), name: 'B3F 폭주 동력 코일', short: '동력 코일', rarity: '고급' },
  { floorId: 'B4F', key: 'frost_prism', icon: icon('chill'), name: 'B4F 영구동토 프리즘', short: '동토 프리즘', rarity: '희귀' },
  { floorId: 'B5F', key: 'gravity_lens', icon: icon('gravity'), name: 'B5F 뒤틀린 중력 렌즈', short: '중력 렌즈', rarity: '희귀' },
  { floorId: 'B6F', key: 'memory_drop', icon: icon('mana'), name: 'B6F 침수 기억의 물방울', short: '기억의 물방울', rarity: '희귀' },
  { floorId: 'B7F', key: 'ash_ember', icon: icon('burn'), name: 'B7F 소각로 잔불핵', short: '잔불핵', rarity: '영웅' },
  { floorId: 'B8F', key: 'silent_chime', icon: icon('silence'), name: 'B8F 무음의 결계 종편', short: '결계 종편', rarity: '영웅' },
  { floorId: 'B9F', key: 'golden_scale', icon: icon('scale'), name: 'B9F 황금 심판 천칭', short: '심판 천칭', rarity: '영웅' },
  { floorId: 'B10F', key: 'debug_fragment', icon: icon('gene'), name: 'B10F 디버그 코어 조각', short: '코어 조각', rarity: '전설' },
  { floorId: 'EX', key: 'eternal_shard', icon: icon('rift'), name: 'EX 영원 균열 파편', short: '균열 파편', rarity: '신화' },
]);

/* ---------- Names and tags ---------- */

export function formatGearTitleHtml(db, gear, data) {
  const enh = getEnhanceLevel(gear);
  return [
    rTag(db?.rarity),
    `<strong>${db?.name || gear?.id || ''}</strong>`,
    enh > 0 ? `<b class="mono num-amber">+${enh}</b>` : '',
    gear?.fractured ? `<span class="s-pill bad">${icon('fracture')}균열</span>` : '',
    `<small class="muted">${getGearInfo(gear, data)}</small>`,
  ].filter(Boolean).join(' ');
}

export function renderSocketDotsHtml(used, max) {
  const filled = Math.min(used, max);
  const empty = Math.max(0, max - filled);
  return `<span class="socket-dots" title="각인 슬롯 ${used}/${max}">${'<span class="dot-on">●</span>'.repeat(filled)}${'<span class="dot-off">○</span>'.repeat(empty)}</span>`;
}

/**
 * Short form of a name: a quoted nickname if there is one, otherwise leading words are dropped until it fits.
 * Used where a full name has no room, such as the slot strip and the preset names.
 */
export function getShortName(name = '', max = 12) {
  const nickname = name.match(/['‘]([^'’]+)['’]/)?.[1];
  if (nickname) return nickname;
  let words = name.replace(/^★\s*/, '').split(' ');
  // "기초 출력 각인" becomes "기초 출력", so that basic and refined engravings stay distinguishable
  if (words.length > 2 && words.at(-1) === '각인') words = words.slice(0, -1);
  while (words.length > 1 && words.join(' ').length > max) words = words.slice(1);
  return words.join(' ');
}

/** Grade of an engraving. The catalogue only knows basic, normal and mutated; forbidden ones top the ladder. */
export function getEngravingRarity(db) {
  if (db.forbidden) return '신화';
  if (db.mutated) return '전설';
  return isCommonEngraving(db) ? '고급' : '희귀';
}

/** Status word and pill colour of an engraving. The frame colour is its grade. */
export function getEngravingLook(eng, db) {
  const rarity = getEngravingRarity(db);
  const look = (tone, status) => ({ rarity, tone, status, cls: getRarityBadgeClass(rarity) });
  if (db.forbidden) return look('bad', '금기 · 저주 2');
  if (db.mutated) return look('warn', '변이 완성');
  if (isCommonEngraving(db)) return look('good', '기초');
  if (eng.state === 'overcome') return look('warn', '극복');
  if (eng.state === 'purified') return look('info', '정화');
  return look('curse', `저주 ${eng.progress || 0}/${db.target}`);
}

/** Status pill for an engraving inside a detail card. A sealed curse keeps its progress but loses its penalty. */
export function renderEngravingStateBadgeHtml(eng, db, { sealed = false } = {}) {
  if (sealed) return `<span class="s-pill info">${icon('lock')}저주 봉인됨</span>`;
  const look = getEngravingLook(eng, db);
  const detail = { 극복: '극복(100%)', 정화: '정화(50%)' }[look.status] || look.status;
  return `<span class="s-pill ${look.tone}">${detail}</span>`;
}

/* ---------- Rows and cards ---------- */

/**
 * Replaces the screen without losing scroll positions: every tap re-renders, so a long list would jump
 * back to its start. The scroll area itself and inner scrollers (data-scroll-key) are both kept.
 */
export function renderKeepingScroll(container, html) {
  const scrollers = () => [...(container.querySelectorAll?.('[data-scroll-key]') || [])];
  const old = new Map(scrollers().map((el) => [el.dataset.scrollKey, [el.scrollLeft, el.scrollTop]]));
  const top = container.scrollTop;
  container.innerHTML = html;
  if (top) container.scrollTop = top;
  for (const el of scrollers()) [el.scrollLeft, el.scrollTop] = old.get(el.dataset.scrollKey) || [0, 0];
}

/**
 * One list row with the frame and tag of its grade. With `target` the left part is a button (it opens a detail
 * card or picks the row), and `side` holds the row's own buttons, so the two taps never overlap.
 */
export function renderItemRowHtml({
  rarity, name, plus = '', pills = '', sub = '', extra = '', side = '', target = '', label = '', open = false, cls = '', id = '',
}) {
  const info = `
    <span class="item-title">${rTag(rarity)}<span>${name}</span>${plus ? `<b class="mono num-amber">${plus}</b>` : ''}${pills}</span>
    ${sub ? `<span class="item-sub">${sub}</span>` : ''}
    ${extra}`;
  return `
    <div class="item-row ${getRarityBadgeClass(rarity)} ${cls} ${open ? 'is-open' : ''}" ${id ? `id="${id}"` : ''}>
      ${target
        ? `<button type="button" class="item-info" ${target} aria-expanded="${open}" ${label ? `aria-label="${label}"` : ''}>${info}</button>`
        : `<div class="item-info">${info}</div>`}
      ${side ? `<div class="item-side">${side}</div>` : ''}
    </div>`;
}

/** The one detail card. It opens right under the row or slot it belongs to. */
export function renderInspectPanelHtml({ id = 'item-inspect', cls = '', title, body, actions = '' }) {
  return `
    <section class="card inspect-card ${cls}" id="${id}">
      <div class="row-between">
        <div class="item-title inspect-title">${title}</div>
        <button type="button" class="pill-btn" data-action="close-inspect" aria-label="상세 닫기">닫기</button>
      </div>
      <div class="inspect-body">${body}</div>
      ${actions ? `<div class="inspect-actions">${actions}</div>` : ''}
    </section>`;
}

/* ---------- Worn slots ---------- */

export function getEquippedSlotKey(state, gearUid) {
  const { equipped } = heroView(state);
  return EQUIP_SLOTS.find((slot) => equipped?.[slot.eqKey] === gearUid)?.eqKey || null;
}

export function getEquippedSlotLabel(state, gearUid) {
  const eqKey = getEquippedSlotKey(state, gearUid);
  return EQUIP_SLOTS.find((slot) => slot.eqKey === eqKey)?.label || null;
}

/** The other member when they wear this piece, otherwise null. */
export function wornByOther(state, gearUid) {
  if (!state.party) return null;
  const owner = ownerOf(state, gearUid);
  return owner && owner.hero !== selectedHero(state) ? owner : null;
}

function getEquippedGear(state, data, eqKey) {
  const uid = heroView(state).equipped?.[eqKey];
  const gear = uid ? state.inventoryGear.find((g) => g.uid === uid) : null;
  const db = gear ? data.gearsById[gear.id] : null;
  return db ? { gear, db } : null;
}

/**
 * The five worn slots in one row. In the bag a tap opens the detail card (`inspect-equipped`), in the workshop
 * it picks the piece to work on (`select-workshop-gear`).
 */
export function renderSlotStripHtml(state, data, { action = 'inspect-equipped', activeUid = null, activeSlot = null, targetSlot = null } = {}) {
  const tiles = EQUIP_SLOTS.map((slot) => {
    const found = getEquippedGear(state, data, slot.eqKey);
    const active = activeSlot === slot.eqKey || Boolean(found && activeUid && found.gear.uid === activeUid);
    const cls = active ? 'active' : targetSlot === slot.eqKey ? 'is-target' : '';
    const attrs = `data-action="${action}" data-eq-slot="${slot.eqKey}" data-slot="${slot.filterKey}" aria-expanded="${active}"`;
    if (!found) {
      return `
        <button type="button" class="slot-tile is-empty ${cls}" ${attrs} ${action === 'inspect-equipped' ? '' : 'disabled'} aria-label="${slot.label} 빈 슬롯">
          <span class="slot-name">${slot.label}</span><span class="slot-plus mono">—</span><span class="slot-item">비어 있음</span>
        </button>`;
    }
    const { gear, db } = found;
    return `
      <button type="button" class="slot-tile ${getRarityBadgeClass(db.rarity)} ${cls}" ${attrs} data-gear-uid="${gear.uid}" aria-label="${slot.label} ${db.rarity} ${db.name} +${getEnhanceLevel(gear)}${gear.locked ? ' 잠김' : ''}${gear.fractured ? ' 균열' : ''}">
        ${gear.fractured ? '<i class="crack-dot"></i>' : ''}
        <span class="slot-name">${slot.label}</span>
        <span class="slot-plus mono">+${getEnhanceLevel(gear)}</span>
        <span class="slot-item">${getShortName(db.name, 7)}</span>
      </button>`;
  });
  return `<div class="slot-strip" role="group" aria-label="장착 장비 5슬롯">${tiles.join('')}</div>`;
}

/* ---------- Change against the worn piece ---------- */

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

/** Final stats with another piece in one slot. A view of a member cannot be spread, so it is wrapped. */
function statsWithSlot(me, data, eqKey, gearUid) {
  const equipped = { ...me.equipped, [eqKey]: gearUid };
  return getEffectiveStats(new Proxy(me, { get: (t, k) => (k === 'equipped' ? equipped : t[k]) }), data);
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
          <span>${label} 총</span><strong class="mono ${total < 0 ? 'is-minus' : ''}">${signed(total)}%</strong>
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
function getGearContribution(me, data, eqKey, gear, db) {
  const now = statsWithSlot(me, data, eqKey, gear.uid);
  const without = statsWithSlot(me, data, eqKey, null);
  const enhance = getEnhanceBonus(db, gear);
  const loadout = Object.values({...me.equipped, [eqKey]:gear.uid}).map(id => me.inventoryGear.find(g=>g.uid===id)).filter(Boolean);
  const traits = getGearTraitBonuses(db.slot, gear, data, bestAffixes(loadout,data));

  const stats = INSPECT_STATS.map(([key, label]) => {
    const total = now[key] - without[key];
    const base = (db.baseStats || db.stats)?.[key] || 0;
    const enh = enhance[key] || 0;
    const fracture = gear.fractured && key === 'def' ? -3 : 0;
    const level = traits.level[key] || 0;
    const quality = traits.quality[key] || 0;
    const affix = traits.affix[key] || 0;
    const other = total - base - level - quality - affix - enh - fracture;
    const parts = [
      base && `기본 ${signed(base)}`,
      level && `장비 레벨 ${signed(level)}`,
      quality && `품질 ${signed(quality)}`,
      affix && `수식어 ${signed(affix)}`,
      enh && `강화 ${signed(enh)}`,
      fracture && `균열 ${signed(fracture)}`,
      other && `각인·패시브 ${signed(other)}`,
    ].filter(Boolean);
    return { label, total, text: signed(total), parts };
  }).filter((s) => s.total !== 0 || s.parts.length > 0);

  return { stats, rates: getRateChanges(data, without, now) };
}

/** Final stat, speed and rate changes if this gear replaced whatever is in the slot now. */
export function getSwapDiff(me, data, eqKey, gearUid) {
  const now = getEffectiveStats(me, data);
  const next = statsWithSlot(me, data, eqKey, gearUid);
  const stats = INSPECT_STATS.map(([key, label]) => ({ label, total: next[key] - now[key] }));
  if (now.spd !== undefined) stats.push({ label: '속도', total: next.spd - now.spd });
  return { stats, rates: getRateChanges(data, now, next) };
}

const arrow = (n) => `${n > 0 ? '▲' : '▼'}${Math.abs(n)}`;

/** ▲ and ▼ totals. A rate that comes from one stat sits beside that stat, so it is never read as a second bonus. */
export function renderDeltaLineHtml({ stats, rates = [] }, { format = arrow, withRates = false } = {}) {
  const delta = (label, total, unit = '') => `<span class="${total > 0 ? 'delta-up' : 'delta-down'}">${label} ${format(total)}${unit}</span>`;
  const parts = stats.filter((s) => s.total !== 0).map((s) => delta(s.label, s.total));
  if (withRates) parts.push(...rates.map((r) => delta(r.label, r.total, '%')));
  return `<span class="delta-line">${parts.join('') || '<span class="delta-none">능력치 변화 없음</span>'}</span>`;
}

/** The slot `equipGear` will use for the selected member: same rule as src/engine/workshop.js. */
function getTargetSlot(state, db, preferredSlot) {
  if (db.slot !== 'acc') return EQUIP_SLOTS.find((slot) => slot.eqKey === db.slot);
  const key = ['acc1', 'acc2'].includes(preferredSlot) ? preferredSlot : heroView(state).equipped?.acc1 ? 'acc2' : 'acc1';
  return EQUIP_SLOTS.find((slot) => slot.eqKey === key);
}

/** The slot that a tapped, unequipped gear would replace. */
export function getGearTargetSlotKey(state, data, gear, preferredSlot = null) {
  return getTargetSlot(state, data.gearsById[gear.id], preferredSlot).eqKey;
}

/** ▲/▼ line of a bag row for the selected member. */
export function renderGearDeltaHtml(state, data, gear, preferredSlot = null) {
  return renderDeltaLineHtml(getSwapDiff(heroView(state), data, getGearTargetSlotKey(state, data, gear, preferredSlot), gear.uid));
}

/**
 * The button that puts a piece on the selected member. A piece the other member wears changes hands in town:
 * the two slots are exchanged in one step.
 */
export function renderEquipButtonHtml(state, data, gear, preferredSlot = null) {
  const me = heroView(state);
  const slot = getTargetSlot(state, data.gearsById[gear.id], preferredSlot);
  const owner = wornByOther(state, gear.uid);
  if (!canWear(me, gear)) return `<button type="button" class="pill-btn" disabled>Lv.${gear.reqLv} 필요</button>`;
  if (owner) {
    return `<button type="button" class="pill-btn" data-action="transfer-gear" data-gear-uid="${gear.uid}" data-eq-slot="${slot.eqKey}" ${state.inDungeon ? 'disabled' : ''}>${state.inDungeon ? '도시에서 교환' : '교환'}</button>`;
  }
  return `<button type="button" class="pill-btn accent" data-action="equip-gear" data-gear-uid="${gear.uid}">장착</button>`;
}

/** What a trade does to the member who wears the piece now: they get back what sits in the target slot. */
function renderTradeHtml(state, data, slot, owner) {
  const other = heroView(state, owner.hero);
  const mine = heroView(state).equipped[slot.eqKey] ?? null;
  return `
    <div class="notice">
      <span>${heroName(owner.hero)}의 변화</span>
      ${renderDeltaLineHtml(getSwapDiff(other, data, owner.slot, mine))}
    </div>`;
}

/* ---------- Gear detail card ---------- */

/** What the player needs right after a tap: is it better, and what is special about it. */
function renderGearSummaryHtml(state, data, gear, db, slot, isEquipped) {
  const me = heroView(state);
  const current = getEquippedGear(state, data, slot.eqKey);
  const owner = wornByOther(state, gear.uid);
  return `
    <div class="inspect-label">${isEquipped ? '이 장비로 오르는 능력치' : `지금 낀 ${current ? getShortName(current.db.name) : '빈 슬롯'}에서 바꾸면`}</div>
    ${isEquipped
      ? renderDeltaLineHtml(getGearContribution(me, data, slot.eqKey, gear, db), { format: signed, withRates: true })
      : renderDeltaLineHtml(getSwapDiff(me, data, slot.eqKey, gear.uid), { withRates: true })}
    ${owner ? renderTradeHtml(state, data, slot, owner) : ''}
    ${activeAffixes(gear, data).map((a) => `<div class="inspect-passive">${affixLabel(a, data)} · ${affixEffect(a, data)}</div>`).join('')}
    ${gear.affixes ? '<div class="muted">같은 수식어는 전신에서 최고 단계만 적용돼. 예비는 공방에서 교체해.</div>' : ''}
    ${db.passive ? `<div class="inspect-passive">✦ ${db.passive}</div>` : ''}`;
}

function renderGearStatsHtml(state, data, gear, db, slot) {
  const { stats, rates } = getGearContribution(heroView(state), data, slot.eqKey, gear, db);
  const statsHtml = stats
    .map((s) => `
      <div class="inspect-stat">
        <span>${s.label}</span><strong class="mono ${s.total < 0 ? 'is-minus' : ''}">${s.text}</strong>
        ${s.parts.length > 0 ? `<small>${s.parts.join(' · ')}</small>` : ''}
      </div>`)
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
    ${known.map((eng, i) => {
      const edb = describeEngraving(data, eng);
      const look = getEngravingLook(eng, edb);
      return `
        <details class="socket-more ${look.cls}" name="gear-engraving" ${i === 0 ? 'open' : ''}>
          <summary class="socket-row">${rTag(look.rarity)}<strong>${edb.name}</strong><span class="socket-opt">${edb.optDesc}</span></summary>
          <div class="socket-detail">${renderEngravingDetailHtml(state, data, eng)}</div>
        </details>`;
    }).join('')}
    ${empty > 0 ? `<div class="muted inspect-empty">빈 슬롯 ${empty}칸 · 공방에서 전승해 봐~</div>` : ''}`;
}

const INSPECT_TABS = Object.freeze(['summary', 'stats', 'engravings']);

/** Which part of the gear card is open. */
export function getInspectTab(state) {
  return INSPECT_TABS.includes(state.inspectTab) ? state.inspectTab : 'summary';
}

/** Engraving name, state, bonus, and (for a live curse) its penalty and overcome progress. */
export function renderEngravingDetailHtml(state, data, eng) {
  const edb = describeEngraving(data, eng);
  if (!edb) return '';
  const isCurse = isActiveCurse(eng, data);
  const sealed = isCurse && !isCursePenaltyActive(heroView(state), data, eng);
  const curse = isCurse
    ? `<div class="card-text">저주: ${sealed ? `<s>${edb.curseDesc}</s> (인장 반지로 봉인)` : edb.curseDesc}</div>
       <div class="card-text">${edb.forbidden ? '정화·극복·승급·봉인 불가 · 동시 2개까지' : `극복: ${edb.overcomeDesc} (${eng.progress || 0}/${edb.target})`}</div>`
    : `<div class="card-text">${edb.mutated && edb.curseDesc ? edb.curseDesc : '저주 페널티 없음'}</div>`;
  return `
    <div class="eng-detail">
      <div class="item-title">${rTag(getEngravingRarity(edb))}<strong>${edb.name}</strong>${renderEngravingStateBadgeHtml(eng, edb, { sealed })}</div>
      <div class="card-text">강화: ${edb.optDesc}${eng.state === 'purified' ? ' (정화 · 수치 효과 50%)' : ''}</div>
      ${curse}
    </div>`;
}

/** One card, three parts: summary first, the stat sources and the engravings only when asked for. */
function renderGearInspectHtml(state, data, gear, db, slot, isEquipped, preferredSlot) {
  const maxSlots = db.slots + (gear.extraSlots || 0);
  const enh = getEnhanceLevel(gear);
  const tab = getInspectTab(state);
  const tabs = [
    ['summary', '요약'],
    ['stats', '능력치 내역'],
    ['engravings', maxSlots > 0 ? `각인 ${gear.engravings.length}/${maxSlots}` : '각인 슬롯 없음'],
  ];
  const body = tab === 'stats'
    ? renderGearStatsHtml(state, data, gear, db, slot)
    : tab === 'engravings'
      ? renderGearEngravingsHtml(state, data, gear, maxSlots)
      : renderGearSummaryHtml(state, data, gear, db, slot, isEquipped);

  const lockBtn = `<button type="button" class="pill-btn lock-btn ${gear.locked ? 'is-locked' : ''}" data-action="toggle-gear-lock" data-gear-uid="${gear.uid}" aria-label="${gear.locked ? '분해 잠금 해제' : '분해되지 않게 잠금'}">${gear.locked ? `${icon('unlock')} 해제` : `${icon('lock')} 잠금`}</button>`;
  const workshopBtn = (sub, label) =>
    `<button type="button" class="pill-btn" data-action="open-facility" data-facility="workshop" data-sub="${sub}" data-slot="${slot.filterKey}" data-gear-uid="${gear.uid}">${label}</button>`;
  const owner = wornByOther(state, gear.uid);

  return renderInspectPanelHtml({
    id: isEquipped ? 'equip-inspect' : 'item-inspect',
    cls: getRarityBadgeClass(db.rarity),
    title: `
      ${rTag(db.rarity)}<strong>${db.name}</strong>
      ${enh > 0 ? `<b class="mono num-amber">+${enh}</b>` : ''}
      ${isEquipped ? '<span class="s-pill">장착중</span>' : owner ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>` : ''}
      ${gear.fractured ? `<span class="s-pill bad">${icon('fracture')}균열</span>` : ''}`,
    body: `
      <div class="seg-tabs" role="tablist">
        ${tabs.map(([key, label]) =>
          `<button type="button" role="tab" class="seg-tab ${key === tab ? 'active' : ''}" aria-selected="${key === tab}" data-action="inspect-tab" data-inspect-tab="${key}" ${key === 'engravings' && maxSlots === 0 ? 'disabled' : ''}>${label}</button>`).join('')}
      </div>
      <div class="muted">${slot.label} · ${getGearInfo(gear, data)}</div>
      ${body}`,
    actions: `
      ${isEquipped
        ? `<button type="button" class="pill-btn" data-action="unequip-gear" data-eq-slot="${slot.eqKey}">장착 해제</button>`
        : renderEquipButtonHtml(state, data, gear, preferredSlot)}
      ${db.slot === 'core' ? '' : workshopBtn('enhance', `${icon('enhance')} 강화`)}
      ${maxSlots > 0 ? workshopBtn('engrave', `${icon('engrave')} 각인`) : ''}
      ${lockBtn}`,
  });
}

/** Detail card for one equipped slot. Returns '' when no slot is open. */
export function renderEquippedInspectHtml(state, data, eqKey) {
  const slot = EQUIP_SLOTS.find((s) => s.eqKey === eqKey);
  if (!slot) return '';
  const found = getEquippedGear(state, data, eqKey);
  if (!found) {
    return `<div class="empty-row" id="equip-inspect">${slot.label} 비어 있음 · 아래 보유 장비에서 골라 봐~</div>`;
  }
  return renderGearInspectHtml(state, data, found.gear, found.db, slot, true, null);
}

/** Detail card for any gear in the bag. Gear that is not equipped is compared with the slot it would go to. */
export function renderBagGearInspectHtml(state, data, gear, preferredSlot = null) {
  const db = data.gearsById[gear.id];
  const eqKey = getEquippedSlotKey(state, gear.uid);
  if (eqKey) return renderEquippedInspectHtml(state, data, eqKey);
  return renderGearInspectHtml(state, data, gear, db, getTargetSlot(state, db, preferredSlot), false, preferredSlot);
}

/* ---------- Filters ---------- */

export function renderSlotFilterBarHtml(activeSlot, actionName, counts = {}) {
  const total = GEAR_SLOTS.reduce((sum, slot) => sum + (counts[slot.key] || 0), 0);
  const chips = [{ key: 'all', label: '전체', count: total }, ...GEAR_SLOTS.map((slot) => ({ ...slot, count: counts[slot.key] || 0 }))]
    .filter((c) => c.key !== 'core' || c.count > 0); // Nobody owns a core before the first one is made
  return `
    <div class="filter-chips slot-filter-bar" role="tablist" aria-label="장비 부위 필터">
      ${chips.map((c) => `
        <button type="button" class="chip-btn ${activeSlot === c.key ? 'active' : ''}" id="chip-${actionName}-${c.key}" data-action="${actionName}" data-slot="${c.key}" role="tab" aria-selected="${activeSlot === c.key}">${c.label} <span class="mono">${c.count}</span></button>`).join('')}
    </div>`;
}

export function countItemsBySlot(items, getSlotFn) {
  const counts = Object.fromEntries(GEAR_SLOTS.map((slot) => [slot.key, 0]));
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
    groups.push({ meta, items: items.filter((it) => getSlotFn(it) === meta.key) });
  }
  return groups;
}
