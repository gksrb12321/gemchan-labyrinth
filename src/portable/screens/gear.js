import { describeEngraving } from '../../engine/engravingEffects.js';
import {
  activeAffixes,
  affixEffect,
  affixLabel,
  canWear,
  getEnhanceLevel,
  getGearInfo,
} from '../../engine/gear.js';
import { gearCombatPreview, gearStats, getEffectiveStats } from '../../engine/stage10.js';
import { isActiveCurse, isCursePenaltyActive } from '../../engine/state.js';
import { icon } from '../../ui/icons.js';
import { comparisonSlot, gearContribution, replacementDelta, resolveSlot } from '../api/gear.js';
import { heroName, heroView, selectedHero } from '../api/heroes.js';
import { STAT_NAMES, statText } from '../components/costs.js';
import { inspectPanel, signed } from '../components/markup.js';
import {
  engravingLook,
  engravingRarity,
  engravingStatus,
  rarityClass,
  rarityTag,
  shortName,
} from '../components/rarity.js';
import { EQUIPMENT_SLOTS, equippedSlot, otherOwner, slotItem } from '../components/slots.js';
import { setStatus } from './sets.js';
import { statPercent } from './stats.js';

function gearOutcomes(before, after, worn) {
  // Use final values, including engravings, the active hero's passives, speed
  // rounding and caps. No separate extrapolation of the gain from AGI or CALC.
  const rows = [
    ['critChance', '치명타율', 'calc', statPercent],
    ['spd', '속도', 'agi', String],
    ['dodgeChance', '회피율', 'agi', statPercent],
  ].filter(
    ([key, , stat]) => after[key] != null && (before[stat] !== after[stat] || before[key] !== after[key])
  );
  if (!rows.length) {
    return '';
  }
  const relations = [];
  if (before.calc !== after.calc) {
    relations.push('연산 → 치명타율');
  }
  if (before.agi !== after.agi) {
    relations.push('민첩 → 속도·회피율');
  }
  return `<section class="gear-outcomes">
    <div class="gear-result-heading"><b>전투 수치</b><span>${worn ? '해제 시 → 착용 중' : '현재 → 장착 후'}</span></div>
    ${rows
      .map(([key, label, , format]) => {
        const oldValue = format(before[key]);
        const newValue = format(after[key]);
        return `<div class="gear-outcome"><span>${label}</span><span class="mono">${oldValue === newValue ? `${oldValue} 유지` : `${oldValue} → <b>${newValue}</b>`}</span></div>`;
      })
      .join('')}
    <small>${[...relations, '각인·패시브 반영'].join(' / ')}</small>
  </section>`;
}
const deltaArrow = change => `${change > 0 ? '▲' : '▼'}${Math.abs(change)}`;
function renderGearDelta({ stats }, { format = deltaArrow } = {}) {
  const rows = stats
    .filter(row => row.total !== 0)
    .map(
      ({ label, total }) =>
        `<span class="${total > 0 ? 'delta-up' : 'delta-down'}">${label} ${format(total)}</span>`
    );
  return `<span class="delta-line">${rows.join('') || '<span class="delta-none">기본 능력치 동일</span>'}</span>`;
}

export function gearRowDelta(state, data, item, preferredSlot = null) {
  return renderGearDelta(
    replacementDelta(heroView(state), data, comparisonSlot(state, data, item, preferredSlot), item.uid)
  );
}

export function equipButton(state, data, item, preferredSlot = null) {
  const view = heroView(state);
  const slot = resolveSlot(state, data.gearsById[item.id], preferredSlot);
  const owner = otherOwner(state, item.uid);
  return canWear(view, item)
    ? owner
      ? `<button type="button" class="pill-btn" data-action="transfer-gear" data-gear-uid="${item.uid}" data-eq-slot="${slot.eqKey}" ${state.inDungeon ? 'disabled' : ''}>${state.inDungeon ? '도시에서 교환' : '교환'}</button>`
      : `<button type="button" class="pill-btn accent" data-action="equip-gear" data-gear-uid="${item.uid}">장착</button>`
    : `<button type="button" class="pill-btn" disabled>Lv.${item.reqLv} 필요</button>`;
}

function transferDelta(state, data, slot, owner) {
  const otherView = heroView(state, owner.hero);
  const currentUid = heroView(state).equipped[slot.eqKey] ?? null;
  return `
    <div class="notice">
      <span>${heroName(owner.hero)}의 변화</span>
      ${renderGearDelta(replacementDelta(otherView, data, owner.slot, currentUid))}
    </div>`;
}

function growthRow(label, from, to, loss = false) {
  const diff = to - from;
  const tone = (loss ? diff < 0 : diff > 0) ? 'num-emerald' : 'num-crimson';
  return `<div class="growth-row"><span>${label}</span>
    <span class="mono">${from} → <b>${to}</b> <strong class="${tone}">${signed(diff)}</strong></span></div>`;
}

function combatChange(state, data, item, slot, upgrade = false) {
  const forecast = gearCombatPreview(state, data, selectedHero(state), slot, item, upgrade);
  if (!forecast.rows.length) {
    return '';
  }
  const label = upgrade
    ? forecast.worn
      ? '강화 후'
      : '착용 가정'
    : forecast.worn
      ? '해제 시 → 현재'
      : '현재 → 장착 후';
  const lines = forecast.rows.map(row => growthRow(row.label, row.before, row.after, row.kind === 'loss'));
  return `<section class="growth-combat">
    <div class="growth-row"><span>${heroName(forecast.hero)} · 기본 위력</span><span>${label}</span></div>
    ${lines.join('')}
    <small>공격은 적 방어 적용 전 · 방벽은 자신 기준</small>
  </section>`;
}

export function upgradeChange(item, state, data, quote) {
  const db = data.gearsById[item.id];
  const current = gearStats(db, item);
  const next = gearStats(db, {
    ...item,
    enhance: quote.targetLevel,
  });
  const stats = STAT_NAMES.filter(([key]) => current[key] !== next[key]).map(([key, label]) =>
    growthRow(key === 'maxHp' || key === 'maxMp' ? '최대 ' + label : label, current[key], next[key])
  );
  const milestone = Math.ceil(quote.targetLevel / 5) * 5;
  const bonus = db.growth.milestone;
  const milestoneText = milestone === quote.targetLevel ? '이번 강화에 포함' : '추가';
  const slot = resolveSlot(state, db, state.selectedEquippedSlot).eqKey;
  return `<div class="growth-panel">
    <div class="growth-row"><b class="mono">+${quote.currentLevel} → +${quote.targetLevel}</b>
      <span>장비 자체 수치 · 수식어 제외</span></div>
    ${stats.join('')}
    ${milestone <= 20 ? `<div class="growth-boost">+${milestone} 달성 · ${statText(bonus)} ${milestoneText}</div>` : ''}
    ${combatChange(state, data, item, slot, true)}
  </div>`;
}

function corePassives(current, next, worn) {
  if (next.slot !== 'core') {
    return next.passive ? `<div class="inspect-passive">${next.passive}</div>` : '';
  }
  const loses = !worn && current?.id !== next.id && current?.passive;
  return `${loses ? `<div class="muted">해제 · ${current.passive}</div>` : ''}
    ${next.passive ? `<div class="inspect-passive">${worn ? '착용 중' : '장착 시'} · ${next.passive}</div>` : ''}`;
}

function gearSummary(state, data, item, definition, slot, worn) {
  const view = heroView(state);
  const current = slotItem(state, data, slot.eqKey);
  const owner = otherOwner(state, item.uid);
  return `
    <div class="inspect-label">${worn ? '장비 효과 · 빈 슬롯 기준' : current ? `${shortName(current.db.name)}에서 교체 시` : '빈 슬롯에 장착 시'}</div>
    ${
      worn
        ? renderGearDelta(gearContribution(view, data, slot.eqKey, item, definition), {
            format: signed,
          })
        : renderGearDelta(replacementDelta(view, data, slot.eqKey, item.uid))
    }
    ${owner ? transferDelta(state, data, slot, owner) : ''}${combatChange(state, data, item, slot.eqKey)}
    ${corePassives(current?.db, definition, worn)}${setStatus(state, data, item, slot)}`;
}
function gearDetails(state, data, item, definition, slot) {
  const hero = heroView(state);
  const worn = hero.equipped[slot.eqKey] === item.uid;
  const { stats, empty, equipped } = gearContribution(hero, data, slot.eqKey, item, definition);
  const affixes = activeAffixes(item, data);
  const direct = stats
    .map(
      ({ label, total, text, parts }) => `<div class="inspect-stat">
      <span>${label}</span><strong class="mono ${total < 0 ? 'is-minus' : ''}">${text}</strong>
      ${parts.length ? `<small>${parts.join(' · ')}</small>` : ''}
    </div>`
    )
    .join('');
  return `${direct ? `<div class="inspect-label">장비 효과 · 빈 슬롯 기준</div><div class="inspect-stats">${direct}</div>` : '<div class="muted">기본 능력치 변화 없음</div>'}
    ${gearOutcomes(worn ? empty : getEffectiveStats(hero, data), equipped, worn)}
    ${
      affixes.length
        ? `<details class="gear-affixes">
      <summary>수식어별 효과</summary>
      ${affixes.map(affix => `<div>${affixLabel(affix, data)} · ${affixEffect(affix, data)}</div>`).join('')}
      <small>같은 수식어는 장착 장비 중 최고 단계만 적용돼. 적용된 값은 위 장비 효과에 포함돼.</small>
    </details>`
        : ''
    }`;
}

function gearEngravings(state, data, item, capacity) {
  const empty = capacity - item.engravings.length;
  return `
    ${item.engravings
      .filter(piece => data.engravingsById[piece.id])
      .map((piece, index) => {
        const definition = describeEngraving(data, piece);
        const status = engravingLook(piece, definition);
        return `
        <details class="socket-more ${status.cls}" name="gear-engraving" ${index === 0 ? 'open' : ''}>
          <summary class="socket-row">${rarityTag(status.rarity)}<strong>${definition.name}</strong><span class="socket-opt">${definition.optDesc}</span></summary>
          <div class="socket-detail">${engravingDetails(state, data, piece)}</div>
        </details>`;
      })
      .join('')}
    ${empty > 0 ? `<div class="muted inspect-empty">빈 슬롯 ${empty}칸 · 공방에서 전승해 봐~</div>` : ''}`;
}

const INSPECT_TABS = Object.freeze(['summary', 'stats', 'engravings']);

function inspectTab(state) {
  return INSPECT_TABS.includes(state.inspectTab) ? state.inspectTab : 'summary';
}

export function engravingDetails(state, data, engraving) {
  const definition = describeEngraving(data, engraving);
  if (!definition) {
    return '';
  }
  const cursed = isActiveCurse(engraving, data);
  const sealed = cursed && !isCursePenaltyActive(heroView(state), data, engraving);
  const curseInfo = cursed
    ? `<div class="card-text">저주: ${sealed ? `<s>${definition.curseDesc}</s> (인장 반지로 봉인)` : definition.curseDesc}</div>
       <div class="card-text">${definition.forbidden ? '정화·극복·승급·봉인 불가 · 동시 2개까지' : `극복: ${definition.overcomeDesc} (${engraving.progress || 0}/${definition.target})`}</div>`
    : `<div class="card-text">${definition.mutated && definition.curseDesc ? definition.curseDesc : '저주 페널티 없음'}</div>`;
  return `
    <div class="eng-detail">
      <div class="item-title">${rarityTag(engravingRarity(definition))}<strong>${definition.name}</strong>${engravingStatus(
        engraving,
        definition,
        {
          sealed,
        }
      )}</div>
      <div class="card-text">강화: ${definition.optDesc}${engraving.state === 'purified' ? ' (정화 · 수치 효과 50%)' : ''}</div>
      ${curseInfo}
    </div>`;
}

function inspectGearCard(state, data, item, definition, slot, worn, preferredSlot) {
  const capacity = definition.slots + (item.extraSlots || 0);
  const enhanceLevel = getEnhanceLevel(item);
  const activeTab = inspectTab(state);
  const tabs = [
    ['summary', '요약'],
    ['stats', '능력치 내역'],
    ['engravings', capacity > 0 ? `각인 ${item.engravings.length}/${capacity}` : '각인 슬롯 없음'],
  ];
  const content =
    activeTab === 'stats'
      ? gearDetails(state, data, item, definition, slot)
      : activeTab === 'engravings'
        ? gearEngravings(state, data, item, capacity)
        : gearSummary(state, data, item, definition, slot, worn);
  const lockButton = `<button type="button" class="pill-btn lock-btn ${item.locked ? 'is-locked' : ''}" data-action="toggle-gear-lock" data-gear-uid="${item.uid}" aria-label="${item.locked ? '분해 잠금 해제' : '분해되지 않게 잠금'}">${item.locked ? `${icon('unlock')} 해제` : `${icon('lock')} 잠금`}</button>`;
  const workshopButton = (section, label) =>
    `<button type="button" class="pill-btn" data-action="open-facility" data-facility="workshop" data-sub="${section}" data-slot="${slot.filterKey}" data-gear-uid="${item.uid}">${label}</button>`;
  const owner = otherOwner(state, item.uid);
  return inspectPanel({
    id: worn ? 'equip-inspect' : 'item-inspect',
    cls: rarityClass(definition.rarity),
    title: `
      ${rarityTag(definition.rarity)}<strong>${definition.name}</strong>
      ${enhanceLevel > 0 ? `<b class="mono num-amber">+${enhanceLevel}</b>` : ''}
      ${worn ? '<span class="s-pill">장착중</span>' : owner ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>` : ''}
      ${item.fractured ? `<span class="s-pill bad">${icon('fracture')}균열</span>` : ''}`,
    body: `
      <div class="seg-tabs" role="tablist">
        ${tabs.map(([key, label]) => `<button type="button" role="tab" class="seg-tab ${key === activeTab ? 'active' : ''}" aria-selected="${key === activeTab}" data-action="inspect-tab" data-inspect-tab="${key}" ${key === 'engravings' && capacity === 0 ? 'disabled' : ''}>${label}</button>`).join('')}
      </div>
      <div class="muted">${slot.label} · ${getGearInfo(item, data)}</div>
      ${content}`,
    actions: `
      ${worn ? `<button type="button" class="pill-btn" data-action="unequip-gear" data-eq-slot="${slot.eqKey}">장착 해제</button>` : equipButton(state, data, item, preferredSlot)}
      ${definition.slot === 'core' ? '' : workshopButton('enhance', `${icon('enhance')} 강화`)}
      ${capacity > 0 ? workshopButton('engrave', `${icon('engrave')} 각인`) : ''}
      ${lockButton}`,
  });
}

export function inspectEquipped(state, data, slotKey) {
  const slot = EQUIPMENT_SLOTS.find(entry => entry.eqKey === slotKey);
  if (!slot) {
    return '';
  }
  const equipped = slotItem(state, data, slotKey);
  return equipped
    ? inspectGearCard(state, data, equipped.gear, equipped.db, slot, true, null)
    : `<div class="empty-row" id="equip-inspect">${slot.label} 비어 있음 · 아래 보유 장비에서 골라 봐~</div>`;
}

export function inspectGear(state, data, item, preferredSlot = null) {
  const definition = data.gearsById[item.id];
  const wornSlot = equippedSlot(state, item.uid);
  return wornSlot
    ? inspectEquipped(state, data, wornSlot)
    : inspectGearCard(
        state,
        data,
        item,
        definition,
        resolveSlot(state, definition, preferredSlot),
        false,
        preferredSlot
      );
}
