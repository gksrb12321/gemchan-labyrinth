import {
  RELIC_KINDS,
  appraiseBatch,
  dismantleBatch,
  dismantleReward,
  getAppraisalCost,
  getRelicCandidates,
  identifyRelic,
  isValidRarity,
} from '../../engine/appraiser.js';
import { getEnhanceLevel, getGearInfo } from '../../engine/gear.js';
import { ownerOf } from '../../engine/stage10.js';
import { getProficiencyLevel, proficiencyPrice } from '../../engine/state.js';
import { townEffects } from '../../engine/town.js';
import { icon } from '../../ui/icons.js';
import { facilityHeading, itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import { groupBySlot } from '../components/slots.js';

const RELIC_KINDS_LABELS = {
  gear: '장비 유물',
  engraving: '각인 결정',
  relic_box: '유물 보따리',
};

function previewBatch(operation, state, data, options) {
  const copy = {
    ...state,
    inventoryGear: [...state.inventoryGear],
    engravingsBag: [...state.engravingsBag],
    unidentifiedRelics: [...(state.unidentifiedRelics || [])],
    proficiencies: {
      ...state.proficiencies,
    },
  };
  return operation(copy, data, options, () => 0);
}

export function previewDismantle(state, data, maxRarity = '고급') {
  return previewBatch(dismantleBatch, state, data, {
    maxRarity,
  });
}

export function discountText(state, proficiency) {
  const baseCost = proficiencyPrice(state, proficiency, 100);
  const discountPct =
    (proficiency === 'appraisal' && townEffects(state, 'appraiser').appraisalGoldDiscountPct) || 0;
  const savingsPct = 100 - Math.round((baseCost * (100 - discountPct)) / 100);
  return savingsPct > 0 ? `−${savingsPct}%` : '할인 없음';
}

const APPRAISAL_SLOTS = {
  weapon: '무기',
  armor: '방어구',
  acc: '장신구',
};

function relicRow(relic, state, data) {
  const validRarity = isValidRarity(relic.rolledRarity);
  const hasPool =
    RELIC_KINDS.includes(relic.kind) && validRarity && getRelicCandidates(relic, data).length > 0;
  const price = getAppraisalCost(relic, state);
  const preview = identifyRelic(state, data, relic);
  const slot = APPRAISAL_SLOTS[preview?.slot];
  const canAppraise = hasPool && price !== null;
  const affordable = canAppraise && (state.gold || 0) >= price;
  return itemRow({
    rarity: validRarity ? relic.rolledRarity : '일반',
    name: slot || RELIC_KINDS_LABELS[relic.kind] || '알 수 없음',
    pills: preview?.dual ? '<span class="s-pill info">둘 중 선택</span>' : '',
    sub: `${relic.floorId} · ${relic.label}`,
    side: `<button type="button" class="pill-btn accent" data-action="appraise-relic" data-relic-uid="${relic.uid}" ${affordable ? '' : 'disabled'}>${canAppraise ? `감정 <span class="mono">${price}G</span>` : '감정 불가'}</button>`,
  });
}

function batchAppraisal(relics, state, data) {
  const quote = previewBatch(appraiseBatch, state, data);
  const skippedCount = (quote.skipped || []).filter(item => item.reason === 'insufficient_gold').length;
  const hint =
    skippedCount > 0
      ? `골드가 모자라 ${skippedCount}개는 남아`
      : quote.count > 0
        ? '한 번에 전부 감정해 줄게~'
        : '';
  return `
    <button type="button" class="cta-btn" data-action="appraise-batch" ${quote.count > 0 ? '' : 'disabled'}>${icon('appraiser')} 일괄 감정 · <span class="mono">${quote.count || 0}개 · ${quote.totalGoldSpent || 0}G</span></button>
    <div class="section-head"><span class="card-text">${hint}</span><span class="s-pill info">감정 숙련 Lv.${getProficiencyLevel(state, 'appraisal')} · ${discountText(state, 'appraisal')}</span></div>
    <div class="list-col">${relics.map(relic => relicRow(relic, state, data)).join('') || '<div class="empty-row">감정할 유물이 없어. 전투와 보물상자, 정예와 수문장을 털어 와~</div>'}</div>`;
}

function dismantleRow(item, state, data) {
  const gear = data.gearsById[item.id];
  const reward = dismantleReward(state, gear.rarity);
  const enhance = getEnhanceLevel(item);
  const engravingCount = (item.engravings || []).length;
  const locked = item.locked === true;
  return itemRow({
    rarity: gear.rarity,
    name: gear.name,
    plus: enhance > 0 ? `+${enhance}` : '',
    sub: `${getGearInfo(item, data)}<br>골드 +${reward.gold} · 파편 +${reward.shards} · 강화석·분해금속 각 +1${reward.dust ? ' · 수식어 가루 +1' : ''}${engravingCount > 0 ? ` · 각인 ${engravingCount}개 회수` : ''}`,
    side: `<button type="button" class="pill-btn danger" data-action="dismantle-gear" data-gear-uid="${item.uid}" ${locked ? 'disabled' : ''}>${locked ? `${icon('lock')} 잠김` : '분해'}</button>`,
  });
}

function dismantleSummary(state, data, maxRarity, label) {
  const { count = 0, totalGold = 0, totalShards = 0 } = previewDismantle(state, data, maxRarity);
  return `
    <button type="button" class="contract-chip is-danger" data-action="dismantle-batch" data-max-rarity="${maxRarity}" ${count > 0 ? '' : 'disabled'}>
      <strong>${icon('dismantle')} ${label} (${count})</strong>
      <small class="mono">${count > 0 ? `+${totalGold}G · ◆+${totalShards} · 강화석·금속 각 +${count}` : '대상 없음'}</small>
    </button>`;
}

function dismantleList(spares, state, data) {
  const sections = groupBySlot(spares, item => data.gearsById[item.id].slot)
    .filter(group => group.items.length > 0)
    .map(
      ({ meta, items }) => `
      <div class="section-head" data-slot-group="${meta.key}"><span class="section-title">${meta.label}</span><span class="muted mono">${items.length}개</span></div>
      <div class="list-col">${items.map(item => dismantleRow(item, state, data)).join('')}</div>`
    )
    .join('');
  return `
    <div class="contract-row">
      ${dismantleSummary(state, data, '일반', '일반 일괄 분해')}
      ${dismantleSummary(state, data, '고급', '일반+고급 일괄 분해')}
    </div>
    <div class="notice"><span>${icon('shield')} 장착·잠금·강화·프리셋·품질 120·이식 장비 자동 보호</span></div>
    ${sections || '<div class="empty-row">분해할 여분 장비가 없어. (장착 중인 장비는 보호돼!)</div>'}`;
}

function spareGear(state, data) {
  const isEquipped = state.party
    ? uid => ownerOf(state, uid) !== null
    : uid => Object.values(state.equipped || {}).includes(uid);
  return state.inventoryGear.filter(item => {
    const gear = item && data.gearsById[item.id];
    return gear && isValidRarity(gear.rarity) && !gear.partyOnly && !isEquipped(item.uid);
  });
}

export function renderAppraiser(root, state, data) {
  const relics = (state.unidentifiedRelics || []).filter(Boolean);
  const spares = spareGear(state, data);
  const tab = state.appraiserSubView === 'dismantle' ? 'dismantle' : 'appraise';
  renderKeepingScroll(
    root,
    `
    <div class="page appraiser-screen" data-tab="${tab}">
      ${facilityHeading(`${icon('appraiser')} 감정소 · 분해소`)}
      ${subTabs(
        [
          ['appraise', '유물 감정', relics.length],
          ['dismantle', '장비 분해', spares.length],
        ],
        tab,
        {
          action: 'facility-sub',
          key: 'sub',
          label: '감정소',
        }
      )}
      ${tab === 'dismantle' ? dismantleList(spares, state, data) : batchAppraisal(relics, state, data)}
    </div>`
  );
}
