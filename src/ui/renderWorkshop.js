/**
 * Workshop screen inside Town:
 * - Slot-separated Gear Engraving Socketing / Purification / Slot Expansion
 * - All 8 Hidden Mutation Synthesis recipes
 */

import { isActiveCurse, isCommonEngraving } from '../engine/state.js';
import { getEnhanceQuote } from '../engine/workshop.js';
import {
  countItemsBySlot,
  formatGearTitleHtml,
  getEquippedSlotLabel,
  getRarityBadgeClass,
  groupItemsBySlot,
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

function formatEngravingTag(eng, db) {
  if (db.mutated) return '<span class="badge b-overclock">★변이완성</span>';
  if (isCommonEngraving(db)) return '<span class="badge b-good">✨기초</span>';
  if (eng.state === 'overcome') return '<span class="badge b-overclock">🌟해저주(100%)</span>';
  if (eng.state === 'purified') return '<span class="badge b-shield">💧정화(50%)</span>';
  return `<span class="badge b-curse">💜저주활성(${eng.progress || 0}/${db.target})</span>`;
}

export function renderWorkshopView(
  container,
  state,
  data,
  { showBackBar = false, stabilizerChoices = {} } = {}
) {
  const activeSlot = state.workshopSlotFilter || 'all';
  const validGear = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
  const slotCounts = countItemsBySlot(validGear, (g) => data.gearsById[g.id].slot);
  const groups = groupItemsBySlot(validGear, (g) => data.gearsById[g.id].slot, activeSlot);

  const bagOptions = state.engravingsBag
    .map((e) => {
      const edb = data.engravingsById[e.id];
      const stLabel = edb && isCommonEngraving(edb)
        ? '기초'
        : edb?.mutated
          ? '변이'
          : e.state === 'overcome'
            ? '해저주'
            : e.state === 'purified'
              ? '정화50%'
              : '저주활성';
      return `<option value="${e.uid}">${edb?.name || e.id} (${stLabel})</option>`;
    })
    .join('');

  const groupedGearHtml = groups
    .map(({ meta, items }) => {
      const cards =
        items.length === 0
          ? `<div class="muted" style="padding: 5px 2px 9px;">보유 중인 ${meta.label} 장비가 없어.</div>`
          : items
              .map((gear) => {
                const db = data.gearsById[gear.id];
                const eqLabel = getEquippedSlotLabel(state, gear.uid);
                const isEq = Boolean(eqLabel);
                const maxSlots = db.slots + (gear.extraSlots || 0);
                const rCls = getRarityBadgeClass(db.rarity);
                const wantStab = Boolean(stabilizerChoices[gear.uid]);
                const quote = getEnhanceQuote(state, data, gear.uid, { useStabilizer: wantStab });

                let enhancePanelHtml = '';
                if (gear.fractured) {
                  enhancePanelHtml = `
                    <div class="enhance-panel">
                      <div class="row-between">
                        <div>
                          <strong style="color: var(--crimson);">⚠️ 과부하 균열 발생</strong>
                          <div class="muted">장착 시 DEF -3 · 수리 전 재조율 금지 (억제제 보유 ${state.suppressants || 0})</div>
                        </div>
                        <button type="button" class="btn btn-sm btn-danger" data-action="clear-fracture" data-gear-uid="${gear.uid}" ${(state.suppressants || 0) < 1 ? 'disabled' : ''}>
                          🔧 균열 수리 (억제제 1)
                        </button>
                      </div>
                    </div>
                  `;
                } else if (quote.reason === 'max_level') {
                  enhancePanelHtml = `
                    <div class="enhance-panel">
                      <div class="row-between">
                        <strong style="color: var(--gold);">✦ 술식 조율 최고 단계 (+10)</strong>
                        <span class="badge b-overclock">${formatBonusSummary(quote.currentBonus)}</span>
                      </div>
                    </div>
                  `;
                } else if (quote.ok && quote.cost) {
                  const matText =
                    quote.cost.materials.length > 0
                      ? ` · ${quote.cost.materials.map((m) => `${MAT_LABELS[m] || m}(${state.materials?.[m] || 0}/1)`).join(', ')}`
                      : '';
                  const catText = quote.cost.catalysts > 0 ? ` · ❖${quote.cost.catalysts}` : '';
                  const rateText = quote.useStabilizer
                    ? `성공 ${quote.rates.success}% / 보호 ${quote.rates.protected}% / 균열 ${quote.rates.fracture}%`
                    : `성공 ${quote.rates.success}% / 하락 ${quote.rates.downgrade}% / 균열 ${quote.rates.fracture}%`;
                  const stabHtml = quote.canUseStabilizer
                    ? `<label class="stab-toggle" for="stab-${gear.uid}">
                        <input type="checkbox" id="stab-${gear.uid}" data-action="toggle-stabilizer" data-gear-uid="${gear.uid}" ${wantStab ? 'checked' : ''} />
                        안정제 사용 (보유 ${state.stabilizers || 0})
                      </label>`
                    : '';
                  enhancePanelHtml = `
                    <div class="enhance-panel">
                      <div class="row-between" style="align-items: flex-start;">
                        <div style="flex: 1; min-width: 170px;">
                          <div style="font-size: 12px; font-weight: 700;">
                            🛠️ 술식 조율 <span class="mono">+${quote.currentLevel} → +${quote.targetLevel}</span>
                          </div>
                          <div class="muted" style="font-size: 11px;">
                            효과: ${formatBonusSummary(quote.currentBonus)} → <strong>${formatBonusSummary(quote.nextBonus)}</strong>
                          </div>
                          <div class="muted mono" style="font-size: 10.5px;">
                            비용: ${quote.cost.gold}G · ◆${quote.cost.shards}${catText}${matText}
                          </div>
                          <div class="muted mono" style="font-size: 10.5px;">확률: ${rateText}</div>
                          ${stabHtml}
                        </div>
                        <button type="button" class="btn btn-sm btn-gold" data-action="enhance-gear" data-gear-uid="${gear.uid}" data-expected-level="${quote.currentLevel}" ${quote.canEnhance ? '' : 'disabled'}>
                          조율 +${quote.targetLevel}
                        </button>
                      </div>
                    </div>
                  `;
                }

                const engsHtml = (gear.engravings || [])
                  .map((eng) => {
                    const edb = data.engravingsById[eng.id];
                    if (!edb) return '';
                    const canPurify = isActiveCurse(eng, data);
                    return `
                      <div class="eng-slot-card state-${eng.state}">
                        <div class="row-between">
                          <strong>${edb.name}</strong>
                          ${formatEngravingTag(eng, edb)}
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
                  })
                  .join('');

                return `
                  <div class="item-row ${isEq ? 'equipped-row' : ''}">
                    <div class="row-between" style="flex-wrap: nowrap; align-items: flex-start;">
                      <div style="min-width: 0; flex: 1;">
                        ${formatGearTitleHtml(db, gear)}
                        <span class="badge ${rCls}">${db.rarity}</span>
                        ${renderSocketDotsHtml((gear.engravings || []).length, maxSlots)}
                      </div>
                      <div class="row-gap" style="flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end;">
                        <button type="button" class="btn btn-sm ${isEq ? 'btn-gold' : ''}" data-action="equip-gear" data-gear-uid="${gear.uid}">
                          ${eqLabel || '장착'}
                        </button>
                        <button type="button" class="btn btn-sm btn-primary" data-action="expand-slot" data-gear-uid="${gear.uid}" ${state.catalysts < 1 ? 'disabled' : ''}>
                          ❖ 각인 슬롯 +1
                        </button>
                      </div>
                    </div>
                    <div class="muted" style="margin-top: 3px;">${db.passive}</div>
                    ${enhancePanelHtml}
                    ${engsHtml}
                    ${
                      gear.engravings.length < maxSlots && state.engravingsBag.length > 0
                        ? `
                      <div class="row-gap" style="margin-top: 8px;">
                        <select class="select-input" id="sel-${gear.uid}">${bagOptions}</select>
                        <button type="button" class="btn btn-sm btn-primary" data-action="socket-eng" data-gear-uid="${gear.uid}">전승</button>
                      </div>
                    `
                        : ''
                    }
                  </div>
                `;
              })
              .join('');

      return `
        <div class="slot-group" data-slot-group="${meta.key}">
          <div class="slot-group-head">
            <span>${meta.icon} ${meta.label}</span>
            <span class="muted mono">${items.length}개</span>
          </div>
          ${cards}
        </div>
      `;
    })
    .join('');

  const mutHtml = data.mutationRecipes
    .map((rec, idx) => {
      const hasA = state.engravingsBag.some((x) => x.id === rec.a);
      const hasB = state.engravingsBag.some((x) => x.id === rec.b);
      const resDb = data.engravingsById[rec.result];
      const aDb = data.engravingsById[rec.a];
      const bDb = data.engravingsById[rec.b];
      return `
        <div class="item-row row-between">
          <div style="flex: 1; min-width: 170px;">
            <strong>${resDb.name}</strong>
            <div class="muted">${aDb.name} ${hasA ? '✓' : '✗'} + ${bDb.name} ${hasB ? '✓' : '✗'}</div>
            <div class="muted">${resDb.optDesc}</div>
          </div>
          <button type="button" class="btn btn-sm ${hasA && hasB ? 'btn-gold' : ''}" data-action="synthesize-mut" data-recipe-idx="${idx}" ${hasA && hasB ? '' : 'disabled'}>
            변이 합성
          </button>
        </div>
      `;
    })
    .join('');

  const backBarHtml = showBackBar
    ? `<div class="back-bar">
        <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
        <strong style="color: var(--gold);">⚗️ 연금 공방</strong>
      </div>`
    : '';

  container.innerHTML = `
    ${backBarHtml}
    <section class="card">
      <div class="card-head">
        <span>🛠️ 술식 조율 · 각인 전승 & 정화</span>
        <span class="muted">안정제 ${state.stabilizers || 0} · 억제제 ${state.suppressants || 0} · 각인 ${state.engravingsBag.length}</span>
      </div>
      ${renderSlotFilterBarHtml(activeSlot, 'workshop-slot-filter', slotCounts)}
      ${groupedGearHtml}
    </section>

    <section class="card">
      <div class="card-head">
        <span>⚗️ 히든 변이 합성 (${data.mutationRecipes.length}종)</span>
        <span class="muted">재료는 보관함에!</span>
      </div>
      ${mutHtml}
    </section>
  `;
}
