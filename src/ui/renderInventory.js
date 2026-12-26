/**
 * Dedicated Inventory Screen (가방): one screen, no page scroll. Every tab is a 4-column grid of square cells,
 * and tapping a cell (or an equipped slot) opens the single inspect panel below the grid.
 * 1) Gear — 4 equipped slots + body-slot filter + grid; the panel compares unequipped gear with the slot
 * 2) Engravings — bag + curse/overcome progress
 * 3) Unidentified Relics — pre-rolled rarity colours, jump straight to Appraiser
 * 4) Consumables, materials and skill books — items with zero stock are not rendered
 *
 * UI state: state.selectedInvItem ("gear:<uid>" | "eng:<uid>" | "relic:<uid>" | "item:<id>" | "book:<skillId>")
 * and state.selectedEquippedSlot. A key that belongs to another tab or no longer exists is ignored.
 */

import { isCommonEngraving } from '../engine/state.js';
import { getAppraisalCost, isValidRarity } from '../engine/appraiser.js';
import { ENHANCE_TABLE } from '../engine/workshop.js';
import {
  SLOT_META_BY_KEY,
  countItemsBySlot,
  getEquippedSlotKey,
  getGearTargetSlotKey,
  getRarityBadgeClass,
  getShortName,
  groupItemsBySlot,
  renderBagGearInspectHtml,
  renderEngravingDetailHtml,
  renderEquippedInspectHtml,
  renderEquippedPaperdollHtml,
  renderGridCellHtml,
  renderInspectPanelHtml,
  renderInvGridHtml,
  renderRelicMainHtml,
  renderSlotFilterBarHtml,
  renderSocketDotsHtml,
} from './gearSlots.js';

const USE_POTION =
  '<button type="button" class="btn btn-sm btn-primary" data-action="use-field-potion">사용</button>';
const BATTLE_ONLY = '<span class="inspect-note">전투 중에만 쓸 수 있어</span>';

function useManaBtn(kind) {
  return `<button type="button" class="btn btn-sm btn-primary" data-action="use-field-mana" data-mana-kind="${kind}">사용</button>`;
}

function facilityBtn(label, facility, sub, cls = 'btn-gold') {
  return `<button type="button" class="btn btn-sm ${cls}" data-action="open-facility" data-facility="${facility}" data-sub="${sub}">${label}</button>`;
}

const TO_ENHANCE = facilityBtn('🔨 강화 공방 →', 'workshop', 'enhance');

/* ---------- Gear ---------- */

function getGearTab(state, data, openKey) {
  const activeSlot = state.gearSlotFilter || 'all';
  const validGear = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
  const getSlot = (g) => data.gearsById[g.id].slot;
  const shown = groupItemsBySlot(validGear, getSlot, activeSlot).flatMap((group) => group.items);

  const inspected = validGear.find((g) => `gear:${g.uid}` === openKey) || null;
  const openSlot = inspected ? getEquippedSlotKey(state, inspected.uid) : state.selectedEquippedSlot;
  const targetSlot =
    inspected && !openSlot
      ? getGearTargetSlotKey(state, data, inspected, state.selectedEquippedSlot)
      : null;

  const cells = shown.map((gear) => {
    const db = data.gearsById[gear.id];
    const eqKey = getEquippedSlotKey(state, gear.uid);
    const enh = Math.max(0, Math.trunc(Number(gear.enhance) || 0));
    const maxSlots = db.slots + (gear.extraSlots || 0);
    return renderGridCellHtml({
      key: `gear:${gear.uid}`,
      icon: `${SLOT_META_BY_KEY[db.slot].icon}${gear.fractured ? '<i class="cell-crack">⚠️</i>' : ''}`,
      name: getShortName(db.name),
      label: `${db.rarity} ${db.name} +${enh}${eqKey ? ' 장착중' : ''}${gear.fractured ? ' 균열' : ''}`,
      tone: getRarityBadgeClass(db.rarity),
      mark: eqKey ? 'E' : '',
      badge: enh > 0 ? `+${enh}` : '',
      foot: maxSlots > 0 ? renderSocketDotsHtml((gear.engravings || []).length, maxSlots) : '',
      open: gear === inspected,
      extraClass: eqKey ? 'is-equipped' : '',
    });
  });

  return {
    top: `
      ${renderEquippedPaperdollHtml(state, data, {
        inspectedSlot: inspected ? null : openSlot,
        targetSlot: targetSlot || (inspected ? openSlot : null),
      })}
      ${renderSlotFilterBarHtml(activeSlot, 'gear-slot-filter', countItemsBySlot(validGear, getSlot))}
    `,
    cells,
    label: '보유 장비',
    emptyText: '이 부위 장비가 없어. 던전 파밍·감정소·도감 보상으로 구해 봐~',
    panel: inspected
      ? renderBagGearInspectHtml(state, data, inspected, state.selectedEquippedSlot)
      : renderEquippedInspectHtml(state, data, openSlot),
  };
}

/* ---------- Engravings ---------- */

function getEngravingLook(eng, db) {
  if (db.mutated) return { icon: '★', tone: 'rarity-legendary is-glyph', status: '변이 완성' };
  if (isCommonEngraving(db)) return { icon: '✨', tone: 'rarity-uncommon', status: '기초' };
  if (eng.state === 'overcome') return { icon: '🌟', tone: 'tone-gold', status: '극복' };
  if (eng.state === 'purified') return { icon: '💧', tone: 'tone-teal', status: '정화' };
  return { icon: '💜', tone: 'tone-curse', status: '저주', count: `${eng.progress || 0}/${db.target}` };
}

function getEngravingTab(state, data, openKey) {
  const bag = state.engravingsBag.filter((e) => Boolean(data.engravingsById[e.id]));
  const inspected = bag.find((e) => `eng:${e.uid}` === openKey);
  const cells = bag.map((eng) => {
    const db = data.engravingsById[eng.id];
    const look = getEngravingLook(eng, db);
    return renderGridCellHtml({
      key: `eng:${eng.uid}`,
      icon: look.icon,
      name: getShortName(db.name),
      label: `${db.name} ${look.status}`,
      tone: look.tone,
      count: look.count,
      open: eng === inspected,
    });
  });

  let panel = '';
  if (inspected) {
    const db = data.engravingsById[inspected.id];
    panel = renderInspectPanelHtml({
      tone: `tone-card ${getEngravingLook(inspected, db).tone}`,
      title: '<strong>각인 상세</strong>',
      body: renderEngravingDetailHtml(state, data, inspected),
      actions: facilityBtn('💜 각인 전승·정화 공방 →', 'workshop', 'engrave', 'btn-primary'),
    });
  }
  return { cells, label: '각인 보관함', emptyText: '보관함에 대기 중인 각인이 없어.', panel };
}

/* ---------- Unidentified relics ---------- */

const RELIC_KIND = Object.freeze({
  gear: { icon: '⚔️', label: '장비' },
  engraving: { icon: '💜', label: '각인 결정' },
});
const RELIC_BUNDLE = Object.freeze({ icon: '🎁', label: '유물 보따리' });

function getRelicTab(state, openKey) {
  const relics = state.unidentifiedRelics || [];
  const inspected = relics.find((r) => `relic:${r.uid}` === openKey);
  const cells = relics.map((relic) => {
    const kind = RELIC_KIND[relic.kind] || RELIC_BUNDLE;
    const rarity = isValidRarity(relic.rolledRarity) ? relic.rolledRarity : '손상';
    return renderGridCellHtml({
      key: `relic:${relic.uid}`,
      icon: kind.icon,
      name: `${rarity} ${kind.label}`,
      label: `${relic.label} ${rarity} ${relic.floorId}`,
      tone: getRarityBadgeClass(relic.rolledRarity),
      badge: relic.floorId,
      open: relic === inspected,
      extraClass: 'is-relic',
    });
  });

  let panel = '';
  if (inspected) {
    const cost = getAppraisalCost(inspected);
    const costText =
      cost === null ? '손상되어 감정할 수 없어' : `감정료 ${cost}G (보유 ${state.gold || 0}G)`;
    const kind = RELIC_KIND[inspected.kind] || RELIC_BUNDLE;
    panel = renderInspectPanelHtml({
      tone: `rarity-card ${getRarityBadgeClass(inspected.rolledRarity)}`,
      title: '<strong>미감정 유물</strong>',
      body: renderRelicMainHtml(inspected, `${inspected.floorId} 출토 · ${kind.label} · ${costText}`),
      actions: facilityBtn('🔍 감정소 →', 'appraiser', 'appraise'),
    });
  }
  return {
    cells,
    label: '미감정 유물',
    emptyText: '미감정 유물이 없어. 몬스터·보라 상자·도감 보상에서 파밍해 봐~',
    panel,
  };
}

/* ---------- Consumables, materials and skill books ---------- */

const FLOOR_MATERIALS = Object.freeze([
  { key: 'spore_core', icon: '🌿', name: 'B2F 부식 포자핵', short: '부식 포자핵', tone: 'tone-emerald' },
  { key: 'power_coil', icon: '⚡', name: 'B3F 폭주 동력 코일', short: '동력 코일', tone: 'tone-gold' },
  { key: 'frost_prism', icon: '❄️', name: 'B4F 영구동토 프리즘', short: '동토 프리즘', tone: 'tone-teal' },
  { key: 'gravity_lens', icon: '🪐', name: 'B5F 뒤틀린 중력 렌즈', short: '중력 렌즈', tone: 'tone-curse' },
  { key: 'memory_drop', icon: '💧', name: 'B6F 침수 기억의 물방울', short: '기억의 물방울', tone: 'tone-teal' },
  { key: 'ash_ember', icon: '🔥', name: 'B7F 소각로 잔불핵', short: '잔불핵', tone: 'tone-gold' },
  { key: 'silent_chime', icon: '🔕', name: 'B8F 무음의 결계 종편', short: '결계 종편', tone: 'tone-gold' },
  { key: 'golden_scale', icon: '⚖️', name: 'B9F 황금 심판 천칭', short: '심판 천칭', tone: 'tone-gold' },
  { key: 'debug_fragment', icon: '🧬', name: 'B10F 디버그 코어 조각', short: '코어 조각', tone: 'tone-curse' },
  { key: 'eternal_shard', icon: '🌌', name: 'EX 영원 균열 파편', short: '균열 파편', tone: 'tone-teal' },
]);

function describeMaterial(key) {
  const level = Object.keys(ENHANCE_TABLE).find((lv) => ENHANCE_TABLE[lv].materials.includes(key));
  return level ? `층별 핵심 소재 · 장비 +${level} 강화에 1개 사용` : '층별 핵심 소재';
}

/** Everything in stock, in display order. `key` is what state.selectedInvItem stores. */
function getOwnedItems(state, data) {
  const stock = [
    { id: 'potion', count: state.potions, icon: '🧪', name: '회복 포션', tone: 'tone-emerald', desc: 'HP +35 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: USE_POTION },
    { id: 'antidote', count: state.antidotes, icon: '🍵', name: '연금 해독제', tone: 'tone-emerald', desc: '전투 중 본인 독 전체 해제 + HP +12', action: BATTLE_ONLY },
    { id: 'mana_potion', count: state.manaPotions, icon: '💧', name: '초급 마력 회복 포션', short: '초급 마력 포션', tone: 'tone-teal', desc: '즉시 MP +20 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useManaBtn('mana_potion') },
    { id: 'ether_ampoule', count: state.etherAmpoules, icon: '💉', name: '고농축 에테르 앰플', short: '에테르 앰플', tone: 'tone-teal', desc: '즉시 MP +38 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useManaBtn('ether_ampoule') },
    { id: 'unstable_mana_drink', count: state.unstableManaDrinks, icon: '🥤', name: '불안정 마력 드링크', tone: 'tone-curse', desc: '즉시 MP +30, 연산 게이지 +20, HP -6 (AP 0)', action: BATTLE_ONLY },
    { id: 'chant_elixir', count: state.chantElixirs, icon: '⚗️', name: '영창 가속 엘릭서', tone: 'tone-gold', desc: '3턴간 매 턴 시작 시 MP 자연 회복 +6 추가 (전투 중 AP 1)', action: BATTLE_ONLY },
    { id: 'stabilizer', count: state.stabilizers, icon: '🧲', name: '강화 안정제', tone: 'tone-teal', desc: '+7~+10 술식 조율 시 하락 방지 (결과 무관 1개 소모)', action: TO_ENHANCE },
    { id: 'suppressant', count: state.suppressants, icon: '🧯', name: '과부하 억제제', tone: 'tone-curse', desc: '균열 장비 1개에 사용해 즉시 수리 (DEF -3 해제)', action: TO_ENHANCE },
    { id: 'catalyst', count: state.catalysts, icon: '❖', name: '심연의 촉매', tone: 'tone-teal is-glyph', desc: '장비 각인 슬롯 +1 확장 · +6 이상 조율 재료', action: facilityBtn('❖ 슬롯 확장 공방 →', 'workshop', 'expand') },
    ...FLOOR_MATERIALS.map((m) => ({
      ...m,
      id: m.key,
      count: state.materials?.[m.key],
      desc: describeMaterial(m.key),
      action: TO_ENHANCE,
    })),
  ]
    .filter((it) => (it.count || 0) > 0)
    .map((it) => ({ ...it, key: `item:${it.id}` }));

  const books = (state.skillBooks || [])
    .map((id) => data.skillsById?.[id])
    .filter(Boolean)
    .map((sk) => {
      const known = state.unlockedSkills.includes(sk.id);
      const desc = known
        ? '이미 익힌 술식이야.'
        : state.inDungeon
          ? '도시로 귀환하면 바로 익힐 수 있어.'
          : '레벨·파편 제한 없이 바로 해금돼.';
      return {
        key: `book:${sk.id}`,
        count: 1,
        icon: '📘',
        name: `[${sk.name}] 스킬북`,
        short: sk.name,
        tone: 'rarity-rare',
        desc: [sk.desc, desc].filter(Boolean).join('<br>'),
        action: `<button type="button" class="btn btn-sm btn-primary" data-action="use-skill-book" data-skill-id="${sk.id}" ${state.inDungeon || known ? 'disabled' : ''}>${known ? '습득 완료' : '📘 스킬북 익히기'}</button>`,
      };
    });

  return [...stock, ...books];
}

function getConsumableTab(state, data, openKey) {
  const items = getOwnedItems(state, data);
  const inspected = items.find((it) => it.key === openKey);
  const cells = items.map((it) =>
    renderGridCellHtml({
      key: it.key,
      icon: it.icon,
      name: it.short || it.name,
      label: `${it.name} ${it.count}개`,
      tone: it.tone,
      count: `×${it.count}`,
      open: it === inspected,
    })
  );
  const panel = inspected
    ? renderInspectPanelHtml({
        tone: `tone-card ${inspected.tone}`,
        title: `<span aria-hidden="true">${inspected.icon}</span> <strong>${inspected.name}</strong> <span class="badge mono">×${inspected.count}</span>`,
        body: `<div class="inspect-text">${inspected.desc}</div>`,
        actions: inspected.action,
      })
    : '';
  return {
    cells,
    label: '소모품·재료·스킬북',
    emptyText: '가진 소모품이 없어. 상점에서 챙겨 가~',
    panel,
  };
}

/* ---------- Screen ---------- */

const TABS = Object.freeze([
  { key: 'gear', label: '⚔️ 장비' },
  { key: 'engravings', label: '💜 각인' },
  { key: 'relics', label: '❓ 유물' },
  { key: 'consumables', label: '🧪 소모·재료' },
]);

export function renderInventoryView(container, state, data) {
  const tab = TABS.some((t) => t.key === state.inventoryTab) ? state.inventoryTab : 'gear';
  const openKey = state.selectedInvItem || null;
  const relicCount = (state.unidentifiedRelics || []).length;

  const view =
    tab === 'gear'
      ? getGearTab(state, data, openKey)
      : tab === 'engravings'
        ? getEngravingTab(state, data, openKey)
        : tab === 'relics'
          ? getRelicTab(state, openKey)
          : getConsumableTab(state, data, openKey);

  const tabsHtml = TABS.map(
    (t) => `
      <button type="button" class="sub-tab-btn ${tab === t.key ? 'active' : ''}" id="inv-tab-${t.key}" data-action="inv-tab" data-inv-tab="${t.key}">${t.label}${t.key === 'relics' && relicCount > 0 ? `(${relicCount})` : ''}</button>
    `
  ).join('');

  // Rendering replaces the grid, so a long bag would jump back to the top on every tap.
  const oldScreen = container.querySelector?.('.bag-screen');
  const oldTop = oldScreen?.dataset.tab === tab ? oldScreen.querySelector('.inv-scroll').scrollTop : 0;

  container.innerHTML = `
    <div class="one-screen bag-screen" data-tab="${tab}">
      <div class="sub-tabs" style="--tabs: 4;" role="tablist">${tabsHtml}</div>
      ${view.top || ''}
      <div class="inv-scroll">
        ${view.cells.length > 0 ? '' : `<div class="muted inv-empty">${view.emptyText}</div>`}
        ${renderInvGridHtml(view.cells, view.label)}
      </div>
      ${view.panel}
    </div>
  `;

  const scroller = container.querySelector?.('.inv-scroll');
  if (!scroller) return;
  scroller.scrollTop = oldTop;
  // The open panel makes the grid shorter: keep the tapped cell in sight.
  const cell = scroller.querySelector('.inv-cell.is-open');
  if (!cell) return;
  const frame = scroller.getBoundingClientRect();
  const box = cell.getBoundingClientRect();
  if (box.bottom > frame.bottom) scroller.scrollTop += box.bottom - frame.bottom + 4;
  else if (box.top < frame.top) scroller.scrollTop -= frame.top - box.top + 4;
}
