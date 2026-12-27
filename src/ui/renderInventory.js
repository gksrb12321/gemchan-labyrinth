/**
 * 배낭: one member at a time, [젬쨩 | 지피쨩] on top. Every tab is a list of rows with the frame and tag of its
 * grade; tapping a row (or a worn slot) opens the single detail card right under it.
 * 1) Gear: the five worn slots of the chosen member, then spare items with their ▲/▼ change and one equip button
 * 2) Engravings: curse and overcome progress
 * 3) Unidentified relics: pre-rolled grades, jump straight to the appraiser
 * 4) Consumables, materials and skill books: items with zero stock are not rendered
 * 5) Codex: the same screen as the city archive
 *
 * UI state: state.selectedInvItem ("gear:<uid>" | "eng:<uid>" | "relic:<uid>") and state.selectedEquippedSlot.
 * A key that belongs to another tab or no longer exists is ignored.
 */

import { getAppraisalCost, identifyRelic, isValidRarity } from '../engine/appraiser.js';
import { describeEngraving, recoveryRate } from '../engine/engravingEffects.js';
import { getEnhanceLevel, getGearInfo } from '../engine/gear.js';
import { normalizeInventoryLists } from '../engine/inventory.js';
import { healingMultiplier } from '../engine/state.js';
import { ENHANCE_TABLE } from '../engine/workshop.js';
import { renderSegTabsHtml } from './facility.js';
import {
  FLOOR_MATERIALS,
  ITEM_RARITY,
  SLOT_META_BY_KEY,
  countItemsBySlot,
  getEngravingLook,
  getEquippedSlotKey,
  getGearTargetSlotKey,
  getRarityBadgeClass,
  rTag,
  renderBagGearInspectHtml,
  renderEngravingDetailHtml,
  renderEquipButtonHtml,
  renderEquippedInspectHtml,
  renderGearDeltaHtml,
  renderInspectPanelHtml,
  renderItemRowHtml,
  renderKeepingScroll,
  renderSlotFilterBarHtml,
  renderSlotStripHtml,
  renderSocketDotsHtml,
  wornByOther,
} from './gearSlots.js';
import { heroName, heroView, renderHeroSwitchHtml } from './heroes.js';
import { icon } from './icons.js';
import { applyListControls, renderListControlsHtml } from './listControls.js';
import { renderCodexBodyHtml } from './renderCodex.js';

const BATTLE_ONLY = '<span class="s-pill">전투 중 사용</span>';

/** One button per living member. Shared supplies, but only one of them drinks. */
function useBtns(state, action, kind = '') {
  const members = state.party || [{ id: 'gemchan', hp: 1 }];
  return members.map((m) =>
    `<button type="button" class="pill-btn accent" data-action="${action}" data-hero="${m.id}" ${kind ? `data-mana-kind="${kind}"` : ''} ${m.hp > 0 ? '' : 'disabled'}>${heroName(m.id)}</button>`).join('');
}

function facilityBtn(label, facility, sub = '') {
  return `<button type="button" class="pill-btn" data-action="open-facility" data-facility="${facility}" data-sub="${sub}">${label}</button>`;
}

const TO_ENHANCE = facilityBtn('강화 ›', 'workshop', 'enhance');
const rowTarget = (key) => `data-action="inspect-item" data-inspect-key="${key}"`;

/* ---------- Gear ---------- */

function renderGearRow(state, data, gear, open) {
  const db = data.gearsById[gear.id];
  const enh = getEnhanceLevel(gear);
  const sockets = db.slots + (gear.extraSlots || 0);
  const owner = wornByOther(state, gear.uid);
  const pills = [
    owner ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>` : '',
    gear.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : '',
    gear.fractured ? '<span class="s-pill bad">균열</span>' : '',
  ].join('');
  const preferred = state.selectedEquippedSlot;
  return renderItemRowHtml({
    rarity: db.rarity,
    name: db.name,
    plus: enh > 0 ? `+${enh}` : '',
    pills,
    sub: `${SLOT_META_BY_KEY[db.slot].label} · ${getGearInfo(gear, data)}${sockets > 0 ? ` · ${renderSocketDotsHtml((gear.engravings || []).length, sockets)}` : ''}`,
    extra: renderGearDeltaHtml(state, data, gear, preferred),
    target: rowTarget(`gear:${gear.uid}`),
    label: `${db.rarity} ${db.name} +${enh} ${getGearInfo(gear, data)}${gear.fractured ? ' 균열' : ''}${gear.locked ? ' 잠김' : ''}`,
    side: renderEquipButtonHtml(state, data, gear, preferred),
    open,
  }) + (open ? renderBagGearInspectHtml(state, data, gear, preferred) : '');
}

function getGearTab(state, data, openKey, settings) {
  const activeSlot = state.gearSlotFilter || 'all';
  const validGear = state.inventoryGear.filter((g) => g?.uid && SLOT_META_BY_KEY[data.gearsById[g.id]?.slot]);
  const spare = validGear.filter((g) => !getEquippedSlotKey(state, g.uid));
  const filtered = applyListControls(spare, 'gear', settings, data);
  const getSlot = (g) => data.gearsById[g.id].slot;
  const shown = activeSlot === 'all' ? filtered : filtered.filter((g) => getSlot(g) === activeSlot);
  const inspected = shown.find((g) => `gear:${g.uid}` === openKey);
  const openSlot = state.selectedEquippedSlot;
  return {
    top: `
      ${renderSlotStripHtml(state, data, {
        activeSlot: inspected ? null : openSlot,
        targetSlot: inspected ? getGearTargetSlotKey(state, data, inspected, openSlot) : null,
      })}
      ${inspected ? '' : renderEquippedInspectHtml(state, data, openSlot)}`,
    filters: renderSlotFilterBarHtml(activeSlot, 'gear-slot-filter', countItemsBySlot(filtered, getSlot)),
    total: spare.length,
    rows: shown.map((g) => renderGearRow(state, data, g, g === inspected)),
    emptyText: '보유품이 없어. 새로 얻거나 장착 해제한 장비가 여기에 보여.',
  };
}

/* ---------- Engravings ---------- */

function getEngravingTab(state, data, openKey, settings) {
  const all = state.engravingsBag.filter((e) => e && data.engravingsById[e.id]);
  const bag = applyListControls(all, 'engravings', settings, data);
  const rows = bag.map((eng) => {
    const db = describeEngraving(data, eng);
    const look = getEngravingLook(eng, db);
    const open = `eng:${eng.uid}` === openKey;
    return renderItemRowHtml({
      rarity: look.rarity,
      name: db.name,
      pills: `<span class="s-pill ${look.tone}">${look.status}</span>${eng.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : ''}`,
      sub: db.optDesc,
      target: rowTarget(`eng:${eng.uid}`),
      label: `${db.name} ${look.status}`,
      side: facilityBtn('각인 ›', 'workshop', 'engrave'),
      open,
    }) + (open ? renderInspectPanelHtml({ cls: look.cls, title: '<strong>각인 상세</strong>', body: renderEngravingDetailHtml(state, data, eng) }) : '');
  });
  return { total: all.length, rows, emptyText: '보관함에 대기 중인 각인이 없어.' };
}

/* ---------- Unidentified relics ---------- */

const RELIC_KIND = Object.freeze({ gear: '장비', engraving: '각인 결정' });
const SLOT_NAMES = Object.freeze({ weapon: '무기', armor: '방어구', acc: '장신구' });

/** '보호', '위험' or '' (safe in town). */
function getRelicRisk(state, relic) {
  if (!relic.risky || !state.inDungeon) return '';
  return [state.expedition?.protectedUid, state.expedition?.protectedUid2].includes(relic.uid) ? '보호' : '위험';
}

function getRelicTab(state, openKey, settings, data) {
  const all = (state.unidentifiedRelics || []).filter(Boolean);
  const relics = applyListControls(all, 'relics', settings);
  const rows = relics.map((relic) => {
    const rarity = isValidRarity(relic.rolledRarity) ? relic.rolledRarity : null;
    const kind = RELIC_KIND[relic.kind] || '유물 보따리';
    const risk = getRelicRisk(state, relic);
    const slot = SLOT_NAMES[identifyRelic(state, data, relic)?.slot];
    const cost = getAppraisalCost(relic, state);
    const open = `relic:${relic.uid}` === openKey;
    const side = risk
      ? `<button type="button" class="pill-btn ${risk === '보호' ? 'accent' : ''}" data-action="protect-relic" data-relic-uid="${relic.uid}" aria-pressed="${risk === '보호'}">${icon('shield')} ${risk === '보호' ? '보호 중' : '보호'}</button>`
      : facilityBtn('감정 ›', 'appraiser', 'appraise');
    return renderItemRowHtml({
      rarity: rarity || '일반',
      name: `${rarity ? '' : '손상된 '}${slot || kind}`,
      pills: risk ? `<span class="s-pill ${risk === '보호' ? 'info' : 'bad'}">${risk}</span>` : '',
      sub: `${relic.floorId} 출토 · ${cost === null ? '손상되어 감정할 수 없어' : `감정료 ${cost}G`}`,
      target: rowTarget(`relic:${relic.uid}`),
      label: `${risk} ${relic.label} ${rarity || '손상'} ${relic.floorId}`.trim(),
      side,
      open,
    }) + (open
      ? renderInspectPanelHtml({
          cls: getRarityBadgeClass(rarity || '일반'),
          title: `<strong>미감정 유물</strong>${rarity ? rTag(rarity) : ''}${risk ? `<span class="s-pill ${risk === '보호' ? 'info' : 'bad'}">${risk}</span>` : ''}`,
          body: `<p class="card-text">${relic.label}</p><p class="card-text">${rarity ? '등급은 이미 정해져 있어. 감정하면 이름과 옵션이 드러나.' : '손상된 유물이라 감정할 수 없어.'}${risk === '위험' ? ' 보호하지 않은 최근 유물은 쓰러지면 잃어.' : ''}</p>`,
        })
      : '');
  });
  return { total: all.length, rows, emptyText: '미감정 유물이 없어. 전투·보물상자·도감 보상에서 파밍해 봐~' };
}

/* ---------- Consumables, materials and skill books ---------- */

function describeMaterial(key) {
  const level = Object.keys(ENHANCE_TABLE).find((lv) => ENHANCE_TABLE[lv].materials.includes(key));
  return level ? `층별 핵심 소재 · 장비 +${level} 돌파 성공 시 1개 사용` : '층별 핵심 소재';
}

/** Everything in stock, in display order. `key` is unique across supplies and books. */
function getOwnedItems(state, data) {
  // Engravings change how much each member recovers. Equal amounts are written once.
  const heal = (amount) => {
    const values = (state.party || [{ id: 'gemchan' }]).map(({ id }) =>
      [heroName(id), Math.round(amount * healingMultiplier(state) * recoveryRate(heroView(state, id), data))]);
    return values.every(([, n]) => n === values[0][1]) ? `HP +${values[0][1]}` : values.map(([name, n]) => `${name} HP +${n}`).join(' · ');
  };
  const stock = [
    { id: 'potion', count: state.potions, name: '회복 포션', desc: `${heal(35)} 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)`, action: useBtns(state, 'use-field-potion') },
    { id: 'antidote', count: state.antidotes, name: '연금 해독제', desc: '전투 중 한 명의 독·화상·냉기·기절·침묵 해제 (AP 1)', action: BATTLE_ONLY },
    { id: 'mana_potion', count: state.manaPotions, name: '초급 마력 회복 포션', desc: '즉시 MP +20 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useBtns(state, 'use-field-mana', 'mana_potion') },
    { id: 'ether_ampoule', count: state.etherAmpoules, name: '고농축 에테르 앰플', desc: '즉시 MP +38 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)', action: useBtns(state, 'use-field-mana', 'ether_ampoule') },
    { id: 'unstable_mana_drink', count: state.unstableManaDrinks, name: '불안정 마력 드링크', desc: '즉시 MP +30, 연산 게이지 +20, HP -6 (AP 0)', action: BATTLE_ONLY },
    { id: 'chant_elixir', count: state.chantElixirs, name: '영창 가속 엘릭서', desc: '3턴간 매 턴 시작 시 MP 자연 회복 +6 추가 (전투 중 AP 1)', action: BATTLE_ONLY },
    { id: 'stones', count: state.stones, name: '강화석', desc: '+6~+9 조율 재료 · 승리와 장비 분해로 획득', action: TO_ENHANCE },
    { id: 'metal', count: state.metal, name: '분해금속', desc: '장비 2개와 금속 4개로 승급 · 유물 연성에 금속 1개 · 장비 분해로 획득', action: facilityBtn('공방 ›', 'workshop') },
    { id: 'stabilizer', count: state.stabilizers, name: '강화 안정제', desc: '+6부터 균열 1회 방지 · 방지할 때만 소모', action: TO_ENHANCE },
    { id: 'suppressant', count: state.suppressants, name: '과부하 억제제', desc: '균열 장비 1개에 사용해 즉시 수리 (DEF -3 해제)', action: TO_ENHANCE },
    { id: 'catalyst', count: state.catalysts, name: '심연의 촉매', desc: '장비 각인 슬롯 +1 확장', action: facilityBtn('슬롯 확장 ›', 'workshop', 'expand') },
    ...[
      ['affixDust','수식어 가루','결정도 가루로 환산돼. 공방 장비 가공에서 품질 세공에 사용해.'],
      ['bookmarks','책갈피','도서관 스킬북 추적에서 제본 진도를 1승 채워.'],
      ['slotVouchers','상자 부위 지정권','던전의 등급 상자에서 장비 부위를 선택해.'],
      ['poisonVouchers','맹독 스킬북 지정권','던전의 등급 상자에서 맹독 스킬북을 지정해.'],
      ['upgradeVouchers','상자 승급권','던전의 등급 상자를 한 단계 올려.'],
    ].map(([id,name,desc])=>({id,name,desc,count:state[id],action:''})),
    ...FLOOR_MATERIALS.map((m) => ({
      ...m,
      id: m.key,
      count: state.materials?.[m.key],
      desc: describeMaterial(m.key),
      action: TO_ENHANCE,
    })),
  ]
    .filter((it) => (it.count || 0) > 0)
    .map((it) => ({ rarity: ITEM_RARITY[it.id], ...it, key: `item:${it.id}` }));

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
        name: `[${sk.name}] 스킬북`,
        rarity: sk.rarity,
        desc: [`AP ${sk.ap} · MP ${sk.mp}`, sk.desc, desc].filter(Boolean).join('<br>'),
        action: `<button type="button" class="pill-btn accent" data-action="use-skill-book" data-skill-id="${sk.id}" ${state.inDungeon || known ? 'disabled' : ''}>${known ? '습득 완료' : '익히기 · 무료'}</button>`,
      };
    });

  return [...stock, ...books];
}

function getConsumableTab(state, data, _openKey, settings) {
  const all = getOwnedItems(state, data);
  const rows = applyListControls(all, 'consumables', settings).map((it) => renderItemRowHtml({
    rarity: it.rarity,
    name: it.name,
    pills: `<span class="s-pill mono">×${it.count}</span>`,
    sub: it.desc,
    side: it.action,
    id: `item-${it.key.replace(':', '-')}`,
  }));
  return { total: all.length, rows, emptyText: '가진 소모품이 없어. 상점에서 챙겨 가~' };
}

/* ---------- Screen ---------- */

const TABS = Object.freeze([
  ['gear', '장비', getGearTab],
  ['engravings', '각인', getEngravingTab],
  ['relics', '유물', (state, data, openKey, settings) => getRelicTab(state, openKey, settings, data)],
  ['consumables', '소모·재료', getConsumableTab],
]);

export function renderInventoryView(container, state, data) {
  const codex = state.inventoryTab === 'codex';
  const [tab, , getTab] = TABS.find(([key]) => key === state.inventoryTab) || TABS[0];
  const relicCount = (state.unidentifiedRelics || []).length;
  const tabs = [...TABS.map(([key, label]) => [key, label, key === 'relics' && relicCount > 0 ? relicCount : undefined]), ['codex', '도감']];
  let body;
  if (codex) body = renderCodexBodyHtml(state, data);
  else {
    const settings = normalizeInventoryLists(state.inventoryLists)[tab];
    const view = getTab(state, data, state.selectedInvItem || null, settings);
    const emptyText = view.total ? '조건에 맞는 항목이 없어. 필터를 바꿔 봐~' : view.emptyText;
    body = `
      ${view.top || ''}
      ${renderListControlsHtml(tab, settings, view.rows.length, view.total)}
      ${view.filters || ''}
      <div class="list-col">${view.rows.join('') || `<div class="empty-row">${emptyText}</div>`}</div>`;
  }
  renderKeepingScroll(container, `
    <div class="page bag-screen" data-tab="${codex ? 'codex' : tab}">
      ${renderHeroSwitchHtml(state, data)}
      ${renderSegTabsHtml(tabs, codex ? 'codex' : tab, { action: 'inv-tab', key: 'inv-tab', label: '배낭 분류' })}
      ${body}
    </div>`);
}
