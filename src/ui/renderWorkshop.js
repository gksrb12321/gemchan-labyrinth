/**
 * Workshop facility inside Town (연금 공방).
 * Lobby menu -> four sub-views, chosen by state.workshopSubView:
 * 'enhance' (+1~+10 & fracture repair) | 'engrave' (socket / unsocket / purify) | 'mutate' | 'expand' (slot +1)
 *
 * 'engrave' is one screen without OS dropdowns: state.workshopGearUid is the target gear and
 * state.workshopEngUid the picked storage engraving. A uid that is filtered out or gone is ignored.
 */

import { isActiveCurse, isCursePenaltyActive } from '../engine/state.js';
import { getEnhanceQuote } from '../engine/workshop.js';
import {
  SLOT_META_BY_KEY,
  countItemsBySlot,
  formatGearTitleHtml,
  getEngravingLook,
  getEngravingStateClass,
  getEquippedSlotLabel,
  getRarityBadgeClass,
  getShortName,
  groupItemsBySlot,
  renderEngravingDetailHtml,
  renderEngravingStateBadgeHtml,
  renderGridCellHtml,
  renderKeepingScroll,
  renderSlotFilterBarHtml,
  renderSocketDotsHtml,
} from './gearSlots.js';

const MAT_LABELS = Object.freeze({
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
      🔧 균열 수리 (억제제 1)
    </button>
  `;
}

/* ---------- Lobby ---------- */

function renderMenu(state, data) {
  const fractured = state.inventoryGear.filter((g) => g.fractured && data.gearsById[g.id]);
  const bagIds = new Set(state.engravingsBag.map((e) => e.id));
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
          <span>${formatGearTitleHtml(data.gearsById[g.id], g)}</span>
          ${renderRepairButton(g, state)}
        </div>
      `
        )
        .join('')}
    </div>
  `;

  const menu = [
    { sub: 'enhance', icon: '🔨', name: '장비 강화', desc: '술식 조율 +1~+10 · 균열 수리' },
    {
      sub: 'engrave',
      icon: '💜',
      name: '각인 전승·정화',
      desc: `각인 장착·해제 · 저주 강제정화 (보관함 ${state.engravingsBag.length}개)`,
    },
    {
      sub: 'mutate',
      icon: '⚗️',
      name: '변이 연금술',
      desc: `각인 2개를 히든 변이로 합성 (${data.mutationRecipes.length}종)`,
      badge: readyMutations > 0 ? `<span class="badge b-overclock">합성 가능 ${readyMutations}</span>` : '',
    },
    { sub: 'expand', icon: '❖', name: '슬롯 확장', desc: '촉매 1개로 ❖ 각인 슬롯 +1' },
  ];

  return `
    <div class="stock-row">
      <span class="badge b-shield">❖ 촉매 ${state.catalysts || 0}</span>
      <span class="badge">안정제 ${state.stabilizers || 0}</span>
      <span class="badge">억제제 ${state.suppressants || 0}</span>
    </div>
    ${repairHtml}
    <div class="menu-list">
      ${menu
        .map(
          (m) => `
        <button type="button" class="menu-card" id="ws-menu-${m.sub}" data-action="facility-sub" data-sub="${m.sub}">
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

/* ---------- Shared gear list (enhance / expand) ---------- */

function renderGearCard({ gear, db, state, sideHtml = '', bodyHtml = '' }) {
  const eqLabel = getEquippedSlotLabel(state, gear.uid);
  const rCls = getRarityBadgeClass(db.rarity);
  return `
    <div class="item-row rarity-card ${rCls} ${eqLabel ? 'equipped-row' : ''}">
      <div class="row-between" style="flex-wrap: nowrap; align-items: flex-start;">
        <div style="min-width: 0; flex: 1;">
          ${formatGearTitleHtml(db, gear)}
          <span class="badge ${rCls}">${db.rarity}</span>
          ${renderSocketDotsHtml((gear.engravings || []).length, maxSlotsOf(gear, db))}
          ${eqLabel ? `<span class="badge b-overclock">${eqLabel}</span>` : ''}
        </div>
        ${sideHtml}
      </div>
      ${bodyHtml}
    </div>
  `;
}

function renderGearList(state, data, renderCard) {
  const activeSlot = state.workshopSlotFilter || 'all';
  const slotOf = (g) => data.gearsById[g.id].slot;
  // Equipped gear first, so the piece opened from the bag is on top.
  const isEquipped = (g) => (getEquippedSlotLabel(state, g.uid) ? 1 : 0);
  const gears = state.inventoryGear
    .filter((g) => Boolean(data.gearsById[g.id]))
    .sort((a, b) => isEquipped(b) - isEquipped(a));

  const groupsHtml = groupItemsBySlot(gears, slotOf, activeSlot)
    .map(
      ({ meta, items }) => `
        <div class="slot-group" data-slot-group="${meta.key}">
          <div class="slot-group-head">
            <span>${meta.icon} ${meta.label}</span>
            <span class="muted mono">${items.length}개</span>
          </div>
          ${
            items.length === 0
              ? `<div class="muted" style="padding: 5px 2px 9px;">보유 중인 ${meta.label} 장비가 없어.</div>`
              : items.map((gear) => renderCard(gear, data.gearsById[gear.id])).join('')
          }
        </div>
      `
    )
    .join('');

  return `
    ${renderSlotFilterBarHtml(activeSlot, 'workshop-slot-filter', countItemsBySlot(gears, slotOf))}
    ${groupsHtml}
  `;
}

/* ---------- 1) Enhancement ---------- */

function renderEnhancePanel(gear, state, data, wantStab) {
  if (gear.fractured) {
    return `
      <div class="enhance-panel">
        <div class="row-between">
          <div>
            <strong style="color: var(--crimson);">⚠️ 과부하 균열 발생</strong>
            <div class="muted">장착 시 DEF -3 · 수리 전 재조율 금지 (억제제 보유 ${state.suppressants || 0})</div>
          </div>
          ${renderRepairButton(gear, state)}
        </div>
      </div>
    `;
  }

  const quote = getEnhanceQuote(state, data, gear.uid, { useStabilizer: wantStab });
  if (quote.reason === 'max_level') {
    return `
      <div class="enhance-panel">
        <div class="row-between">
          <strong style="color: var(--gold);">✦ 술식 조율 최고 단계 (+10)</strong>
          <span class="badge b-overclock">${formatBonusSummary(quote.currentBonus)}</span>
        </div>
      </div>
    `;
  }
  if (!quote.ok || !quote.cost) return '';

  const { cost, rates } = quote;
  const costParts = [`${cost.gold}G`, `◆${cost.shards}`];
  if (cost.catalysts > 0) costParts.push(`❖${cost.catalysts}`);
  for (const m of cost.materials) {
    costParts.push(`${MAT_LABELS[m] || m}(${state.materials?.[m] || 0}/1)`);
  }
  const middleRate = quote.useStabilizer ? `보호 ${rates.protected}%` : `하락 ${rates.downgrade}%`;
  const stabHtml = quote.canUseStabilizer
    ? `<label class="stab-toggle" for="stab-${gear.uid}">
        <input type="checkbox" id="stab-${gear.uid}" data-action="toggle-stabilizer" data-gear-uid="${gear.uid}" ${wantStab ? 'checked' : ''} />
        안정제 사용 (보유 ${state.stabilizers || 0})
      </label>`
    : '';

  return `
    <div class="enhance-panel">
      <div class="row-between" style="align-items: flex-start;">
        <div style="flex: 1; min-width: 170px;">
          <div style="font-size: 12px; font-weight: 700;">
            🛠️ 술식 조율 <span class="mono">+${quote.currentLevel} → +${quote.targetLevel}</span>
          </div>
          <div class="muted" style="font-size: 11px;">
            효과: ${formatBonusSummary(quote.currentBonus)} → <strong>${formatBonusSummary(quote.nextBonus)}</strong>
          </div>
          <div class="muted mono" style="font-size: 10.5px;">비용: ${costParts.join(' · ')}</div>
          <div class="muted mono" style="font-size: 10.5px;">확률: 성공 ${rates.success}% / ${middleRate} / 균열 ${rates.fracture}%</div>
          ${stabHtml}
        </div>
        <button type="button" class="btn btn-sm btn-gold" data-action="enhance-gear" data-gear-uid="${gear.uid}" data-expected-level="${quote.currentLevel}" ${quote.canEnhance ? '' : 'disabled'}>
          조율 +${quote.targetLevel}
        </button>
      </div>
    </div>
  `;
}

function renderEnhance(state, data, stabilizerChoices) {
  const listHtml = renderGearList(state, data, (gear, db) =>
    renderGearCard({
      gear,
      db,
      state,
      sideHtml: getEquippedSlotLabel(state, gear.uid)
        ? ''
        : `<button type="button" class="btn btn-sm" data-action="equip-gear" data-gear-uid="${gear.uid}">장착</button>`,
      bodyHtml: renderEnhancePanel(gear, state, data, Boolean(stabilizerChoices[gear.uid])),
    })
  );
  return `
    <section class="card">
      <div class="card-head">
        <span>🔨 술식 조율 +1~+10</span>
        <span class="muted">안정제 ${state.stabilizers || 0} · 억제제 ${state.suppressants || 0}</span>
      </div>
      ${listHtml}
    </section>
  `;
}

/* ---------- 2) Engraving socket / unsocket / purify: one screen, gear on top, storage below ---------- */

const PURIFY_COST_LABEL = '20G+◆10';

/** Owned gear for the body-slot filter, equipped first. */
function getEngraveGears(state, data) {
  const activeSlot = state.workshopSlotFilter || 'all';
  const all = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
  const isEquipped = (g) => (getEquippedSlotLabel(state, g.uid) ? 1 : 0);
  const shown = all
    .filter((g) => activeSlot === 'all' || data.gearsById[g.id].slot === activeSlot)
    .sort((x, y) => isEquipped(y) - isEquipped(x));
  return { activeSlot, all, shown };
}

function renderGearChip(gear, state, data, selected) {
  const db = data.gearsById[gear.id];
  const enh = Math.max(0, Math.trunc(Number(gear.enhance) || 0));
  const max = maxSlotsOf(gear, db);
  const equipped = Boolean(getEquippedSlotLabel(state, gear.uid));
  return renderGridCellHtml({
    target: `data-action="select-workshop-gear" data-gear-uid="${gear.uid}"`,
    icon: `${SLOT_META_BY_KEY[db.slot].icon}${gear.fractured ? '<i class="cell-crack">⚠️</i>' : ''}`,
    name: getShortName(db.name, 8),
    label: `${db.rarity} ${db.name} +${enh} 각인 ${gear.engravings.length}/${max}${equipped ? ' 장착중' : ''}`,
    tone: getRarityBadgeClass(db.rarity),
    mark: equipped ? 'E' : '',
    badge: enh > 0 ? `+${enh}` : '',
    foot: max > 0 ? renderSocketDotsHtml(gear.engravings.length, max) : '',
    open: selected,
  });
}

function renderSocketedEngraving(eng, gear, state, data) {
  const edb = data.engravingsById[eng.id];
  if (!edb) return '';
  const canPurify = isActiveCurse(eng, data);
  const sealed = canPurify && !isCursePenaltyActive(state, data, eng);
  const canPay = (state.gold || 0) >= 20 && (state.shards || 0) >= 10;
  return `
    <div class="eng-slot-card socket-card ${getEngravingStateClass(eng, data)}">
      <div class="socket-main">
        <div class="socket-name"><strong>${edb.name}</strong> ${renderEngravingStateBadgeHtml(eng, edb, { sealed })}</div>
        <div>강화: ${edb.optDesc}</div>
        ${canPurify ? `<div class="is-curse">저주: ${edb.curseDesc}</div><div class="muted">극복: ${edb.overcomeDesc}</div>` : ''}
      </div>
      <div class="socket-actions">
        <button type="button" class="btn btn-sm" data-action="unsocket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}">해제</button>
        ${
          canPurify
            ? `<button type="button" class="btn btn-sm btn-danger" data-action="purify-eng" data-eng-uid="${eng.uid}" ${canPay ? '' : 'disabled'}>강제정화<small>${PURIFY_COST_LABEL}</small></button>`
            : ''
        }
      </div>
    </div>
  `;
}

/** Selected gear: its engravings, then its empty sockets. An empty socket also accepts the picked engraving. */
function renderSocketPanel(gear, state, data, picked) {
  const db = data.gearsById[gear.id];
  const max = maxSlotsOf(gear, db);
  const emptyCount = Math.max(0, max - gear.engravings.length);
  const eqLabel = getEquippedSlotLabel(state, gear.uid);
  const emptyHtml = Array.from(
    { length: emptyCount },
    () =>
      `<button type="button" class="socket-empty ${picked ? 'is-ready' : ''}" data-action="socket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${picked?.uid || ''}" ${picked ? '' : 'disabled'}>+ 빈 슬롯</button>`
  ).join('');
  const fullHtml =
    emptyCount > 0
      ? ''
      : `<div class="socket-full">
          <span class="muted">${max === 0 ? '각인 슬롯이 없는 장비야' : '각인 슬롯이 꽉 찼어'}</span>
          <button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="expand">❖ 슬롯 확장 →</button>
        </div>`;
  return `
    <div class="socket-panel rarity-card ${getRarityBadgeClass(db.rarity)}">
      <div class="socket-head">
        ${formatGearTitleHtml(db, gear)}
        ${eqLabel ? `<span class="badge b-overclock">${eqLabel}</span>` : ''}
        <span class="socket-count">각인 ${gear.engravings.length}/${max}</span>
      </div>
      <div class="socket-body" data-scroll-key="sockets-${gear.uid}">
        ${gear.engravings.map((eng) => renderSocketedEngraving(eng, gear, state, data)).join('')}
        ${emptyHtml ? `<div class="socket-empties">${emptyHtml}</div>` : ''}
        ${fullHtml}
      </div>
    </div>
  `;
}

function renderStorageCell(eng, data, picked) {
  const edb = data.engravingsById[eng.id];
  const look = getEngravingLook(eng, edb);
  return renderGridCellHtml({
    target: `data-action="select-workshop-eng" data-eng-uid="${eng.uid}"`,
    icon: look.icon,
    name: getShortName(edb.name),
    label: `${edb.name} ${look.status}`,
    tone: look.tone,
    count: look.count,
    open: eng === picked,
  });
}

function renderTransferPreview(eng, gear, state, data) {
  const edb = data.engravingsById[eng.id];
  let button = '<button type="button" class="btn btn-gold" disabled>전승할 장비가 없어</button>';
  if (gear) {
    const db = data.gearsById[gear.id];
    const max = maxSlotsOf(gear, db);
    const isFull = gear.engravings.length >= max;
    button = `<button type="button" class="btn btn-gold" data-action="socket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}" ${isFull ? 'disabled' : ''}>${
      isFull ? `[${db.name}] ${max === 0 ? '각인 슬롯 없음' : `슬롯이 꽉 찼어 (${max}/${max})`}` : `[${db.name}]에 전승하기`
    }</button>`;
  }
  return `
    <div class="inspect-card tone-card ${getEngravingLook(eng, edb).tone}" id="engrave-preview">
      <button type="button" class="inspect-close" data-action="select-workshop-eng" data-eng-uid="" aria-label="상세 닫기">✕</button>
      <div class="inspect-body" data-scroll-key="preview-${eng.uid}">${renderEngravingDetailHtml(state, data, eng)}</div>
      <div class="inspect-actions">${button}</div>
    </div>
  `;
}

function renderEngrave(state, data) {
  const { activeSlot, all, shown } = getEngraveGears(state, data);
  const gear = shown.find((g) => g.uid === state.workshopGearUid) || shown[0] || null;
  const storage = state.engravingsBag.filter((e) => Boolean(data.engravingsById[e.id]));
  const picked = storage.find((e) => e.uid === state.workshopEngUid) || null;

  return `
    ${renderSlotFilterBarHtml(activeSlot, 'workshop-slot-filter', countItemsBySlot(all, (g) => data.gearsById[g.id].slot))}
    ${
      gear
        ? `<div class="gear-strip" data-scroll-key="gear-${activeSlot}" role="group" aria-label="대상 장비 선택">
             ${shown.map((g) => renderGearChip(g, state, data, g === gear)).join('')}
           </div>
           ${renderSocketPanel(gear, state, data, picked)}`
        : '<div class="pick-hint">이 부위 장비가 없어. 다른 부위를 골라 봐~</div>'
    }
    <div class="section-line"><strong>각인 보관함</strong><span>${storage.length}개</span></div>
    ${
      storage.length > 0
        ? `<div class="inv-scroll" data-scroll-key="storage">
             <div class="inv-grid" role="group" aria-label="각인 보관함">${storage.map((e) => renderStorageCell(e, data, picked)).join('')}</div>
           </div>`
        : '<div class="pick-hint">보관함이 비어서 전승할 각인이 없어. 던전에서 파밍해 봐~</div>'
    }
    ${picked ? renderTransferPreview(picked, gear, state, data) : ''}
  `;
}

/* ---------- 3) Mutation ---------- */

function renderMutate(state, data) {
  const bagIds = new Set(state.engravingsBag.map((e) => e.id));
  const rowsHtml = data.mutationRecipes
    .map((rec, idx) => {
      const hasA = bagIds.has(rec.a);
      const hasB = bagIds.has(rec.b);
      const ready = hasA && hasB;
      const resDb = data.engravingsById[rec.result];
      return `
        <div class="item-row row-between">
          <div style="flex: 1; min-width: 170px;">
            <strong>${resDb.name}</strong>
            <div class="muted">${data.engravingsById[rec.a].name} ${hasA ? '✓' : '✗'} + ${data.engravingsById[rec.b].name} ${hasB ? '✓' : '✗'}</div>
            <div class="muted">${resDb.optDesc}</div>
          </div>
          <button type="button" class="btn btn-sm ${ready ? 'btn-gold' : ''}" data-action="synthesize-mut" data-recipe-idx="${idx}" ${ready ? '' : 'disabled'}>
            변이 합성
          </button>
        </div>
      `;
    })
    .join('');

  return `
    <section class="card">
      <div class="card-head">
        <span>⚗️ 히든 변이 합성 (${data.mutationRecipes.length}종)</span>
        <span class="muted">재료는 보관함에!</span>
      </div>
      ${rowsHtml}
    </section>
  `;
}

/* ---------- 4) Slot expansion ---------- */

function renderExpand(state, data) {
  const listHtml = renderGearList(state, data, (gear, db) => {
    const max = maxSlotsOf(gear, db);
    return renderGearCard({
      gear,
      db,
      state,
      sideHtml: `
        <button type="button" class="btn btn-sm btn-primary" style="flex-shrink: 0;" data-action="expand-slot" data-gear-uid="${gear.uid}" ${(state.catalysts || 0) < 1 ? 'disabled' : ''}>
          ❖ 각인 슬롯 +1
        </button>
      `,
      bodyHtml: `<div class="muted" style="margin-top: 3px;">슬롯 ${max}칸 → <strong>${max + 1}칸</strong></div>`,
    });
  });
  return `
    <section class="card">
      <div class="card-head">
        <span>❖ 각인 슬롯 확장</span>
        <span class="badge b-shield">촉매 ${state.catalysts || 0}개 · 1회 1개</span>
      </div>
      ${listHtml}
    </section>
  `;
}

const SUB_VIEWS = {
  enhance: { title: '🔨 장비 강화', render: renderEnhance },
  engrave: { title: '💜 각인 전승·정화', render: renderEngrave, oneScreen: true },
  mutate: { title: '⚗️ 변이 연금술', render: renderMutate },
  expand: { title: '❖ 슬롯 확장', render: renderExpand },
};

export function renderWorkshopView(
  container,
  state,
  data,
  { showBackBar = false, stabilizerChoices = {} } = {}
) {
  const sub = Object.hasOwn(SUB_VIEWS, state.workshopSubView || '') ? SUB_VIEWS[state.workshopSubView] : null;

  if (sub) {
    const html = `
      <div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="menu">← 공방 메뉴</button>
        <strong style="color: var(--gold);">${sub.title}</strong>
      </div>
      ${sub.render(state, data, stabilizerChoices)}
    `;
    renderKeepingScroll(container, sub.oneScreen ? `<div class="one-screen engrave-screen">${html}</div>` : html);
    return;
  }

  const backBarHtml = showBackBar
    ? `<div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
        <strong style="color: var(--gold);">⚗️ 연금 공방</strong>
      </div>`
    : '';
  container.innerHTML = `${backBarHtml}${renderMenu(state, data)}`;
}
