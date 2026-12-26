import { usableEngravings, promotionStep } from '../engine/engravingCraft.js';
import { describeEngraving } from '../engine/engravingEffects.js';
/**
 * Workshop facility inside Town (연금 공방).
 * Lobby menu (with the three proficiency levels) -> five sub-views, chosen by state.workshopSubView:
 * 'enhance' (uncapped enhancement & fracture repair) | 'engrave' (socket / unsocket / purify) | 'mutate' | 'expand' (slot +1)
 * | 'craft' (relic of one body slot: state.craftSlot + state.craftFloorId)
 *
 * Every sub-view is one screen: pick a piece from the grid, then work in a single card that shows only what
 * that step needs. state.selectedWorkshopGearUid is the gear (shared by enhance, engrave and expand),
 * state.selectedWorkshopEngUid the open engraving (in storage or in the gear), state.workshopRecipeIdx the recipe.
 * A uid that is filtered out or gone is ignored.
 */

import { BUCKET_TO_RARITY, getTargetedGearWeights } from '../engine/appraiser.js';
import { getProficiencyLevel, isActiveCurse, isFloorUnlocked } from '../engine/state.js';
import { getEnhanceLevel, getGearInfo } from '../engine/gear.js';
import { CRAFT_COST, getEnhanceQuote } from '../engine/workshop.js';
import { workshopPrice } from '../engine/town.js';
import { icon } from './icons.js';
import { getDiscountText } from './renderAppraiser.js';
import {
  FLOOR_MATERIALS,
  GEAR_SLOTS,
  SLOT_META_BY_KEY,
  countItemsBySlot,
  formatGearTitleHtml,
  getEngravingLook,
  getEquippedSlotLabel,
  getRarityBadgeClass,
  getShortName,
  renderEngravingDetailHtml,
  renderGridCellHtml,
  renderKeepingScroll,
  renderSlotFilterBarHtml,
  renderSocketDotsHtml,
} from './gearSlots.js';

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

function maxSlotsOf(gear, db) {
  return db.slots + (gear.extraSlots || 0);
}

function renderRepairButton(gear, state) {
  return `
    <button type="button" class="btn btn-sm btn-danger" data-action="clear-fracture" data-gear-uid="${gear.uid}" ${(state.suppressants || 0) < 1 ? 'disabled' : ''}>
      ${icon('repair')} 균열 수리 (억제제 1)
    </button>
  `;
}

/* ---------- Lobby ---------- */

function renderProficiencyRow(state) {
  const exploreLv = getProficiencyLevel(state, 'explore');
  return [
    ['alchemy', `${icon('workshop')} 연금`, '조율 · 각인 합성'],
    ['appraisal', `${icon('appraiser')} 감정`, `감정료 ${getDiscountText(state, 'appraisal')}`],
    ['explore', `${icon('explore')} 탐사`, exploreLv > 0 ? `함정 회피 +${exploreLv * 3}%p` : '보너스 없음'],
  ]
    .map(
      ([key, name, effect]) =>
        `<div class="prof-chip"><span>${name} <b>Lv.${getProficiencyLevel(state, key)}</b></span><small>${effect}</small></div>`
    )
    .join('');
}

function renderMenu(state, data) {
  const fractured = state.inventoryGear.filter((g) => g.fractured && data.gearsById[g.id]);
  const bagIds = new Set(usableEngravings(state).map((e) => e.id));
  const readyMutations = data.mutationRecipes.filter((r) => bagIds.has(r.a) && bagIds.has(r.b)).length;

  const repairHtml =
    fractured.length === 0
      ? ''
      : `
    <div class="repair-alert">
      ${fractured
        .map(
          (g) => `
        <div class="row-between">
          <span>${formatGearTitleHtml(data.gearsById[g.id], g,data)}</span>
          ${renderRepairButton(g, state)}
        </div>
      `
        )
        .join('')}
    </div>
  `;

  const menu = [
    { sub: 'fusion', icon: icon('workshop'), name: '장비 가공 · 유물 연성', desc: '승급 · 재단조 · 세공 · 수식어 추출·이식 · 강화 계승' },
    { sub: 'enhance', icon: icon('enhance'), name: '장비 강화', desc: '무제한 술식 조율 · 균열 수리' },
    {
      sub: 'engrave',
      icon: icon('engrave'),
      name: '각인 전승·정화',
      desc: `각인 장착·해제 · 저주 강제정화 (보관함 ${state.engravingsBag.length}개)`,
    },
    {
      sub: 'mutate',
      icon: icon('gene'),
      name: '각인 연금술',
      desc: `승급 I~III · 변이 ${data.mutationRecipes.length}종 · 금기 융합 10종`,
      badge: readyMutations > 0 ? `<span class="badge b-overclock">합성 가능 ${readyMutations}</span>` : '',
    },
    { sub: 'expand', icon: icon('catalyst'), name: '슬롯 확장', desc: '촉매 1개로 ❖ 각인 슬롯 +1' },
  ];

  return `
    <div class="prof-row" role="group" aria-label="숙련도">${renderProficiencyRow(state)}</div>
    <div class="stock-row">
      <span class="badge b-shield">❖ 촉매 ${state.catalysts || 0}</span>
      <span class="badge">강화석 ${state.stones} · 분해금속 ${state.metal}</span>
      <span class="badge">안정제 ${state.stabilizers || 0}</span>
      <span class="badge">억제제 ${state.suppressants || 0}</span>
    </div>
    ${repairHtml}
    <div class="menu-list">
      ${menu
        .map(
          (m) => `
        <button type="button" class="menu-card" id="ws-menu-${m.sub}" data-action="${m.sub === 'fusion' ? 'open-fusion' : 'facility-sub'}" data-sub="${m.sub}">
          <span class="menu-ico" aria-hidden="true">${m.icon}</span>
          <span class="menu-text"><strong>${m.name}</strong><span class="muted">${m.desc}</span></span>
          ${m.badge || ''}
          <span class="menu-arrow" aria-hidden="true">▶</span>
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

/* ---------- Gear picker shared by enhance, engrave and expand ---------- */

/** Owned gear for the body-slot filter, equipped first, and the one the player works on. */
function getGearSelection(state, data) {
  const activeSlot = state.workshopSlotFilter || 'all';
  const all = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
  const isEquipped = (g) => (getEquippedSlotLabel(state, g.uid) ? 1 : 0);
  const shown = all
    .filter((g) => activeSlot === 'all' || data.gearsById[g.id].slot === activeSlot)
    .sort((x, y) => isEquipped(y) - isEquipped(x));
  const gear = shown.find((g) => g.uid === state.selectedWorkshopGearUid) || shown[0] || null;
  return { activeSlot, all, shown, gear };
}

function renderGearChip(gear, state, data, selected) {
  const db = data.gearsById[gear.id];
  const enh = getEnhanceLevel(gear);
  const max = maxSlotsOf(gear, db);
  const equipped = Boolean(getEquippedSlotLabel(state, gear.uid));
  return renderGridCellHtml({
    target: `data-action="select-workshop-gear" data-gear-uid="${gear.uid}"`,
    icon: `${SLOT_META_BY_KEY[db.slot].icon}${gear.fractured ? `<i class="cell-crack">${icon('fracture')}</i>` : ''}`,
    name: getShortName(db.name, 8),
    label: `${db.rarity} ${db.name} +${enh} ${getGearInfo(gear, data)} 각인 ${gear.engravings.length}/${max}${equipped ? ' 장착중' : ''}`,
    tone: getRarityBadgeClass(db.rarity),
    mark: equipped ? 'E' : '',
    badge: enh > 0 ? `+${enh}` : '',
    foot: max > 0 ? renderSocketDotsHtml(gear.engravings.length, max) : '',
    open: selected,
  });
}

function renderGearFilter({ activeSlot, all }, data) {
  return renderSlotFilterBarHtml(
    activeSlot,
    'workshop-slot-filter',
    countItemsBySlot(all, (g) => data.gearsById[g.id].slot)
  );
}

const NO_GEAR_HTML = '<div class="pick-hint">이 부위 장비가 없어. 다른 부위를 골라 봐~</div>';

/** Grid of all gear with one work card for the selected piece below it (enhance, expand). */
function renderGearWorkbench(state, data, renderWork) {
  const selection = getGearSelection(state, data);
  const { shown, gear } = selection;
  if (!gear) return renderGearFilter(selection, data) + NO_GEAR_HTML;
  const db = data.gearsById[gear.id];
  const equipped = Boolean(getEquippedSlotLabel(state, gear.uid));
  return `
    ${renderGearFilter(selection, data)}
    <div class="inv-scroll" data-scroll-key="workbench">
      <div class="inv-grid" role="group" aria-label="대상 장비 선택">${shown.map((g) => renderGearChip(g, state, data, g === gear)).join('')}</div>
    </div>
    <div class="inspect-card work-card rarity-card ${getRarityBadgeClass(db.rarity)}">
      <div class="work-head">
        ${formatGearTitleHtml(db, gear, data)}
        ${
          equipped
            ? '<span class="badge">장착중</span>'
            : `<button type="button" class="btn btn-sm" data-action="equip-gear" ${state.lv < gear.reqLv ? 'disabled' : ''} data-gear-uid="${gear.uid}">장착</button>`
        }
      </div>
      ${renderWork(gear, db)}
    </div>
  `;
}

/* ---------- 1) Enhancement ---------- */

function renderEnhanceWork(gear, state, data, wantStab) {
  if (gear.fractured) {
    return `
      <div class="work-main"><strong class="is-bad">${icon('fracture')} 과부하 균열</strong> 장착 시 DEF -3 · 수리해야 다시 조율할 수 있어</div>
      <div class="inspect-actions">${renderRepairButton(gear, state)}</div>
    `;
  }
  const quote = getEnhanceQuote(state, data, gear.uid, { useStabilizer: wantStab });
  if (quote.reason === 'invalid_level') {
    return '<div class="work-main">강화 단계를 숫자로 정확히 표시할 수 없어.</div>';
  }
  if (!quote.ok || !quote.cost) return '';

  const { cost, rates } = quote;
  // Each cost is marked when it is short, so the reason for a disabled button is visible
  const costs = [
    cost.stones && [`강화석 ${cost.stones} / 보유 ${state.stones}`, state.stones >= cost.stones],
    cost.gold && [`${cost.gold}G`, (state.gold || 0) >= cost.gold],
    cost.shards && [`◆${cost.shards}`, (state.shards || 0) >= cost.shards],
    cost.catalysts > 0 && [`❖${cost.catalysts}`, (state.catalysts || 0) >= cost.catalysts],
    ...cost.materials.map((m) => [MAT_LABELS[m] || m, (state.materials?.[m] || 0) >= 1]),
  ].filter(Boolean);
  // A certain success has no risks to explain
  const risks = [
    quote.stability > 0 && `안정도 +${quote.stability}%p 반영`,
    rates.protected > 0 && `균열 방지 ${rates.protected}%`,
    rates.fracture > 0 && `균열 ${rates.fracture}%`,
  ].filter(Boolean);
  const stabHtml = quote.canUseStabilizer
    ? `<label class="stab-toggle" for="stab-${gear.uid}">
        <input type="checkbox" id="stab-${gear.uid}" data-action="toggle-stabilizer" data-gear-uid="${gear.uid}" ${wantStab ? 'checked' : ''} />
        안정제로 균열 1회 방지 · 막을 때만 소모 (보유 ${state.stabilizers || 0})
      </label>`
    : '';

  return `
    <div class="work-main">
      <strong class="mono">+${quote.currentLevel} → +${quote.targetLevel}</strong>
      ${formatBonusSummary(quote.currentBonus)} → <b>${formatBonusSummary(quote.nextBonus)}</b>
    </div>
    <div class="work-odds"><b>성공 ${rates.success}%</b>${risks.length > 0 ? `<span>${risks.join(' · ')}</span>` : ''}</div>
    <div class="work-costs">${costs.map(([text, ok]) => `<span class="${ok ? '' : 'is-short'}">${text}${ok ? '' : ' 부족'}</span>`).join('')}</div>
    ${quote.targetLevel >= 6 ? `<div class="muted">실패 시 단계 유지 · 안정도 +${quote.failGain}%p · 실패 중 ${quote.crackPct}% 균열. 성공 시 안정도 초기화.</div>` : ''}
    ${cost.materials.length ? '<div class="muted">층 소재는 돌파 성공 시에만 각 1개 소모해.</div>' : ''}
    ${stabHtml}
    <div class="inspect-actions">
      <button type="button" class="btn btn-gold" data-action="enhance-gear" data-gear-uid="${gear.uid}" data-expected-level="${quote.currentLevel}" ${quote.canEnhance ? '' : 'disabled'}>조율 +${quote.targetLevel}</button>
    </div>
  `;
}

function renderEnhance(state, data, stabilizerChoices) {
  return renderGearWorkbench(state, data, (gear) =>
    renderEnhanceWork(gear, state, data, Boolean(stabilizerChoices[gear.uid]))
  );
}

/* ---------- 2) Engraving socket / unsocket / purify ---------- */

/** One line per socketed engraving. Its curse and buttons open on tap. */
function renderSocketRow(eng, gear, state, data, open) {
  const edb = describeEngraving(data,eng);
  if (!edb) return '';
  const look = getEngravingLook(eng, edb);
  const rowHtml = `
    <button type="button" class="socket-row ${look.tone} ${open ? 'is-open' : ''}" data-action="select-workshop-eng" data-eng-uid="${eng.uid}" aria-expanded="${open}">
      <span aria-hidden="true">${look.icon}</span>
      <strong>${edb.name}</strong>
      <span class="socket-opt">${open ? '' : edb.optDesc}</span>
      <i aria-hidden="true">${open ? '▴' : '▾'}</i>
    </button>
  `;
  if (!open) return rowHtml;
  const canPurify = !edb.forbidden && isActiveCurse(eng, data);
  const price = workshopPrice(state,20,10,'purify');
  const canPay = (state.gold || 0) >= price.gold && (state.shards || 0) >= price.shards;
  return `
    ${rowHtml}
    <div class="socket-detail">
      ${renderEngravingDetailHtml(state, data, eng)}
      <div class="inspect-actions">
        <button type="button" class="btn btn-sm" data-action="unsocket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}">해제</button>
        ${
          canPurify
            ? `<button type="button" class="btn btn-sm btn-danger" data-action="purify-eng" data-eng-uid="${eng.uid}" ${canPay ? '' : 'disabled'}>강제정화 (${price.gold}G+◆${price.shards})</button>`
            : ''
        }
      </div>
    </div>
  `;
}

/** Selected gear. While a storage engraving is picked only the free space matters, so the rows are folded away. */
function renderSocketPanel(gear, state, data, { opened, picked }) {
  const db = data.gearsById[gear.id];
  const max = maxSlotsOf(gear, db);
  const emptyCount = Math.max(0, max - gear.engravings.length);
  const expandBtn =
    emptyCount > 0
      ? ''
      : '<button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="expand">❖ 슬롯 확장 →</button>';
  const spaceText = max === 0 ? '각인 슬롯 없음' : emptyCount > 0 ? `빈 슬롯 ${emptyCount}` : '슬롯이 꽉 찼어';
  const rowsHtml = picked
    ? ''
    : `
      ${gear.engravings.map((eng) => renderSocketRow(eng, gear, state, data, eng === opened)).join('')}
      ${opened || emptyCount === 0 ? '' : `<div class="socket-empties">${'<div class="socket-empty">+ 빈 슬롯</div>'.repeat(emptyCount)}</div>`}
    `;
  return `
    <div class="socket-panel rarity-card ${getRarityBadgeClass(db.rarity)}">
      <div class="work-head">${formatGearTitleHtml(db, gear, data)}<span class="muted">${spaceText}</span>${expandBtn}</div>
      ${rowsHtml}
    </div>
  `;
}

function renderStorageCell(eng, data, picked) {
  const edb = describeEngraving(data,eng);
  const look = getEngravingLook(eng, edb);
  return renderGridCellHtml({
    target: `data-action="select-workshop-eng" data-eng-uid="${eng.uid}"`,
    icon: look.icon,
    name: getShortName(edb.name),
    label: `${edb.name} ${look.status}`,
    tone: look.tone,
    open: eng === picked,
    locked: eng.locked,
    badge: edb.label,
  });
}

function renderTransferPreview(eng, gear, state, data) {
  const edb = describeEngraving(data,eng);
  let button = '<button type="button" class="btn btn-gold" disabled>전승할 장비가 없어</button>';
  if (gear) {
    const db = data.gearsById[gear.id];
    const isFull = gear.engravings.length >= maxSlotsOf(gear, db);
    button = `<button type="button" class="btn btn-gold" data-action="socket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}" ${isFull ? 'disabled' : ''}>${
      isFull ? '빈 슬롯이 있는 장비를 골라 줘' : `[${db.name}]에 전승하기`
    }</button>`;
  }
  return `
    <div class="inspect-card tone-card ${getEngravingLook(eng, edb).tone}" id="engrave-preview">
      <button type="button" class="inspect-close" data-action="select-workshop-eng" data-eng-uid="" aria-label="상세 닫기">✕</button>
      <div class="inspect-body">${renderEngravingDetailHtml(state, data, eng)}</div>
      <div class="inspect-actions">
        ${button}
        ${edb.forbidden ? '' : `<button type="button" class="btn btn-sm" data-action="lock-eng" data-eng-uid="${eng.uid}">${eng.locked ? '잠금 해제' : '재료 잠금'}</button>`}
        ${!eng.locked && promotionStep(data,eng) ? `<button type="button" class="btn btn-sm" data-action="promote-eng" data-eng-uid="${eng.uid}">승급</button>` : ''}
      </div>
    </div>
  `;
}

function renderEngrave(state, data) {
  const selection = getGearSelection(state, data);
  const { shown, gear, activeSlot } = selection;
  const storage = state.engravingsBag.filter((e) => Boolean(data.engravingsById[e.id]));
  const picked = storage.find((e) => e.uid === state.selectedWorkshopEngUid) || null;
  const opened = gear?.engravings.find((e) => e.uid === state.selectedWorkshopEngUid) || null;

  const storageHtml = `
    <div class="section-line"><strong>각인 보관함 ${storage.length}개</strong><span>${picked ? '' : '각인을 누르면 전승할 수 있어~'}</span></div>
    ${
      storage.length > 0
        ? `<div class="inv-scroll" data-scroll-key="storage">
             <div class="inv-grid" role="group" aria-label="각인 보관함">${storage.map((e) => renderStorageCell(e, data, picked)).join('')}</div>
           </div>`
        : '<div class="pick-hint">보관함이 비어서 전승할 각인이 없어. 던전에서 파밍해 봐~</div>'
    }
  `;
  return `
    ${renderGearFilter(selection, data)}
    ${
      gear
        ? `<div class="gear-strip" data-scroll-key="gear-${activeSlot}" role="group" aria-label="대상 장비 선택">
             ${shown.map((g) => renderGearChip(g, state, data, g === gear)).join('')}
           </div>
           ${renderSocketPanel(gear, state, data, { opened, picked })}`
        : NO_GEAR_HTML
    }
    ${opened ? '' : storageHtml}
    ${picked ? renderTransferPreview(picked, gear, state, data) : ''}
  `;
}

/* ---------- 3) Mutation ---------- */

function renderMutate(state, data) {
  const bagIds = new Set(usableEngravings(state).map((e) => e.id));
  const recipes = data.mutationRecipes.map((rec, idx) => {
    const owned = [rec.a, rec.b].filter((id) => bagIds.has(id)).length;
    return { rec, idx, owned, ready: owned === 2, db: data.engravingsById[rec.result] };
  });
  // Nothing picked yet: start with a recipe that can be made
  const picked = recipes.find((r) => r.idx === state.workshopRecipeIdx) || recipes.find((r) => r.ready) || recipes[0];
  const cellsHtml = recipes
    .map((r) =>
      renderGridCellHtml({
        target: `data-action="select-recipe" data-recipe-idx="${r.idx}"`,
        icon: '★',
        name: getShortName(r.db.name),
        label: `${r.db.name} 재료 ${r.owned}/2`,
        tone: r.ready ? 'rarity-legendary is-glyph' : 'is-glyph is-dim',
        foot: r.ready ? '합성 가능' : `재료 ${r.owned}/2`,
        open: r === picked,
      })
    )
    .join('');
  const ingredient = (id) =>
    `<span class="${bagIds.has(id) ? 'is-owned' : 'is-short'}">${bagIds.has(id) ? '✓' : '✗'} ${data.engravingsById[id].name}</span>`;

  return `
    <div class="inspect-actions">
      <button type="button" class="btn btn-sm btn-primary" data-action="promote-eng">각인 승급 I → III</button>
      <button type="button" class="btn btn-sm btn-danger" data-action="fuse-forbidden">금기 융합 10종</button>
    </div>
    <div class="inv-scroll" data-scroll-key="recipes">
      <div class="inv-grid" role="group" aria-label="변이 레시피">${cellsHtml}</div>
    </div>
    <div class="inspect-card work-card tone-card rarity-legendary">
      <div class="work-head"><strong class="rarity-name">${picked.db.name}</strong></div>
      <div class="work-main">${picked.db.optDesc}</div>
      <div class="work-costs">${ingredient(picked.rec.a)}${ingredient(picked.rec.b)}</div>
      <div class="inspect-actions">
        <button type="button" class="btn btn-gold" data-action="synthesize-mut" data-recipe-idx="${picked.idx}" ${picked.ready ? '' : 'disabled'}>${picked.ready ? '변이 합성' : '재료 각인이 보관함에 없어'}</button>
      </div>
    </div>
  `;
}

/* ---------- 4) Slot expansion ---------- */

function renderExpand(state, data) {
  const stock = state.catalysts || 0;
  return renderGearWorkbench(state, data, (gear, db) => {
    const max = maxSlotsOf(gear, db);
    return `
      <div class="work-main">각인 슬롯 ${max}칸 → <b>${max + 1}칸</b></div>
      <div class="work-costs"><span class="${stock < 1 ? 'is-short' : ''}">❖ 심연의 촉매 1 (보유 ${stock})</span></div>
      <div class="inspect-actions">
        <button type="button" class="btn btn-primary" data-action="expand-slot" data-gear-uid="${gear.uid}" ${stock < 1 ? 'disabled' : ''}>❖ 각인 슬롯 +1</button>
      </div>
    `;
  });
}

/* ---------- 5) Targeted relic crafting ---------- */

/** Same price as craftTargetedRelic in src/engine/workshop.js, which also takes one dismantled metal. */
export { CRAFT_COST };

function renderCraft(state, data) {
  const price=workshopPrice(state,CRAFT_COST.gold,CRAFT_COST.shards,'craft');
  const floors = FLOOR_MATERIALS.filter((m) => isFloorUnlocked(state, m.floorId));
  if (floors.length === 0) {
    return '<div class="pick-hint">B1F 수문장을 잡고 B2F를 열면 연성할 수 있어~</div>';
  }
  const slot = SLOT_META_BY_KEY[state.craftSlot] || GEAR_SLOTS[0];
  const picked = floors.find(m => m.floorId === state.craftFloorId) || floors.at(-1);

  const slotsHtml = GEAR_SLOTS.map(
    (s) =>
      `<button type="button" class="sub-tab-btn ${s === slot ? 'active' : ''}" data-action="select-craft-slot" data-slot="${s.key}" aria-pressed="${s === slot}">${s.icon} ${s.label}</button>`
  ).join('');
  const cellsHtml = floors
    .map((m) =>
      renderGridCellHtml({
        target: `data-action="select-craft-floor" data-floor="${m.floorId}"`,
        icon: m.icon,
        name: m.floorId,
        label: m.floorId + ' ' + data.floors[m.floorId].name,
        tone: m.tone,
        foot: '유물',
        open: m === picked,
      })
    )
    .join('');

  const weights = getTargetedGearWeights(data, slot.key, picked.floorId);
  const oddsHtml = Object.entries(weights || {})
    .filter(([, weight]) => weight > 0)
    .map(([bucket, weight]) => {
      const rarity = BUCKET_TO_RARITY[bucket];
      return `<span class="badge ${getRarityBadgeClass(rarity)}">${rarity} ${weight / 100}%</span>`;
    })
    .join('');
  const costs = [
    [`분해금속 ${CRAFT_COST.metal} / 보유 ${state.metal}`,state.metal >= CRAFT_COST.metal],
    [`◆${CRAFT_COST.shards}`, (state.shards || 0) >= CRAFT_COST.shards],
    [`${price.gold}G`, (state.gold || 0) >= price.gold],
  ];
  const canCraft = Boolean(weights) && costs.every(([, ok]) => ok);
  const relicCount = (state.unidentifiedRelics || []).length;

  return `
    <div class="sub-tabs" style="--tabs: 3;" role="group" aria-label="연성할 부위">${slotsHtml}</div>
    <div class="section-line"><strong>유물 출처</strong><span>깊은 층일수록 좋은 장비가 섞여~</span></div>
    <div class="inv-scroll" data-scroll-key="craft-floors">
      <div class="inv-grid" role="group" aria-label="유물의 층 선택">${cellsHtml}</div>
    </div>
    <div class="inspect-card work-card tone-card ${picked.tone}">
      <div class="work-head"><strong>${picked.floorId} ${slot.label} 유물</strong><span class="muted">감정료는 따로 들어</span></div>
      <div class="craft-odds">${oddsHtml}</div>
      <div class="work-costs">${costs.map(([text, ok]) => `<span class="${ok ? '' : 'is-short'}">${text}${ok ? '' : ' 부족'}</span>`).join('')}</div>
      <div class="inspect-actions has-more">
        <button type="button" class="btn" data-action="open-facility" data-facility="appraiser" data-sub="appraise">${icon('appraiser')} 감정 (${relicCount})</button>
        <button type="button" class="btn btn-gold" data-action="craft-targeted-relic" data-slot="${slot.key}" data-floor="${picked.floorId}" ${canCraft ? '' : 'disabled'}>${icon('crit')} ${slot.label} 유물 연성!</button>
      </div>
    </div>
  `;
}

const SUB_VIEWS = {
  enhance: { title: `${icon('enhance')} 장비 강화`, render: renderEnhance },
  engrave: { title: `${icon('engrave')} 각인 전승·정화`, render: renderEngrave },
  mutate: { title: `${icon('gene')} 각인 연금술`, render: renderMutate },
  expand: { title: `${icon('catalyst')} 슬롯 확장`, render: renderExpand },
  craft: { title: `${icon('crit')} 부위 저격 유물 연성`, render: renderCraft },
};

export function renderWorkshopView(
  container,
  state,
  data,
  { showBackBar = false, stabilizerChoices = {} } = {}
) {
  const sub = Object.hasOwn(SUB_VIEWS, state.workshopSubView || '') ? SUB_VIEWS[state.workshopSubView] : null;

  if (sub) {
    renderKeepingScroll(
      container,
      `
      <div class="one-screen workshop-screen" data-sub="${state.workshopSubView}">
        <div class="back-bar">
          <button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="menu">← 공방 메뉴</button>
          <strong style="color: var(--gold);">${sub.title}</strong>
        </div>
        ${sub.render(state, data, stabilizerChoices)}
      </div>
    `
    );
    return;
  }

  const backBarHtml = showBackBar
    ? `<div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
        <strong style="color: var(--gold);">${icon('workshop')} 연금 공방</strong>
      </div>`
    : '';
  container.innerHTML = `<div class="one-screen workshop-screen workshop-lobby">${backBarHtml}${renderMenu(state, data)}</div>`;
}
