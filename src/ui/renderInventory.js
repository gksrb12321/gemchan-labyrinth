import { describeEngraving } from '../engine/engravingEffects.js';
import { recoveryRate } from '../engine/engravingEffects.js';
/**
 * Dedicated Inventory Screen (가방): one screen, no page scroll. Every tab is a 4-column grid of square cells,
 * and tapping a cell (or an equipped slot) opens the single inspect panel below the grid.
 * The gear panel starts with a short summary. Its other parts (state.inspectTab) take the place of the grid.
 * 1) Gear — worn items only in the four slots, spare items only in the filtered comparison grid
 * 2) Engravings — bag + curse/overcome progress
 * 3) Unidentified Relics — pre-rolled rarity colours, jump straight to Appraiser
 * 4) Consumables, materials and skill books — items with zero stock are not rendered
 *
 * UI state: state.selectedInvItem ("gear:<uid>" | "eng:<uid>" | "relic:<uid>" | "item:<id>" | "book:<skillId>")
 * and state.selectedEquippedSlot. A key that belongs to another tab or no longer exists is ignored.
 */

import { getAppraisalCost, identifyRelic, isValidRarity } from '../engine/appraiser.js';
import { getEnhanceLevel, getGearInfo, normalizeGearTraits } from '../engine/gear.js';
import { normalizeInventoryLists } from '../engine/inventory.js';
import { healingMultiplier } from '../engine/state.js';
import { ENHANCE_TABLE } from '../engine/workshop.js';
import {
  FLOOR_MATERIALS,
  SLOT_META_BY_KEY,
  countItemsBySlot,
  getEngravingLook,
  getEquippedSlotKey,
  getGearTargetSlotKey,
  getInspectTab,
  getRarityBadgeClass,
  getShortName,
  renderBagGearInspectHtml,
  renderEngravingDetailHtml,
  renderEquippedInspectHtml,
  renderEquippedPaperdollHtml,
  renderGridCellHtml,
  renderInspectPanelHtml,
  renderInvGridHtml,
  renderKeepingScroll,
  renderRelicMainHtml,
  renderSlotFilterBarHtml,
  renderSocketDotsHtml,
} from './gearSlots.js';
import { icon } from './icons.js';
import { applyListControls, renderListControlsHtml } from './listControls.js';

const USE_POTION =
  '<button type="button" class="btn btn-sm btn-primary" data-action="use-field-potion">사용</button>';
const BATTLE_ONLY = '<span class="inspect-note">전투 중에만 쓸 수 있어</span>';

function useManaBtn(kind) {
  return `<button type="button" class="btn btn-sm btn-primary" data-action="use-field-mana" data-mana-kind="${kind}">사용</button>`;
}

function facilityBtn(label, facility, sub, cls = 'btn-gold') {
  return `<button type="button" class="btn btn-sm ${cls}" data-action="open-facility" data-facility="${facility}" data-sub="${sub}">${label}</button>`;
}

const TO_ENHANCE = facilityBtn(`${icon('enhance')} 강화 공방 →`, 'workshop', 'enhance');

/* ---------- Gear ---------- */

function getGearTab(state, data, openKey, settings) {
  const activeSlot = state.gearSlotFilter || 'all';
  const validGear = state.inventoryGear.filter((g) => g?.uid && SLOT_META_BY_KEY[data.gearsById[g.id]?.slot]);
  const spare = validGear.filter(g=>!getEquippedSlotKey(state,g.uid) &&
    !state.party?.some(m=>Object.values(m.equipped).includes(g.uid)));
  const filtered = applyListControls(spare, 'gear', settings, data);
  const getSlot = (g) => data.gearsById[g.id].slot;
  const shown = activeSlot === 'all' ? filtered : filtered.filter((g) => getSlot(g) === activeSlot);

  const inspected = shown.find((g) => `gear:${g.uid}` === openKey);
  const openSlot = state.selectedEquippedSlot;

  const cells = shown.map((gear) => {
    const db = data.gearsById[gear.id];
    const enh = getEnhanceLevel(gear);
    const maxSlots = db.slots + (gear.extraSlots || 0);
    return renderGridCellHtml({
      key: `gear:${gear.uid}`,
      icon: `${SLOT_META_BY_KEY[db.slot].icon}${gear.fractured ? `<i class="cell-crack">${icon('fracture')}</i>` : ''}`,
      name: getShortName(db.name),
      label: `${db.rarity} ${db.name} +${enh} ${getGearInfo(gear, data)}${gear.fractured ? ' 균열' : ''}${gear.locked ? ' 잠김' : ''}`,
      tone: getRarityBadgeClass(db.rarity),
      mark: `Lv.${normalizeGearTraits(gear).level}`,
      badge: enh > 0 ? `+${enh}` : '',
      foot: maxSlots > 0 ? renderSocketDotsHtml((gear.engravings || []).length, maxSlots) : '',
      locked: gear.locked === true,
      open: gear === inspected,
    });
  });

  return {
    total: spare.length,
    top: `
      <strong class="worn-heading">착용품 <span>${validGear.filter(g=>getEquippedSlotKey(state,g.uid)).length}/4</span></strong>
      ${renderEquippedPaperdollHtml(state, data, {
        inspectedSlot: inspected ? null : openSlot,
        targetSlot: inspected ? getGearTargetSlotKey(state, data, inspected, openSlot) : null,
      })}
    `,
    slots: renderSlotFilterBarHtml(activeSlot, 'gear-slot-filter', countItemsBySlot(filtered, getSlot)),
    cells,
    label: '보유품',
    focused: Boolean(inspected || state.equipped[openSlot]) && getInspectTab(state) !== 'summary',
    emptyText: '보유품이 없어. 새로 얻거나 장착 해제한 장비가 여기에 보여.',
    panel: inspected
      ? renderBagGearInspectHtml(state, data, inspected, state.selectedEquippedSlot)
      : renderEquippedInspectHtml(state, data, openSlot),
  };
}

/* ---------- Engravings ---------- */

function getEngravingTab(state, data, openKey, settings) {
  const all = state.engravingsBag.filter((e) => e && data.engravingsById[e.id]);
  const bag = applyListControls(all, 'engravings', settings, data);
  const inspected = bag.find((e) => `eng:${e.uid}` === openKey);
  const cells = bag.map((eng) => {
    const db = describeEngraving(data,eng);
    const look = getEngravingLook(eng, db);
    return renderGridCellHtml({
      key: `eng:${eng.uid}`,
      icon: look.icon,
      name: getShortName(db.name),
      label: `${db.name} ${look.status}`,
      tone: look.tone,
      count: look.count,
      open: eng === inspected,
      locked: eng.locked,
      badge: db.label,
    });
  });

  let panel = '';
  if (inspected) {
    const db = describeEngraving(data,inspected);
    panel = renderInspectPanelHtml({
      tone: `tone-card ${getEngravingLook(inspected, db).tone}`,
      title: '<strong>각인 상세</strong>',
      body: renderEngravingDetailHtml(state, data, inspected),
      actions: facilityBtn(`${icon('engrave')} 각인 전승·정화 공방 →`, 'workshop', 'engrave', 'btn-primary'),
    });
  }
  return { total: all.length, cells, label: '각인 보관함', emptyText: '보관함에 대기 중인 각인이 없어.', panel };
}

/* ---------- Unidentified relics ---------- */

const RELIC_KIND = Object.freeze({
  gear: { icon: icon('sword'), label: '장비' },
  engraving: { icon: icon('engrave'), label: '각인 결정' },
});
const RELIC_BUNDLE = Object.freeze({ icon: icon('gift'), label: '유물 보따리' });

function getRelicTab(state, openKey, settings, data) {
  const all = (state.unidentifiedRelics || []).filter(Boolean);
  const relics = applyListControls(all, 'relics', settings);
  const inspected = relics.find((r) => `relic:${r.uid}` === openKey);
  const status = r => r.risky && state.inDungeon
    ? ([state.expedition?.protectedUid,state.expedition?.protectedUid2].includes(r.uid) ? '보호' : '위험') : '';
  const cells = relics.map((relic) => {
    const kind = RELIC_KIND[relic.kind] || RELIC_BUNDLE;
    const rarity = isValidRarity(relic.rolledRarity) ? relic.rolledRarity : '손상';
    return renderGridCellHtml({
      key: `relic:${relic.uid}`,
      icon: kind.icon,
      name: `${rarity} ${kind.label}`,
      label: `${status(relic)} ${relic.label} ${rarity} ${relic.floorId}`.trim(),
      tone: getRarityBadgeClass(relic.rolledRarity),
      badge: status(relic) || relic.floorId,
      locked: status(relic) === '보호',
      open: relic === inspected,
      extraClass: 'is-relic' + ({ 보호: ' is-guarded', 위험: ' is-risky' }[status(relic)] || ''),
    });
  });

  let panel = '';
  if (inspected) {
    const slot=({weapon:'무기',armor:'방어구',acc:'장신구'})[identifyRelic(state,data,inspected)?.slot];
    const cost = getAppraisalCost(inspected, state);
    const costText =
      cost === null ? '손상되어 감정할 수 없어' : `감정료 ${cost}G (보유 ${state.gold || 0}G)`;
    const kind = RELIC_KIND[inspected.kind] || RELIC_BUNDLE;
    panel = renderInspectPanelHtml({
      tone: `rarity-card ${getRarityBadgeClass(inspected.rolledRarity)}`,
      title: '<strong>미감정 유물' + '</strong>' + (status(inspected) ? ` <span class="badge ${status(inspected) === '보호' ? 'b-shield' : 'b-danger'}">${status(inspected)}</span>` : ''),
      body: renderRelicMainHtml(inspected, `${inspected.floorId} 출토 · ${slot || kind.label} · ${costText}`),
      actions: status(inspected)
        ? `<button type="button" class="btn btn-primary" data-action="protect-relic">${icon('shield')} ${status(inspected) === '보호' ? '보호 해제' : state.expedition.protectedUid && (state.expedition.protectedUid2 || state.townUpgrades?.appraiser < 3) ? '보호 대상 교체' : '유물 1개 보호'}</button>`
        : facilityBtn(`${icon('appraiser')} 감정소 →`, 'appraiser', 'appraise'),
    });
  }
  return {
    total: all.length,
    cells,
    label: '미감정 유물',
    emptyText: '미감정 유물이 없어. 몬스터·보라 상자·도감 보상에서 파밍해 봐~',
    panel,
  };
}

/* ---------- Consumables, materials and skill books ---------- */

function describeMaterial(key) {
  const level = Object.keys(ENHANCE_TABLE).find((lv) => ENHANCE_TABLE[lv].materials.includes(key));
  return level ? `층별 핵심 소재 · 장비 +${level} 돌파 성공 시 1개 사용` : '층별 핵심 소재';
}

/** Everything in stock, in display order. `key` is what state.selectedInvItem stores. */
function getOwnedItems(state, data) {
  let healMult = healingMultiplier(state);
  healMult *= recoveryRate(state,data);
  const combatMult = state.inDungeon && state.currentFloor === 'B7F' ? healMult * 0.6 : healMult;
  const stock = [
    { id: 'potion', count: state.potions, icon: icon('potion'), name: '회복 포션', tone: 'tone-emerald', desc: `HP +${Math.round(35 * healMult)} 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)`, action: USE_POTION },
    { id: 'antidote', count: state.antidotes, icon: icon('antidote'), name: '연금 해독제', tone: 'tone-emerald', desc: `전투 중 본인 독 전체 해제 + HP +${Math.round(12 * combatMult)}`, action: BATTLE_ONLY },
    { id: 'mana_potion', count: state.manaPotions, icon: icon('mana'), name: '초급 마력 회복 포션', short: '초급 마력 포션', tone: 'tone-teal', desc: '즉시 MP +20 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useManaBtn('mana_potion') },
    { id: 'ether_ampoule', count: state.etherAmpoules, icon: icon('ether'), name: '고농축 에테르 앰플', short: '에테르 앰플', tone: 'tone-teal', desc: '즉시 MP +38 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useManaBtn('ether_ampoule') },
    { id: 'unstable_mana_drink', count: state.unstableManaDrinks, icon: icon('spark'), name: '불안정 마력 드링크', tone: 'tone-curse', desc: '즉시 MP +30, 연산 게이지 +20, HP -6 (AP 0)', action: BATTLE_ONLY },
    { id: 'chant_elixir', count: state.chantElixirs, icon: icon('sparkle'), name: '영창 가속 엘릭서', tone: 'tone-gold', desc: '3턴간 매 턴 시작 시 MP 자연 회복 +6 추가 (전투 중 AP 1)', action: BATTLE_ONLY },
    { id: 'stones', count: state.stones, icon: icon('enhance'), name: '강화석', tone: 'tone-teal', desc: '+6~+9 조율 재료 · 승리와 장비 분해로 획득', action: TO_ENHANCE },
    { id: 'metal', count: state.metal, icon: icon('workshop'), name: '분해금속', tone: 'tone-teal', desc: '장비 2개와 금속 4개로 승급 · 유물 연성에 금속 1개 · 장비 분해로 획득', action: facilityBtn('공방 →','workshop') },
    { id: 'stabilizer', count: state.stabilizers, icon: icon('stabilizer'), name: '강화 안정제', tone: 'tone-teal', desc: '+6부터 균열 1회 방지 · 방지할 때만 소모', action: TO_ENHANCE },
    { id: 'suppressant', count: state.suppressants, icon: icon('suppressant'), name: '과부하 억제제', tone: 'tone-curse', desc: '균열 장비 1개에 사용해 즉시 수리 (DEF -3 해제)', action: TO_ENHANCE },
    { id: 'catalyst', count: state.catalysts, icon: icon('catalyst'), name: '심연의 촉매', tone: 'tone-teal is-glyph', desc: '장비 각인 슬롯 +1 확장', action: facilityBtn(`${icon('catalyst')} 슬롯 확장 공방 →`, 'workshop', 'expand') },
    ...[
      ['affixDust','수식어 가루','결정도 가루로 환산돼. 공방 장비 가공에서 품질 세공에 사용해.'],
      ['bookmarks','책갈피','도서관 스킬북 추적에서 제본 진도를 1승 채워.'],
      ['slotVouchers','상자 부위 지정권','던전의 등급 상자에서 장비 부위를 선택해.'],
      ['poisonVouchers','맹독 스킬북 지정권','던전의 등급 상자에서 맹독 스킬북을 지정해.'],
      ['upgradeVouchers','상자 승급권','던전의 등급 상자를 한 단계 올려.'],
    ].map(([id,name,desc])=>({id,name,desc,icon:icon('gift'),count:state[id],tone:'tone-teal',action:''})),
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
          ? '도시로 귀환하면 무료로 익힐 수 있어.'
          : '레벨·파편 제한 없이 무료로 익힐 수 있어.';
      return {
        key: `book:${sk.id}`,
        count: 1,
        icon: icon('skillbook'),
        name: `[${sk.name}] 스킬북`,
        short: sk.name,
        tone: getRarityBadgeClass(sk.rarity),
        rarity: sk.rarity,
        desc: [`${sk.rarity} · AP${sk.ap} · MP${sk.mp}`, sk.desc, desc].filter(Boolean).join('<br>'),
        action: `<button type="button" class="btn btn-sm btn-primary" data-action="use-skill-book" data-skill-id="${sk.id}" ${state.inDungeon || known ? 'disabled' : ''}>${known ? '습득 완료' : `${icon('skillbook')} 스킬북 익히기 · 무료`}</button>`,
      };
    });

  return [...stock, ...books];
}

function getConsumableTab(state, data, openKey, settings) {
  const all = getOwnedItems(state, data);
  const items = applyListControls(all, 'consumables', settings);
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
    total: all.length,
    cells,
    label: '소모품·재료·스킬북',
    emptyText: '가진 소모품이 없어. 상점에서 챙겨 가~',
    panel,
  };
}

/* ---------- Screen ---------- */

const TABS = Object.freeze([
  { key: 'gear', label: `${icon('sword')} 장비` },
  { key: 'engravings', label: `${icon('engrave')} 각인` },
  { key: 'relics', label: `${icon('relic')} 유물` },
  { key: 'consumables', label: `${icon('potion')} 소모·재료` },
]);

export function renderInventoryView(container, state, data) {
  const tab = TABS.some((t) => t.key === state.inventoryTab) ? state.inventoryTab : 'gear';
  const openKey = state.selectedInvItem || null;
  const relicCount = (state.unidentifiedRelics || []).length;
  const settings = normalizeInventoryLists(state.inventoryLists)[tab];

  const view =
    tab === 'gear'
      ? getGearTab(state, data, openKey, settings)
      : tab === 'engravings'
        ? getEngravingTab(state, data, openKey, settings)
        : tab === 'relics'
          ? getRelicTab(state, openKey, settings, data)
          : getConsumableTab(state, data, openKey, settings);

  const tabsHtml = TABS.map(
    (t) => `
      <button type="button" class="sub-tab-btn ${tab === t.key ? 'active' : ''}" role="tab" aria-selected="${tab === t.key}" id="inv-tab-${t.key}" data-action="inv-tab" data-inv-tab="${t.key}">${t.label}${t.key === 'relics' && relicCount > 0 ? `(${relicCount})` : ''}</button>
    `
  ).join('');

  // While the player reads the stat sources or engravings, the slots and the grid would only take room away.
  const emptyText = view.total ? '조건에 맞는 항목이 없어. 필터를 바꿔 봐~' : view.emptyText;
  const scrollKey = [tab, settings?.sort, settings?.filter, tab === 'gear' && state.gearSlotFilter].join('-');
  const listHtml = view.focused
    ? ''
    : `
      ${view.top || ''}
      ${renderListControlsHtml(tab, settings, view.cells.length, view.total)}
      ${view.slots || ''}
      <div class="inv-scroll" data-scroll-key="bag-${scrollKey}">
        ${view.cells.length > 0 ? '' : `<div class="muted inv-empty">${emptyText}</div>`}
        ${renderInvGridHtml(view.cells, view.label)}
      </div>
    `;
  renderKeepingScroll(
    container,
    `
    <div class="one-screen bag-screen ${view.focused ? 'is-focused' : ''}" data-tab="${tab}">
      <div class="sub-tabs" style="--tabs: 4;" role="tablist">${tabsHtml}</div>
      ${listHtml}
      ${view.panel}
    </div>
  `
  );
}
