/**
 * Workshop facility inside Town (연금 공방).
 * Lobby menu -> four sub-views, chosen by state.workshopSubView:
 * 'enhance' (+1~+10 & fracture repair) | 'engrave' (socket / unsocket / purify) | 'mutate' | 'expand' (slot +1)
 */

import { isActiveCurse, isCommonEngraving } from '../engine/state.js';
import { getEnhanceQuote } from '../engine/workshop.js';
import {
  countItemsBySlot,
  formatGearTitleHtml,
  getEquippedSlotLabel,
  getRarityBadgeClass,
  groupItemsBySlot,
  renderEngravingStateBadgeHtml,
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

/* ---------- Shared gear list (enhance / engrave / expand) ---------- */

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

/* ---------- 2) Engraving socket / unsocket / purify ---------- */

function getEngravingOptionLabel(eng, edb) {
  if (!edb) return eng.id;
  let status = '저주활성';
  if (isCommonEngraving(edb)) status = '기초';
  else if (edb.mutated) status = '변이';
  else if (eng.state === 'overcome') status = '극복';
  else if (eng.state === 'purified') status = '정화50%';
  return `${edb.name} (${status})`;
}

function renderSocketedEngraving(eng, gear, data) {
  const edb = data.engravingsById[eng.id];
  if (!edb) return '';
  const canPurify = isActiveCurse(eng, data);
  return `
    <div class="eng-slot-card state-${eng.state}">
      <div class="row-between">
        <strong>${edb.name}</strong>
        ${renderEngravingStateBadgeHtml(eng, edb)}
      </div>
      <div class="muted" style="margin-top: 3px;">
        강화: ${edb.optDesc}<br/>
        ${canPurify ? `저주: ${edb.curseDesc} (극복: ${edb.overcomeDesc})` : '저주 페널티 없음'}
      </div>
      <div class="row-gap" style="margin-top: 6px;">
        <button type="button" class="btn btn-sm" data-action="unsocket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${eng.uid}">해제</button>
        ${
          canPurify
            ? `<button type="button" class="btn btn-sm btn-danger" data-action="purify-eng" data-eng-uid="${eng.uid}">강제정화(20G+10◆)</button>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderEngrave(state, data) {
  const bagOptions = state.engravingsBag
    .map((e) => `<option value="${e.uid}">${getEngravingOptionLabel(e, data.engravingsById[e.id])}</option>`)
    .join('');

  const listHtml = renderGearList(state, data, (gear, db) => {
    const engravings = gear.engravings || [];
    let socketHtml = '';
    if (engravings.length >= maxSlotsOf(gear, db)) {
      socketHtml = `
        <div class="row-between" style="margin-top: 7px;">
          <span class="muted">${engravings.length === 0 ? '각인 슬롯이 없는 장비야' : '각인 슬롯이 꽉 찼어'}</span>
          <button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="expand">❖ 슬롯 확장 →</button>
        </div>
      `;
    } else if (bagOptions) {
      socketHtml = `
        <div class="row-gap" style="margin-top: 8px;">
          <select class="select-input" id="sel-${gear.uid}" aria-label="${db.name}에 전승할 각인">${bagOptions}</select>
          <button type="button" class="btn btn-sm btn-primary" data-action="socket-eng" data-gear-uid="${gear.uid}">전승</button>
        </div>
      `;
    }
    return renderGearCard({
      gear,
      db,
      state,
      bodyHtml: engravings.map((eng) => renderSocketedEngraving(eng, gear, data)).join('') + socketHtml,
    });
  });

  return `
    <section class="card">
      <div class="card-head">
        <span>💜 각인 전승 & 정화</span>
        <span class="muted">보관함 ${state.engravingsBag.length}개</span>
      </div>
      ${bagOptions ? '' : '<div class="muted" style="margin-bottom: 8px;">보관함이 비어서 전승할 각인이 없어.</div>'}
      ${listHtml}
    </section>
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
  engrave: { title: '💜 각인 전승·정화', render: renderEngrave },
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
    container.innerHTML = `
      <div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="facility-sub" data-sub="menu">← 공방 메뉴</button>
        <strong style="color: var(--gold);">${sub.title}</strong>
      </div>
      ${sub.render(state, data, stabilizerChoices)}
    `;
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
