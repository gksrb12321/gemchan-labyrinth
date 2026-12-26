/**
 * Appraiser & Dismantle facility inside Town (감정소 · 분해소).
 * Two sub-views switched by the top tabs (state.appraiserSubView): 'appraise' | 'dismantle'.
 * One screen: the tabs and the batch buttons stay, only the item list scrolls.
 */

import {
  dismantleReward, identifyRelic,
  RELIC_KINDS,
  appraiseBatch,
  dismantleBatch,
  getAppraisalCost,
  getRelicCandidates,
  isValidRarity,
} from '../engine/appraiser.js';
import { getProficiencyLevel, proficiencyPrice } from '../engine/state.js';
import {
  formatGearTitleHtml,
  getRarityBadgeClass,
  groupItemsBySlot,
  renderKeepingScroll,
  renderRelicMainHtml,
} from './gearSlots.js';
import { townEffects } from '../engine/town.js';
import { icon } from './icons.js';

const KIND_LABELS = { gear: '장비 유물', engraving: '각인 결정', relic_box: '유물 보따리' };

/**
 * Runs a batch on a throwaway copy, so a button shows exactly what the tap will do:
 * storage order, gold running out halfway and a proficiency level gained on the way are all included.
 */
function previewBatch(run, state, data, options) {
  const copy = {
    ...state,
    inventoryGear: [...state.inventoryGear],
    engravingsBag: [...state.engravingsBag],
    unidentifiedRelics: [...(state.unidentifiedRelics || [])],
    proficiencies: { ...state.proficiencies },
  };
  return run(copy, data, options, () => 0);
}

/** Also used by the town badge and by the confirmation in main.js. */
export function previewDismantle(state, data, maxRarity = '고급') {
  return previewBatch(dismantleBatch, state, data, { maxRarity });
}

/** "−9%" for the proficiencies that lower a gold price. */
export function getDiscountText(state, key) {
  const prof=proficiencyPrice(state,key,100);
  const pct=key==='appraisal' ? townEffects(state,'appraiser').appraisalGoldDiscountPct || 0 : 0;
  const percent = 100-Math.round(prof*(100-pct)/100);
  return percent > 0 ? `−${percent}%` : '할인 없음';
}

function renderRelicRow(relic, state, data) {
  const validRarity = isValidRarity(relic.rolledRarity);
  const hasPool =
    RELIC_KINDS.includes(relic.kind) && validRarity && getRelicCandidates(relic, data).length > 0;
  const cost = getAppraisalCost(relic, state);
  const info=identifyRelic(state,data,relic);
  const slot=({weapon:'무기',armor:'방어구',acc:'장신구'})[info?.slot];
  const canOpen = hasPool && cost !== null;
  const canAppraise = canOpen && (state.gold || 0) >= cost;
  const rarityCls = validRarity ? `rarity-card ${getRarityBadgeClass(relic.rolledRarity)}` : '';
  return `
    <div class="item-row row-between ${rarityCls}">
      ${renderRelicMainHtml(relic, `${relic.floorId} · ${KIND_LABELS[relic.kind] || '알 수 없음'}${slot?' · '+slot:''}`)}
      <button type="button" class="btn btn-sm btn-gold" data-action="appraise-relic" data-relic-uid="${relic.uid}" ${canAppraise ? '' : 'disabled'}>
        ${canOpen ? `${icon('appraiser')} ${info?.dual?'선택 감정':'감정'} (${cost}G)` : '손상/감정불가'}
      </button>
    </div>
  `;
}

function renderAppraiseSection(relics, state, data) {
  const batch = previewBatch(appraiseBatch, state, data);
  const short = (batch.skipped || []).filter((s) => s.reason === 'insufficient_gold').length;
  const listHtml =
    relics.length === 0
      ? '<div class="muted">감정할 미감정 유물이 없어. 던전 유물 진열장, 보라 상자, B1F~EX 몬스터를 털어 와~</div>'
      : relics.map((r) => renderRelicRow(r, state, data)).join('');
  return `
    <button type="button" class="btn btn-gold batch-btn" data-action="appraise-batch" ${batch.count > 0 ? '' : 'disabled'}>${icon('appraiser')} 일괄 감정 (가능 ${batch.count || 0}개 · 총 ${batch.totalGoldSpent || 0}G)</button>
    <div class="section-line">
      <span>${short > 0 ? `골드가 모자라 ${short}개는 남아` : batch.count > 0 ? '한 번에 전부 감정해 줄게~' : ''}</span>
      <span class="badge b-overclock">감정 숙련 Lv.${getProficiencyLevel(state, 'appraisal')} · ${getDiscountText(state, 'appraisal')}</span>
    </div>
    <div class="inv-scroll" data-scroll-key="appraise">${listHtml}</div>
  `;
}

function renderDismantleRow(gear, data, state) {
  const db = data.gearsById[gear.id];
  const reward = dismantleReward(state,db.rarity);
  const rCls = getRarityBadgeClass(db.rarity);
  const engCount = (gear.engravings || []).length;
  return `
    <div class="item-row row-between rarity-card ${rCls}">
      <div style="flex: 1; min-width: 150px;">
        ${formatGearTitleHtml(db, gear, data)} <span class="badge ${rCls}">${db.rarity}</span>
        <div class="muted">분해 시 골드 +${reward.gold}, 파편 +${reward.shards}, 강화석·분해금속 각 +1${reward.dust?' · 수식어 가루 +1':''}${engCount > 0 ? ` (장착 각인 ${engCount}개 안전 회수)` : ''}</div>
      </div>
      <button type="button" class="btn btn-sm btn-danger" data-action="dismantle-gear" data-gear-uid="${gear.uid}" ${gear.locked === true ? 'disabled' : ''}>
        ${gear.locked === true ? `${icon('lock')} 잠김` : `${icon('dismantle')} 분해`}
      </button>
    </div>
  `;
}

function renderBatchDismantleBtn(state, data, maxRarity, label) {
  const { count = 0, totalGold = 0, totalShards = 0 } = previewDismantle(state, data, maxRarity);
  return `
    <button type="button" class="btn btn-danger batch-btn" data-action="dismantle-batch" data-max-rarity="${maxRarity}" ${count > 0 ? '' : 'disabled'}>
      <span>${icon('dismantle')} ${label} (${count})</span>
      <small>${count > 0 ? `+${totalGold}G · ◆+${totalShards} · 강화석·금속 각 +${count}` : '대상 없음'}</small>
    </button>
  `;
}

function renderDismantleSection(spareGear, state, data) {
  const groupsHtml = groupItemsBySlot(spareGear, (g) => data.gearsById[g.id].slot)
    .filter((grp) => grp.items.length > 0)
    .map(
      ({ meta, items }) => `
        <div class="slot-group" data-slot-group="${meta.key}">
          <div class="slot-group-head">
            <span>${meta.icon} ${meta.label}</span>
            <span class="muted mono">${items.length}개</span>
          </div>
          ${items.map((g) => renderDismantleRow(g, data, state)).join('')}
        </div>
      `
    )
    .join('');
  return `
    <div class="batch-pair">
      ${renderBatchDismantleBtn(state, data, '일반', '일반 일괄 분해')}
      ${renderBatchDismantleBtn(state, data, '고급', '일반+고급 일괄 분해')}
    </div>
    <div class="batch-note">${icon('shield')} 장착·잠금·강화·프리셋·품질 120·이식 장비 자동 보호</div>
    <div class="inv-scroll" data-scroll-key="dismantle">
      ${groupsHtml || '<div class="muted">분해할 여분 장비가 없어. (장착 중인 장비는 보호돼!)</div>'}
    </div>
  `;
}

export function renderAppraiserView(container, state, data) {
  const relics = (state.unidentifiedRelics || []).filter(Boolean);
  const equippedSet = new Set(Object.values(state.equipped || {}));
  const spareGear = state.inventoryGear.filter((g) => g && !equippedSet.has(g.uid) && isValidRarity(data.gearsById[g.id]?.rarity));
  const isDismantle = state.appraiserSubView === 'dismantle';

  renderKeepingScroll(
    container,
    `
    <div class="one-screen appraiser-screen" data-tab="${isDismantle ? 'dismantle' : 'appraise'}">
      <div class="picker-head">
        <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub" aria-label="도시 광장으로">←</button>
        <button type="button" class="sub-tab-btn ${isDismantle ? '' : 'active'}" data-action="facility-sub" data-sub="appraise">${icon('appraiser')} 유물 감정 (${relics.length})</button>
        <button type="button" class="sub-tab-btn ${isDismantle ? 'active' : ''}" data-action="facility-sub" data-sub="dismantle">${icon('dismantle')} 장비 분해 (${spareGear.length})</button>
      </div>
      ${isDismantle ? renderDismantleSection(spareGear, state, data) : renderAppraiseSection(relics, state, data)}
    </div>
  `
  );
}
