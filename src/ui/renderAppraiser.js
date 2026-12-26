/**
 * Appraiser & Dismantle facility inside Town (감정소 · 분해소).
 * Two sub-views switched by the top tabs (state.appraiserSubView): 'appraise' | 'dismantle'.
 */

import {
  DISMANTLE_REWARDS,
  RELIC_KINDS,
  getAppraisalCost,
  getRelicCandidates,
  isValidRarity,
} from '../engine/appraiser.js';
import {
  formatGearTitleHtml,
  getRarityBadgeClass,
  groupItemsBySlot,
  renderRelicMainHtml,
} from './gearSlots.js';

const KIND_LABELS = { gear: '장비 유물', engraving: '각인 결정', relic_box: '유물 보따리' };

function renderRelicRow(relic, state, data) {
  const validRarity = isValidRarity(relic.rolledRarity);
  const hasPool =
    RELIC_KINDS.includes(relic.kind) && validRarity && getRelicCandidates(relic, data).length > 0;
  const cost = getAppraisalCost(relic, state);
  const canOpen = hasPool && cost !== null;
  const canAppraise = canOpen && (state.gold || 0) >= cost;
  const rarityCls = validRarity ? `rarity-card ${getRarityBadgeClass(relic.rolledRarity)}` : '';
  return `
    <div class="item-row row-between ${rarityCls}">
      ${renderRelicMainHtml(relic, `${relic.floorId} · ${KIND_LABELS[relic.kind] || '알 수 없음'}`)}
      <button type="button" class="btn btn-sm btn-gold" data-action="appraise-relic" data-relic-uid="${relic.uid}" ${canAppraise ? '' : 'disabled'}>
        ${canOpen ? `🔍 감정 (${cost}G)` : '손상/감정불가'}
      </button>
    </div>
  `;
}

function renderAppraiseSection(relics, state, data) {
  const listHtml =
    relics.length === 0
      ? '<div class="muted">감정할 미감정 유물이 없어. 던전 유물 진열장, 보라 상자, B1F~EX 몬스터를 털어 와~</div>'
      : relics.map((r) => renderRelicRow(r, state, data)).join('');
  return `
    <section class="card">
      <div class="card-head">
        <span>🔍 미감정 유물 감정</span>
        <span class="badge mono">${relics.length}개 대기</span>
      </div>
      ${listHtml}
    </section>
  `;
}

function renderDismantleRow(gear, data) {
  const db = data.gearsById[gear.id];
  const reward = DISMANTLE_REWARDS[db.rarity];
  const rCls = getRarityBadgeClass(db.rarity);
  const engCount = (gear.engravings || []).length;
  return `
    <div class="item-row row-between rarity-card ${rCls}">
      <div style="flex: 1; min-width: 150px;">
        ${formatGearTitleHtml(db, gear)} <span class="badge ${rCls}">${db.rarity}</span>
        <div class="muted">분해 시 골드 +${reward.gold}, 파편 +${reward.shards}${engCount > 0 ? ` (장착 각인 ${engCount}개 안전 회수)` : ''}</div>
      </div>
      <button type="button" class="btn btn-sm btn-danger" data-action="dismantle-gear" data-gear-uid="${gear.uid}" ${gear.locked === true ? 'disabled' : ''}>
        ${gear.locked === true ? '🔒 잠김' : '♻️ 분해'}
      </button>
    </div>
  `;
}

function renderDismantleSection(spareGear, data) {
  const groupsHtml = groupItemsBySlot(spareGear, (g) => data.gearsById[g.id].slot)
    .filter((grp) => grp.items.length > 0)
    .map(
      ({ meta, items }) => `
        <div class="slot-group" data-slot-group="${meta.key}">
          <div class="slot-group-head">
            <span>${meta.icon} ${meta.label}</span>
            <span class="muted mono">${items.length}개</span>
          </div>
          ${items.map((g) => renderDismantleRow(g, data)).join('')}
        </div>
      `
    )
    .join('');
  return `
    <section class="card">
      <div class="card-head">
        <span>♻️ 여분 장비 분해</span>
        <span class="muted">장착 각인 안전 반환</span>
      </div>
      ${groupsHtml || '<div class="muted">분해할 여분 장비가 없어. (장착 중인 장비는 보호돼!)</div>'}
    </section>
  `;
}

export function renderAppraiserView(container, state, data) {
  const relics = (state.unidentifiedRelics || []).filter(Boolean);
  const equippedSet = new Set(Object.values(state.equipped || {}));
  const spareGear = state.inventoryGear.filter((g) => g && !equippedSet.has(g.uid) && isValidRarity(data.gearsById[g.id]?.rarity));
  const isDismantle = state.appraiserSubView === 'dismantle';

  container.innerHTML = `
    <div class="back-bar">
      <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
      <strong style="color: var(--gold);">🔍 감정소 · 분해소</strong>
    </div>

    <div class="sub-tabs" style="--tabs: 2;">
      <button type="button" class="sub-tab-btn ${isDismantle ? '' : 'active'}" data-action="facility-sub" data-sub="appraise">🔍 유물 감정 (${relics.length})</button>
      <button type="button" class="sub-tab-btn ${isDismantle ? 'active' : ''}" data-action="facility-sub" data-sub="dismantle">♻️ 장비 분해 (${spareGear.length})</button>
    </div>

    ${isDismantle ? renderDismantleSection(spareGear, data) : renderAppraiseSection(relics, state, data)}
  `;
}
