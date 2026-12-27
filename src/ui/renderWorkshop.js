/**
 * 공방: [젬쨩 | 지피쨩] on top, the five worn slots of that member, then 강화 / 각인 / 합성.
 * state.workshopSubView picks the bench: 'enhance' | 'engrave' and 'expand' (slot +1) | 'mutate' (engraving
 * alchemy), 'craft' (relic of one body slot) and 'core'. Gear fusion opens its own sheet.
 *
 * state.selectedWorkshopGearUid is the piece on the bench (shared by enhance, engrave and expand),
 * state.selectedWorkshopEngUid the open engraving (in storage or in the gear), state.workshopRecipeIdx the recipe.
 * A uid that is gone is ignored.
 */

import { BUCKET_TO_RARITY, getTargetedGearWeights } from '../engine/appraiser.js';
import { promotionStep, usableEngravings } from '../engine/engravingCraft.js';
import { describeEngraving } from '../engine/engravingEffects.js';
import { getEnhanceLevel, getGearInfo } from '../engine/gear.js';
import { getProficiencyLevel, isActiveCurse, isFloorUnlocked } from '../engine/state.js';
import { workshopPrice } from '../engine/town.js';
import { CRAFT_COST, getEnhanceQuote } from '../engine/workshop.js';
import { renderSegTabsHtml } from './facility.js';
import {
  FLOOR_MATERIALS,
  SLOT_META_BY_KEY,
  EQUIP_SLOTS,
  countItemsBySlot,
  getEngravingLook,
  getEquippedSlotKey,
  getRarityBadgeClass,
  rTag,
  renderEngravingDetailHtml,
  renderItemRowHtml,
  renderKeepingScroll,
  renderSlotFilterBarHtml,
  renderSlotStripHtml,
  renderSocketDotsHtml,
  wornByOther,
} from './gearSlots.js';
import { heroName, heroView, renderHeroSwitchHtml } from './heroes.js';
import { icon } from './icons.js';
import { getDiscountText } from './renderAppraiser.js';

const MAT_LABELS = Object.freeze({
  outer_rivet: '황동 리벳',
  spore_core: '포자핵',
  power_coil: '동력 코일',
  frost_prism: '동토 프리즘',
  gravity_lens: '중력 렌즈',
  memory_drop: '기억 물방울',
  ash_ember: '소각 잔불핵',
  silent_chime: '무음 종편',
  golden_scale: '황금 천칭',
  debug_fragment: '코어 조각',
  eternal_shard: '영원 파편',
});

const STAT_SHORT = [
  ['atk', '출력'],
  ['calc', '연산'],
  ['agi', '민첩'],
  ['def', '내구'],
  ['maxHp', 'HP'],
  ['maxMp', 'MP'],
];

function formatBonusSummary(bonus) {
  if (!bonus) return '—';
  const parts = STAT_SHORT.filter(([k]) => bonus[k]).map(([k, lbl]) => `${lbl}+${bonus[k]}`);
  return parts.length > 0 ? parts.join(' ') : '없음';
}

const maxSlotsOf = (gear, db) => db.slots + (gear.extraSlots || 0);

/** Costs as chips. A short one is red, so the reason for a disabled button is visible. */
function renderCosts(costs) {
  return `<div class="row-wrap work-costs">${costs.map(([text, ok]) => `<span class="s-pill mono ${ok ? '' : 'bad is-short'}">${text}${ok ? '' : ' 부족'}</span>`).join('')}</div>`;
}

function renderRepairButton(gear, state) {
  return `<button type="button" class="pill-btn danger" data-action="clear-fracture" data-gear-uid="${gear.uid}" ${(state.suppressants || 0) < 1 ? 'disabled' : ''}>${icon('repair')} 균열 수리 (억제제 1)</button>`;
}

/* ---------- The piece on the bench ---------- */

/** Every piece the player owns, and the one on the bench: the picked one, or the first worn one. */
function getGearSelection(state, data) {
  const all = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
  const { equipped } = heroView(state);
  const worn = EQUIP_SLOTS.map((slot) => all.find((g) => g.uid === equipped[slot.eqKey])).filter(Boolean);
  const gear = all.find((g) => g.uid === state.selectedWorkshopGearUid) || worn[0] || all[0] || null;
  return { all, gear };
}

function renderBenchHead(gear, state, data) {
  const db = data.gearsById[gear.id];
  const enh = getEnhanceLevel(gear);
  const worn = getEquippedSlotKey(state, gear.uid);
  const owner = wornByOther(state, gear.uid);
  const me = heroView(state);
  const wear = worn
    ? '<span class="s-pill">장착중</span>'
    : owner
      ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>`
      : `<button type="button" class="pill-btn" data-action="equip-gear" data-gear-uid="${gear.uid}" ${me.lv < gear.reqLv ? 'disabled' : ''}>장착</button>`;
  return `
    <div class="section-head">
      <div class="item-title">${rTag(db.rarity)}<span>${db.name}</span><b class="mono num-amber">+${enh}</b></div>
      ${wear}
    </div>
    <div class="row-between"><span class="muted">${SLOT_META_BY_KEY[db.slot].label} · ${getGearInfo(gear, data)}</span>${gear.fractured ? '<span class="s-pill bad">과부하 균열</span>' : ''}</div>`;
}

/** Everything that is not on the bench. A tap puts it there. */
function renderOtherGear(state, data, { all, gear }) {
  const slot = state.workshopSlotFilter || 'all';
  const getSlot = (g) => data.gearsById[g.id].slot;
  const rest = all.filter((g) => g !== gear && !getEquippedSlotKey(state, g.uid));
  const rows = rest.filter((g) => slot === 'all' || getSlot(g) === slot).map((g) => {
    const db = data.gearsById[g.id];
    const max = maxSlotsOf(g, db);
    const owner = wornByOther(state, g.uid);
    return renderItemRowHtml({
      rarity: db.rarity,
      name: db.name,
      plus: getEnhanceLevel(g) > 0 ? `+${getEnhanceLevel(g)}` : '',
      pills: `${owner ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>` : ''}${g.fractured ? '<span class="s-pill bad">균열</span>' : ''}`,
      sub: `${SLOT_META_BY_KEY[db.slot].label} · ${getGearInfo(g, data)}${max ? ` · ${renderSocketDotsHtml(g.engravings.length, max)}` : ''}`,
      side: `<button type="button" class="pill-btn" data-action="select-workshop-gear" data-gear-uid="${g.uid}" data-jump="1">선택</button>`,
    });
  });
  return `
    <div class="section-head"><span class="section-title">다른 장비</span><span class="muted mono">${rest.length}개</span></div>
    ${renderSlotFilterBarHtml(slot, 'workshop-slot-filter', countItemsBySlot(rest, getSlot))}
    <div class="list-col">${rows.join('') || '<div class="empty-row">이 부위의 여분 장비가 없어.</div>'}</div>`;
}

function renderWorkbench(state, data, renderWork) {
  const selection = getGearSelection(state, data);
  const { gear } = selection;
  if (!gear) return '<div class="empty-row">작업할 장비가 없어. 던전에서 구해 와~</div>';
  const db = data.gearsById[gear.id];
  return `
    <section class="card work-card ${getRarityBadgeClass(db.rarity)}" id="work-card">
      ${renderBenchHead(gear, state, data)}
      ${db.slot === 'core' ? '<div class="notice"><span>코어는 능력치가 고정이라 강화·각인·확장을 할 수 없어.</span></div>' : renderWork(gear, db)}
    </section>
    ${renderOtherGear(state, data, selection)}`;
}

/* ---------- 1) Enhancement ---------- */

function renderEnhanceWork(gear, state, data, wantStab) {
  if (gear.fractured) {
    return `
      <div class="notice bad"><span>${icon('fracture')} 장착 시 DEF −3 · 수리해야 다시 조율할 수 있어</span></div>
      <div class="inspect-actions">${renderRepairButton(gear, state)}</div>`;
  }
  const quote = getEnhanceQuote(state, data, gear.uid, { useStabilizer: wantStab });
  if (quote.reason === 'invalid_level') return '<p class="card-text">강화 단계를 숫자로 정확히 표시할 수 없어.</p>';
  if (!quote.ok || !quote.cost) return '';
  const { cost, rates } = quote;
  const costs = [
    cost.stones && [`강화석 ${cost.stones} / 보유 ${state.stones}`, state.stones >= cost.stones],
    cost.gold && [`${cost.gold}G`, (state.gold || 0) >= cost.gold],
    cost.shards && [`◆${cost.shards}`, (state.shards || 0) >= cost.shards],
    cost.catalysts > 0 && [`촉매 ${cost.catalysts}`, (state.catalysts || 0) >= cost.catalysts],
    ...cost.materials.map((m) => [MAT_LABELS[m] || m, (state.materials?.[m] || 0) >= 1]),
  ].filter(Boolean);
  // A certain success has no risks to explain
  const risks = [
    quote.stability > 0 && `안정도 +${quote.stability}%p 반영`,
    rates.protected > 0 && `균열 방지 ${rates.protected}%`,
    rates.fracture > 0 && `균열 ${rates.fracture}%`,
  ].filter(Boolean);
  const stabilizer = quote.canUseStabilizer
    ? `<label class="stab-toggle" for="stab-${gear.uid}">
        <input type="checkbox" id="stab-${gear.uid}" data-action="toggle-stabilizer" data-gear-uid="${gear.uid}" ${wantStab ? 'checked' : ''} />
        <span>안정제로 균열 1회 방지 · 막을 때만 소모 (보유 ${state.stabilizers || 0})</span>
      </label>`
    : '';
  return `
    <div class="item-row work-main"><span class="mono">+${quote.currentLevel} → <b class="num-emerald">+${quote.targetLevel}</b></span><span class="mono">${formatBonusSummary(quote.currentBonus)} → <b class="num-emerald">${formatBonusSummary(quote.nextBonus)}</b></span></div>
    <div class="bar-group">
      <div class="bar-meta"><span class="bar-label">강화 성공 확률</span><span class="bar-num mono num-cyan">${rates.success}%</span></div>
      <div class="bar-track lg"><div class="bar-fill fill-mp" style="width:${rates.success}%"></div></div>
    </div>
    ${risks.length ? `<p class="card-text">${risks.join(' · ')}</p>` : ''}
    ${renderCosts(costs)}
    ${stabilizer}
    ${quote.targetLevel >= 6 ? `<p class="muted">실패 시 단계 유지 · 안정도 +${quote.failGain}%p · 실패 중 ${quote.crackPct}% 균열. 성공 시 안정도 초기화.</p>` : ''}
    ${cost.materials.length ? '<p class="muted">층 소재는 돌파 성공 시에만 각 1개 소모해.</p>' : ''}
    <button type="button" class="cta-btn" data-action="enhance-gear" data-gear-uid="${gear.uid}" data-expected-level="${quote.currentLevel}" ${quote.canEnhance ? '' : 'disabled'}>강화 실행 (+${quote.targetLevel})</button>`;
}

function renderEnhance(state, data, stabilizerChoices) {
  const { gear } = getGearSelection(state, data);
  const fractured = state.inventoryGear.filter((g) => g.fractured && g !== gear && data.gearsById[g.id]);
  const repairs = fractured.map((g) => renderItemRowHtml({
    rarity: data.gearsById[g.id].rarity, name: data.gearsById[g.id].name, pills: '<span class="s-pill bad">균열</span>', side: renderRepairButton(g, state),
  })).join('');
  return `
    ${repairs ? `<div class="list-col repair-alert">${repairs}</div>` : ''}
    ${renderWorkbench(state, data, (g) => renderEnhanceWork(g, state, data, Boolean(stabilizerChoices[g.uid])))}`;
}

/* ---------- 2) Engraving socket / unsocket / purify ---------- */

function renderSocketRow(eng, gear, state, data, open) {
  const edb = describeEngraving(data, eng);
  if (!edb) return '';
  const look = getEngravingLook(eng, edb);
  const row = renderItemRowHtml({
    rarity: look.rarity,
    name: edb.name,
    pills: `<span class="s-pill ${look.tone}">${look.status}</span>`,
    sub: open ? '' : edb.optDesc,
    target: `data-action="select-workshop-eng" data-eng-uid="${eng.uid}"`,
    label: `${edb.name} ${look.status}`,
    side: `<button type="button" class="pill-btn" data-action="unsocket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}">해제</button>`,
    open,
  });
  if (!open) return row;
  const canPurify = !edb.forbidden && isActiveCurse(eng, data);
  const price = workshopPrice(state, 20, 10, 'purify');
  const canPay = (state.gold || 0) >= price.gold && (state.shards || 0) >= price.shards;
  return `${row}
    <div class="socket-detail card">
      ${renderEngravingDetailHtml(state, data, eng)}
      ${canPurify ? `<button type="button" class="pill-btn danger" data-action="purify-eng" data-eng-uid="${eng.uid}" ${canPay ? '' : 'disabled'}>강제정화 (${price.gold}G+◆${price.shards})</button>` : ''}
    </div>`;
}

function renderStorageRow(eng, gear, state, data, open) {
  const edb = describeEngraving(data, eng);
  const look = getEngravingLook(eng, edb);
  const db = gear && data.gearsById[gear.id];
  const full = !gear || gear.engravings.length >= maxSlotsOf(gear, db);
  return renderItemRowHtml({
    rarity: look.rarity,
    name: edb.name,
    pills: `<span class="s-pill ${look.tone}">${look.status}</span>${eng.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : ''}`,
    sub: open ? '' : edb.optDesc,
    target: `data-action="select-workshop-eng" data-eng-uid="${eng.uid}"`,
    label: `${edb.name} ${look.status}`,
    side: `<button type="button" class="pill-btn accent" data-action="socket-eng" data-gear-uid="${gear?.uid || ''}" data-eng-uid="${eng.uid}" ${full ? 'disabled' : ''}>${full ? '슬롯 없음' : '전승'}</button>`,
    open,
  }) + (open
    ? `<div class="socket-detail card" id="engrave-preview">
        ${renderEngravingDetailHtml(state, data, eng)}
        <div class="inspect-actions">
          ${edb.forbidden ? '' : `<button type="button" class="pill-btn" data-action="lock-eng" data-eng-uid="${eng.uid}">${eng.locked ? '잠금 해제' : '재료 잠금'}</button>`}
          ${!eng.locked && promotionStep(data, eng) ? `<button type="button" class="pill-btn" data-action="promote-eng" data-eng-uid="${eng.uid}">승급</button>` : ''}
        </div>
      </div>`
    : '');
}

function renderEngrave(state, data) {
  const { gear } = getGearSelection(state, data);
  const storage = state.engravingsBag.filter((e) => Boolean(data.engravingsById[e.id]));
  const openUid = state.selectedWorkshopEngUid;
  const storageHtml = `
    <div class="section-head"><span class="section-title">각인 보관함</span><span class="muted mono">${storage.length}개</span></div>
    <div class="list-col">${storage.map((e) => renderStorageRow(e, gear, state, data, e.uid === openUid)).join('') || '<div class="empty-row">보관함이 비어서 전승할 각인이 없어. 던전에서 파밍해 봐~</div>'}</div>`;
  const bench = renderWorkbench(state, data, (g, db) => {
    const max = maxSlotsOf(g, db);
    const empty = Math.max(0, max - g.engravings.length);
    const rows = g.engravings.map((eng) => renderSocketRow(eng, g, state, data, eng.uid === openUid)).join('');
    return `
      <div class="section-head"><span class="section-title">각인 슬롯 ${g.engravings.length}/${max}</span>${empty === 0 ? '<button type="button" class="pill-btn" data-action="facility-sub" data-sub="expand">슬롯 확장 ›</button>' : ''}</div>
      <div class="list-col">${rows}${empty > 0 ? `<div class="empty-row">${max === 0 ? '각인 슬롯이 없는 장비야.' : `빈 슬롯 ${empty}칸 · 아래 보관함에서 전승해 봐~`}</div>` : ''}</div>`;
  });
  // Storage comes right after the bench, because the two are used together
  const split = bench.indexOf('</section>') + '</section>'.length;
  return gear ? bench.slice(0, split) + storageHtml + bench.slice(split) : bench + storageHtml;
}

/* ---------- Slot expansion ---------- */

function renderExpand(state, data) {
  const stock = state.catalysts || 0;
  return renderWorkbench(state, data, (gear, db) => {
    const max = maxSlotsOf(gear, db);
    return `
      <div class="item-row work-main"><span>각인 슬롯</span><span class="mono">${max}칸 → <b class="num-emerald">${max + 1}칸</b></span></div>
      ${renderCosts([[`심연의 촉매 1 / 보유 ${stock}`, stock >= 1]])}
      <button type="button" class="cta-btn" data-action="expand-slot" data-gear-uid="${gear.uid}" ${stock < 1 ? 'disabled' : ''}>각인 슬롯 +1</button>`;
  });
}

/* ---------- 3) Fusion: engravings, relics, cores ---------- */

function renderMutate(state, data) {
  const bagIds = new Set(usableEngravings(state).map((e) => e.id));
  const recipes = data.mutationRecipes.map((rec, idx) => {
    const owned = [rec.a, rec.b].filter((id) => bagIds.has(id)).length;
    return { rec, idx, ready: owned === 2, owned, db: data.engravingsById[rec.result] };
  });
  const ingredient = (id) => `<span class="${bagIds.has(id) ? 'num-emerald is-owned' : 'num-crimson is-short'}">${bagIds.has(id) ? '✓' : '✗'} ${data.engravingsById[id].name}</span>`;
  const rows = recipes.sort((x, y) => y.owned - x.owned || x.idx - y.idx).map((r) => renderItemRowHtml({
    rarity: '전설',
    name: r.db.name,
    sub: r.db.optDesc,
    extra: `<span class="item-sub row-wrap">${ingredient(r.rec.a)}${ingredient(r.rec.b)}</span>`,
    side: `<button type="button" class="pill-btn accent" data-action="synthesize-mut" data-recipe-idx="${r.idx}" ${r.ready ? '' : 'disabled'}>${r.ready ? '변이 합성' : `재료 ${r.owned}/2`}</button>`,
    cls: r.ready ? '' : 'dim',
  }));
  return `
    <div class="contract-row">
      <button type="button" class="contract-chip" data-action="promote-eng"><strong>${icon('engrave')} 각인 승급</strong><small>I → II → III</small></button>
      <button type="button" class="contract-chip is-danger" data-action="fuse-forbidden"><strong>${icon('fracture')} 금기 융합</strong><small>10종 · 저주 2칸</small></button>
    </div>
    <div class="section-head"><span class="section-title">변이 레시피</span><span class="muted mono">가능 ${recipes.filter((r) => r.ready).length}/${recipes.length}</span></div>
    <div class="list-col" aria-label="변이 레시피">${rows.join('')}</div>`;
}

/** Same price as craftTargetedRelic in src/engine/workshop.js, which also takes one dismantled metal. */
export { CRAFT_COST };

const CRAFT_SLOTS = ['weapon', 'armor', 'acc'];

function renderCraft(state, data) {
  const floors = FLOOR_MATERIALS.filter((m) => isFloorUnlocked(state, m.floorId));
  if (floors.length === 0) return '<div class="empty-row">B1F 수문장을 잡고 B2F를 열면 연성할 수 있어~</div>';
  const price = workshopPrice(state, CRAFT_COST.gold, CRAFT_COST.shards, 'craft');
  const slot = CRAFT_SLOTS.includes(state.craftSlot) ? state.craftSlot : CRAFT_SLOTS[0];
  const { label } = SLOT_META_BY_KEY[slot];
  const picked = floors.find((m) => m.floorId === state.craftFloorId) || floors.at(-1);
  const weights = getTargetedGearWeights(data, slot, picked.floorId);
  const odds = Object.entries(weights || {}).filter(([, weight]) => weight > 0).map(([bucket, weight]) => {
    const rarity = BUCKET_TO_RARITY[bucket];
    return `<div class="item-row ${getRarityBadgeClass(rarity)}">${rTag(rarity)}<b class="mono">${weight / 100}%</b></div>`;
  }).join('');
  const costs = [
    [`분해금속 ${CRAFT_COST.metal} / 보유 ${state.metal}`, state.metal >= CRAFT_COST.metal],
    [`◆${CRAFT_COST.shards}`, (state.shards || 0) >= CRAFT_COST.shards],
    [`${price.gold}G`, (state.gold || 0) >= price.gold],
  ];
  const canCraft = Boolean(weights) && costs.every(([, ok]) => ok);
  return `
    ${renderSegTabsHtml(CRAFT_SLOTS.map((key) => [key, SLOT_META_BY_KEY[key].label]), slot, { action: 'select-craft-slot', key: 'slot', label: '연성할 부위' })}
    <div class="section-head"><span class="section-title">유물 출처</span><span class="muted">깊은 층일수록 좋은 장비가 섞여~</span></div>
    <div class="floor-pills" role="group" aria-label="유물의 층 선택">${floors.map((m) => `<button type="button" class="floor-pill ${m === picked ? 'active' : ''}" data-action="select-craft-floor" data-floor="${m.floorId}" aria-pressed="${m === picked}">${m.floorId}</button>`).join('')}</div>
    <section class="card work-card">
      <div class="section-head"><b class="card-title">${picked.floorId} ${label} 유물</b><span class="muted">감정료는 따로 들어</span></div>
      <div class="craft-odds">${odds}</div>
      ${renderCosts(costs)}
      <button type="button" class="cta-btn" data-action="craft-targeted-relic" data-slot="${slot}" data-floor="${picked.floorId}" ${canCraft ? '' : 'disabled'}>${label} 유물 연성</button>
      <button type="button" class="pill-btn" data-action="open-facility" data-facility="appraiser" data-sub="appraise">${icon('appraiser')} 감정소 (${(state.unidentifiedRelics || []).length}) ›</button>
    </section>`;
}

const CORE_COST = Object.freeze({ metal: 2, shards: 30 });

function renderCores(state, data) {
  const canPay = state.metal >= CORE_COST.metal && state.shards >= CORE_COST.shards;
  const rows = Object.values(data.gearsById).filter((db) => db.slot === 'core').map((db) => {
    const owned = state.inventoryGear.filter((g) => g.id === db.id).length;
    return renderItemRowHtml({
      rarity: db.rarity,
      name: db.name,
      pills: owned ? `<span class="s-pill good">보유 ${owned}</span>` : '',
      sub: `${formatBonusSummary(db.stats)} · 능력치 고정`,
      side: `<button type="button" class="pill-btn accent" data-action="craft-core" data-core="${db.id}" ${canPay ? '' : 'disabled'}>제작</button>`,
    });
  });
  return `
    <div class="notice"><span>코어는 다섯 번째 슬롯에 끼워. 강화와 각인은 할 수 없지만 두 사람 모두 쓸 수 있어.</span></div>
    ${renderCosts([[`분해금속 ${CORE_COST.metal} / 보유 ${state.metal}`, state.metal >= CORE_COST.metal], [`◆${CORE_COST.shards} / 보유 ${state.shards}`, state.shards >= CORE_COST.shards]])}
    <div class="list-col">${rows.join('')}</div>`;
}

/* ---------- Screen ---------- */

const BENCHES = Object.freeze({
  enhance: { tab: 'enhance', render: renderEnhance },
  engrave: { tab: 'engrave', render: renderEngrave },
  expand: { tab: 'engrave', render: renderExpand },
  mutate: { tab: 'mutate', render: renderMutate },
  craft: { tab: 'mutate', render: renderCraft },
  core: { tab: 'mutate', render: renderCores },
});
export const WORKSHOP_SUBS = Object.freeze(Object.keys(BENCHES));

const TABS = [['enhance', '강화'], ['engrave', '각인'], ['mutate', '합성']];
const SUB_TABS = Object.freeze({
  engrave: [['engrave', '전승·정화'], ['expand', '슬롯 확장']],
  mutate: [['mutate', '각인 연금술'], ['craft', '유물 연성'], ['core', '코어 제작']],
});

function renderSubTabs(tab, sub) {
  if (!SUB_TABS[tab]) return '';
  const chips = SUB_TABS[tab].map(([key, label]) => `<button type="button" class="chip-btn ${key === sub ? 'active' : ''}" data-action="facility-sub" data-sub="${key}" aria-pressed="${key === sub}">${label}</button>`);
  if (tab === 'mutate') chips.unshift('<button type="button" class="chip-btn" data-action="open-fusion">장비 가공·승급</button>');
  return `<div class="filter-chips">${chips.join('')}</div>`;
}

function renderStock(state) {
  const exploreLv = getProficiencyLevel(state, 'explore');
  return `
    <div class="section-head"><span class="section-title">공방 재고·숙련</span></div>
    <div class="row-wrap stock-row">
      ${[['촉매', state.catalysts], ['강화석', state.stones], ['분해금속', state.metal], ['안정제', state.stabilizers], ['억제제', state.suppressants]]
        .map(([name, n]) => `<span class="s-pill mono">${name} ${n || 0}</span>`).join('')}
      <span class="s-pill info">연금 Lv.${getProficiencyLevel(state, 'alchemy')}</span>
      <span class="s-pill info">감정 Lv.${getProficiencyLevel(state, 'appraisal')} · ${getDiscountText(state, 'appraisal')}</span>
      <span class="s-pill info">탐사 Lv.${exploreLv} · 판정 +${Math.min(3, Math.floor(exploreLv / 2))}</span>
    </div>`;
}

export function renderWorkshopView(container, state, data, { stabilizerChoices = {} } = {}) {
  const sub = Object.hasOwn(BENCHES, state.workshopSubView || '') ? state.workshopSubView : 'enhance';
  const { tab, render } = BENCHES[sub];
  const usesGear = tab !== 'mutate';
  const { gear } = getGearSelection(state, data);
  renderKeepingScroll(container, `
    <div class="page workshop-screen" data-sub="${sub}">
      ${renderHeroSwitchHtml(state, data)}
      ${usesGear ? renderSlotStripHtml(state, data, { action: 'select-workshop-gear', activeUid: gear?.uid }) : ''}
      ${renderSegTabsHtml(TABS, tab, { action: 'facility-sub', key: 'sub', label: '공방 작업' })}
      ${renderSubTabs(tab, sub)}
      ${render(state, data, stabilizerChoices)}
      ${renderStock(state)}
    </div>`);
}
