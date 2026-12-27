/**
 * Appraiser & Dismantle facility inside Town (감정소 · 분해소).
 * Two sub-views switched by the top tabs (state.appraiserSubView): 'appraise' | 'dismantle'.
 * Every relic and every spare piece is one row with the frame and tag of its grade.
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
import { getEnhanceLevel, getGearInfo } from '../engine/gear.js';
import { ownerOf } from '../engine/party.js';
import { townEffects } from '../engine/town.js';
import { renderFacilityBarHtml, renderSegTabsHtml } from './facility.js';
import { groupItemsBySlot, renderItemRowHtml, renderKeepingScroll } from './gearSlots.js';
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

const SLOT_NAMES = { weapon: '무기', armor: '방어구', acc: '장신구' };

function renderRelicRow(relic, state, data) {
  const valid = isValidRarity(relic.rolledRarity);
  const hasPool = RELIC_KINDS.includes(relic.kind) && valid && getRelicCandidates(relic, data).length > 0;
  const cost = getAppraisalCost(relic, state);
  const info = identifyRelic(state, data, relic);
  const slot = SLOT_NAMES[info?.slot];
  const canOpen = hasPool && cost !== null;
  const canPay = canOpen && (state.gold || 0) >= cost;
  return renderItemRowHtml({
    rarity: valid ? relic.rolledRarity : '일반',
    name: slot || KIND_LABELS[relic.kind] || '알 수 없음',
    pills: info?.dual ? '<span class="s-pill info">둘 중 선택</span>' : '',
    sub: `${relic.floorId} · ${relic.label}`,
    side: `<button type="button" class="pill-btn accent" data-action="appraise-relic" data-relic-uid="${relic.uid}" ${canPay ? '' : 'disabled'}>${canOpen ? `감정 <span class="mono">${cost}G</span>` : '감정 불가'}</button>`,
  });
}

function renderAppraiseSection(relics, state, data) {
  const batch = previewBatch(appraiseBatch, state, data);
  const short = (batch.skipped || []).filter((s) => s.reason === 'insufficient_gold').length;
  const note = short > 0 ? `골드가 모자라 ${short}개는 남아` : batch.count > 0 ? '한 번에 전부 감정해 줄게~' : '';
  return `
    <button type="button" class="cta-btn" data-action="appraise-batch" ${batch.count > 0 ? '' : 'disabled'}>${icon('appraiser')} 일괄 감정 · <span class="mono">${batch.count || 0}개 · ${batch.totalGoldSpent || 0}G</span></button>
    <div class="section-head"><span class="card-text">${note}</span><span class="s-pill info">감정 숙련 Lv.${getProficiencyLevel(state, 'appraisal')} · ${getDiscountText(state, 'appraisal')}</span></div>
    <div class="list-col">${relics.map((r) => renderRelicRow(r, state, data)).join('') || '<div class="empty-row">감정할 유물이 없어. 전투와 보물상자, 정예와 수문장을 털어 와~</div>'}</div>`;
}

function renderDismantleRow(gear, state, data) {
  const db = data.gearsById[gear.id];
  const reward = dismantleReward(state, db.rarity);
  const enh = getEnhanceLevel(gear);
  const engravings = (gear.engravings || []).length;
  const locked = gear.locked === true;
  return renderItemRowHtml({
    rarity: db.rarity,
    name: db.name,
    plus: enh > 0 ? `+${enh}` : '',
    sub: `${getGearInfo(gear, data)}<br>골드 +${reward.gold} · 파편 +${reward.shards} · 강화석·분해금속 각 +1${reward.dust ? ' · 수식어 가루 +1' : ''}${engravings > 0 ? ` · 각인 ${engravings}개 회수` : ''}`,
    side: `<button type="button" class="pill-btn danger" data-action="dismantle-gear" data-gear-uid="${gear.uid}" ${locked ? 'disabled' : ''}>${locked ? `${icon('lock')} 잠김` : '분해'}</button>`,
  });
}

function renderBatchDismantleBtn(state, data, maxRarity, label) {
  const { count = 0, totalGold = 0, totalShards = 0 } = previewDismantle(state, data, maxRarity);
  return `
    <button type="button" class="contract-chip is-danger" data-action="dismantle-batch" data-max-rarity="${maxRarity}" ${count > 0 ? '' : 'disabled'}>
      <strong>${icon('dismantle')} ${label} (${count})</strong>
      <small class="mono">${count > 0 ? `+${totalGold}G · ◆+${totalShards} · 강화석·금속 각 +${count}` : '대상 없음'}</small>
    </button>`;
}

function renderDismantleSection(spareGear, state, data) {
  const groups = groupItemsBySlot(spareGear, (g) => data.gearsById[g.id].slot)
    .filter((group) => group.items.length > 0)
    .map(({ meta, items }) => `
      <div class="section-head" data-slot-group="${meta.key}"><span class="section-title">${meta.label}</span><span class="muted mono">${items.length}개</span></div>
      <div class="list-col">${items.map((g) => renderDismantleRow(g, state, data)).join('')}</div>`)
    .join('');
  return `
    <div class="contract-row">
      ${renderBatchDismantleBtn(state, data, '일반', '일반 일괄 분해')}
      ${renderBatchDismantleBtn(state, data, '고급', '일반+고급 일괄 분해')}
    </div>
    <div class="notice"><span>${icon('shield')} 장착·잠금·강화·프리셋·품질 120·이식 장비 자동 보호</span></div>
    ${groups || '<div class="empty-row">분해할 여분 장비가 없어. (장착 중인 장비는 보호돼!)</div>'}`;
}

/** Spare pieces that can be taken apart: nobody wears them and the catalogue allows it. */
function getSpareGear(state, data) {
  const worn = state.party ? (uid) => ownerOf(state, uid) !== null : (uid) => Object.values(state.equipped || {}).includes(uid);
  return state.inventoryGear.filter((g) => {
    const db = g && data.gearsById[g.id];
    return db && isValidRarity(db.rarity) && !db.partyOnly && !worn(g.uid);
  });
}

export function renderAppraiserView(container, state, data) {
  const relics = (state.unidentifiedRelics || []).filter(Boolean);
  const spareGear = getSpareGear(state, data);
  const sub = state.appraiserSubView === 'dismantle' ? 'dismantle' : 'appraise';
  renderKeepingScroll(container, `
    <div class="page appraiser-screen" data-tab="${sub}">
      ${renderFacilityBarHtml(`${icon('appraiser')} 감정소 · 분해소`)}
      ${renderSegTabsHtml([['appraise', '유물 감정', relics.length], ['dismantle', '장비 분해', spareGear.length]], sub, { action: 'facility-sub', key: 'sub', label: '감정소' })}
      ${sub === 'dismantle' ? renderDismantleSection(spareGear, state, data) : renderAppraiseSection(relics, state, data)}
    </div>`);
}
